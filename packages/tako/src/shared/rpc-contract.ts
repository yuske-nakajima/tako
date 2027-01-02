import {
  isTakoReferenceAttributes,
  TAKO_REFERENCE_LIMIT,
} from "@yuske-nakajima/tako-plugin-kit";
import { z } from "zod";
import {
  answersSchema,
  externalItemSchema,
  externalQuestionsSchema,
  externalToolSchema,
  questionStateSchema,
} from "./external.js";
import { PLUGIN_NAME, TOOL_NAME } from "./plugin-tool.js";
import { displayViewSchema } from "./show-view.js";

/** CLI とサーバーの通信の版。互換性のない変更で上げる。 */
export const PROTOCOL_VERSION = 1;

/**
 * 許可のモード。bypassPermissions は SDK に allowDangerouslySkipPermissions を求めるので、tako では選べない。
 */
/** モデルの名前。claude の引数に渡るので、フラグに見える値を受け取らない。 */
export const modelNameSchema = z
  .string()
  .max(200)
  .regex(/^[A-Za-z0-9][\w.:/@[\]-]*$/);

/** 選べるモデル。claude が知らせたものを並べる。 */
export const modelSchema = z.object({
  /** session.start と session.setModel に渡す名前。 */
  value: modelNameSchema,
  displayName: z.string(),
  description: z.string(),
});
export type Model = z.infer<typeof modelSchema>;

export const permissionModeSchema = z.enum([
  "default",
  "acceptEdits",
  "plan",
  "dontAsk",
  "auto",
]);
export type PermissionMode = z.infer<typeof permissionModeSchema>;

/** 画像として受け付ける形式。 */
export const imageMediaTypeSchema = z.enum([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);

/** 1 枚の画像を base64 にした文字数の上限。Messages API は base64 で 5 MB を超える画像を受け付けない。 */
const IMAGE_BASE64_LIMIT = 5 * 1024 * 1024;
/** 1 枚の画像のファイルの上限のバイト数。base64 にすると IMAGE_BASE64_LIMIT に収まる。 */
export const IMAGE_BYTES_LIMIT = (IMAGE_BASE64_LIMIT / 4) * 3;
/** 1 回の発言に添えられる画像の数。 */
export const IMAGES_PER_MESSAGE_LIMIT = 5;

/** HTTP で受け付ける JSON-RPC の本文の上限のバイト数。上限まで画像を添えた発言が収まる。 */
export const RPC_BODY_LIMIT =
  IMAGE_BASE64_LIMIT * IMAGES_PER_MESSAGE_LIMIT + 1024 * 1024;

/** base64 の画像。data は data: URL ではなく、base64 の本体だけ。 */
export const imageSchema = z.object({
  mediaType: imageMediaTypeSchema,
  data: z.string().min(1).max(IMAGE_BASE64_LIMIT),
});
export type Image = z.infer<typeof imageSchema>;

export const settingSourceSchema = z.enum(["user", "project", "local"]);
export type SettingSource = z.infer<typeof settingSourceSchema>;

/** 利用者がプラグインの画面で選び、発言に添えた内容。 */
export const referenceSchema = z.object({
  plugin: z.string().regex(PLUGIN_NAME),
  attributes: z
    .record(z.string(), z.string())
    .refine((value) => isTakoReferenceAttributes(value)),
  text: z.string().max(TAKO_REFERENCE_LIMIT.text),
});
export type Reference = z.infer<typeof referenceSchema>;

/** 会話の 1 項目。サーバーが SDK のメッセージから組み立て、画面はこの形だけを描く。 */
export const entrySchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("user"),
    id: z.string(),
    text: z.string(),
    images: z.array(imageSchema),
    /** プラグインの画面の操作から送った文。どの画面かを示す。ペインの画面では tool が null。 */
    app: z
      .object({ plugin: z.string(), tool: z.string().nullable() })
      .nullable()
      .default(null),
    /** 発言に添えた、プラグインの画面で選んだ内容。 */
    reference: referenceSchema.nullable().default(null),
  }),
  z.object({
    kind: z.literal("assistant"),
    id: z.string(),
    /** Markdown。モデルの出力なので、画面は HTML として解釈しない。 */
    text: z.string(),
    /** 書いている途中の文。 */
    streaming: z.boolean(),
    /** 枝分かれの起点に使う、SDK のメッセージの識別子。書き終わるまでは null。 */
    messageId: z.string().nullable(),
  }),
  z.object({
    kind: z.literal("tool"),
    id: z.string(),
    name: z.string(),
    input: z.unknown(),
    status: z.enum(["running", "success", "error", "denied"]),
    output: z.string().nullable(),
    /** 結果に含まれた画像。Read で画像を読んだときなど。 */
    images: z.array(imageSchema),
    /** MCP のツールが返した structuredContent。MCP Apps の画面に渡す。 */
    structuredContent: z
      .record(z.string(), z.unknown())
      .nullable()
      .default(null),
  }),
  z.object({
    kind: z.literal("notice"),
    id: z.string(),
    level: z.enum(["info", "error"]),
    text: z.string(),
  }),
  /** ここまでの会話が要約された。text は Claude に渡された要約。 */
  z.object({
    kind: z.literal("compaction"),
    id: z.string(),
    text: z.string(),
    /** 要約された時刻。記録に時刻がなければ null。 */
    at: z.string().nullable(),
  }),
  /** 利用者が `!` で打ったコマンド。結果は、利用者の次のメッセージの先頭に付けて送る。 */
  z.object({
    kind: z.literal("shell"),
    id: z.string(),
    command: z.string(),
    stdout: z.string(),
    stderr: z.string(),
    status: z.enum(["running", "exited", "stopped"]),
    exitCode: z.int().nullable(),
    /** 結果を Claude に送った。 */
    sent: z.boolean(),
  }),
]);
export type Entry = z.infer<typeof entrySchema>;

export const permissionRequestSchema = z.object({
  id: z.string(),
  toolName: z.string(),
  toolUseId: z.string().nullable(),
  input: z.record(z.string(), z.unknown()),
  title: z.string().nullable(),
  description: z.string().nullable(),
  /**
   * tako の再起動で、答えを待っていたプロセスが終わった確認。
   * 答えても届かないので、再開してから Claude にやり直させる。
   */
  stale: z.boolean(),
});
export type PermissionRequest = z.infer<typeof permissionRequestSchema>;

export const backgroundTaskSchema = z.object({
  id: z.string(),
  type: z.string(),
  description: z.string(),
  /** 最後に届いた進み具合。 */
  progress: z.string().nullable(),
});
export type BackgroundTask = z.infer<typeof backgroundTaskSchema>;

/** セッションが止まった理由。 */
export const sessionProblemSchema = z.object({
  kind: z.enum(["missing-claude", "unauthenticated", "crashed"]),
  message: z.string(),
});
export type SessionProblem = z.infer<typeof sessionProblemSchema>;

export const sessionStateSchema = z.object({
  /**
   * stopped は、Claude のプロセスが動いていない状態。履歴は読め、再開すると続けられる。
   */
  status: z.enum(["idle", "running", "stopped"]),
  problem: sessionProblemSchema.nullable(),
  /**
   * いまの許可のモード。null は、モードを選ばずに始め、claude がまだモードを知らせていない。
   * claude は設定の permissions.defaultMode で始める。
   */
  permissionMode: permissionModeSchema.nullable(),
  /**
   * claude が知らせた、tako が選べないモード。設定の permissions.defaultMode が
   * bypassPermissions のときなど。画面は選べない値として示す。
   */
  unsupportedMode: z.string().nullable(),
  /** 利用者が選んだモデル。null は、Claude Code の設定に任せている。 */
  model: modelNameSchema.nullable(),
  permissions: z.array(permissionRequestSchema),
  tasks: z.array(backgroundTaskSchema),
  /** tako が渡したプラグインのうち、claude が読み込めなかったものと理由。 */
  pluginErrors: z.array(z.object({ path: z.string(), message: z.string() })),
});
export type SessionState = z.infer<typeof sessionStateSchema>;

/** 枝分かれの元。同じ元を持つセッションどうしが、同じ返答からの枝になる。 */
export const forkOriginSchema = z.object({
  sessionId: z.string(),
  /** 元のセッションでの、枝分かれした返答の識別子。 */
  messageId: z.string(),
  /** 枝のセッションでの同じ返答の識別子。枝を作るとき、SDK が識別子を振り直す。 */
  localMessageId: z.string().nullable(),
});
export type ForkOrigin = z.infer<typeof forkOriginSchema>;

export const sessionSummarySchema = z.object({
  id: z.string(),
  cwd: z.string(),
  title: z.string(),
  status: sessionStateSchema.shape.status,
  waiting: z.boolean(),
  forkOf: forkOriginSchema.nullable(),
});
export type SessionSummary = z.infer<typeof sessionSummarySchema>;

/** tako で開いていない、ターミナルなどで始めたセッション。 */
export const pastSessionSchema = z.object({
  id: z.string(),
  cwd: z.string().nullable(),
  title: z.string(),
  lastModified: z.number(),
});
export type PastSession = z.infer<typeof pastSessionSchema>;

/** セッションの cwd の概要。会話の先頭に出す。 */
export const workspaceSchema = z.object({
  /** cwd を読めた。false のときは、ほかの項目がすべて null。 */
  readable: z.boolean(),
  /** git のリポジトリの中なら、いまのブランチ。 */
  branch: z.string().nullable(),
  /** cwd の README.md の最初の見出し。 */
  readmeTitle: z.string().nullable(),
  /** cwd の直下にある項目の数。 */
  entryCount: z.int().nullable(),
});
export type Workspace = z.infer<typeof workspaceSchema>;

/** entries より前にある会話を session.earlier で読むときの before。前の会話がなければ null。 */
const earlierSchema = z.string().nullable().default(null);

export const sessionSnapshotSchema = z.object({
  summary: sessionSummarySchema,
  state: sessionStateSchema,
  /** session.get でだけ読む。閉じる直前の様子などでは null。 */
  workspace: workspaceSchema.nullable(),
  entries: z.array(entrySchema),
  earlier: earlierSchema,
  /** この状態までに送ったイベントの番号。画面は、これより大きい番号のイベントだけを重ねる。 */
  seq: z.int(),
});
export type SessionSnapshot = z.infer<typeof sessionSnapshotSchema>;

/** チャットで始めた会話。 */
export const chatSchema = z.object({
  id: z.string(),
  title: z.string(),
  cwd: z.string(),
  /** 会話をまとめるリポジトリか、git の外のディレクトリーの絶対パス。決めずに始めた会話は null。 */
  repository: z.string().nullable(),
  status: sessionStateSchema.shape.status,
  /** 許可の確認か質問の答えを待っている。 */
  waiting: z.boolean(),
  /** 最後に発言を送った時刻。エポックからのミリ秒。 */
  usedAt: z.number(),
});
export type Chat = z.infer<typeof chatSchema>;

/** 時刻。24 時間制の `HH:MM` で、tako を動かしている機械の時刻で数える。 */
const timeOfDaySchema = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);

/** 定期実行の頻度。 */
export const frequencySchema = z.discriminatedUnion("kind", [
  /** 前の回の時刻から、決まった分ごと。 */
  z.object({
    kind: z.literal("interval"),
    minutes: z
      .int()
      .min(5)
      .max(7 * 24 * 60),
  }),
  z.object({ kind: z.literal("daily"), time: timeOfDaySchema }),
  /** day は 0 が日曜日。 */
  z.object({
    kind: z.literal("weekly"),
    day: z.int().min(0).max(6),
    time: timeOfDaySchema,
  }),
]);
export type Frequency = z.infer<typeof frequencySchema>;

/** 定期実行の 1 回。 */
export const scheduleRunSchema = z.object({
  id: z.string(),
  /** ISO 8601。 */
  startedAt: z.string(),
  /**
   * running は動いている。waiting は許可の確認を待っている。
   * skipped は、前の回が終わっていないか、予定のプラグインを読み込めないので動かさなかった。
   */
  status: z.enum(["running", "waiting", "done", "failed", "skipped"]),
  /** 動かしたセッション。飛ばした回は null。 */
  sessionId: z.string().nullable(),
  /** 終わったときの最後の返答。 */
  result: z.string().nullable(),
  /** 失敗や飛ばした理由。 */
  reason: z.string().nullable(),
});
export type ScheduleRun = z.infer<typeof scheduleRunSchema>;

export const scheduleFields = {
  name: z.string().trim().min(1).max(80),
  prompt: z.string().trim().min(1),
  cwd: z.string().min(1),
  /** 使える組み込みのツール。null は Claude Code の既定のまま。 */
  tools: z.array(z.string().min(1)).nullable(),
  frequency: frequencySchema,
  enabled: z.boolean(),
  /** 回の許可のモード。null と省略は、設定の permissions.defaultMode に任せる。 */
  permissionMode: permissionModeSchema.nullable().optional(),
};

export const scheduleSchema = z.object({
  id: z.string(),
  ...scheduleFields,
  /** プラグインの予定で、利用者がまだ場所を選んでいなければ null。選ぶまで動かせない。 */
  cwd: scheduleFields.cwd.nullable(),
  /** プラグインの宣言から登録したもの。 */
  plugin: z.string().nullable(),
  /** 登録したプラグインの取得元。同じ名前の別のプラグインに、予定を引き継がないために持つ。 */
  pluginSource: z.string().nullable().default(null),
  /** 次に動かす時刻。止めている間は null。 */
  nextRunAt: z.string().nullable(),
  /** 新しい順。 */
  runs: z.array(scheduleRunSchema),
});
export type Schedule = z.infer<typeof scheduleSchema>;

const sessionIdParams = z.strictObject({ sessionId: z.string().min(1) });
const ok = z.object({ ok: z.literal(true) });

/** 入力欄の候補に出すスラッシュコマンド。name は先頭の / を含まない。 */
export const slashCommandSchema = z.object({
  name: z.string(),
  description: z.string(),
  argumentHint: z.string(),
});
export type SlashCommand = z.infer<typeof slashCommandSchema>;

/** セッションの claude の状態。claude が知らせていない項目は null。 */
export const sessionStatusSchema = z.object({
  model: z.string().nullable(),
  claudeCodeVersion: z.string().nullable(),
  /** ログインしているアカウント。止まっているセッションでは null。 */
  account: z
    .object({
      email: z.string().nullable(),
      organization: z.string().nullable(),
      subscriptionType: z.string().nullable(),
      apiProvider: z.string().nullable(),
    })
    .nullable(),
});
export type SessionStatus = z.infer<typeof sessionStatusSchema>;

/** プラグインのサーバーに渡す、セッションのイベントの種類。tako-plugin-kit の PLUGIN_EVENT_KINDS と同じ。 */
export const pluginEventKindSchema = z.enum([
  "session",
  "turn",
  "tool",
  "tool-input",
  "message",
]);

const toolEventFields = {
  kind: z.literal("tool"),
  toolUseId: z.string(),
  name: z.string(),
};

/** セッションのイベントの中身。tako-plugin-kit の PluginEventBody と同じ。 */
export const pluginEventBodySchema = z.union([
  z.object({
    kind: z.literal("session"),
    event: z.enum(["started", "resumed", "ended"]),
    cwd: z.string(),
    forkOf: z.string().nullable(),
    scheduled: z.boolean(),
  }),
  z.object({ kind: z.literal("turn"), event: z.enum(["started", "ended"]) }),
  z.object({
    kind: z.literal("turn"),
    event: z.literal("section"),
    section: z.enum(["thinking", "text"]),
    startedAt: z.number(),
    endedAt: z.number(),
  }),
  z.object({
    ...toolEventFields,
    event: z.enum(["started", "waiting", "allowed"]),
  }),
  z.object({
    ...toolEventFields,
    event: z.literal("ended"),
    result: z.enum(["success", "error", "denied"]),
  }),
  z.object({
    kind: z.literal("tool-input"),
    toolUseId: z.string(),
    input: z.unknown(),
  }),
  z.object({
    kind: z.literal("message"),
    role: z.enum(["user", "assistant"]),
    text: z.string(),
    images: z.int(),
  }),
]);
export type PluginEventBody = z.infer<typeof pluginEventBodySchema>;

/** プラグインのサーバーに渡すイベント。tako-plugin-kit の PluginEvent と同じ。 */
export const pluginEventSchema = z.intersection(
  pluginEventBodySchema,
  z.object({
    takoInstanceId: z.string(),
    takoUrl: z.string(),
    sessionId: z.string(),
    seq: z.int(),
    at: z.number(),
  }),
);
export type PluginEvent = z.infer<typeof pluginEventSchema>;

/** 指し示しの見せ方。tako-plugin-kit の POINTING_STYLES と同じ。 */
export const pointingStyleSchema = z.enum(["pulse", "trace", "zoom"]);
export type PointingStyleName = z.infer<typeof pointingStyleSchema>;

/**
 * 指し示しの結果。shown は対象を示せた。not-found はプラグインの画面に対象がない。
 * unavailable はペインを出せないか、画面が答えなかった。
 */
export const pointResultSchema = z.enum(["shown", "not-found", "unavailable"]);
export type PointResult = z.infer<typeof pointResultSchema>;

/** 画面の答え。not-open は、その画面がセッションを開いていない。 */
export const pointAnswerSchema = z.enum([
  "shown",
  "not-found",
  "unavailable",
  "not-open",
]);
export type PointAnswerResult = z.infer<typeof pointAnswerSchema>;

/** 宣言の renderers の 1 つ。command を書いていないものは null。 */
export const pluginRendererSchema = z.object({
  tool: z.string(),
  command: z.string().nullable(),
  path: z.string(),
});
export type PluginRenderer = z.infer<typeof pluginRendererSchema>;

/** 宣言の schedules の 1 つ。 */
export const pluginScheduleSchema = z.object({
  name: z.string(),
  prompt: z.string(),
  tools: z.array(z.string()),
});

/** 追加の前に利用者へ示す、プラグインが行うこと。 */
export const pluginDisclosureSchema = z.object({
  name: z.string(),
  /** 取得元。link では手元の絶対パス。 */
  path: z.string(),
  /** 起動するコマンドと引数。サーバーを持たないプラグインは null。 */
  command: z.array(z.string()).nullable(),
  /** claude と tako が使う MCP のサーバーのコマンドか URL。環境変数は `NAME=value` として前に置く。 */
  mcp: z.array(z.array(z.string())).default([]),
  /** claude が自動で動かす、hooks、LSP のサーバー、監視。先頭は、何として動くか。 */
  automatic: z.array(z.array(z.string())).default([]),
  access: z.enum(["read", "write"]),
  events: z.array(pluginEventKindSchema),
  /** 出力を描くツールとコマンド。当てはまった出力は、プラグインの画面に渡る。返さない版のサーバーには空とみなす。 */
  renderers: z.array(pluginRendererSchema).default([]),
  /** 止めた状態で登録する定期実行。返さない版のサーバーには空とみなす。 */
  schedules: z.array(pluginScheduleSchema).default([]),
});
export type PluginDisclosure = z.infer<typeof pluginDisclosureSchema>;

/** 有効にしてあり、入れたあとも有効のまま、示した指示とツールで動く予定の名前。 */
const enabledSchedulesSchema = z.array(z.string()).default([]);

/** git から取得したプラグインの取得元と版。 */
export const pluginGitSourceSchema = z.object({
  kind: z.literal("git"),
  url: z.string(),
  /** 決めて入れたタグ、ブランチ、コミット。決めていなければ null。 */
  ref: z.string().nullable(),
  /** コミットに付いた版のタグ。なければ null。 */
  version: z.string().nullable(),
  commit: z.string(),
});
export type PluginGitSource = z.infer<typeof pluginGitSourceSchema>;

export const pluginSourceSchema = z.discriminatedUnion("kind", [
  /** 手元のディレクトリー。 */
  z.object({ kind: z.literal("link") }),
  pluginGitSourceSchema,
]);
export type PluginSource = z.infer<typeof pluginSourceSchema>;

/** 取得を終え、入れるのを待っているプラグイン。 */
export const stagedPluginSchema = z.object({
  stageId: z.string(),
  source: pluginGitSourceSchema,
  /** path は確認を待つ間の置き場所。 */
  disclosure: pluginDisclosureSchema,
  /** 入れるときに動かす、インストールとビルドのコマンド。 */
  install: z.array(z.array(z.string())),
  /** 入れると置き換わる、同じ名前のプラグイン。 */
  replaces: z
    .object({ source: pluginSourceSchema, path: z.string() })
    .nullable(),
  /** 入れる前に利用者の確認が要る。更新で、確認した内容から広がらないときだけ false。 */
  confirm: z.boolean(),
  enabledSchedules: enabledSchedulesSchema,
});
export type StagedPlugin = z.infer<typeof stagedPluginSchema>;

export const pluginSummarySchema = pluginDisclosureSchema.extend({
  /** 取得元。返さない版のサーバーには link とみなす。 */
  source: pluginSourceSchema.default({ kind: "link" }),
  /**
   * サーバーの様子。none はサーバーを持たない。failed は続けて落ちたので止めた。
   * external は tako が起動していない、動いていたサーバーを使っている。
   */
  server: z.enum(["none", "starting", "running", "external", "failed"]),
  /** 読み込めない、または止めた理由。 */
  problem: z.string().nullable(),
  /** 宣言の views。path はサーバーの中のパス。返さない版のサーバーには空とみなす。 */
  views: z.array(z.object({ path: z.string(), title: z.string() })).default([]),
  /** 画面を読める、動いているサーバーのオリジン。動いていなければ null。返さない版のサーバーには null とみなす。 */
  origin: z.string().nullable().default(null),
});
export type PluginSummary = z.infer<typeof pluginSummarySchema>;

/** プラグインのツールの、MCP Apps の宣言。 */
export const appToolSchema = z.object({
  /** 画面の `ui://`。画面を持たないツールは null。 */
  resourceUri: z.string().nullable(),
  /** 画面から呼べる。 */
  app: z.boolean(),
  /** 画面から呼ぶ前に、利用者の確認が要る。書き込みを持つプラグインの、読むだけと宣言していないツール。 */
  confirm: z.boolean(),
});
export type AppTool = z.infer<typeof appToolSchema>;

/** MCP のツールの結果。中身はプラグインが決めるので、形だけを確かめる。 */
export const callToolResultSchema = z.looseObject({
  content: z.array(z.record(z.string(), z.unknown())).default([]),
  structuredContent: z.record(z.string(), z.unknown()).optional(),
  isError: z.boolean().optional(),
});
export type CallToolResult = z.infer<typeof callToolResultSchema>;

/** 操作の名前、引数、結果。Web UI、CLI、サーバーが共有する唯一の定義。 */
export const rpcMethods = {
  "server.health": {
    params: z.strictObject({}),
    result: z.object({
      name: z.literal("tako"),
      version: z.string(),
      instanceId: z.string(),
      protocolVersion: z.int(),
    }),
  },
  "server.shutdown": {
    params: z.strictObject({ instanceId: z.string() }),
    result: ok,
  },
  "agent.status": {
    params: z.strictObject({}),
    result: z.object({
      /** 見つけた claude の実行ファイル。見つからないときは null。 */
      executable: z.string().nullable(),
      /** ターミナルを開ける。PTY の依存を読み込めない環境では false。 */
      terminal: z.boolean(),
    }),
  },
  /** 選べるモデル。設定に任せる選択は含まない。claude がないときは空、聞いても読めないときは null。 */
  "agent.models": {
    params: z.strictObject({}),
    result: z.object({ models: z.array(modelSchema).nullable() }),
  },
  "session.list": {
    params: z.strictObject({}),
    result: z.object({
      open: z.array(sessionSummarySchema),
      past: z.array(pastSessionSchema),
      /** 一覧に出る cwd ごとの git のブランチ。リポジトリの外とブランチのない HEAD は null。 */
      branches: z.record(z.string(), z.string().nullable()),
      /** ★ を付けたセッションの id。claude の記録で見つからず、open にも past にもないものも含む。 */
      starred: z.array(z.string()),
    }),
  },
  /** セッションの作業ディレクトリー。開いていないものは claude の記録から引き、わからなければ null。 */
  "session.place": {
    params: sessionIdParams,
    result: z.object({ cwd: z.string().nullable() }),
  },
  "session.star": {
    params: z.strictObject({
      sessionId: z.string().min(1),
      starred: z.boolean(),
    }),
    result: ok,
  },
  "session.start": {
    params: z.strictObject({
      cwd: z.string().min(1),
      /** 最初の発言。省くと、何も送らずに始めて、利用者の発言を待つ。 */
      prompt: z.string().trim().min(1).optional(),
      /** 省くと、設定の permissions.defaultMode に任せる。 */
      permissionMode: permissionModeSchema.optional(),
      /** 省くと、Claude Code の設定に任せる。 */
      model: modelNameSchema.optional(),
      settingSources: z.array(settingSourceSchema).optional(),
    }),
    result: z.object({ sessionId: z.string() }),
  },
  "session.resume": {
    params: sessionIdParams,
    result: z.object({ sessionId: z.string() }),
  },
  "session.get": {
    params: sessionIdParams,
    result: sessionSnapshotSchema,
  },
  /**
   * 要約より前の会話を、1 つ前の要約まで読む。before は、読みたい会話のすぐ後ろにある要約の識別子。
   * 記録にその要約がなければ notFound。
   */
  "session.earlier": {
    params: z.strictObject({
      sessionId: z.string().min(1),
      before: z.string().min(1),
    }),
    result: z.object({ entries: z.array(entrySchema), earlier: earlierSchema }),
  },
  /**
   * 確認待ちの間に送ると、出ている確認をすべて断り、text をそれぞれの理由として渡す。
   * 添えた画像は、断ったあとに別の発言として送る。
   */
  "session.send": {
    params: z
      .strictObject({
        sessionId: z.string().min(1),
        text: z.string(),
        images: z.array(imageSchema).max(IMAGES_PER_MESSAGE_LIMIT).optional(),
        /** 確認待ちの間は、text が確認を断る理由になるので渡さない。 */
        reference: referenceSchema.optional(),
      })
      .refine(
        ({ text, images }) => text.trim() !== "" || (images?.length ?? 0) > 0,
      ),
    result: ok.extend({
      /** reference を Claude に渡した。返さない版のサーバーには false とみなす。 */
      referenced: z.boolean().default(false),
    }),
  },
  /** チャットで始めた会話。最後に使った順。 */
  "chat.list": {
    params: z.strictObject({}),
    result: z.object({ chats: z.array(chatSchema) }),
  },
  /** 新しい会話を始めて、最初の発言を送る。cwd が null なら、リポジトリを決めずに始める。 */
  "chat.start": {
    params: z
      .strictObject({
        cwd: z.string().min(1).nullable(),
        text: z.string(),
        images: z.array(imageSchema).max(IMAGES_PER_MESSAGE_LIMIT).optional(),
        reference: referenceSchema.optional(),
        /** 省くと、設定に従う。 */
        permissionMode: permissionModeSchema.optional(),
        model: modelNameSchema.optional(),
      })
      .refine(
        ({ text, images }) => text.trim() !== "" || (images?.length ?? 0) > 0,
      ),
    result: z.object({ sessionId: z.string() }),
  },
  /**
   * 会話を読めるようにし、続けられれば続きから動かす。チャットで始めていないセッションも開ける。
   * ディレクトリーがないときと claude を起動できないときは、止まったまま開く。
   */
  "chat.open": {
    params: sessionIdParams,
    result: ok,
  },
  /** ディレクトリーがまとまるリポジトリ。ないディレクトリーは null。 */
  "chat.repository": {
    params: z.strictObject({ cwd: z.string().min(1) }),
    result: z.object({ repository: z.string().nullable() }),
  },
  /**
   * プラグインの画面の操作を、利用者の発言として送る。
   * 確認待ちの間は確認を断らず、答えが出そろってから送る。
   */
  "session.appMessage": {
    params: z.strictObject({
      sessionId: z.string().min(1),
      plugin: z.string().regex(PLUGIN_NAME),
      /** 会話の中の画面を出したツール。ペインの画面では null。 */
      tool: z.string().regex(TOOL_NAME).nullable(),
      text: z.string().trim().min(1),
    }),
    result: ok,
  },
  /**
   * プラグインのペインの操作を、プラグインが key ごとに持つ会話へ、利用者の発言として送る。
   * 会話がなければ cwd で始め、止まっているか閉じていれば続きから開く。
   * cwd と title は、会話を始めるときだけ使い、そのときに検証する。
   */
  "session.converse": {
    params: z.strictObject({
      plugin: z.string().regex(PLUGIN_NAME),
      key: z.string().min(1).max(4096),
      cwd: z.string(),
      title: z.string(),
      text: z.string().trim().min(1),
    }),
    result: z.object({ sessionId: z.string() }),
  },
  "session.interrupt": {
    params: sessionIdParams,
    result: ok,
  },
  "session.setPermissionMode": {
    params: z.strictObject({
      sessionId: z.string().min(1),
      mode: permissionModeSchema,
    }),
    result: z.object({ mode: permissionModeSchema }),
  },
  /** 次の返答から使うモデルを変える。null は、Claude Code の設定に任せる。 */
  "session.setModel": {
    params: z.strictObject({
      sessionId: z.string().min(1),
      model: modelNameSchema.nullable(),
    }),
    result: ok,
  },
  "session.fork": {
    params: z.strictObject({
      sessionId: z.string().min(1),
      messageId: z.string().min(1),
    }),
    result: z.object({ sessionId: z.string() }),
  },
  "session.branches": {
    params: sessionIdParams,
    result: z.object({
      /**
       * 枝分かれした返答ごとの、同じ返答から分かれたセッション。元のセッションが先頭。
       * messageId は、指定したセッションでの返答の識別子。
       */
      points: z.array(
        z.object({ messageId: z.string(), sessionIds: z.array(z.string()) }),
      ),
    }),
  },
  "session.close": {
    params: sessionIdParams,
    result: ok,
  },
  /** 名前を変える。claude に発言を送ったセッションは、claude の記録の名前も変える。 */
  "session.rename": {
    params: z.strictObject({
      sessionId: z.string().min(1),
      title: z.string().trim().min(1).max(200),
    }),
    result: ok,
  },
  "session.status": {
    params: sessionIdParams,
    result: sessionStatusSchema,
  },
  /** 止まっているセッションでは空。 */
  "session.commands": {
    params: sessionIdParams,
    result: z.object({ commands: z.array(slashCommandSchema) }),
  },
  "session.stopTask": {
    params: z.strictObject({
      sessionId: z.string().min(1),
      taskId: z.string().min(1),
    }),
    result: ok,
  },
  "shell.run": {
    params: z.strictObject({
      sessionId: z.string().min(1),
      command: z.string().min(1),
      token: z.string(),
    }),
    result: z.object({ runId: z.string() }),
  },
  "shell.stop": {
    params: z.strictObject({
      sessionId: z.string().min(1),
      runId: z.string().min(1),
      token: z.string(),
    }),
    result: ok,
  },
  "terminal.open": {
    params: z.strictObject({
      sessionId: z.string().min(1),
      /** 開いた画面の /ws の接続。切れたら、ターミナルも閉じる。 */
      connectionId: z.string().min(1),
      cols: z.int().min(1).max(1000),
      rows: z.int().min(1).max(1000),
      token: z.string(),
    }),
    result: z.object({ terminalId: z.string() }),
  },
  "terminal.write": {
    params: z.strictObject({
      terminalId: z.string().min(1),
      data: z.string(),
      token: z.string(),
    }),
    result: ok,
  },
  "terminal.resize": {
    params: z.strictObject({
      terminalId: z.string().min(1),
      cols: z.int().min(1).max(1000),
      rows: z.int().min(1).max(1000),
      token: z.string(),
    }),
    result: ok,
  },
  "terminal.close": {
    params: z.strictObject({
      terminalId: z.string().min(1),
      token: z.string(),
    }),
    result: ok,
  },
  "schedule.list": {
    params: z.strictObject({}),
    result: z.object({ schedules: z.array(scheduleSchema) }),
  },
  "schedule.create": {
    params: z.strictObject(scheduleFields),
    result: z.object({ scheduleId: z.string() }),
  },
  /** プラグインの予定では、名前、指示、ツールを変えられず conflict。 */
  "schedule.update": {
    params: z.strictObject({
      scheduleId: z.string().min(1),
      ...z.object(scheduleFields).partial().shape,
    }),
    result: ok,
  },
  /** 入っているプラグインの予定は、プラグインを外すと消えるので conflict。 */
  "schedule.delete": {
    params: z.strictObject({ scheduleId: z.string().min(1) }),
    result: ok,
  },
  /** 予定の時刻を待たずに 1 回動かす。前の回が終わっていないか、予定のプラグインを読み込めなければ conflict。 */
  "schedule.run": {
    params: z.strictObject({ scheduleId: z.string().min(1) }),
    result: z.object({ runId: z.string() }),
  },
  "plugin.list": {
    params: z.strictObject({}),
    result: z.object({ plugins: z.array(pluginSummarySchema) }),
  },
  /** 追加する前に、プラグインが行うことを読む。宣言が誤っていれば invalidParams。 */
  "plugin.inspect": {
    params: z.strictObject({ path: z.string().min(1) }),
    result: pluginDisclosureSchema.extend({
      enabledSchedules: enabledSchedulesSchema,
    }),
  },
  /**
   * 手元のディレクトリーのプラグインを追加する。同じ名前は置き換える。
   * approved は利用者が確認した内容で、宣言と違えば conflict。
   */
  "plugin.link": {
    params: z.strictObject({
      path: z.string().min(1),
      approved: z.strictObject({
        name: z.string(),
        command: z.array(z.string()).nullable(),
        mcp: z.array(z.array(z.string())).default([]),
        automatic: z.array(z.array(z.string())).default([]),
        access: z.enum(["read", "write"]),
        events: z.array(pluginEventKindSchema),
        renderers: z.array(pluginRendererSchema).default([]),
        schedules: z.array(pluginScheduleSchema).default([]),
      }),
    }),
    result: z.object({ name: z.string() }),
  },
  /**
   * 一覧の名前か git の URL（`#` のあとにタグ、ブランチ、コミット）から取得し、入れるのを待たせる。
   * プラグインのコマンドは動かさない。
   */
  "plugin.fetch": {
    params: z.strictObject({ source: z.string().min(1).max(2000) }),
    result: stagedPluginSchema,
  },
  /** git から入れたプラグインの新しい版を取得する。いまの版が新しければ null。 */
  "plugin.fetchUpdate": {
    params: z.strictObject({ name: z.string().min(1) }),
    result: z.object({ staged: stagedPluginSchema.nullable() }),
  },
  /**
   * 取得したものをインストールとビルドして入れる。confirm が true なのに confirmed がなければ conflict。
   * 置き換えたプラグインのサーバーが動かなければ、前のものに戻して conflict。
   */
  "plugin.install": {
    params: z.strictObject({
      stageId: z.string().min(1),
      confirmed: z.boolean(),
    }),
    result: z.object({ name: z.string() }),
  },
  /** 取得したものを入れずに捨てる。 */
  "plugin.discard": {
    params: z.strictObject({ stageId: z.string().min(1) }),
    result: ok,
  },
  /** MCP Apps の画面を描く、別のオリジンの枠のページの URL。 */
  "plugin.sandbox": {
    params: z.strictObject({}),
    result: z.object({ url: z.string() }),
  },
  /** ツールの MCP Apps の宣言。tako のプラグインのツールでなければ null。 */
  "plugin.appTool": {
    params: z.strictObject({
      plugin: z.string().min(1),
      tool: z.string().min(1),
    }),
    result: z.object({ tool: appToolSchema.nullable() }),
  },
  /** 画面の HTML と、リソースが宣言した CSP と権限。 */
  "plugin.readAppResource": {
    params: z.strictObject({
      plugin: z.string().min(1),
      uri: z.string().startsWith("ui://"),
    }),
    result: z.object({
      html: z.string(),
      csp: z.unknown(),
      permissions: z.unknown(),
    }),
  },
  /**
   * 画面からツールを呼ぶ。画面から呼べないツールは invalidParams。
   * 確認が要るツールは、利用者が画面で認めた confirmed がなければ conflict。
   */
  "plugin.callAppTool": {
    params: z.strictObject({
      plugin: z.string().min(1),
      tool: z.string().min(1),
      arguments: z.record(z.string(), z.unknown()),
      confirmed: z.boolean(),
    }),
    result: z.object({ result: callToolResultSchema }),
  },
  /**
   * サーバーのイベント point に、画面がそれぞれ 1 度だけ答える。connectionId は答える画面の接続の識別子。
   * 届いていない依頼、答えの済んだ依頼、依頼を送っていない接続からの答えは捨てる。
   * reason は unavailable と not-found の理由で、Claude に返す。
   */
  "plugin.pointed": {
    params: z.strictObject({
      requestId: z.string().min(1),
      connectionId: z.string().min(1),
      result: pointAnswerSchema,
      reason: z.string().max(500).nullable(),
    }),
    result: ok,
  },
  /**
   * プラグインのサーバーが、番号の飛んだイベントを読み直す。after より後のものを番号の順に返す。
   * token は起動情報のトークンで、そのプラグインに渡したイベントだけを返す。違えば unauthorized。
   * missed は、求めた範囲にもう残していないイベントがある。takoInstanceId がいまの起動と違えば、空の一覧と true を返す。
   */
  "plugin.events": {
    params: z.strictObject({
      token: z.string().min(1),
      takoInstanceId: z.string().min(1),
      sessionId: z.string().min(1),
      after: z.int().min(0),
    }),
    result: z.object({
      events: z.array(pluginEventSchema),
      missed: z.boolean(),
    }),
  },
  /** サーバーを止めて外す。データは消さず、その場所を返す。 */
  "plugin.remove": {
    params: z.strictObject({ name: z.string().min(1) }),
    result: z.object({
      dataDirectory: z.string(),
      /** データが残っている。返さない版のサーバーには false とみなす。 */
      hasData: z.boolean().default(false),
    }),
  },
  /** 外したプラグインのデータを消す。戻せない。入っているプラグインでは conflict。 */
  "plugin.removeData": {
    params: z.strictObject({ name: z.string().min(1) }),
    result: ok,
  },
  /**
   * 外の Claude につないだ tako の MCP が、自分の接続を名乗る。connectionId は /ws?client=external の接続の識別子。
   * sessionId は、tako のセッションの claude がその MCP を起動したときの、セッションの識別子。
   */
  "external.open": {
    params: z.strictObject({
      connectionId: z.string().min(1),
      client: z.string().min(1).max(200),
      /** つないだアプリのディレクトリー。絶対パス。 */
      cwd: z.string().min(1).nullable(),
      sessionId: z.string().min(1).nullable(),
    }),
    result: ok,
  },
  /** 全プラグインの、モデルに出しているツール。時間内に読めないプラグインは、読めてから plugins で知らせる。 */
  "external.tools": {
    params: z.strictObject({ connectionId: z.string().min(1) }),
    result: z.object({ tools: z.array(externalToolSchema) }),
  },
  /** モデルに出しているツールを呼ぶ。実行してよいかの確認は、呼ぶ側の Claude が利用者に求める。 */
  "external.callTool": {
    params: z.strictObject({
      connectionId: z.string().min(1),
      plugin: z.string().min(1),
      tool: z.string().min(1),
      arguments: z.record(z.string(), z.unknown()),
      /** 呼ぶ側が決める。external.cancel でやめるときに使う。 */
      callId: z.uuid(),
    }),
    result: z.object({ result: callToolResultSchema }),
  },
  /** チャットの欄に出す。pages は、いま開いている画面の数。 */
  "external.show": {
    params: z.strictObject({
      connectionId: z.string().min(1),
      view: displayViewSchema,
    }),
    result: z.object({ pages: z.int() }),
  },
  /**
   * チャットの欄で利用者に聞く。questionId は呼ぶ側が決め、答えは questionId を付けた answer で届く。
   * 開いている画面がなければ conflict。
   */
  "external.ask": {
    params: z.strictObject({
      connectionId: z.string().min(1),
      questionId: z.uuid(),
      questions: externalQuestionsSchema,
    }),
    result: ok,
  },
  /** ツールの実行か、答えを待つのをやめる。requestId は callId か questionId。済んだものには何もしない。 */
  "external.cancel": {
    params: z.strictObject({
      connectionId: z.string().min(1),
      requestId: z.uuid(),
    }),
    result: ok,
  },
  /** プラグインの画面の対象を指し示す。sessionId のない接続からは、開いているすべての画面に頼む。 */
  "external.point": {
    params: z.strictObject({
      connectionId: z.string().min(1),
      plugin: z.string().min(1),
      target: z.string().min(1),
      style: pointingStyleSchema.optional(),
      message: z.string().max(500).optional(),
    }),
    result: z.object({
      result: pointResultSchema,
      /** Claude に返す文。 */
      text: z.string(),
    }),
  },
  /** 外の Claude がチャットの欄に出したもの。古い順。 */
  "external.list": {
    params: z.strictObject({}),
    result: z.object({ items: z.array(externalItemSchema) }),
  },
  /** 画面が質問に答える。answers が null なら、答えないことを選んだ。答えの済んだ質問では conflict。 */
  "external.respond": {
    params: z.strictObject({
      itemId: z.string().min(1),
      answers: answersSchema.nullable(),
    }),
    result: ok,
  },
  /** チャットの欄から消す。待っている質問は、答えないことを選んだとみなす。 */
  "external.dismiss": {
    params: z.strictObject({ itemId: z.string().min(1) }),
    result: ok,
  },
  "permission.respond": {
    params: z.strictObject({
      sessionId: z.string().min(1),
      requestId: z.string().min(1),
      decision: z.discriminatedUnion("behavior", [
        z.strictObject({
          behavior: z.literal("allow"),
          /** 直した入力。書かないときは、求められた入力のまま許可する。 */
          updatedInput: z.record(z.string(), z.unknown()).optional(),
        }),
        z.strictObject({
          behavior: z.literal("deny"),
          message: z.string().min(1),
        }),
      ]),
    }),
    result: ok,
  },
} as const;

export type RpcMethod = keyof typeof rpcMethods;
export type RpcParams<M extends RpcMethod> = z.infer<
  (typeof rpcMethods)[M]["params"]
>;
export type RpcResult<M extends RpcMethod> = z.infer<
  (typeof rpcMethods)[M]["result"]
>;

/** WebSocket でサーバーから画面へ送るもの。 */
export const serverEventSchema = z.discriminatedUnion("type", [
  /** セッションの一覧が変わった。画面は session.list で読み直す。 */
  z.object({ type: z.literal("sessions") }),
  /** つないだ直後に、その接続にだけ送る。 */
  z.object({ type: z.literal("connection"), connectionId: z.string() }),
  /** 定期実行が変わった。画面は schedule.list で読み直す。 */
  z.object({ type: z.literal("schedules") }),
  /** プラグインかそのサーバーの様子が変わった。画面は plugin.list で読み直す。 */
  z.object({ type: z.literal("plugins") }),
  /** 外の Claude がチャットの欄に出したものが変わった。画面は external.list で読み直す。 */
  z.object({ type: z.literal("external") }),
  /** 外の Claude の質問が終わった。聞いた接続にだけ送る。 */
  z.object({
    type: z.literal("answer"),
    questionId: z.string(),
    state: questionStateSchema,
    answers: answersSchema,
  }),
  z.object({
    type: z.literal("session"),
    sessionId: z.string(),
    seq: z.int(),
    /** 足した項目と、書き換えた項目。同じ id の項目を置き換える。 */
    entries: z.array(entrySchema),
    state: sessionStateSchema.nullable(),
    /** 履歴を読み直したので、画面の項目をすべて捨てる。 */
    reset: z.boolean(),
    /** reset が true のときの、読み直した項目より前の会話。 */
    earlier: earlierSchema,
  }),
  /**
   * Claude がプラグインの画面の対象を指し示す。sessionId のセッションを開いている画面が、
   * プラグインのペインを開き、navigate と highlight の順に画面へ頼んで、plugin.pointed で答える。
   * セッションを開いていない画面も not-open と答える。method が null のものは宣言されていないので飛ばす。
   */
  z.object({
    type: z.literal("point"),
    requestId: z.string(),
    /** null は、どのセッションを開いているかによらず、すべての画面に頼む。 */
    sessionId: z.string().nullable(),
    plugin: z.string(),
    target: z.string(),
    style: pointingStyleSchema,
    message: z.string().nullable(),
    navigate: z.string().nullable(),
    highlight: z.string().nullable(),
  }),
  /** ターミナルの出力。exitCode が null でなければ、ターミナルは終わった。 */
  z.object({
    type: z.literal("terminal"),
    terminalId: z.string(),
    data: z.string(),
    exitCode: z.int().nullable(),
  }),
]);
export type ServerEvent = z.infer<typeof serverEventSchema>;

export const RPC_ERROR = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
  /** 要求が示したサーバーの識別子が、応答したサーバーと違う。 */
  instanceMismatch: -32001,
  /** 指定のセッションや確認がない。 */
  notFound: -32002,
  /** 今の状態ではできない操作。止まったセッションへの送信など。 */
  conflict: -32003,
  /** シェルとターミナルの操作に、起動ごとのトークンがないか違う。 */
  unauthorized: -32004,
} as const;

export type RpcId = string | number | null;
export type RpcResponse =
  | { jsonrpc: "2.0"; id: RpcId; result: unknown }
  | { jsonrpc: "2.0"; id: RpcId; error: { code: number; message: string } };
