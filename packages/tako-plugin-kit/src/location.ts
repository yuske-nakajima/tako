import { rememberTakoOrigin, takoOrigin } from "./tako-origin.js";
import { isTakoOrigin } from "./view.js";

/** プラグインの画面が、tako の URL に書かれた自分の場所を尋ねる。 */
export const TAKO_LOCATION_REQUEST = "tako:location-request";
/** tako がプラグインの画面へ渡す、URL に書かれた画面の場所。 */
export const TAKO_LOCATION = "tako:location";
/** プラグインの画面が、自分の場所を tako の URL に書かせる。 */
export const TAKO_LOCATE = "tako:locate";

export interface TakoLocationMessage {
  type: typeof TAKO_LOCATION;
  version: 1;
  /** 画面が setTakoLocation で渡した文字。URL に書かれていなければ null。 */
  location: string | null;
}

export interface TakoLocateMessage {
  type: typeof TAKO_LOCATE;
  version: 1;
  location: string;
  /** 履歴を増やさずに、今の場所を書き換えるか。 */
  replace: boolean;
}

/** 受け取ったメッセージが tako:location の形かを確かめる。 */
export function isTakoLocationMessage(
  value: unknown,
): value is TakoLocationMessage {
  if (typeof value !== "object" || value === null) return false;
  const message = value as Record<string, unknown>;
  return (
    message.type === TAKO_LOCATION &&
    message.version === 1 &&
    (message.location === null || typeof message.location === "string")
  );
}

/** 受け取ったメッセージが tako:locate の形かを確かめる。 */
export function isTakoLocateMessage(
  value: unknown,
): value is TakoLocateMessage {
  if (typeof value !== "object" || value === null) return false;
  const message = value as Record<string, unknown>;
  return (
    message.type === TAKO_LOCATE &&
    message.version === 1 &&
    typeof message.location === "string" &&
    typeof message.replace === "boolean"
  );
}

/**
 * tako の URL に書かれた、この画面の場所を受け取る。
 * 呼んだ直後に今の場所が 1 回届き、そのあとは、利用者がブラウザーの戻る・進むで場所を変えるたびに届く。
 * ほかのサイトも tako の URL を開かせられるので、届いた文字を信用せず、確かめてから使うこと。
 * 返す関数を呼ぶと受け取りをやめる。
 */
export function listenTakoLocation(
  callback: (location: string | null) => void,
): () => void {
  const onMessage = (event: MessageEvent) => {
    if (
      event.source !== window.parent ||
      !isTakoOrigin(event.origin) ||
      !isTakoLocationMessage(event.data)
    )
      return;
    rememberTakoOrigin(event.origin);
    callback(event.data.location);
  };
  window.addEventListener("message", onMessage);
  // 送り先のオリジンはまだわからない。中身は合図だけで、知られて困るものを含まない
  if (window.parent !== window)
    window.parent.postMessage({ type: TAKO_LOCATION_REQUEST }, "*");
  return () => window.removeEventListener("message", onMessage);
}

/**
 * この画面の場所を tako の URL に書く。既定では履歴に積み、ブラウザーの戻る・進むで行き来できる。
 * 場所を表す文字の形は、画面が決める。URL に書いて 4096 文字を超えるものは、tako が捨てる。
 * @returns 送れたか。listenTakoLocation か listenTakoInit に tako からの知らせが届くまでは false
 */
export function setTakoLocation(
  location: string,
  options: { replace?: boolean } = {},
): boolean {
  const origin = takoOrigin();
  if (origin === null) return false;
  const message: TakoLocateMessage = {
    type: TAKO_LOCATE,
    version: 1,
    location,
    replace: options.replace ?? false,
  };
  window.parent.postMessage(message, origin);
  return true;
}
