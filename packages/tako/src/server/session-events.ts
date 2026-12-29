import type { Entry, PluginEventBody } from "../shared/rpc-contract.js";
import type { AgentMessage } from "./agent.js";

type SessionInfo = { cwd: string; forkOf: string | null; scheduled: boolean };
type ToolEntry = Extract<Entry, { kind: "tool" }>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function sectionOf(type: unknown): "thinking" | "text" | null {
  if (type === "thinking" || type === "redacted_thinking") return "thinking";
  return type === "text" ? "text" : null;
}

/**
 * セッションの動きを、プラグインに渡すイベントにする。
 * プロセスが動いている start から end までの間だけ、イベントを出す。
 */
export class SessionEventTracker {
  readonly #emit: (event: PluginEventBody) => void;
  readonly #now: () => number;
  #session: SessionInfo | null = null;
  #inTurn = false;
  /** 書いている途中の区間。鍵は応答の中のブロックの番号。 */
  readonly #sections = new Map<
    number,
    { section: "thinking" | "text"; startedAt: number }
  >();
  /** 終わっていないツールの名前。鍵は呼び出しの識別子。 */
  readonly #tools = new Map<string, string>();
  /** 中断や切断で途切れた返答の識別子。 */
  #aborted: unknown = null;

  constructor(
    emit: (event: PluginEventBody) => void,
    now: () => number = Date.now,
  ) {
    this.#emit = emit;
    this.#now = now;
  }

  start(event: "started" | "resumed", session: SessionInfo): void {
    this.#session = session;
    this.#emit({ kind: "session", event, ...session });
  }

  /** 終わっていないツールとターンも閉じる。重ねて呼んでも 1 度だけ出す。 */
  end(): void {
    const session = this.#session;
    if (!session) return;
    this.turnEnded();
    this.#closeTools();
    this.#session = null;
    this.#emit({ kind: "session", event: "ended", ...session });
  }

  /** 結果が届かないまま終わったツールを閉じる。 */
  #closeTools(): void {
    for (const [toolUseId, name] of this.#tools)
      this.#emit({
        kind: "tool",
        event: "ended",
        toolUseId,
        name,
        result: "error",
      });
    this.#tools.clear();
  }

  turnStarted(): void {
    if (!this.#session || this.#inTurn) return;
    this.#inTurn = true;
    this.#emit({ kind: "turn", event: "started" });
  }

  turnEnded(): void {
    if (!this.#session || !this.#inTurn) return;
    this.#closeSections();
    this.#closeTools();
    this.#inTurn = false;
    this.#emit({ kind: "turn", event: "ended" });
  }

  #closeSections(): void {
    for (const index of [...this.#sections.keys()]) this.#closeSection(index);
  }

  #closeSection(index: number): void {
    const open = this.#sections.get(index);
    if (!open) return;
    this.#sections.delete(index);
    this.#emit({
      kind: "turn",
      event: "section",
      ...open,
      endedAt: this.#now(),
    });
  }

  /**
   * 会話の項目には残らない知らせを、項目より先に読む。書いている途中の知らせから、考えと返答の区間を作る。
   * サブエージェントのものは読み飛ばす。
   */
  observe(message: AgentMessage): void {
    if (!this.#session || message.parent_tool_use_id != null) return;
    if (message.type === "assistant" && message.aborted === true) {
      this.#aborted = message.uuid;
      this.#closeSections();
    }
    // 続けて送った文が残っていてターンが続くときも、いまの応答はここで終わる
    if (message.type === "result") {
      this.#closeSections();
      this.#closeTools();
    }
    if (message.type !== "stream_event" || !isRecord(message.event)) return;
    const { event } = message;
    if (event.type === "message_start") {
      // 裏のタスクの終わりなど、利用者の発言なしに claude が始めるターンもある
      this.turnStarted();
      this.#closeSections();
      return;
    }
    if (typeof event.index !== "number") return;
    if (event.type === "content_block_stop") this.#closeSection(event.index);
    if (event.type !== "content_block_start" || !isRecord(event.content_block))
      return;
    const section = sectionOf(event.content_block.type);
    if (section)
      this.#sections.set(event.index, { section, startedAt: this.#now() });
  }

  /** 利用者の許可を待ち始めたか、許可された。断られたツールは、終わりだけを出す。 */
  permission(toolUseId: string, event: "waiting" | "allowed"): void {
    const name = this.#tools.get(toolUseId);
    if (name !== undefined)
      this.#emit({ kind: "tool", event, toolUseId, name });
  }

  /** 会話に足した項目と、書き換えた項目を読む。`!` のコマンドは渡さない。 */
  entries(entries: Entry[]): void {
    if (!this.#session) return;
    for (const entry of entries) {
      if (entry.kind === "user")
        this.#emit({
          kind: "message",
          role: "user",
          text: entry.text,
          images: entry.images.length,
        });
      // 書き終えなかった文は、messageId を持たないか、途切れた返答のもの
      else if (
        entry.kind === "assistant" &&
        !entry.streaming &&
        entry.messageId !== null &&
        entry.messageId !== this.#aborted
      )
        this.#emit({
          kind: "message",
          role: "assistant",
          text: entry.text,
          images: 0,
        });
      else if (entry.kind === "tool") this.#tool(entry);
    }
  }

  #tool({ id: toolUseId, name, input, status }: ToolEntry): void {
    if (status === "running") {
      if (this.#tools.has(toolUseId)) return;
      this.#tools.set(toolUseId, name);
      this.#emit({ kind: "tool", event: "started", toolUseId, name });
      this.#emit({ kind: "tool-input", toolUseId, input });
      return;
    }
    // 断ったツールは、断ったときと結果が届いたときの 2 度、終わった形で届く
    if (!this.#tools.delete(toolUseId)) return;
    this.#emit({
      kind: "tool",
      event: "ended",
      toolUseId,
      name,
      result: status,
    });
  }
}
