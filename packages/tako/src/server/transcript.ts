import { stripVTControlCharacters } from "node:util";
import { splitTakoReference } from "@yuske-nakajima/tako-plugin-kit";
import { PLUGIN_NAME, TOOL_NAME } from "../shared/plugin-tool.js";
import {
  type BackgroundTask,
  type Entry,
  type Image,
  imageMediaTypeSchema,
  type Reference,
  type SessionProblem,
} from "../shared/rpc-contract.js";
import type { AgentHistoryMessage, AgentMessage } from "./agent.js";

/** ツールの結果の文の上限。長い出力で画面とイベントが重くならないよう、先頭だけを残す。 */
export const TOOL_OUTPUT_LIMIT = 20_000;

type Block = { type?: unknown } & Record<string, unknown>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function blocksOf(message: unknown): Block[] {
  if (!isRecord(message)) return [];
  const { content } = message;
  if (typeof content === "string") return [{ type: "text", text: content }];
  return Array.isArray(content) ? content.filter(isRecord) : [];
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter(isRecord)
    .map((block) => (typeof block.text === "string" ? block.text : ""))
    .filter(Boolean)
    .join("\n");
}

/** Messages API の base64 の画像のブロックを読む。ほかの形は読み飛ばす。 */
function imageOf(block: unknown): Image | null {
  if (!isRecord(block) || block.type !== "image" || !isRecord(block.source))
    return null;
  const { source } = block;
  const mediaType = imageMediaTypeSchema.safeParse(source.media_type);
  if (
    source.type !== "base64" ||
    !mediaType.success ||
    typeof source.data !== "string"
  )
    return null;
  return { mediaType: mediaType.data, data: source.data };
}

function imagesOf(content: unknown): Image[] {
  if (!Array.isArray(content)) return [];
  return content.map(imageOf).filter((image) => image !== null);
}

function truncate(text: string): string {
  return text.length > TOOL_OUTPUT_LIMIT
    ? `${text.slice(0, TOOL_OUTPUT_LIMIT)}\n…`
    : text;
}

const AUTH_ERRORS = new Set([
  "authentication_failed",
  "oauth_org_not_allowed",
  "cloud_credential_error",
]);

/** 1 つのメッセージを組み立てた結果。 */
export interface TranscriptUpdate {
  entries: Entry[];
  /**
   * ターンが終わり、利用者が送ってまだ始まっていない文が残っていない。
   * 続けて送った文は 1 つのターンにまとまることがあるので、送った数ではなく result の残りの数で決める。
   */
  turnEnded: boolean;
  problem: SessionProblem | null;
  tasks: BackgroundTask[] | null;
  /** claude が知らせた、いまの許可のモード。知らせがなければ null。 */
  reportedMode: string | null;
  /** init が知らせた、使うモデルと Claude Code の版。init でなければ null。 */
  runtime: { model: string | null; version: string | null } | null;
  /** init が知らせた、読み込んだプラグインと読み込めなかったもの。init でなければ null。 */
  plugins: InitPlugins | null;
}

export interface InitPlugins {
  loaded: { name: string; path: string }[];
  errors: { plugin: string; message: string; path: string | null }[];
}

function initPlugins(message: Record<string, unknown>): InitPlugins {
  const loaded = Array.isArray(message.plugins)
    ? message.plugins.flatMap((item) =>
        isRecord(item) &&
        typeof item.name === "string" &&
        typeof item.path === "string"
          ? [{ name: item.name, path: item.path }]
          : [],
      )
    : [];
  const errors = Array.isArray(message.plugin_errors)
    ? message.plugin_errors.flatMap((item) =>
        isRecord(item) && typeof item.message === "string"
          ? [
              {
                plugin: typeof item.plugin === "string" ? item.plugin : "",
                message: item.message,
                path: typeof item.path === "string" ? item.path : null,
              },
            ]
          : [],
      )
    : [];
  return { loaded, errors };
}

/**
 * SDK のメッセージを、画面が描く会話の項目に組み立てる。
 * 同じ id の項目は置き換えるので、書いている途中の文と書き終えた文は同じ id にする。
 */
export class Transcript {
  readonly #entries = new Map<string, Entry>();
  /** 書いている途中の、応答ごとの文の数。 */
  readonly #streamedText = new Map<string, number[]>();
  /** 書き終えた応答ごとの、文の数。 */
  readonly #finishedText = new Map<string, number>();
  readonly #denied = new Set<string>();
  /** 要約の区切りが届き、次に要約の文が届く。 */
  #compacting = false;
  /** 記録に残らなかったと確かめた項目。 */
  readonly #unrecorded = new Set<string>();
  /** 送った `!` ごとの、付けた発言の識別子。 */
  readonly #sentWith = new Map<string, string>();
  #tasks = new Map<string, BackgroundTask>();
  #notices = 0;

  entries(): Entry[] {
    return [...this.#entries.values()];
  }

  get(id: string): Entry | undefined {
    return this.#entries.get(id);
  }

  /** 項目を足すか、同じ id の項目を置き換える。 */
  put(entry: Entry): Entry {
    this.#entries.set(entry.id, entry);
    return entry;
  }

  /** 終わった `!` を、発言に付けて送ったものとして示す。 */
  markShellSent(entry: Extract<Entry, { kind: "shell" }>, userId: string) {
    this.#sentWith.set(entry.id, userId);
    return this.put({ ...entry, sent: true });
  }

  #put(entry: Entry, changed: Entry[]): void {
    this.#entries.set(entry.id, entry);
    changed.push(entry);
  }

  notice(level: "info" | "error", text: string): Entry {
    this.#notices += 1;
    const entry: Entry = {
      kind: "notice",
      id: `notice:${this.#notices}`,
      level,
      text,
    };
    this.#entries.set(entry.id, entry);
    return entry;
  }

  addUser(
    id: string,
    text: string,
    {
      images = [],
      app = null,
      reference = null,
    }: {
      images?: Image[];
      app?: AppSource | null;
      reference?: Reference | null;
    } = {},
  ): Entry {
    const entry: Entry = { kind: "user", id, text, images, app, reference };
    this.#entries.set(id, entry);
    return entry;
  }

  /** 拒否したツールは、結果が失敗でも拒否として示す。 */
  markDenied(toolUseId: string): Entry[] {
    this.#denied.add(toolUseId);
    return this.#setToolStatus(toolUseId, "denied");
  }

  /** 実行の直前の通知。自動で許可されたツールも含め、応答のメッセージより先に届くことがある。 */
  toolStarted(toolUseId: string, name: string, input: unknown): Entry[] {
    if (this.#entries.has(toolUseId)) return [];
    const entry: Entry = {
      kind: "tool",
      id: toolUseId,
      name,
      input,
      status: "running",
      output: null,
      images: [],
      structuredContent: null,
    };
    this.#entries.set(toolUseId, entry);
    return [entry];
  }

  #setToolStatus(toolUseId: string, status: "denied"): Entry[] {
    const entry = this.#entries.get(toolUseId);
    if (entry?.kind !== "tool") return [];
    const next = { ...entry, status };
    this.#entries.set(toolUseId, next);
    return [next];
  }

  /** 書きかけの文を、書き終えなかったものとして閉じる。 */
  closeStreaming(): Entry[] {
    const changed: Entry[] = [];
    for (const entry of this.#entries.values())
      if (entry.kind === "assistant" && entry.streaming)
        this.#put({ ...entry, streaming: false }, changed);
    this.#streamedText.clear();
    return changed;
  }

  #assistantBlocks(
    messageKey: string,
    messageId: string | null,
    blocks: Block[],
    changed: Entry[],
  ): void {
    for (const block of blocks) {
      if (block.type === "text" && typeof block.text === "string") {
        const index = this.#finishedText.get(messageKey) ?? 0;
        this.#finishedText.set(messageKey, index + 1);
        this.#put(
          {
            kind: "assistant",
            id: `${messageKey}:t${index}`,
            text: block.text,
            streaming: false,
            messageId,
          },
          changed,
        );
      } else if (block.type === "tool_use" && typeof block.id === "string") {
        const existing = this.#entries.get(block.id);
        this.#put(
          {
            kind: "tool",
            id: block.id,
            name: typeof block.name === "string" ? block.name : "unknown",
            input: block.input ?? null,
            status: existing?.kind === "tool" ? existing.status : "running",
            output: existing?.kind === "tool" ? existing.output : null,
            images: existing?.kind === "tool" ? existing.images : [],
            structuredContent:
              existing?.kind === "tool" ? existing.structuredContent : null,
          },
          changed,
        );
      }
    }
  }

  /**
   * MCP のツールの structuredContent。SDK は 1 つのツールの結果を持つメッセージの tool_use_result に入れる。
   * 保存された履歴には残らないので、呼ぶ側が記録し、履歴を読み直したあとに restoreStructured で戻す。
   */
  #toolResults(
    blocks: Block[],
    changed: Entry[],
    structured: Record<string, unknown> | null = null,
  ): void {
    const results = blocks.filter((block) => block.type === "tool_result");
    for (const block of blocks) {
      if (block.type !== "tool_result" || typeof block.tool_use_id !== "string")
        continue;
      const entry = this.#entries.get(block.tool_use_id);
      if (entry?.kind !== "tool") continue;
      const status = this.#denied.has(block.tool_use_id)
        ? "denied"
        : block.is_error === true
          ? "error"
          : "success";
      this.#put(
        {
          ...entry,
          status,
          output: truncate(textOf(block.content)),
          images: imagesOf(block.content),
          structuredContent:
            results.length === 1 && structured
              ? structured
              : entry.structuredContent,
        },
        changed,
      );
    }
  }

  /** 記録しておいた structuredContent を、読み直した項目に戻す。 */
  restoreStructured(values: Map<string, Record<string, unknown>>): Entry[] {
    const changed: Entry[] = [];
    for (const [id, structuredContent] of values) {
      const entry = this.#entries.get(id);
      if (entry?.kind === "tool")
        this.#put({ ...entry, structuredContent }, changed);
    }
    return changed;
  }

  #streamEvent(event: unknown, changed: Entry[]): void {
    if (!isRecord(event)) return;
    if (event.type === "message_start" && isRecord(event.message)) {
      const id = event.message.id;
      if (typeof id === "string") this.#currentStream = id;
      return;
    }
    const key = this.#currentStream;
    if (!key || typeof event.index !== "number") return;
    if (event.type === "content_block_start" && isRecord(event.content_block)) {
      if (event.content_block.type !== "text") return;
      const indices = this.#streamedText.get(key) ?? [];
      indices.push(event.index);
      this.#streamedText.set(key, indices);
      return;
    }
    if (
      event.type === "content_block_delta" &&
      isRecord(event.delta) &&
      event.delta.type === "text_delta" &&
      typeof event.delta.text === "string"
    ) {
      const position = (this.#streamedText.get(key) ?? []).indexOf(event.index);
      if (position < 0) return;
      const id = `${key}:t${position}`;
      const current = this.#entries.get(id);
      // 書き終えた文が先に届いたときは、書きかけで上書きしない
      if (current?.kind === "assistant" && !current.streaming) return;
      this.#put(
        {
          kind: "assistant",
          id,
          text:
            (current?.kind === "assistant" ? current.text : "") +
            event.delta.text,
          streaming: true,
          messageId: null,
        },
        changed,
      );
    }
  }

  #currentStream: string | null = null;

  /** 動いているセッションから届いたメッセージを組み立てる。 */
  apply(message: AgentMessage): TranscriptUpdate {
    const changed: Entry[] = [];
    let turnEnded = false;
    let problem: SessionProblem | null = null;
    let tasks: BackgroundTask[] | null = null;
    let reportedMode: string | null = null;
    let runtime: TranscriptUpdate["runtime"] = null;
    let plugins: InitPlugins | null = null;

    switch (message.type) {
      case "stream_event":
        // サブエージェントの文は、本体の会話に混ぜない
        if (message.parent_tool_use_id == null)
          this.#streamEvent(message.event, changed);
        break;
      case "assistant": {
        if (message.parent_tool_use_id != null) break;
        this.#compacting = false;
        const body = isRecord(message.message) ? message.message : {};
        const key =
          typeof body.id === "string" ? body.id : String(message.uuid);
        this.#assistantBlocks(
          key,
          typeof message.uuid === "string" ? message.uuid : null,
          blocksOf(body),
          changed,
        );
        if (typeof message.error === "string" && AUTH_ERRORS.has(message.error))
          problem = {
            kind: "unauthenticated",
            message: "Claude Code is not signed in.",
          };
        break;
      }
      case "user":
        if (message.parent_tool_use_id != null) break;
        if (this.#compacting && message.isSynthetic === true) {
          this.#compacting = false;
          this.#put(
            {
              kind: "compaction",
              id: String(message.uuid),
              text: textOf(blocksOf(message.message)),
              at: new Date().toISOString(),
            },
            changed,
          );
          break;
        }
        this.#compacting = false;
        // 送った文は送るときに足しているので、ここではツールの結果だけを読む
        this.#toolResults(
          blocksOf(message.message),
          changed,
          structuredOf(message.tool_use_result),
        );
        break;
      case "result": {
        turnEnded = !(
          typeof message.queued_turn_count === "number" &&
          message.queued_turn_count > 0
        );
        changed.push(...this.closeStreaming());
        if (message.subtype !== "success" || message.is_error === true) {
          const errors = Array.isArray(message.errors)
            ? message.errors.filter((item) => typeof item === "string")
            : [];
          const text =
            typeof message.result === "string" && message.result
              ? message.result
              : errors.join("\n") ||
                `The turn ended: ${String(message.subtype)}`;
          changed.push(this.notice("error", text));
        }
        break;
      }
      case "auth_status":
        if (typeof message.error === "string")
          problem = { kind: "unauthenticated", message: message.error };
        break;
      case "system": {
        tasks = this.#systemMessage(message);
        if (message.subtype === "compact_boundary") this.#compacting = true;
        // 許可のモードや設定の規則で、利用者に確認せずに断ったツール
        if (
          message.subtype === "permission_denied" &&
          typeof message.tool_use_id === "string" &&
          message.agent_id === undefined
        )
          changed.push(...this.markDenied(message.tool_use_id));
        // init は入力ごとに届き、そのときのモードを知らせる
        if (message.subtype !== "init") break;
        if (typeof message.permissionMode === "string")
          reportedMode = message.permissionMode;
        runtime = {
          model: typeof message.model === "string" ? message.model : null,
          version:
            typeof message.claude_code_version === "string"
              ? message.claude_code_version
              : null,
        };
        plugins = initPlugins(message);
        break;
      }
    }
    return {
      entries: changed,
      turnEnded,
      problem,
      tasks,
      reportedMode,
      runtime,
      plugins,
    };
  }

  #systemMessage(message: AgentMessage): BackgroundTask[] | null {
    if (
      message.subtype === "background_tasks_changed" &&
      Array.isArray(message.tasks)
    ) {
      const next = new Map<string, BackgroundTask>();
      for (const task of message.tasks.filter(isRecord)) {
        if (typeof task.task_id !== "string" || task.ambient === true) continue;
        next.set(task.task_id, {
          id: task.task_id,
          type: typeof task.task_type === "string" ? task.task_type : "task",
          description:
            typeof task.description === "string" ? task.description : "",
          progress: this.#tasks.get(task.task_id)?.progress ?? null,
        });
      }
      this.#tasks = next;
      return [...next.values()];
    }
    if (
      message.subtype === "task_progress" &&
      typeof message.task_id === "string"
    ) {
      const task = this.#tasks.get(message.task_id);
      if (!task) return null;
      this.#tasks.set(task.id, {
        ...task,
        progress:
          typeof message.description === "string" ? message.description : null,
      });
      return [...this.#tasks.values()];
    }
    return null;
  }

  /** 保存された履歴から、会話の項目を組み立て直す。 */
  loadHistory(messages: AgentHistoryMessage[]): void {
    this.#entries.clear();
    this.#streamedText.clear();
    this.#finishedText.clear();
    const changed: Entry[] = [];
    let shell: Extract<Entry, { kind: "shell" }> | null = null;
    for (const message of inOrder(messages)) {
      const blocks = blocksOf(message.message);
      if (message.isCompactSummary) {
        this.put({
          kind: "compaction",
          id: message.uuid,
          text: textOf(blocks),
          at: message.timestamp ?? null,
        });
        continue;
      }
      const local = message.type === "user" ? localCommandOf(blocks) : null;
      if (local) {
        if (local.kind === "input") {
          shell = {
            kind: "shell",
            id: `${message.uuid}:s0`,
            command: local.command,
            stdout: "",
            stderr: "",
            status: "exited",
            exitCode: null,
            sent: true,
          };
          this.put(shell);
        } else if (local.kind === "output" && shell) {
          this.put({ ...shell, stdout: local.stdout, stderr: local.stderr });
          shell = null;
        } else if (local.kind === "command")
          this.addUser(message.uuid, local.text);
        else if (local.kind === "notice" && local.text)
          this.put({
            kind: "notice",
            id: message.uuid,
            level: "info",
            text: local.text,
          });
        continue;
      }
      if (message.type === "assistant")
        this.#assistantBlocks(message.uuid, message.uuid, blocks, changed);
      else if (message.type === "user") {
        if (blocks.some((block) => block.type === "tool_result"))
          this.#toolResults(blocks, changed);
        else {
          const { runs, text: rest } = splitShellResults(textOf(blocks));
          const { reference, text: said } = splitTakoReference(rest);
          const { app, text } = splitAppMessage(said);
          const images = blocks.map(imageOf).filter((image) => image !== null);
          for (const [index, run] of runs.entries())
            this.put({
              kind: "shell",
              id: `${message.uuid}:s${index}`,
              ...run,
              status: "exited",
              exitCode: null,
              sent: true,
            });
          if (text || images.length > 0 || reference)
            this.addUser(message.uuid, text, { images, app, reference });
        }
      }
    }
  }

  /**
   * 記録を読み直す。記録にない発言、知らせ、途切れた返答は、直前の項目の後ろに残す。
   * @param previous 前に読んだ記録の識別子。いまの記録にないものは、巻き戻しや要約で消えた
   */
  reloadHistory(
    messages: AgentHistoryMessage[],
    previous: ReadonlySet<string>,
  ): void {
    const before = this.entries();
    this.loadHistory(messages);
    const loaded = this.#restoreDetails(before);
    const recorded = new Set(loaded.map(recordKey));
    const merged = mergedUsers(before, loaded);
    const lost = (key: string) =>
      !recorded.has(key) && !previous.has(key) && !merged.has(key);
    const kept = new Map<string, Entry[]>();
    const head: Entry[] = [];
    const tail: Entry[] = [];
    let anchor: string | null = null;
    // 要約から始まる記録には、それより前の会話が入っていないので、残らなかったとは言えない
    const compaction = firstCompaction(messages);
    const divider = before.findIndex((entry) => entry.id === compaction);
    const covered =
      compaction !== null && divider < 0 && previous.size === 0
        ? before.length
        : divider;
    for (const [index, entry] of before.entries()) {
      const key = recordKey(entry);
      if (recorded.has(key)) {
        anchor = key;
        continue;
      }
      if (entry.kind === "shell" && entry.sent) {
        // 記録に残った発言に付けた `!` は、その記録から組み立てる
        if (!lost(this.#sentWith.get(entry.id) ?? key)) continue;
      } else if (!lost(key)) continue;
      if (index > covered) this.#unrecorded.add(key);
      if (anchor !== null)
        kept.set(anchor, [...(kept.get(anchor) ?? []), entry]);
      else if (entry.kind === "shell" && !entry.sent) tail.push(entry);
      else head.push(entry);
    }
    const last = new Map(
      loaded.map((entry, index) => [recordKey(entry), index]),
    );
    this.#entries.clear();
    for (const entry of head) this.put(entry);
    for (const [index, entry] of loaded.entries()) {
      this.put(entry);
      const key = recordKey(entry);
      if (last.get(key) === index)
        for (const item of kept.get(key) ?? []) this.put(item);
    }
    for (const entry of tail) this.put(entry);
  }

  /**
   * 知らない要約から始まる記録を読み直す。前の会話は記録から読めるので外し、
   * 記録に残らなかった発言や知らせだけを残す。
   */
  startOver(
    messages: AgentHistoryMessage[],
    previous: ReadonlySet<string>,
  ): void {
    const before = this.entries();
    // 記録をまだ読んでいなければ、どの発言も記録にあるものとして外す
    const unread = previous.size === 0;
    const last = before.findLastIndex((entry) => entry.kind === "compaction");
    const end = unread ? before.length : Math.max(last, 0);
    for (const entry of before.slice(0, end)) {
      if (entry.kind === "shell" && !entry.sent) continue;
      if (unread && entry.kind === "notice") continue;
      if (!this.#unrecorded.has(recordKey(entry)))
        this.#entries.delete(entry.id);
    }
    this.reloadHistory(messages, previous);
  }

  /** 記録に残らない、画面の結果と `!` の終わり方を、前の項目から移す。 */
  #restoreDetails(before: Entry[]): Entry[] {
    const shells = new Map<string, Extract<Entry, { kind: "shell" }>>();
    const counts = new Map<string, number>();
    for (const entry of before) {
      if (entry.kind === "tool" && entry.structuredContent) {
        const tool = this.#entries.get(entry.id);
        if (tool?.kind === "tool")
          this.put({ ...tool, structuredContent: entry.structuredContent });
      }
      if (entry.kind !== "shell") continue;
      const user = this.#sentWith.get(entry.id);
      if (user === undefined) {
        shells.set(entry.id, entry);
        continue;
      }
      const index = counts.get(user) ?? 0;
      counts.set(user, index + 1);
      shells.set(`${user}:s${index}`, entry);
    }
    for (const [id, { command, status, exitCode }] of shells) {
      const shell = this.#entries.get(id);
      if (shell?.kind === "shell" && shell.command === command)
        this.put({ ...shell, status, exitCode });
    }
    return this.entries();
  }

  /** 記録に、この会話の知らない項目か、ツールの終わりがあるか。 */
  lacks(messages: AgentHistoryMessage[]): boolean {
    const known = new Set(this.entries().map(recordKey));
    const history = new Transcript();
    history.loadHistory(messages);
    return history.entries().some((entry) => {
      if (entry.kind === "notice") return false;
      if (!known.has(recordKey(entry))) return true;
      const current = this.#entries.get(entry.id);
      return (
        entry.kind === "tool" &&
        entry.status !== "running" &&
        current?.kind === "tool" &&
        current.status === "running"
      );
    });
  }

  tasks(): BackgroundTask[] {
    return [...this.#tasks.values()];
  }

  clearTasks(): void {
    this.#tasks.clear();
  }
}

/** 記録にある最初の要約の識別子。それより前の会話は、記録を読んだ結果に入っていない。 */
export function firstCompaction(
  messages: AgentHistoryMessage[],
): string | null {
  return messages.find((message) => message.isCompactSummary)?.uuid ?? null;
}

/**
 * SDK は、要約のあとも Claude に残した発言を、要約の後ろに並べて返す。
 * 要約が起きた位置に区切りを出すため、要約より前の時刻の発言を要約の前に戻す。
 */
function inOrder(messages: AgentHistoryMessage[]): AgentHistoryMessage[] {
  const ordered: AgentHistoryMessage[] = [];
  let summary: AgentHistoryMessage | null = null;
  for (const message of messages) {
    if (
      summary &&
      !(
        message.timestamp !== undefined &&
        summary.timestamp !== undefined &&
        message.timestamp < summary.timestamp
      )
    ) {
      ordered.push(summary);
      summary = null;
    }
    if (message.isCompactSummary) summary = message;
    else ordered.push(message);
  }
  if (summary) ordered.push(summary);
  return ordered;
}

/** 動いている間に組み立てた項目と、記録から組み立てた項目を照らす識別子。 */
function recordKey(entry: Entry): string {
  if (entry.kind === "assistant") return entry.messageId ?? entry.id;
  // 記録から組み立てた `!` の id は、発言の識別子に番号を付けたもの
  if (entry.kind === "shell") return entry.id.replace(/:s\d+$/, "");
  return entry.id;
}

/**
 * claude は、続けて届いた発言を 1 つにまとめ、最後の発言の識別子で記録することがある。
 * @returns 次に記録された発言の本文に入っている、先の発言の識別子
 */
function mergedUsers(before: Entry[], loaded: Entry[]): Set<string> {
  const texts = new Map(
    loaded.flatMap((entry) =>
      entry.kind === "user" ? [[entry.id, entry.text] as const] : [],
    ),
  );
  const merged = new Set<string>();
  let waiting: { id: string; text: string }[] = [];
  for (const entry of before) {
    if (entry.kind !== "user") continue;
    const text = texts.get(entry.id);
    if (text === undefined) {
      waiting.push(entry);
      continue;
    }
    if (text !== entry.text)
      for (const user of waiting)
        if (text.includes(user.text)) merged.add(user.id);
    waiting = [];
  }
  return merged;
}

type LocalCommand =
  | { kind: "input"; command: string }
  | { kind: "output"; stdout: string; stderr: string }
  | { kind: "command"; text: string }
  | { kind: "notice"; text: string }
  | { kind: "caveat" };

const LOCAL_INPUT = /^<bash-input>([\s\S]*)<\/bash-input>$/;
const LOCAL_OUTPUT =
  /^<bash-stdout>([\s\S]*)<\/bash-stdout><bash-stderr>([\s\S]*)<\/bash-stderr>$/;
const LOCAL_NOTICE =
  /^<local-command-(?:stdout|stderr)>([\s\S]*)<\/local-command-(?:stdout|stderr)>$/;
const LOCAL_CAVEAT = /^<local-command-caveat>[^<]*<\/local-command-caveat>$/;
const LOCAL_COMMAND =
  /^(?:<command-(name|message|args)>(?:(?!<\/command-)[\s\S])*<\/command-\1>\s*)+$/;

/** ターミナルの claude が、`!` と `/` のコマンドを記録した 1 通。ほかの発言では null。 */
function localCommandOf(blocks: Block[]): LocalCommand | null {
  const text = textOf(blocks).trim();
  if (!text.startsWith("<")) return null;
  const input = LOCAL_INPUT.exec(text);
  if (input) return { kind: "input", command: input[1] ?? "" };
  const output = LOCAL_OUTPUT.exec(text);
  if (output)
    return {
      kind: "output",
      stdout: truncate(output[1] ?? ""),
      stderr: truncate(output[2] ?? ""),
    };
  const notice = LOCAL_NOTICE.exec(text);
  if (notice)
    return {
      kind: "notice",
      text: truncate(stripVTControlCharacters(notice[1] ?? "").trim()),
    };
  if (LOCAL_CAVEAT.test(text)) return { kind: "caveat" };
  const name = /<command-name>([\s\S]*?)<\/command-name>/.exec(text)?.[1];
  if (name === undefined || !LOCAL_COMMAND.test(text)) return null;
  const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(text)?.[1] ?? "";
  return {
    kind: "command",
    text: `/${name.trim().replace(/^\//, "")} ${args.trim()}`.trim(),
  };
}

/** 記録にあるメッセージとツールの識別子。 */
export function historyIds(messages: AgentHistoryMessage[]): Set<string> {
  return new Set(
    messages.flatMap((message) => [
      message.uuid,
      ...blocksOf(message.message).flatMap((block) =>
        block.type === "tool_use" && typeof block.id === "string"
          ? [block.id]
          : [],
      ),
    ]),
  );
}

const SHELL_PREFIX =
  /^<local-command-caveat>[\s\S]*?<\/local-command-caveat>\n((?:<bash-input>[\s\S]*?<\/bash-input>\n<bash-stdout>[\s\S]*?<\/bash-stdout><bash-stderr>[\s\S]*?<\/bash-stderr>\n)*)\n/;
const SHELL_RUN =
  /<bash-input>([\s\S]*?)<\/bash-input>\n<bash-stdout>([\s\S]*?)<\/bash-stdout><bash-stderr>([\s\S]*?)<\/bash-stderr>\n/g;

/** 利用者のメッセージの先頭に付けた `!` の結果を、コマンドと残りの文に分ける。 */
/** プラグインの画面の操作から送った文の、送り元。 */
export interface AppSource {
  plugin: string;
  /** 会話の中の画面を出したツール。ペインの画面では null。 */
  tool: string | null;
}

export function isAppSource({ plugin, tool }: AppSource): boolean {
  return PLUGIN_NAME.test(plugin) && (tool === null || TOOL_NAME.test(tool));
}

function structuredOf(result: unknown): Record<string, unknown> | null {
  return isRecord(result) && isRecord(result.structuredContent)
    ? result.structuredContent
    : null;
}

const APP_MESSAGE =
  /^<tako-app plugin="([^"]+)"(?: tool="([^"]+)")?>\n([^<>]*)\n<\/tako-app>$/;

/** 本文で囲みを閉じて、利用者の発言を装えないよう、記号を文字参照にする。 */
function escapeBody(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function unescapeBody(text: string): string {
  return text
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
}

/** 画面の操作を、どの画面からかを Claude にも示す形にして送る。 */
export function formatAppMessage(app: AppSource, text: string): string {
  if (!isAppSource(app))
    throw new Error("プラグインかツールの名前に使えない文字があります");
  const tool = app.tool === null ? "" : ` tool="${app.tool}"`;
  return `<tako-app plugin="${app.plugin}"${tool}>\n${escapeBody(text)}\n</tako-app>`;
}

/** formatAppMessage の形の文から、送り元と本文を取り出す。 */
export function splitAppMessage(text: string): {
  app: AppSource | null;
  text: string;
} {
  const [, plugin, tool = null, body] = APP_MESSAGE.exec(text) ?? [];
  if (
    plugin === undefined ||
    body === undefined ||
    !isAppSource({ plugin, tool })
  )
    return { app: null, text };
  return { app: { plugin, tool }, text: unescapeBody(body) };
}

export function splitShellResults(text: string): {
  runs: { command: string; stdout: string; stderr: string }[];
  text: string;
} {
  const match = SHELL_PREFIX.exec(text);
  if (!match) return { runs: [], text };
  const runs = [...(match[1] ?? "").matchAll(SHELL_RUN)].map(
    ([, command = "", stdout = "", stderr = ""]) => ({
      command,
      stdout,
      stderr,
    }),
  );
  return { runs, text: text.slice(match[0].length) };
}
