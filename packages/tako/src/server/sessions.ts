import { randomUUID, type UUID } from "node:crypto";
import { existsSync } from "node:fs";
import { rename, stat } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { formatTakoReference } from "@yuske-nakajima/tako-plugin-kit";
import { pluginToolOf } from "../shared/plugin-tool.js";
import {
  type Entry,
  type ForkOrigin,
  type Image,
  type Model,
  type PastSession,
  type PermissionMode,
  type PermissionRequest,
  type PluginEventBody,
  permissionModeSchema,
  type Reference,
  RPC_ERROR,
  type ServerEvent,
  type SessionProblem,
  type SessionSnapshot,
  type SessionState,
  type SessionStatus,
  type SessionSummary,
  type SettingSource,
  type SlashCommand,
} from "../shared/rpc-contract.js";
import type {
  AgentHistoryMessage,
  AgentQuery,
  AgentSdk,
  AgentUserContent,
  AgentUserMessage,
  PermissionDecision,
} from "./agent.js";
import type { AppResultStore } from "./app-results.js";
import { CommandError } from "./command-error.js";
import { Inbox } from "./inbox.js";
import type { SessionPlugin } from "./plugins.js";
import type { PointRequest } from "./pointing.js";
import { SessionEventTracker } from "./session-events.js";
import {
  BrokenSessionsError,
  EMPTY_STORE,
  readSessions,
  type StoredChat,
  type StoredConversation,
  type StoredFile,
  type StoredSession,
  writeSessions,
} from "./session-store.js";
import {
  appendOutput,
  formatShellResults,
  runShell,
  type ShellRun,
  type ShellRunner,
} from "./shell.js";
import {
  type AppSource,
  firstCompaction,
  formatAppMessage,
  historyIds,
  type InitPlugins,
  isAppSource,
  Transcript,
} from "./transcript.js";
import { readBranch } from "./workspace.js";

/** ターミナルの claude と同じく、利用者の設定をすべて読む。 */
export const DEFAULT_SETTING_SOURCES: SettingSource[] = [
  "user",
  "project",
  "local",
];

const TITLE_LIMIT = 80;

/** 止まっているセッションの、claude の記録の更新を確かめる間隔。 */
const FOLLOW_INTERVAL_MS = 2_000;
/** 記録を読むのに時間がかかるときは、読んでいる時間のこの倍だけ間を空ける。 */
const FOLLOW_REST = 10;
/** 確認の途中で機械が眠ると、かかった時間が長く出るので、間隔に上限を置く。 */
const FOLLOW_REST_LIMIT_MS = 30_000;

/** モデルの一覧を読み直すまでの時間。claude の更新で変わる。 */
const MODELS_FRESH_MS = 10 * 60_000;
/** モデルの一覧を聞く claude を待つ長さ。初めての起動や、負荷の高い機械では遅い。 */
const MODELS_TIMEOUT_MS = 60_000;

/** claude の記録を最後に読んだときの様子。 */
interface HistoryMark {
  /** 記録の更新の時刻。記録がないときは null。 */
  modified: number | null;
  /** メッセージとツールの識別子。名前の変更だけで更新された記録を見分ける。 */
  ids: ReadonlySet<string>;
}

interface PendingPermission {
  request: PermissionRequest;
  resolve: (decision: PermissionDecision) => void;
}

class Session {
  readonly id: string;
  readonly cwd: string;
  title: string;
  forkOf: ForkOrigin | null;
  /** 起動のときに渡すモードで、claude が知らせたいまのモード。null は設定に任せる。 */
  permissionMode: PermissionMode | null;
  /** 利用者が選んだモデル。null は設定に任せる。 */
  model: string | null;
  /** claude が知らせた、tako が選べないモード。 */
  unsupportedMode: string | null = null;
  /** モデルの変更を 1 つずつ流す。続けて変えたとき、最後の選択で終わらせる。 */
  changingModel: Promise<void> | null = null;
  /** init が知らせた、使うモデルと Claude Code の版。 */
  runtime: { model: string | null; version: string | null } = {
    model: null,
    version: null,
  };
  readonly settingSources: SettingSource[];
  readonly tools: string[] | null;
  status: SessionState["status"] = "stopped";
  problem: SessionProblem | null = null;
  readonly transcript = new Transcript();
  /** 答えを待っている確認と、tako の再起動で答えられなくなった確認。 */
  readonly permissions = new Map<string, PendingPermission>();
  /** 確認待ちの間に届いた、プラグインの画面の操作。答えが出そろったら送る。 */
  readonly appQueue: { app: AppSource; text: string }[] = [];
  /** 中断を待っている数。その間は、取っておいた画面の操作を送らない。 */
  interrupting = 0;
  query: AgentQuery | null = null;
  inbox: Inbox<AgentUserMessage> | null = null;
  /** 利用者が止めた。プロセスの終わりを、落ちたものとして扱わない。 */
  closing = false;
  /** 利用者が閉じた。再開の途中で閉じたときに、あとから起動しない。 */
  closed = false;
  /** `!` で動かしているコマンド。 */
  readonly shells = new Map<string, ShellRun>();
  /** 止める操作を受けた `!`。終わったときに stopped にする。 */
  readonly stopRequested = new Set<string>();
  /**
   * 動かしたすべての `!`。`cmd &` で裏に残したプロセスは、シェルが終わったあとも
   * 同じプロセスグループに残るので、閉じるときと tako を止めるときにまとめて止める。
   */
  shellGroups: ShellRun[] = [];
  historyLoaded = false;
  /** claude に発言を送ったことがある。送るまで claude は会話を保存しない。 */
  sent: boolean;
  /** tako で変えた名前を、まだ claude の記録に書けていない。ターンが終わるたびに書き直す。 */
  titlePending: boolean;
  /** claude の記録への名前の書き込みを 1 つずつ流す。後から頼んだ名前が最後に書かれる。 */
  titleWrites: Promise<void> = Promise.resolve();
  /** このプロセスで許可を求めた回数。 */
  permissionsAsked = 0;
  /** 画面がこのセッションを開いた。 */
  viewed = false;
  /** 読み込み中の履歴。同時に読み込んで、あとから終わった読み込みが会話を上書きしないようにする。 */
  historyLoading: Promise<void> | null = null;
  /** null は、動かしていた間に増えた記録を、まだ確かめていない。 */
  historyMark: HistoryMark | null = null;
  /** 会話の項目より前にある会話を読むときの、すぐ後ろの要約の識別子。 */
  earlier: string | null = null;
  /** 記録の更新の確認。重ねて読まない。 */
  refreshing: Promise<void> | null = null;
  seq = 0;
  /** いまのプロセスに渡したプラグインのディレクトリー。 */
  plugins: SessionPlugin[] = [];
  /** 動いている間に足したプラグイン。init の照合には含めない。 */
  addedPlugins: SessionPlugin[] = [];
  /** 起動のときに渡したプラグインの、init で照合した誤り。 */
  launchErrors: SessionState["pluginErrors"] = [];
  /** 動いている間に足して、読み込まれなかったプラグイン。 */
  addErrors: SessionState["pluginErrors"] = [];

  readonly events: SessionEventTracker;

  constructor(
    stored: StoredSession,
    onEvent: (event: PluginEventBody) => void,
  ) {
    this.events = new SessionEventTracker(onEvent);
    this.id = stored.id;
    this.cwd = stored.cwd;
    this.title = stored.title;
    this.forkOf = stored.forkOf;
    this.permissionMode = stored.permissionMode;
    this.model = stored.model;
    this.settingSources = stored.settingSources;
    this.tools = stored.tools;
    this.sent = stored.sent;
    this.titlePending = stored.titlePending;
    for (const request of stored.permissions)
      this.permissions.set(request.id, {
        request: { ...request, stale: true },
        resolve: () => {},
      });
  }

  stored(): StoredSession {
    return {
      id: this.id,
      cwd: this.cwd,
      title: this.title,
      forkOf: this.forkOf,
      permissionMode: this.permissionMode,
      model: this.model,
      settingSources: this.settingSources,
      tools: this.tools,
      permissions: [...this.permissions.values()].map(({ request }) => request),
      sent: this.sent,
      titlePending: this.titlePending,
    };
  }

  state(): SessionState {
    return {
      status: this.status,
      problem: this.problem,
      permissionMode: this.permissionMode,
      unsupportedMode: this.unsupportedMode,
      model: this.model,
      permissions: [...this.permissions.values()].map(({ request }) => request),
      tasks: this.transcript.tasks(),
      pluginErrors: [...this.launchErrors, ...this.addErrors],
    };
  }

  summary(): SessionSummary {
    return {
      id: this.id,
      cwd: this.cwd,
      title: this.title,
      status: this.status,
      waiting: [...this.permissions.values()].some(
        ({ request }) => !request.stale,
      ),
      forkOf: this.forkOf,
    };
  }
}

export interface SessionManagerOptions {
  sdk: AgentSdk;
  /** 開いたセッションの記録を置くファイル。 */
  storeFile: string;
  publish: (event: ServerEvent) => void;
  logError: (error: unknown) => void;
  /** `!` のコマンドを動かす。テストで差し替える。 */
  runShell?: ShellRunner;
  /** 状態とコマンドの一覧を claude に問い合わせる時間の上限。答えなければ空で返す。 */
  queryTimeoutMs?: number;
  modelsTimeoutMs?: number;
  /** セッションを起動するときに渡すプラグインのディレクトリー。 */
  plugins?: () => SessionPlugin[];
  /** MCP Apps の画面に渡した structuredContent を覚える。省くと覚えない。 */
  appResults?: AppResultStore;
  /** プラグインに渡すイベント。省くと渡さない。 */
  onEvent?: (sessionId: string, event: PluginEventBody) => void;
  /** 共通のツール point の処理。Claude に返す文を返す。省くと、指し示せないと返す。 */
  point?: (sessionId: string, request: PointRequest) => Promise<string>;
}

type ShellEntry = Extract<Entry, { kind: "shell" }>;

interface ConversationTarget {
  plugin: string;
  /** プラグインの取得元。 */
  source: string;
  key: string;
  /** プラグインが、いまもこの取得元で入っているか。 */
  installed: () => boolean;
  /** 会話を始めるときの場所と名前を、確かめて返す。続きから開くときは呼ばない。 */
  place: () => Promise<{ cwd: string; title: string }>;
}

function titleOf(prompt: string): string {
  const line = prompt.trim().split("\n")[0] ?? "";
  return line.length > TITLE_LIMIT ? `${line.slice(0, TITLE_LIMIT)}…` : line;
}

function userMessage(
  uuid: UUID,
  text: string,
  images: Image[] = [],
): AgentUserMessage {
  const content: AgentUserContent =
    images.length === 0
      ? text
      : [
          ...images.map((image) => ({
            type: "image" as const,
            source: {
              type: "base64" as const,
              media_type: image.mediaType,
              data: image.data,
            },
          })),
          ...(text ? [{ type: "text" as const, text }] : []),
        ];
  return {
    type: "user",
    message: { role: "user", content },
    parent_tool_use_id: null,
    uuid,
  };
}

/**
 * 記録を読む。形が読めない記録は、別名に移して残し、空から始める。
 * 壊れた記録で tako が起動できなくなるのを避け、利用者が中身を確かめられるようにする。
 */
async function readStored(options: SessionManagerOptions): Promise<StoredFile> {
  try {
    return await readSessions(options.storeFile);
  } catch (error) {
    if (!(error instanceof BrokenSessionsError)) throw error;
    await rename(
      options.storeFile,
      `${options.storeFile}.broken-${Date.now()}`,
    );
    options.logError(error);
    return EMPTY_STORE;
  }
}

async function isDirectory(directory: string): Promise<boolean> {
  try {
    return (await stat(directory)).isDirectory();
  } catch {
    return false;
  }
}

function conversationKey({
  plugin,
  key,
}: Pick<StoredConversation, "plugin" | "key">): string {
  return JSON.stringify([plugin, key]);
}

function notFound(): CommandError {
  return new CommandError(RPC_ERROR.notFound, "Session not found");
}

/**
 * tako で開いたセッションを持ち、SDK の query を生かし続ける。
 * 画面を閉じてもセッションは続き、状態の変化はイベントで画面に送る。
 */
/** 過去のセッションの一覧に並べる数。 */
const PAST_LIMIT = 50;
/** 閉じたセッションのモデルを覚えておく数。 */
const CLOSED_MODELS_LIMIT = 1000;

export interface SessionActivity {
  /** プロセスを起動した回数。閉じて再開しても数え続ける。 */
  launches: number;
  /** いまのプロセスで許可を求めた回数。 */
  permissionsAsked: number;
  /** 画面が開いた。 */
  viewed: boolean;
}

/** 定期実行の回のセッション。 */
export interface ScheduledSessions {
  /** 定期実行の画面から開ける回のセッション。過去の一覧に並べない。 */
  listed: ReadonlySet<string>;
  /** 回のセッション。予定の記録から外れたものも含み、枝は含まない。 */
  runs: ReadonlySet<string>;
  /** 回のセッションとその枝の、使えるツール。開き直したときに絞る。 */
  tools: ReadonlyMap<string, string[] | null>;
}

export class SessionManager {
  readonly #options: SessionManagerOptions;
  readonly #sessions = new Map<string, Session>();
  /** 再開の途中のセッション。同時の再開で、プロセスを 2 つ起動しないようにする。 */
  readonly #resuming = new Map<string, Promise<string>>();
  /**
   * 閉じたセッションの最後のイベントの番号。閉じてから再開しても番号を戻さず、
   * 開いたままの画面が新しいイベントを古いものとして捨てないようにする。
   */
  readonly #closedSeq = new Map<string, number>();
  /** 閉じたセッションで選んでいたモデル。閉じた順。 */
  readonly #closedModels = new Map<string, string>();
  /** 枝の、元のセッションの識別子。閉じて開き直した枝にも、イベントで元を示す。 */
  readonly #forkSources = new Map<string, string>();
  /** 定期実行の回。予定を消したあとに開き直した回にも、イベントで印を付ける。 */
  readonly #scheduledRuns = new Set<string>();
  #starred = new Set<string>();
  /** プラグインと鍵ごとの会話。conversationKey で引く。 */
  readonly #conversations = new Map<string, StoredConversation>();
  /** チャットで始めた会話。閉じたものも残す。 */
  readonly #chats = new Map<string, StoredChat>();
  /** 会話ごとに、文を 1 つずつ流す。続けて届いた文で、会話を 2 つ始めない。 */
  readonly #conversing = new Map<string, Promise<unknown>>();
  /** claude の記録で見つからなかった ★。一覧を読むたびに探し直さない。付け直すと探し直す。 */
  readonly #starMisses = new Set<string>();
  /** ★ の付け外しを 1 つずつ流す。記録を確かめる間に届いた逆の操作を落とさない。 */
  #starring: Promise<void> = Promise.resolve();
  /** セッションの id ごとの、プロセスを起動した回数。閉じて再開しても数え続ける。 */
  readonly #launches = new Map<string, number>();
  readonly #closeListeners = new Set<
    (sessionId: string, snapshot: SessionSnapshot) => void
  >();
  #scheduled: () => ScheduledSessions = () => ({
    listed: new Set(),
    runs: new Set(),
    tools: new Map(),
  });
  readonly #forkListeners = new Set<
    (sourceId: string, forkId: string) => void
  >();
  readonly #stateListeners = new Set<(sessionId: string) => void>();
  #saving: Promise<void> = Promise.resolve();
  #models: { models: Model[]; readAt: number } | null = null;
  /** 同時に聞かれても、claude を 1 つだけ起動する。 */
  #askingModels: Promise<Model[] | null> | null = null;
  /** tako を止めるときに、モデルの一覧を聞く claude も止める。 */
  readonly #stopping = new AbortController();
  #following: NodeJS.Timeout | null = null;
  /** tako の停止で止めている。確認待ちを、次の起動のために記録に残す。 */
  #shuttingDown = false;

  private constructor(options: SessionManagerOptions) {
    this.#options = options;
  }

  /** 記録を読み込む。記録にあるセッションは、プロセスが動いていない状態で並ぶ。 */
  static async create(options: SessionManagerOptions): Promise<SessionManager> {
    const manager = new SessionManager(options);
    const stored = await readStored(options);
    for (const session of stored.sessions)
      manager.#sessions.set(session.id, manager.#create(session));
    manager.#starred = new Set(stored.starred);
    for (const conversation of stored.conversations)
      manager.#conversations.set(conversationKey(conversation), conversation);
    for (const { id, model } of stored.closedModels)
      manager.#closedModels.set(id, model);
    for (const chat of stored.chats) manager.#chats.set(chat.sessionId, chat);
    return manager;
  }

  /**
   * 前に書けなかった名前を claude の記録に書く。書いたあと sessions.json を保存するので、
   * 起動の競争に勝ったサーバーだけが呼ぶ。
   */
  syncPendingTitles(): void {
    for (const session of this.#sessions.values())
      if (session.titlePending && session.sent) void this.#syncTitle(session);
  }

  #create(stored: StoredSession): Session {
    if (stored.forkOf)
      this.#forkSources.set(stored.id, stored.forkOf.sessionId);
    return new Session(stored, (event) =>
      this.#options.onEvent?.(stored.id, event),
    );
  }

  #get(sessionId: string): Session {
    const session = this.#sessions.get(sessionId);
    if (!session) throw notFound();
    return session;
  }

  #save(): Promise<void> {
    const sessions = [...this.#sessions.values()].map((session) =>
      session.stored(),
    );
    const starred = [...this.#starred];
    const conversations = [...this.#conversations.values()];
    const closedModels = [...this.#closedModels]
      .slice(-CLOSED_MODELS_LIMIT)
      .map(([id, model]) => ({ id, model }));
    const chats = this.chats();
    this.#saving = this.#saving
      .catch(() => {})
      .then(() =>
        writeSessions(this.#options.storeFile, {
          sessions,
          starred,
          conversations,
          closedModels,
          chats,
        }),
      )
      .catch(this.#options.logError);
    return this.#saving;
  }

  /** 保存の書き込みが終わるまで待つ。 */
  flush(): Promise<void> {
    return this.#saving;
  }

  #emit(
    session: Session,
    entries: Entry[],
    { state = false, reset = false, history = false } = {},
  ): void {
    if (entries.length === 0 && !state && !reset) return;
    // 読み直した履歴は、いま起きたことではない
    if (!reset && !history) session.events.entries(entries);
    // 閉じてすぐ開き直すと、古いプロセスの残りの知らせが、新しいセッションと番号を取り合う
    if (session.closed && this.#sessions.has(session.id)) return;
    session.seq += 1;
    // 閉じたあとに届いた終わりの知らせも数え、再開したときの番号を下げない
    if (session.closed) this.#closedSeq.set(session.id, session.seq);
    this.#options.publish({
      type: "session",
      sessionId: session.id,
      seq: session.seq,
      entries,
      state: state ? session.state() : null,
      reset,
      earlier: reset ? session.earlier : null,
    });
    if (!state) return;
    this.#options.publish({ type: "sessions" });
    for (const listener of this.#stateListeners) {
      try {
        listener(session.id);
      } catch (error) {
        this.#options.logError(error);
      }
    }
  }

  async #executable(): Promise<string> {
    const executable = await this.#options.sdk.findExecutable();
    if (!executable)
      throw new CommandError(
        RPC_ERROR.conflict,
        "Claude Code (claude) was not found in PATH",
      );
    return executable;
  }

  #launch(
    session: Session,
    executable: string,
    mode: { sessionId: string } | { resume: string },
    event: "started" | "resumed",
  ): void {
    const inbox = new Inbox<AgentUserMessage>();
    session.inbox = inbox;
    this.#launches.set(session.id, (this.#launches.get(session.id) ?? 0) + 1);
    session.permissionsAsked = 0;
    session.closing = false;
    session.problem = null;
    session.status = "idle";
    // 動いている間の記録は tako のプロセスが書くので、止まってから確かめ直す
    session.historyMark = null;
    // 再開すると、前のプロセスで待っていた確認には答えられない
    for (const [id, pending] of session.permissions)
      if (pending.request.stale) session.permissions.delete(id);
    // 前のプロセスの確認待ちの間に取っておいた画面の操作は、起動し直した会話に送らない
    const dropped = this.#dropAppQueue(session, "the session started again");
    if (dropped.length > 0) this.#emit(session, dropped);
    // SDK はないパスを黙って飛ばすので、渡す前に確かめる
    const plugins = (this.#options.plugins?.() ?? []).filter((plugin) => {
      if (existsSync(plugin.path)) return true;
      this.#options.logError(
        new Error(`プラグインのディレクトリーがありません: ${plugin.path}`),
      );
      return false;
    });
    session.plugins = plugins;
    session.addedPlugins = [];
    session.launchErrors = [];
    session.addErrors = [];
    if (this.#scheduled().runs.has(session.id))
      this.#scheduledRuns.add(session.id);
    const scheduled = this.#scheduledRuns.has(session.id);
    const query = this.#options.sdk.query(this.#input(session, inbox), {
      cwd: session.cwd,
      permissionMode: session.permissionMode,
      model: session.model,
      settingSources: session.settingSources,
      tools: session.tools,
      plugins: plugins.map((plugin) => plugin.path),
      takoSessionId: session.id,
      scheduled,
      executable,
      ...mode,
      canUseTool: (ask) => this.#ask(session, ask),
      onToolStart: (toolUseId, toolName, input) =>
        this.#emit(
          session,
          session.transcript.toolStarted(toolUseId, toolName, input),
        ),
      point: (request) =>
        this.#options.point?.(session.id, request) ??
        Promise.resolve("Could not point: pointing is not available."),
    });
    session.query = query;
    session.events.start(event, {
      cwd: session.cwd,
      forkOf: this.#forkSources.get(session.id) ?? null,
      scheduled,
    });
    void this.#consume(session, query);
  }

  /**
   * claude が知らせたモードを、示すモードにする。tako が選べないモードも隠さずに示す。
   * @returns 示すモードが変わったか
   */
  #report(session: Session, reported: string): boolean {
    const parsed = permissionModeSchema.safeParse(reported);
    const mode = parsed.success ? parsed.data : session.permissionMode;
    const unsupported = parsed.success ? null : reported;
    if (
      mode === session.permissionMode &&
      unsupported === session.unsupportedMode
    )
      return false;
    session.permissionMode = mode;
    session.unsupportedMode = unsupported;
    return true;
  }

  async #consume(session: Session, query: AgentQuery): Promise<void> {
    let failure: unknown = null;
    try {
      for await (const message of query) {
        session.events.observe(message);
        const update = session.transcript.apply(message);
        // 画面を出せるのは tako のプラグインのツールだけ。ほかの MCP のサーバーの結果は残さない
        for (const entry of update.entries)
          if (
            entry.kind === "tool" &&
            entry.structuredContent &&
            pluginToolOf(entry.name)
          )
            this.#options.appResults?.record(
              session.id,
              entry.id,
              entry.structuredContent,
            );
        let state = update.tasks !== null;
        if (
          update.reportedMode !== null &&
          this.#report(session, update.reportedMode)
        )
          state = true;
        if (update.runtime) session.runtime = update.runtime;
        if (update.plugins && this.#checkPlugins(session, update.plugins))
          state = true;
        // ターンが終われば claude の記録があるので、書けていない名前を書く
        if (update.turnEnded && session.titlePending)
          void this.#syncTitle(session);
        if (update.turnEnded && session.status === "running") {
          session.status = "idle";
          state = true;
        }
        if (update.problem) {
          session.problem = update.problem;
          state = true;
        }
        this.#emit(session, update.entries, { state });
        if (update.turnEnded) session.events.turnEnded();
      }
    } catch (error) {
      failure = error;
    }
    // 再開で新しい query に入れ替わったあとに、前の query の終わりを反映しない
    if (session.query !== query || this.#shuttingDown) return;
    session.query = null;
    session.inbox = null;
    session.status = "stopped";
    session.transcript.clearTasks();
    const entries = session.transcript.closeStreaming();
    for (const [id, pending] of session.permissions) {
      pending.resolve({ behavior: "deny", message: "The session stopped." });
      session.permissions.delete(id);
    }
    entries.push(...this.#dropAppQueue(session, "the session stopped"));
    if (!session.closing && !session.problem) {
      const message =
        failure instanceof Error
          ? failure.message
          : "Claude Code exited unexpectedly.";
      session.problem = { kind: "crashed", message };
      entries.push(session.transcript.notice("error", message));
    }
    this.#emit(session, entries, { state: true });
    session.events.end();
    void this.#save();
    void this.#refreshHistory(session);
  }

  /**
   * 渡したプラグインを、init が知らせた読み込みの結果と照合する。
   * 読み込めなかったものはセッションを止めずにログへ出し、状態に持つ。
   * @returns 状態が変わったか
   */
  #checkPlugins(session: Session, result: InitPlugins): boolean {
    const errors = session.plugins.flatMap(({ path: directory, name }) => {
      // claude がパスを別の形で知らせても照合できるよう、名前でも探す
      const row = result.loaded.find(
        (plugin) => plugin.path === directory || plugin.name === name,
      );
      // 一部だけ読み込めなかったプラグインの誤りは path を持たず、plugin に名前@取得元が入る
      const found = result.errors.filter(
        (item) =>
          item.path === directory ||
          (row !== undefined &&
            (item.plugin === row.name ||
              item.plugin.startsWith(`${row.name}@`))),
      );
      if (row && found.length === 0) return [];
      if (found.length === 0)
        return [
          { path: directory, message: "Claude Code did not load the plugin." },
        ];
      return found.map((item) => ({ path: directory, message: item.message }));
    });
    if (JSON.stringify(errors) === JSON.stringify(session.launchErrors))
      return false;
    for (const error of errors)
      this.#options.logError(
        new Error(
          `プラグインを読み込めませんでした (${error.path}): ${error.message}`,
        ),
      );
    session.launchErrors = errors;
    return true;
  }

  /**
   * 動いているすべてのセッションにプラグインを足す。
   * SDK はプラグインを外せないので、同じ名前か同じ場所のものを持つセッションには足さない。
   * 足すと 2 つが並ぶ。そのセッションは閉じるか再開するまで前のものを使う。
   */
  addPlugin(plugin: SessionPlugin): void {
    const directory = plugin.path;
    for (const session of this.#sessions.values()) {
      const query = session.query;
      if (
        !query ||
        [...session.plugins, ...session.addedPlugins].some(
          (held) => held.name === plugin.name || held.path === directory,
        )
      )
        continue;
      session.addedPlugins = [...session.addedPlugins, plugin];
      const fail = (message: string) => {
        // 再開で入れ替わったプロセスの結果は使わない
        if (session.query !== query) return;
        this.#options.logError(
          new Error(
            `プラグインを読み込めませんでした (${directory}): ${message}`,
          ),
        );
        session.addErrors = [
          ...session.addErrors,
          { path: directory, message },
        ];
        this.#emit(session, [], { state: true });
      };
      query.addPlugins([directory]).then(
        (loaded) => {
          // 足した結果は読み込まれた一覧だけで、誤りの中身は届かない
          if (
            !loaded.some(
              (row) => row.path === directory || row.name === plugin.name,
            )
          )
            fail("Claude Code did not load the plugin.");
        },
        // managed settings で足すことを禁じた環境などでは、SDK が断る
        (error: unknown) =>
          fail(error instanceof Error ? error.message : String(error)),
      );
    }
  }

  #ask(
    session: Session,
    ask: Parameters<Parameters<AgentSdk["query"]>[1]["canUseTool"]>[0],
  ): Promise<PermissionDecision> {
    const request: PermissionRequest = {
      id: randomUUID(),
      toolName: ask.toolName,
      toolUseId: ask.toolUseId,
      input: ask.input,
      title: ask.title,
      description: ask.description,
      stale: false,
    };
    return new Promise<PermissionDecision>((resolve) => {
      const settle = (decision: PermissionDecision) => {
        // tako の停止で SDK が確認を取り消しても、次の起動のために記録に残す
        if (this.#shuttingDown) return;
        if (!session.permissions.delete(request.id)) return;
        if (ask.toolUseId && decision.behavior === "allow")
          session.events.permission(ask.toolUseId, "allowed");
        resolve(decision);
        this.#emit(session, [], { state: true });
        void this.#save();
        try {
          this.#flushAppQueue(session);
        } catch (error) {
          this.#options.logError(error);
        }
      };
      if (ask.signal.aborted) {
        resolve({ behavior: "deny", message: "Cancelled." });
        return;
      }
      session.permissions.set(request.id, { request, resolve: settle });
      session.permissionsAsked += 1;
      if (ask.toolUseId) session.events.permission(ask.toolUseId, "waiting");
      ask.signal.addEventListener(
        "abort",
        () => settle({ behavior: "deny", message: "Cancelled." }),
        { once: true },
      );
      this.#emit(session, [], { state: true });
      void this.#save();
    });
  }

  async start(params: {
    cwd: string;
    /** 省くと、何も送らずに始めて、利用者の発言を待つ。 */
    prompt?: string;
    images?: Image[];
    reference?: Reference;
    /** null は、設定の permissions.defaultMode に任せる。 */
    permissionMode: PermissionMode | null;
    /** 省くか null なら、Claude Code の設定に任せる。 */
    model?: string | null;
    settingSources: SettingSource[];
    tools?: string[] | null;
    /** 一覧に出す名前。省くと最初の文から作る。 */
    title?: string;
    /** 定期実行の回か。 */
    scheduled?: boolean;
  }): Promise<string> {
    const executable = await this.#executable();
    if (this.#shuttingDown) throw notFound();
    const session = this.#create({
      id: randomUUID(),
      cwd: params.cwd,
      title:
        params.title ??
        (params.prompt ? titleOf(params.prompt) : path.basename(params.cwd)),
      forkOf: null,
      permissionMode: params.permissionMode,
      model: params.model ?? null,
      settingSources: params.settingSources,
      tools: params.tools ?? null,
      permissions: [],
      sent: false,
      titlePending: false,
    });
    session.historyLoaded = true;
    if (params.scheduled) this.#scheduledRuns.add(session.id);
    this.#sessions.set(session.id, session);
    this.#launch(session, executable, { sessionId: session.id }, "started");
    if (params.prompt || params.images?.length)
      this.#sendTo(session, params.prompt ?? "", {
        images: params.images,
        reference: params.reference,
      });
    else this.#emit(session, [], { state: true });
    await this.#save();
    return session.id;
  }

  #loadHistory(session: Session): Promise<void> {
    if (session.historyLoaded) return Promise.resolve();
    const load = async () => {
      const modified = await this.#historyModified(session);
      const messages = await this.#options.sdk.getSessionMessages(
        session.id,
        session.cwd,
      );
      this.#applyHistory(session, modified, messages);
      session.historyLoaded = true;
    };
    session.historyLoading ??= load().finally(() => {
      session.historyLoading = null;
    });
    return session.historyLoading;
  }

  /** 読んでいる間に増えた分を取りこぼさないよう、記録を読む前に確かめる。 */
  async #historyModified(session: Session): Promise<number | null> {
    try {
      const info = await this.#options.sdk.findSession(session.id, session.cwd);
      return info?.lastModified ?? null;
    } catch (error) {
      this.#options.logError(error);
      return null;
    }
  }

  #applyHistory(
    session: Session,
    modified: number | null,
    messages: AgentHistoryMessage[],
  ): void {
    const compaction = firstCompaction(messages);
    const previous = session.historyMark?.ids ?? new Set<string>();
    if (compaction === null) session.earlier = null;
    // 知らない要約から始まる記録には、前に読んだ会話が入っていない。画面は session.earlier で読む
    if (compaction !== null && !session.transcript.get(compaction)) {
      session.earlier = compaction;
      session.transcript.startOver(messages, previous);
    } else session.transcript.reloadHistory(messages, previous);
    session.historyMark = { modified, ids: historyIds(messages) };
    const results = this.#options.appResults;
    if (results)
      session.transcript.restoreStructured(results.forSession(session.id));
  }

  /**
   * 止まっているセッションの記録が、ターミナルの claude などで増えていれば読み直し、画面に送る。
   * 失敗しても投げない。会話は、前に読んだところまで示し続ける。
   */
  #refreshHistory(session: Session): Promise<void> {
    if (!session.historyLoaded || !this.#dormant(session))
      return Promise.resolve();
    session.refreshing ??= this.#readGrowth(session)
      .catch(this.#options.logError)
      .finally(() => {
        session.refreshing = null;
      });
    return session.refreshing;
  }

  #dormant(session: Session): boolean {
    return !session.query && !session.closed && !this.#shuttingDown;
  }

  async #readGrowth(session: Session): Promise<void> {
    const info = await this.#options.sdk.findSession(session.id, session.cwd);
    const mark = session.historyMark;
    if (!info || !this.#dormant(session)) return;
    if (info.lastModified === mark?.modified) return;
    const messages = await this.#options.sdk.getSessionMessages(
      session.id,
      session.cwd,
    );
    // SDK は記録を読めないときも空を返すので、会話を消さずに次の機会に読み直す
    if (messages.length === 0 || !this.#dormant(session)) return;
    const ids = historyIds(messages);
    // 動かしていた間の会話は記録より詳しいので、知らない項目が記録にあるときだけ置き換える
    const changed = mark
      ? ids.size !== mark.ids.size || [...ids].some((id) => !mark.ids.has(id))
      : session.transcript.lacks(messages);
    if (!changed) {
      session.historyMark = { modified: info.lastModified, ids };
      return;
    }
    const before = session.transcript.entries();
    const { earlier } = session;
    this.#applyHistory(session, info.lastModified, messages);
    const after = session.transcript.entries();
    // 後ろに増えただけなら、増えた分だけを送る
    if (
      session.earlier === earlier &&
      before.every((entry, index) => entry.id === after[index]?.id)
    )
      this.#emit(
        session,
        after.filter(
          (entry, index) => !isDeepStrictEqual(entry, before[index]),
        ),
        { history: true },
      );
    else this.#emit(session, after, { reset: true });
  }

  /**
   * 止まっているセッションの記録を、決まった間隔で確かめ続ける。
   * @param watched 画面が開いているか。開いていない間は確かめず、開いたときに get が確かめる
   */
  follow(watched: () => boolean, intervalMs = FOLLOW_INTERVAL_MS): void {
    const check = async () => {
      const started = performance.now();
      if (watched())
        for (const session of [...this.#sessions.values()])
          await this.#refreshHistory(session);
      if (this.#shuttingDown) return;
      const rest = Math.min(
        (performance.now() - started) * FOLLOW_REST,
        FOLLOW_REST_LIMIT_MS,
      );
      this.#following = setTimeout(check, Math.max(intervalMs, rest));
      this.#following.unref();
    };
    void check();
  }

  /** 止まったセッションか、tako の外で始めたセッションを、続けられる状態にする。 */
  resume(sessionId: string): Promise<string> {
    const running = this.#resuming.get(sessionId);
    if (running) return running;
    const resuming = this.#resume(sessionId).finally(() =>
      this.#resuming.delete(sessionId),
    );
    this.#resuming.set(sessionId, resuming);
    return resuming;
  }

  async #resume(sessionId: string): Promise<string> {
    const session = this.#sessions.get(sessionId);
    if (session?.query) return sessionId;
    if (session) return this.#relaunch(session);
    const info = await this.#options.sdk.findSession(sessionId);
    if (!info?.cwd) throw notFound();
    return this.#relaunch(
      this.#closedSession(sessionId, info.cwd, info.summary),
    );
  }

  /** 保存された会話を続けるプロセスを起動する。起動できてから、開いたセッションに加える。 */
  async #relaunch(
    session: Session,
    event: "started" | "resumed" = "resumed",
  ): Promise<string> {
    const executable = await this.#executable();
    if (session.historyLoaded) {
      // 途中の確認は、増える前の記録を読んでいることがある
      await session.refreshing;
      await this.#refreshHistory(session);
    } else await this.#loadHistory(session);
    if (session.closed || this.#shuttingDown) throw notFound();
    session.seq = Math.max(session.seq, this.#closedSeq.get(session.id) ?? 0);
    this.#closedSeq.delete(session.id);
    this.#closedModels.delete(session.id);
    this.#sessions.set(session.id, session);
    this.#launch(
      session,
      executable,
      session.sent ? { resume: session.id } : { sessionId: session.id },
      event,
    );
    this.#emit(session, session.transcript.entries(), {
      state: true,
      reset: true,
    });
    await this.#save();
    return session.id;
  }

  /** 定期実行が、終わった回のセッションを閉じてよいか見分けるための数。 */
  activity(sessionId: string): SessionActivity {
    const session = this.#get(sessionId);
    return {
      launches: this.#launches.get(sessionId) ?? 0,
      permissionsAsked: session.permissionsAsked,
      viewed: session.viewed,
    };
  }

  /** 定期実行の回のセッションを、過去の一覧から外し、開き直したときのツールを決める。 */
  setScheduledSessions(scheduled: () => ScheduledSessions): void {
    this.#scheduled = scheduled;
  }

  /** 定期実行の回か。知らないセッションは null。 */
  isScheduled(sessionId: string): boolean | null {
    return this.#sessions.has(sessionId)
      ? this.#scheduledRuns.has(sessionId)
      : null;
  }

  /** 枝を作ったことを知らせる。 */
  onFork(listener: (sourceId: string, forkId: string) => void) {
    this.#forkListeners.add(listener);
  }

  /** 状態が変わったことを知らせる。 */
  onStateChange(listener: (sessionId: string) => void) {
    this.#stateListeners.add(listener);
  }

  /** 閉じる直前の様子を知らせる。 */
  onClose(listener: (sessionId: string, snapshot: SessionSnapshot) => void) {
    this.#closeListeners.add(listener);
  }

  #snapshot(session: Session): SessionSnapshot {
    return {
      summary: session.summary(),
      state: session.state(),
      workspace: null,
      entries: session.transcript.entries(),
      earlier: session.earlier,
      seq: session.seq,
    };
  }

  /** 要約より前の会話を、1 つ前の要約まで読む。 */
  async earlier(
    sessionId: string,
    before: string,
  ): Promise<{ entries: Entry[]; earlier: string | null }> {
    const session = this.#get(sessionId);
    const messages = await this.#options.sdk.getEarlierMessages(
      session.id,
      session.cwd,
      before,
    );
    if (!messages)
      throw new CommandError(
        RPC_ERROR.notFound,
        "The earlier conversation was not found",
      );
    const transcript = new Transcript();
    transcript.loadHistory(messages);
    const results = this.#options.appResults;
    if (results) transcript.restoreStructured(results.forSession(session.id));
    return {
      entries: transcript.entries(),
      earlier: firstCompaction(messages),
    };
  }

  /** @param options.view false なら、画面が開いたものとして数えない */
  async get(
    sessionId: string,
    { view = true }: { view?: boolean } = {},
  ): Promise<SessionSnapshot> {
    const session = this.#get(sessionId);
    if (view) session.viewed = true;
    if (session.historyLoaded) await this.#refreshHistory(session);
    else await this.#loadHistory(session);
    return this.#snapshot(session);
  }

  #sendTo(
    session: Session,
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
  ): void {
    if (!session.inbox)
      throw new CommandError(RPC_ERROR.conflict, "The session is stopped");
    // 終わった `!` の結果を、このメッセージの先頭に付けて送る。動いているものは次に回す
    const finished = session.transcript
      .entries()
      .filter(
        (entry): entry is ShellEntry =>
          entry.kind === "shell" && !entry.sent && entry.status !== "running",
      );
    const uuid = randomUUID();
    const sent = finished.map((entry) =>
      session.transcript.markShellSent(entry, uuid),
    );
    const entry = session.transcript.addUser(uuid, text, {
      images,
      app,
      reference,
    });
    session.inbox.push(
      userMessage(
        uuid,
        formatShellResults(finished) +
          (reference ? `${formatTakoReference(reference)}\n\n` : "") +
          (app ? formatAppMessage(app, text) : text),
        images,
      ),
    );
    const chat = this.#chats.get(session.id);
    if (chat) chat.usedAt = Date.now();
    if (!session.sent || chat) {
      session.sent = true;
      void this.#save();
    }
    this.#emit(session, sent);
    session.status = "running";
    session.events.turnStarted();
    this.#emit(session, [entry], { state: true });
  }

  /**
   * 確認待ちの間に送った文は、出ている確認をすべて断る理由として渡す。
   * claude は確認の答えを待って止まっていて、ふつうの発言は答えるまで届かないため。
   * @returns reference を渡したか。確認を断る理由には付けない
   */
  send(
    sessionId: string,
    text: string,
    images: Image[] = [],
    reference: Reference | null = null,
  ): boolean {
    const session = this.#get(sessionId);
    const waiting = [...session.permissions.values()].filter(
      ({ request }) => !request.stale,
    );
    if (waiting.length === 0 || !text.trim()) {
      this.#sendTo(session, text, { images, reference });
      return reference !== null;
    }
    if (!session.inbox)
      throw new CommandError(RPC_ERROR.conflict, "The session is stopped");
    this.#emit(session, [session.transcript.addUser(randomUUID(), text)]);
    for (const { request } of waiting)
      this.respond(session.id, request.id, {
        behavior: "deny",
        message: text,
      });
    if (images.length > 0) this.#sendTo(session, "", { images });
    return false;
  }

  /**
   * プラグインの画面の操作を、利用者の発言として送る。
   * 確認待ちの間は、確認を断らないよう、答えが出そろうまで取っておく。
   */
  sendFromApp(sessionId: string, app: AppSource, text: string): void {
    if (!isAppSource(app))
      throw new CommandError(
        RPC_ERROR.invalidParams,
        "Invalid plugin or tool name",
      );
    const session = this.#get(sessionId);
    if (!session.inbox)
      throw new CommandError(RPC_ERROR.conflict, "The session is stopped");
    if (this.#waiting(session)) {
      session.appQueue.push({ app, text });
      return;
    }
    this.#sendTo(session, text, { app });
  }

  /**
   * プラグインが鍵ごとに持つ会話へ、画面の操作を利用者の発言として送る。
   * 会話がなければ始め、止まっているか閉じていれば続きから開く。
   * 記録か、会話を始めたディレクトリーがなくなっていれば始め直す。
   * @returns 送ったセッションの識別子
   */
  sendToConversation(
    params: ConversationTarget & { text: string },
  ): Promise<string> {
    const id = conversationKey(params);
    const sending = (this.#conversing.get(id) ?? Promise.resolve())
      .catch(() => {})
      .then(async () => {
        const sessionId =
          (await this.#reopenConversation(id, params.source)) ??
          (await this.#startConversation(id, params));
        this.sendFromApp(
          sessionId,
          { plugin: params.plugin, tool: null },
          params.text,
        );
        return sessionId;
      })
      .finally(() => {
        if (this.#conversing.get(id) === sending) this.#conversing.delete(id);
      });
    this.#conversing.set(id, sending);
    return sending;
  }

  /** @returns 続けられる会話がなければ null。続けられるのに開けなければ投げる */
  async #reopenConversation(
    id: string,
    source: string,
  ): Promise<string | null> {
    const known = this.#conversations.get(id);
    if (known?.source !== source) return null;
    const { sessionId } = known;
    const session = this.#sessions.get(sessionId);
    if (session?.query) return sessionId;
    let cwd = session?.cwd;
    // claude の起動の失敗は、文を受け取ったあとに届く。続けられないことは、起動の前に確かめる
    if (!session || session.sent) {
      const info = await this.#options.sdk.findSession(sessionId, cwd);
      // 最初のターンの途中で落ちた会話と、一時的に読めない会話は、記録が残っていても findSession で見つからない
      if (!info && !(await this.#options.sdk.hasRecord(sessionId))) return null;
      cwd ??= info?.cwd ?? undefined;
    }
    if (cwd && !(await isDirectory(cwd))) return null;
    return this.resume(sessionId);
  }

  /** プラグインの会話の対応を、入っているプラグインにそろえる。セッションは残す。 */
  async syncConversations(
    plugins: readonly { name: string; source: string }[],
    {
      keepMissing,
      dropped = [],
    }: {
      /** 一覧にないプラグインの対応を残す。 */
      keepMissing: boolean;
      /** 外したプラグイン。keepMissing でも対応を消す。 */
      dropped?: readonly string[];
    },
  ): Promise<void> {
    const sources = new Map(plugins.map(({ name, source }) => [name, source]));
    let changed = false;
    for (const [id, { plugin, source }] of this.#conversations) {
      const found = sources.get(plugin);
      const keep =
        !dropped.includes(plugin) &&
        (found === undefined ? keepMissing : found === source);
      if (keep) continue;
      this.#conversations.delete(id);
      changed = true;
    }
    if (changed) await this.#save();
  }

  async #startConversation(
    id: string,
    { plugin, source, key, installed, place }: ConversationTarget,
  ): Promise<string> {
    const { cwd, title } = await place();
    const sessionId = await this.start({
      cwd,
      title,
      permissionMode: null,
      settingSources: DEFAULT_SETTING_SOURCES,
    });
    // 始めている間に外したプラグインの対応を、syncConversations が消したあとに残さない
    if (installed())
      this.#conversations.set(id, { plugin, source, key, sessionId });
    // claude の記録の名前にもする。最初の文から作られる名前は、プラグインが組み立てた文になる
    await this.rename(sessionId, title);
    return sessionId;
  }

  #waiting(session: Session): boolean {
    return [...session.permissions.values()].some(
      ({ request }) => !request.stale,
    );
  }

  /** 取っておいた画面の操作を捨て、送らなかったことを会話に出す。 */
  #dropAppQueue(session: Session, reason: string): Entry[] {
    const dropped = session.appQueue.splice(0);
    return dropped.map(({ app, text }) =>
      session.transcript.notice(
        "info",
        `Not sent because ${reason}: "${text}" from the view of ${[app.plugin, app.tool].filter(Boolean).join(" · ")}.`,
      ),
    );
  }

  /** 確認に答え終えたら、取っておいた画面の操作を送る。 */
  #flushAppQueue(session: Session): void {
    if (this.#waiting(session) || !session.inbox || session.interrupting > 0)
      return;
    const queued = session.appQueue.splice(0);
    for (const { app, text } of queued) this.#sendTo(session, text, { app });
  }

  #live(sessionId: string): { session: Session; query: AgentQuery } {
    const session = this.#get(sessionId);
    if (!session.query)
      throw new CommandError(RPC_ERROR.conflict, "The session is stopped");
    return { session, query: session.query };
  }

  async interrupt(sessionId: string): Promise<void> {
    const { session, query } = this.#live(sessionId);
    // 中断で確認が断られても、取っておいた画面の操作を、止めたあとの会話に送らない。
    // 中断を待つ間に届いた操作も取っておかれるので、終わってからもう一度捨てる
    session.interrupting += 1;
    try {
      await query.interrupt();
    } finally {
      session.interrupting -= 1;
    }
    this.#emit(session, [
      ...this.#dropAppQueue(session, "you interrupted Claude"),
      session.transcript.notice("info", "Interrupted."),
    ]);
  }

  /**
   * tako の名前はすぐ変える。claude は最初の発言を書き終えるまで記録を作らないので、
   * 書けなかった名前はターンが終わったときに書き直す。
   */
  async rename(sessionId: string, title: string): Promise<void> {
    const session = this.#get(sessionId);
    session.title = title;
    session.titlePending = true;
    this.#emit(session, [], { state: true });
    if (session.sent) await this.#syncTitle(session);
    await this.#save();
  }

  /** 失敗しても投げない。書けなかった名前は titlePending に残り、次の機会に書き直す。 */
  #syncTitle(session: Session): Promise<void> {
    const write = session.titleWrites.then(async () => {
      if (!session.titlePending) return;
      const title = session.title;
      try {
        await this.#options.sdk.renameSession(session.id, session.cwd, title);
      } catch (error) {
        this.#options.logError(error);
        return;
      }
      // 書いている間に名前が変わったら、後ろに並んだ書き込みが書く
      if (session.title === title) session.titlePending = false;
      if (!session.closed) await this.#save();
    });
    session.titleWrites = write;
    return write;
  }

  async status(sessionId: string): Promise<SessionStatus> {
    const session = this.#get(sessionId);
    // 止まりかけの claude は答えないか失敗する。そのときもモデルと版は返す
    const account = session.query
      ? await settleWithin(
          session.query.accountInfo(),
          null,
          this.#options.queryTimeoutMs,
        )
      : null;
    return {
      model: session.runtime.model,
      claudeCodeVersion: session.runtime.version,
      account,
    };
  }

  async commands(sessionId: string): Promise<SlashCommand[]> {
    const session = this.#get(sessionId);
    return session.query
      ? settleWithin(
          session.query.supportedCommands(),
          [],
          this.#options.queryTimeoutMs,
        )
      : [];
  }

  async setPermissionMode(
    sessionId: string,
    mode: PermissionMode,
  ): Promise<PermissionMode> {
    const { session, query } = this.#live(sessionId);
    session.permissionMode = (await query.setPermissionMode(mode)) ?? mode;
    session.unsupportedMode = null;
    this.#emit(session, [], { state: true });
    await this.#save();
    return session.permissionMode;
  }

  async setModel(sessionId: string, model: string | null): Promise<void> {
    const target = this.#get(sessionId);
    const change = (target.changingModel ?? Promise.resolve()).then(
      async () => {
        const { session, query } = this.#live(sessionId);
        await query.setModel(model);
        session.model = model;
        this.#emit(session, [], { state: true });
        await this.#save();
      },
    );
    const settled = change
      .catch(() => {})
      .then(() => {
        if (target.changingModel === settled) target.changingModel = null;
      });
    target.changingModel = settled;
    await change;
  }

  /** 途中のモデルの変更を待つ。claude が答えないときは、待ち続けない。 */
  async #modelSettled(session: Session): Promise<void> {
    if (session.changingModel)
      await settleWithin(
        session.changingModel,
        undefined,
        this.#options.queryTimeoutMs,
      );
  }

  /** 発言を claude に渡す。モデルを変えた直後の発言は、変え終えてから渡す。 */
  async *#input(
    session: Session,
    inbox: Inbox<AgentUserMessage>,
  ): AsyncGenerator<AgentUserMessage> {
    for await (const message of inbox) {
      await this.#modelSettled(session);
      yield message;
    }
  }

  /** 選べるモデル。読めなければ前に読めた一覧か null を返し、次に呼ばれたときに読み直す。 */
  async models(): Promise<Model[] | null> {
    const known = this.#models;
    if (known && Date.now() - known.readAt < MODELS_FRESH_MS)
      return known.models;
    const executable = await this.#options.sdk.findExecutable();
    if (!executable) return [];
    this.#askingModels ??= this.#options.sdk
      .listModels(
        executable,
        AbortSignal.any([
          this.#stopping.signal,
          AbortSignal.timeout(
            this.#options.modelsTimeoutMs ?? MODELS_TIMEOUT_MS,
          ),
        ]),
      )
      .then((models) => {
        this.#models = { models, readAt: Date.now() };
        return models;
      })
      .catch(() => this.#models?.models ?? null)
      .finally(() => {
        this.#askingModels = null;
      });
    return this.#askingModels;
  }

  respond(
    sessionId: string,
    requestId: string,
    decision: PermissionDecision,
  ): void {
    const session = this.#get(sessionId);
    const pending = session.permissions.get(requestId);
    if (!pending) throw notFound();
    if (pending.request.stale)
      throw new CommandError(
        RPC_ERROR.conflict,
        "The request ended when tako stopped. Resume the session.",
      );
    if (decision.behavior === "deny" && pending.request.toolUseId)
      this.#emit(
        session,
        session.transcript.markDenied(pending.request.toolUseId),
      );
    pending.resolve(decision);
  }

  async fork(sessionId: string, messageId: string): Promise<string> {
    const source = this.#get(sessionId);
    await this.#modelSettled(source);
    const forkId = await this.#options.sdk.forkSession(
      source.id,
      source.cwd,
      messageId,
      source.title,
    );
    // 枝は元のツールの呼び出しを同じ識別子で持つので、画面の結果も枝の識別子で残す。
    // 元が枝でも、その枝を作ったときに写しているので、根までたどれる
    this.#options.appResults?.copy(source.id, forkId);
    const history = await this.#options.sdk.getSessionMessages(
      forkId,
      source.cwd,
    );
    // 枝の起点の返答を、元のセッションでの識別子にそろえる
    const root =
      source.forkOf && source.forkOf.localMessageId === messageId
        ? source.forkOf
        : null;
    const session = this.#create({
      id: forkId,
      cwd: source.cwd,
      title: source.title,
      forkOf: {
        sessionId: root?.sessionId ?? source.id,
        messageId: root?.messageId ?? messageId,
        localMessageId: history.at(-1)?.uuid ?? null,
      },
      permissionMode: source.permissionMode,
      model: source.model,
      settingSources: source.settingSources,
      tools: source.tools,
      permissions: [],
      sent: true,
      titlePending: false,
    });
    const chat = this.#chats.get(source.id);
    if (chat)
      this.#chats.set(forkId, {
        ...chat,
        sessionId: forkId,
        usedAt: Date.now(),
      });
    for (const listener of this.#forkListeners) {
      try {
        listener(source.id, forkId);
      } catch (error) {
        this.#options.logError(error);
      }
    }
    return this.#relaunch(session, "started");
  }

  branches(sessionId: string): { messageId: string; sessionIds: string[] }[] {
    const session = this.#get(sessionId);
    const all = [...this.#sessions.values()];
    // 閉じたセッションは組に入れない
    const group = (origin: string, messageId: string) => [
      ...(this.#sessions.has(origin) ? [origin] : []),
      ...all
        .filter(
          (item) =>
            item.forkOf?.sessionId === origin &&
            item.forkOf.messageId === messageId,
        )
        .map((item) => item.id),
    ];
    const points: { messageId: string; sessionIds: string[] }[] = [];
    if (session.forkOf?.localMessageId)
      points.push({
        messageId: session.forkOf.localMessageId,
        sessionIds: group(session.forkOf.sessionId, session.forkOf.messageId),
      });
    const own = new Set(
      all
        .filter((item) => item.forkOf?.sessionId === session.id)
        .map((item) => item.forkOf?.messageId ?? ""),
    );
    for (const messageId of own)
      points.push({ messageId, sessionIds: group(session.id, messageId) });
    return points.filter((point) => point.sessionIds.length > 1);
  }

  async close(sessionId: string): Promise<void> {
    const session = this.#get(sessionId);
    if (session.changingModel) await this.#modelSettled(session);
    // 閉じると書き直す機会がないので、書けていない名前をここで書く
    if (session.titlePending && session.sent) await this.#syncTitle(session);
    const snapshot = this.#snapshot(session);
    for (const listener of this.#closeListeners) {
      try {
        listener(sessionId, snapshot);
      } catch (error) {
        this.#options.logError(error);
      }
    }
    const chat = this.#chats.get(sessionId);
    if (chat) chat.title = session.title;
    session.closing = true;
    session.closed = true;
    session.events.end();
    this.#closedSeq.set(session.id, session.seq);
    if (session.model) this.#closedModels.set(session.id, session.model);
    for (const run of session.shellGroups) if (!run.gone) run.stop();
    session.shells.clear();
    session.inbox?.end();
    session.query?.close();
    this.#sessions.delete(sessionId);
    this.#options.publish({ type: "sessions" });
    await this.#save();
  }

  /** `!` のコマンドを、セッションの cwd で動かす。止まったセッションでも動かせる。 */
  async runShell(sessionId: string, command: string): Promise<string> {
    const session = this.#get(sessionId);
    // 履歴をあとから読むと項目を捨てるので、先に読んでおく
    if (!session.historyLoaded) await this.#loadHistory(session);
    if (session.closed) throw notFound();
    const id = randomUUID();
    let entry: ShellEntry = {
      kind: "shell",
      id,
      command,
      stdout: "",
      stderr: "",
      status: "running",
      exitCode: null,
      sent: false,
    };
    // 止める操作が項目を書き換えるので、いつも記録にある最新の項目から作る
    const current = (): ShellEntry => {
      const found = session.transcript.get(id);
      return found?.kind === "shell" ? found : entry;
    };
    const update = (next: Partial<ShellEntry>) => {
      // 閉じたあとのイベントは、再開したときの番号を狂わせる
      if (session.closed) return;
      entry = { ...current(), ...next };
      this.#emit(session, [session.transcript.put(entry)]);
    };
    update({});
    const run = (this.#options.runShell ?? runShell)(command, session.cwd, {
      onOutput: (stream, text) => {
        const before = current()[stream];
        const after = appendOutput(before, text);
        // 上限を超えたあとの出力では項目が変わらないので、送らない
        if (after !== before) update({ [stream]: after });
      },
      onExit: (exitCode) => {
        session.shells.delete(id);
        const stopped = session.stopRequested.delete(id);
        if (current().status === "running")
          update({ status: stopped ? "stopped" : "exited", exitCode });
      },
    });
    session.shellGroups = [
      ...session.shellGroups.filter((group) => !group.gone),
      run,
    ];
    if (current().status === "running") session.shells.set(id, run);
    return id;
  }

  stopShell(sessionId: string, runId: string): void {
    const session = this.#get(sessionId);
    const run = session.shells.get(runId);
    if (!run) throw notFound();
    // 終わるまでは running のままにする。次のメッセージに途中の出力を付けず、
    // 画面の停止のボタンも残して、もう一度押すとすぐに止められるようにする
    session.stopRequested.add(runId);
    run.stop();
  }

  /** セッションを、チャットで始めた会話の一覧に載せる。 */
  async addChat(sessionId: string, repository: string | null): Promise<void> {
    const { cwd, title } = this.#get(sessionId);
    this.#chats.set(sessionId, {
      sessionId,
      cwd,
      title,
      repository,
      usedAt: Date.now(),
    });
    this.#options.publish({ type: "sessions" });
    await this.#save();
  }

  /** チャットで始めた会話。開いているものは、いまの名前で返す。 */
  chats(): StoredChat[] {
    return [...this.#chats.values()].map((chat) => ({
      ...chat,
      title: this.#sessions.get(chat.sessionId)?.title ?? chat.title,
    }));
  }

  /** 開いているセッションの概要。開いていなければ null。 */
  summaryOf(sessionId: string): SessionSummary | null {
    return this.#sessions.get(sessionId)?.summary() ?? null;
  }

  /** 利用者の確認なしに続きから動かしてよいか。落ちた会話と、答えられなくなった確認の残る会話は動かさない。 */
  canContinue(sessionId: string): boolean {
    const session = this.#get(sessionId);
    return !session.problem && session.permissions.size === 0;
  }

  /** 閉じたセッションを、claude を起動せずに、止まったものとして開く。 */
  async reveal(sessionId: string): Promise<void> {
    if (this.#sessions.has(sessionId)) return;
    const chat = this.#chats.get(sessionId);
    const info = await this.#options.sdk.findSession(sessionId, chat?.cwd);
    const cwd = info?.cwd ?? chat?.cwd;
    if (!cwd) throw notFound();
    if (this.#sessions.has(sessionId)) return;
    const session = this.#closedSession(
      sessionId,
      cwd,
      chat?.title ?? info?.summary ?? path.basename(cwd),
    );
    session.seq = this.#closedSeq.get(sessionId) ?? 0;
    this.#closedSeq.delete(sessionId);
    this.#sessions.set(sessionId, session);
    this.#options.publish({ type: "sessions" });
    await this.#save();
  }

  /** tako で開いていない、記録のあるセッション。 */
  #closedSession(id: string, cwd: string, title: string): Session {
    return this.#create({
      id,
      cwd,
      title,
      forkOf: null,
      permissionMode: null,
      model: this.#closedModels.get(id) ?? null,
      settingSources: DEFAULT_SETTING_SOURCES,
      // 定期実行の回とその枝は、開き直しても回のツールに絞ったまま続ける
      tools: this.#scheduled().tools.get(id) ?? null,
      permissions: [],
      sent: true,
      titlePending: false,
    });
  }

  /** 開いているセッションか。 */
  isOpen(sessionId: string): boolean {
    return this.#sessions.has(sessionId);
  }

  /** セッションの cwd。ターミナルを開くのに使う。 */
  cwdOf(sessionId: string): string {
    return this.#get(sessionId).cwd;
  }

  async stopTask(sessionId: string, taskId: string): Promise<void> {
    await this.#live(sessionId).query.stopTask(taskId);
  }

  async list(): Promise<{
    open: SessionSummary[];
    past: PastSession[];
    branches: Record<string, string | null>;
    starred: string[];
  }> {
    const open = [...this.#sessions.values()].map((session) =>
      session.summary(),
    );
    let past: PastSession[] = [];
    // 定期実行の回は、★ を付けても過去のセッションの一覧に並べない
    const { listed } = this.#scheduled();
    try {
      past = (await this.#options.sdk.listSessions(PAST_LIMIT + listed.size))
        .filter(
          (info) =>
            !this.#sessions.has(info.sessionId) && !listed.has(info.sessionId),
        )
        .slice(0, PAST_LIMIT)
        .map((info) => ({
          id: info.sessionId,
          cwd: info.cwd,
          title: info.summary,
          lastModified: info.lastModified,
        }));
    } catch (error) {
      this.#options.logError(error);
    }
    // 古くて一覧の上限から外れた ★ も、外せるように一覧に出す。
    // 見つからない ★ は、記録を一時的に読めないだけのこともあるので消さずに残し、
    // 画面は見つからないものとして外せるように出す
    const shown = new Set([
      ...open.map((session) => session.id),
      ...past.map((session) => session.id),
      ...listed,
    ]);
    const missing = [...this.#starred].filter(
      (id) => !shown.has(id) && !this.#starMisses.has(id),
    );
    const found = await Promise.all(
      missing.map(async (id) => {
        try {
          const info = await this.#options.sdk.findSession(id);
          if (!info) this.#starMisses.add(id);
          return info;
        } catch (error) {
          this.#starMisses.add(id);
          this.#options.logError(error);
          return null;
        }
      }),
    );
    for (const info of found)
      if (info)
        past.push({
          id: info.sessionId,
          cwd: info.cwd,
          title: info.summary,
          lastModified: info.lastModified,
        });
    const cwds = new Set([
      ...open.map((session) => session.cwd),
      ...past.flatMap((session) => (session.cwd ? [session.cwd] : [])),
    ]);
    const branches = Object.fromEntries(
      await Promise.all(
        [...cwds].map(async (cwd) => [cwd, await readBranch(cwd)] as const),
      ),
    );
    return { open, past, branches, starred: [...this.#starred] };
  }

  /** セッションの作業ディレクトリー。わからなければ null。 */
  async place(sessionId: string): Promise<string | null> {
    const session = this.#sessions.get(sessionId);
    if (session) return session.cwd;
    return (await this.#options.sdk.findSession(sessionId))?.cwd ?? null;
  }

  /**
   * ★ を付け外しする。開いていないセッションにも付けられるので、付けるときは claude の記録で
   * あるかを確かめる。外すのは、記録が消えたセッションでもできる。
   */
  star(sessionId: string, starred: boolean): Promise<void> {
    const change = this.#starring.then(async () => {
      if (starred === this.#starred.has(sessionId)) return;
      if (
        starred &&
        !this.#sessions.has(sessionId) &&
        !(await this.#options.sdk.findSession(sessionId))
      )
        throw notFound();
      this.#starMisses.delete(sessionId);
      if (starred) this.#starred.add(sessionId);
      else this.#starred.delete(sessionId);
      this.#options.publish({ type: "sessions" });
      await this.#save();
    });
    this.#starring = change.catch(() => {});
    return change;
  }

  /** すべてのプロセスを止める。記録は残すので、次の起動で止まったセッションとして並ぶ。 */
  async shutdown(): Promise<void> {
    this.#shuttingDown = true;
    this.#stopping.abort();
    if (this.#following) clearTimeout(this.#following);
    for (const session of this.#sessions.values()) {
      // tako が終わると SIGKILL を待つ時計も止まるので、2 回呼んですぐに止める
      for (const run of session.shellGroups) {
        if (run.gone) continue;
        run.stop();
        run.stop();
      }
      session.closing = true;
      // 取っておいた画面の操作は記録に残らないので、開いている画面に送らなかったことを知らせる
      const dropped = this.#dropAppQueue(session, "tako stopped");
      if (dropped.length > 0) this.#emit(session, dropped);
      session.events.end();
      session.inbox?.end();
      session.query?.close();
    }
    // 開いたセッションがなければ、記録のファイルを作らない
    if (this.#sessions.size > 0 || this.#chats.size > 0) await this.#save();
    else await this.#saving;
  }
}

async function settleWithin<T>(
  promise: Promise<T>,
  fallback: T,
  ms = 5000,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms);
  });
  try {
    return await Promise.race([promise.catch(() => fallback), timeout]);
  } finally {
    clearTimeout(timer);
  }
}
