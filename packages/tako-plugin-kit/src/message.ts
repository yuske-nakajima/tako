import { takoOrigin } from "./tako-origin.js";

/** プラグインの画面が、開いているセッションの Claude へ送る文。 */
export const TAKO_MESSAGE = "tako:message";
/** tako がプラグインの画面へ返す、送れたかの答え。 */
export const TAKO_MESSAGE_RESULT = "tako:message-result";

/** tako の答えを待つ時間（ミリ秒）。この仕組みのない版の tako は答えない。 */
const ANSWER_TIMEOUT_MS = 10_000;

export interface TakoMessageRequest {
  type: typeof TAKO_MESSAGE;
  version: 1;
  /** 文ごとに変わる識別子。 */
  id: string;
  text: string;
}

export interface TakoMessageResult {
  type: typeof TAKO_MESSAGE_RESULT;
  version: 1;
  id: string;
  sent: boolean;
}

/** 受け取ったメッセージが tako:message の形かを確かめる。 */
export function isTakoMessageRequest(
  value: unknown,
): value is TakoMessageRequest {
  if (typeof value !== "object" || value === null) return false;
  const message = value as Record<string, unknown>;
  return (
    message.type === TAKO_MESSAGE &&
    message.version === 1 &&
    typeof message.id === "string" &&
    typeof message.text === "string"
  );
}

/** 受け取ったメッセージが tako:message-result の形かを確かめる。 */
export function isTakoMessageResult(
  value: unknown,
): value is TakoMessageResult {
  if (typeof value !== "object" || value === null) return false;
  const message = value as Record<string, unknown>;
  return (
    message.type === TAKO_MESSAGE_RESULT &&
    message.version === 1 &&
    typeof message.id === "string" &&
    typeof message.sent === "boolean"
  );
}

let nextId = 1;

/**
 * プラグインの画面から、tako で開いているセッションの Claude へ、利用者の発言として文を送る。
 * tako は、利用者が画面を操作した直後の数秒だけ受ける。操作の処理の中で呼ぶこと。
 * 文をほかのサイトに渡さないよう、listenTakoInit に tako:init が届いたオリジンにだけ送る。
 * @returns 送れたか。tako:init が届いていないか、セッションを開いていないか、tako が答えないときは false
 */
export function sendTakoMessage(text: string): Promise<boolean> {
  const origin = takoOrigin();
  if (origin === null) return Promise.resolve(false);
  const id = `${Date.now()}:${nextId}`;
  nextId += 1;
  return new Promise((resolve) => {
    const done = (sent: boolean) => {
      clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      resolve(sent);
    };
    const onMessage = (event: MessageEvent) => {
      if (
        event.source === window.parent &&
        event.origin === origin &&
        isTakoMessageResult(event.data) &&
        event.data.id === id
      )
        done(event.data.sent);
    };
    const timer = setTimeout(() => done(false), ANSWER_TIMEOUT_MS);
    window.addEventListener("message", onMessage);
    const request: TakoMessageRequest = {
      type: TAKO_MESSAGE,
      version: 1,
      id,
      text,
    };
    window.parent.postMessage(request, origin);
  });
}
