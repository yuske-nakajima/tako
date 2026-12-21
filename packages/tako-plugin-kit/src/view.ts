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
    (message.sessionId === null || typeof message.sessionId === "string")
  );
}

/** tako が送る tako:init を組み立てる。 */
export function takoInitMessage(options: {
  theme: ThemeName;
  reducedMotion: boolean;
  sessionId: string | null;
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
