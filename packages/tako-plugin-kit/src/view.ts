import { rememberTakoOrigin } from "./tako-origin.js";
import {
  motion,
  staticVariables,
  type ThemeName,
  themes,
  themeVariables,
} from "./theme.js";

/** tako がプラグインの画面へ送る、テーマとセッションの知らせ。 */
export const TAKO_INIT = "tako:init";
/** プラグインの画面が受け取る準備ができたことを、tako へ知らせる。 */
export const TAKO_READY = "tako:ready";

export interface TakoInitMessage {
  type: typeof TAKO_INIT;
  version: 1;
  theme: ThemeName;
  /** 利用者が動きを減らす設定にしているか。 */
  reducedMotion: boolean;
  /** `--tako-` で始まる CSS 変数。いまの明暗と動きの設定に合わせた値。 */
  variables: Record<string, string>;
  /** tako の画面で開いているセッション。開いていなければ null。 */
  sessionId: string | null;
  /** そのセッションの作業ディレクトリー。わからなければ null。tako が調べている間と、渡さないとき（renderers の画面、session のイベントを宣言していないプラグイン）は undefined。 */
  sessionCwd?: string | null;
}

function isRecordOfStrings(value: unknown): value is Record<string, string> {
  return (
    typeof value === "object" &&
    value !== null &&
    Object.values(value).every((item) => typeof item === "string")
  );
}

/** 受け取ったメッセージが tako:init の形かを確かめる。 */
export function isTakoInitMessage(value: unknown): value is TakoInitMessage {
  if (typeof value !== "object" || value === null) return false;
  const message = value as Record<string, unknown>;
  return (
    message.type === TAKO_INIT &&
    message.version === 1 &&
    (message.theme === "light" || message.theme === "dark") &&
    typeof message.reducedMotion === "boolean" &&
    isRecordOfStrings(message.variables) &&
    (message.sessionId === null || typeof message.sessionId === "string") &&
    (message.sessionCwd === undefined ||
      message.sessionCwd === null ||
      typeof message.sessionCwd === "string")
  );
}

/** tako が送る tako:init を組み立てる。 */
export function takoInitMessage(options: {
  theme: ThemeName;
  reducedMotion: boolean;
  sessionId: string | null;
  sessionCwd?: string | null;
}): TakoInitMessage {
  const variables = {
    ...staticVariables(),
    ...themeVariables(themes[options.theme]),
  };
  if (options.reducedMotion)
    for (const [key, value] of Object.entries(motion.reducedDuration))
      variables[`--tako-duration-${key}`] = `${value}ms`;
  return {
    type: TAKO_INIT,
    version: 1,
    theme: options.theme,
    reducedMotion: options.reducedMotion,
    variables,
    sessionId: options.sessionId,
    ...(options.sessionCwd !== undefined && {
      sessionCwd: options.sessionCwd,
    }),
  };
}

/** tako の画面のオリジンか。tako は 127.0.0.1 だけで待ち受け、利用者は localhost でも開ける。 */
export function isTakoOrigin(origin: string): boolean {
  return /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin);
}

export interface ListenTakoInitOptions {
  /** 受け取った変数を document の :root に書くか。既定は true。 */
  applyVariables?: boolean;
}

/**
 * プラグインの画面で、tako からの tako:init を受け取る。
 * 親の窓から、tako の画面のオリジンで届いたものだけを受ける。ほかのサイトが画面を枠に入れて送ったものは捨てる。
 * 受け取る準備ができたことを tako:ready で親へ知らせる。
 * 返す関数を呼ぶと受け取りをやめる。
 */
export function listenTakoInit(
  callback: (message: TakoInitMessage) => void,
  options: ListenTakoInitOptions = {},
): () => void {
  const onMessage = (event: MessageEvent) => {
    if (
      event.source !== window.parent ||
      !isTakoOrigin(event.origin) ||
      !isTakoInitMessage(event.data)
    )
      return;
    rememberTakoOrigin(event.origin);
    if (options.applyVariables ?? true) {
      const root = document.documentElement;
      for (const [name, value] of Object.entries(event.data.variables))
        root.style.setProperty(name, value);
      root.style.setProperty("color-scheme", event.data.theme);
    }
    callback(event.data);
  };
  window.addEventListener("message", onMessage);
  // tako のオリジンはポートで変わるので、送り先を絞れない。中身は合図だけで、知られて困るものを含まない
  if (window.parent !== window)
    window.parent.postMessage({ type: TAKO_READY }, "*");
  return () => window.removeEventListener("message", onMessage);
}

/** tako が、`renderers` で描く画面へ送る、ツールやコマンドの出力。 */
export const TAKO_RENDER = "tako:render";
/** `renderers` で描く画面が、tako へ知らせる自分の高さ。 */
export const TAKO_SIZE = "tako:size";

export interface TakoRenderMessage {
  type: typeof TAKO_RENDER;
  version: 1;
  /** 出力を出したツールの名前。利用者が `!` で打ったコマンドは `Bash`。 */
  tool: string;
  /** `claude` は Claude のツールの呼び出し、`user` は利用者が `!` で打ったコマンド。 */
  source: "claude" | "user";
  /** ツールの入力。`!` では `{ command }`。 */
  input: unknown;
  /** Bash で動かしたコマンド。ほかのツールでは null。 */
  command: string | null;
  /**
   * 動いている間は running。出力は届いた分だけで、続きは同じ形でまた届く。
   * done は終わったが成否がわからないもの。会話を開き直した `!` は終了コードが残らないので done になる。
   */
  status: "running" | "success" | "error" | "done";
  /** ツールの出力か、コマンドの標準出力。 */
  output: string;
  /** `!` の標準エラー。ツールの呼び出しでは空。 */
  stderr: string;
  /** `!` の終了コード。ツールの呼び出しと、終わっていないコマンドでは null。 */
  exitCode: number | null;
}

/** 受け取ったメッセージが tako:render の形かを確かめる。 */
export function isTakoRenderMessage(
  value: unknown,
): value is TakoRenderMessage {
  if (typeof value !== "object" || value === null) return false;
  const message = value as Record<string, unknown>;
  return (
    message.type === TAKO_RENDER &&
    message.version === 1 &&
    typeof message.tool === "string" &&
    (message.source === "claude" || message.source === "user") &&
    (message.command === null || typeof message.command === "string") &&
    (message.status === "running" ||
      message.status === "success" ||
      message.status === "error" ||
      message.status === "done") &&
    typeof message.output === "string" &&
    typeof message.stderr === "string" &&
    (message.exitCode === null || Number.isInteger(message.exitCode))
  );
}

/**
 * `renderers` で描く画面で、tako からの tako:render を受け取る。
 * 受け取る条件と tako:ready の知らせは listenTakoInit と同じ。両方を使ってよい。
 * 返す関数を呼ぶと受け取りをやめる。
 */
export function listenTakoRender(
  callback: (message: TakoRenderMessage) => void,
): () => void {
  const onMessage = (event: MessageEvent) => {
    if (
      event.source !== window.parent ||
      !isTakoOrigin(event.origin) ||
      !isTakoRenderMessage(event.data)
    )
      return;
    callback(event.data);
  };
  window.addEventListener("message", onMessage);
  if (window.parent !== window)
    window.parent.postMessage({ type: TAKO_READY }, "*");
  return () => window.removeEventListener("message", onMessage);
}

/**
 * `renderers` で描く画面の高さを、変わるたびに tako へ知らせる。tako は会話の中の枠をこの高さにする。
 * 返す関数を呼ぶと知らせるのをやめる。
 */
export function reportTakoSize(): () => void {
  if (window.parent === window) return () => {};
  const send = () =>
    // 送るのは高さだけなので、送り先を絞らない
    window.parent.postMessage(
      {
        type: TAKO_SIZE,
        // scrollHeight は枠の高さより小さくならないので、中身の高さを測る
        height: Math.ceil(
          document.documentElement.getBoundingClientRect().height,
        ),
      },
      "*",
    );
  const observer = new ResizeObserver(send);
  observer.observe(document.documentElement);
  // <head> のスクリプトから呼ぶと、body はまだない
  const observeBody = () => {
    if (document.body) observer.observe(document.body);
  };
  if (document.body) observeBody();
  else
    document.addEventListener("DOMContentLoaded", observeBody, { once: true });
  send();
  return () => {
    document.removeEventListener("DOMContentLoaded", observeBody);
    observer.disconnect();
  };
}
