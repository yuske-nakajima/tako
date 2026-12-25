/** 宣言の形式の版。 */
export const PLUGIN_CONTRACT_VERSION = 1;

/** 画面の中の場所を指し示すときの見せ方。 */
export type PointingStyle = "pulse" | "trace" | "zoom";

export const POINTING_STYLES: readonly PointingStyle[] = [
  "pulse",
  "trace",
  "zoom",
];

/** プラグインのサーバーに渡す、セッションのイベントの種類。 */
export type PluginEventKind =
  "session" | "turn" | "tool" | "tool-input" | "message";

export const PLUGIN_EVENT_KINDS: readonly PluginEventKind[] = [
  "session",
  "turn",
  "tool",
  "tool-input",
  "message",
];

/** プラグインのサーバーを起動するコマンド。 */
export interface PluginServer {
  command: string;
  args?: string[];
}

/** ペインに iframe で出す画面。 */
export interface PluginView {
  /** プラグインのサーバーの中のパス。`/` から始める。 */
  path: string;
  /** ペインの名前。 */
  title: string;
}

/** 画面の場所を指し示すときに、プラグインのサーバーで呼ぶ RPC。 */
export interface PluginPointing {
  method: string;
  /** 対応する見せ方。 */
  styles: PointingStyle[];
}

/** 定期実行する内容。動かす場所、頻度、許可のモードは、利用者が決める。 */
export interface PluginSchedule {
  /** 80 文字まで。宣言の中で重ねない。変えると、別の予定として登録される。 */
  name: string;
  /** Claude への指示。 */
  prompt: string;
  /** 使える組み込みのツールの名前。プラグインの MCP のツールは、書かなくても使える。 */
  tools: string[];
}

/** ツールやコマンドの出力のうち、プラグインの画面で描くもの。 */
export interface PluginRenderer {
  /** 出力を描くツールの名前。 */
  tool: string;
  /**
   * tool が Bash のときだけ書ける。対象を、最初の語がこの名前のコマンドに絞る。
   * パスと引数を含めず、`git` のようにプログラムの名前だけを書く。
   */
  command?: string;
  /** 描画に使う、プラグインのサーバーの中のパス。 */
  path: string;
}

/** `.tako-plugin/plugin.json` に書く、tako 用の宣言。 */
export interface PluginManifest {
  contract: typeof PLUGIN_CONTRACT_VERSION;
  /** サーバーを持たないプラグインでは省く。 */
  server?: PluginServer;
  views?: PluginView[];
  navigate?: PluginPointing;
  highlight?: PluginPointing;
  /** `read` は読むだけ、`write` は書き込みを持つ。 */
  access: "read" | "write";
  /** `~/.tako/data/<name>/` を使うか。 */
  data?: boolean;
  schedules?: PluginSchedule[];
  renderers?: PluginRenderer[];
  /** 受け取るセッションのイベントの種類。省くと何も渡さない。`server` が要る。 */
  events?: PluginEventKind[];
}

export type ManifestValidation =
  { ok: true; manifest: PluginManifest } | { ok: false; errors: string[] };

const SCHEDULE_NAME_LIMIT = 80;

const MANIFEST_KEYS = new Set([
  "contract",
  "server",
  "views",
  "navigate",
  "highlight",
  "access",
  "data",
  "schedules",
  "renderers",
  "events",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

/**
 * 制御文字、幅のない文字、文字の向きを変える文字を含むか。追加の前に端末へ示すコマンドに混ぜると、
 * 示した内容と動かすものを食い違わせられる。
 */
function hasHiddenCharacters(text: string): boolean {
  return /[\p{Cc}\p{Cf}\u2028\u2029]/u.test(text);
}

/** 指示には改行とタブを書ける。 */
function hasHiddenCharactersInText(text: string): boolean {
  return hasHiddenCharacters(text.replace(/[\n\t]/g, ""));
}

function isTextList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(isText);
}

/** プラグインのサーバーの中のパス。`//` と `/\` で始まるものは別のホストを指せるので断る。 */
function isPath(value: unknown): value is string {
  return typeof value === "string" && /^\/(?![/\\])/.test(value);
}

function checkList(
  value: unknown,
  key: string,
  errors: string[],
  checkItem: (item: Record<string, unknown>, at: string) => void,
) {
  if (value === undefined) return;
  if (!Array.isArray(value)) {
    errors.push(`${key} は配列にしてください`);
    return;
  }
  value.forEach((item, index) => {
    const at = `${key}[${index}]`;
    if (!isRecord(item)) errors.push(`${at} はオブジェクトにしてください`);
    else checkItem(item, at);
  });
}

function checkPointing(value: unknown, key: string, errors: string[]) {
  if (value === undefined) return;
  if (!isRecord(value)) {
    errors.push(`${key} はオブジェクトにしてください`);
    return;
  }
  if (!isText(value.method)) errors.push(`${key}.method を書いてください`);
  const styles = value.styles;
  if (
    !Array.isArray(styles) ||
    styles.length === 0 ||
    !styles.every((style) => POINTING_STYLES.includes(style as PointingStyle))
  )
    errors.push(
      `${key}.styles には ${POINTING_STYLES.join("、")} から 1 つ以上を書いてください`,
    );
}

/**
 * `.tako-plugin/plugin.json` の中身を確かめる。
 * 知らない項目も誤りにする。書き間違えた `events` が黙って無視されると、利用者の確認とずれるため。
 */
export function validateManifest(value: unknown): ManifestValidation {
  if (!isRecord(value))
    return { ok: false, errors: ["宣言はオブジェクトにしてください"] };
  if (value.contract !== PLUGIN_CONTRACT_VERSION)
    return {
      ok: false,
      errors: [
        `contract ${JSON.stringify(value.contract)} に対応していません。対応する版は ${PLUGIN_CONTRACT_VERSION} です`,
      ],
    };
  const errors: string[] = [];
  for (const key of Object.keys(value))
    if (!MANIFEST_KEYS.has(key)) errors.push(`${key} は宣言の項目にありません`);

  if (value.access !== "read" && value.access !== "write")
    errors.push("access は read か write にしてください");

  const server = value.server;
  if (server !== undefined) {
    if (!isRecord(server)) errors.push("server はオブジェクトにしてください");
    else {
      if (!isText(server.command))
        errors.push("server.command を書いてください");
      else if (hasHiddenCharacters(server.command))
        errors.push("server.command に制御文字を含めないでください");
      if (server.args !== undefined && !isTextList(server.args))
        errors.push("server.args は文字列の配列にしてください");
      else if (
        (server.args as string[] | undefined)?.some((arg) =>
          hasHiddenCharacters(arg),
        )
      )
        errors.push("server.args に制御文字を含めないでください");
    }
  }

  checkList(value.views, "views", errors, (view, at) => {
    if (!isPath(view.path))
      errors.push(`${at}.path は / から始め、// にしないでください`);
    if (!isText(view.title)) errors.push(`${at}.title を書いてください`);
  });
  checkPointing(value.navigate, "navigate", errors);
  checkPointing(value.highlight, "highlight", errors);
  if (value.data !== undefined && typeof value.data !== "boolean")
    errors.push("data は true か false にしてください");
  const scheduleNames = new Set<string>();
  checkList(value.schedules, "schedules", errors, (schedule, at) => {
    if (!isText(schedule.name)) errors.push(`${at}.name を書いてください`);
    else {
      const name = schedule.name.trim();
      if (name.length > SCHEDULE_NAME_LIMIT)
        errors.push(`${at}.name は ${SCHEDULE_NAME_LIMIT} 文字までです`);
      if (hasHiddenCharacters(name))
        errors.push(`${at}.name に制御文字を含めないでください`);
      if (scheduleNames.has(name))
        errors.push(`${at}.name がほかの予定と同じです`);
      scheduleNames.add(name);
    }
    if (!isText(schedule.prompt)) errors.push(`${at}.prompt を書いてください`);
    else if (hasHiddenCharactersInText(schedule.prompt))
      errors.push(
        `${at}.prompt に、改行とタブのほかの制御文字を含めないでください`,
      );
    if (!isTextList(schedule.tools))
      errors.push(`${at}.tools は文字列の配列にしてください`);
    else if (schedule.tools.some(hasHiddenCharacters))
      errors.push(`${at}.tools に制御文字を含めないでください`);
  });
  checkList(value.renderers, "renderers", errors, (renderer, at) => {
    if (!isText(renderer.tool)) errors.push(`${at}.tool を書いてください`);
    else if (hasHiddenCharacters(renderer.tool))
      errors.push(`${at}.tool に制御文字を含めないでください`);
    if (renderer.command !== undefined && !isText(renderer.command))
      errors.push(`${at}.command は文字列にしてください`);
    else if (typeof renderer.command === "string") {
      if (renderer.tool !== "Bash")
        errors.push(`${at}.command は tool が Bash のときだけ書けます`);
      if (hasHiddenCharacters(renderer.command))
        errors.push(`${at}.command に制御文字を含めないでください`);
      else if (!/^[A-Za-z0-9._+-]+$/.test(renderer.command))
        errors.push(
          `${at}.command はプログラムの名前だけにしてください。空白、/、記号は含めません`,
        );
    }
    if (!isPath(renderer.path))
      errors.push(`${at}.path は / から始め、// にしないでください`);
  });

  const events = value.events;
  if (events !== undefined) {
    if (!Array.isArray(events)) errors.push("events は配列にしてください");
    else {
      for (const kind of events)
        if (!PLUGIN_EVENT_KINDS.includes(kind as PluginEventKind))
          errors.push(
            `events の ${JSON.stringify(kind)} は種類にありません。${PLUGIN_EVENT_KINDS.join("、")} から選んでください`,
          );
      if (new Set(events).size !== events.length)
        errors.push("events に同じ種類が重なっています");
      if (server === undefined)
        errors.push("events を受け取るには server が要ります");
    }
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, manifest: value as unknown as PluginManifest };
}
