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

/** プラグインの画面が、鍵ごとに持つ会話の Claude へ送る文。 */
export const TAKO_CONVERSE = "tako:converse";
/** tako がプラグインの画面へ返す、文を受け取った知らせ。続けて tako:converse-result を返す。 */
export const TAKO_CONVERSE_ACCEPTED = "tako:converse-accepted";
/** tako がプラグインの画面へ返す、送った会話の答え。 */
export const TAKO_CONVERSE_RESULT = "tako:converse-result";
/** プラグインの画面が、tako の会話の画面で開くよう頼むセッション。 */
export const TAKO_OPEN_SESSION = "tako:open-session";

/** プラグインが鍵ごとに持つ会話。 */
export interface TakoConversation {
  /** プラグインの中で会話を見分ける文字。同じ鍵の文は、同じ会話に続く。 */
  key: string;
  /** 会話を始めるときの、Claude が動く場所の絶対パス。始めたあとは使わない。 */
  cwd: string;
  /** 会話を始めるときの、セッションの一覧に出す名前。200 文字で切る。始めたあとは使わない。 */
  title: string;
}

export interface TakoConverseRequest {
  type: typeof TAKO_CONVERSE;
  version: 1;
  /** 文ごとに変わる識別子。 */
  id: string;
  text: string;
  conversation: TakoConversation;
}

export interface TakoConverseAccepted {
  type: typeof TAKO_CONVERSE_ACCEPTED;
  version: 1;
  id: string;
}

export interface TakoConverseResult {
  type: typeof TAKO_CONVERSE_RESULT;
  version: 1;
  id: string;
  /** 送ったセッションの識別子。送れなければ null。 */
  sessionId: string | null;
}

export interface TakoOpenSessionMessage {
  type: typeof TAKO_OPEN_SESSION;
  version: 1;
  sessionId: string;
}

/** 受け取ったメッセージが tako:converse の形かを確かめる。 */
export function isTakoConverseRequest(
  value: unknown,
): value is TakoConverseRequest {
  if (typeof value !== "object" || value === null) return false;
  const message = value as Record<string, unknown>;
  const conversation = message.conversation as Record<string, unknown> | null;
  return (
    message.type === TAKO_CONVERSE &&
    message.version === 1 &&
    typeof message.id === "string" &&
    typeof message.text === "string" &&
    typeof conversation === "object" &&
    conversation !== null &&
    typeof conversation.key === "string" &&
    typeof conversation.cwd === "string" &&
    typeof conversation.title === "string"
  );
}

/** 受け取ったメッセージが tako:converse-accepted の形かを確かめる。 */
export function isTakoConverseAccepted(
  value: unknown,
): value is TakoConverseAccepted {
  if (typeof value !== "object" || value === null) return false;
  const message = value as Record<string, unknown>;
  return (
    message.type === TAKO_CONVERSE_ACCEPTED &&
    message.version === 1 &&
    typeof message.id === "string"
  );
}

/** 受け取ったメッセージが tako:converse-result の形かを確かめる。 */
export function isTakoConverseResult(
  value: unknown,
): value is TakoConverseResult {
  if (typeof value !== "object" || value === null) return false;
  const message = value as Record<string, unknown>;
  return (
    message.type === TAKO_CONVERSE_RESULT &&
    message.version === 1 &&
    typeof message.id === "string" &&
    (message.sessionId === null || typeof message.sessionId === "string")
  );
}

/** 受け取ったメッセージが tako:open-session の形かを確かめる。 */
export function isTakoOpenSessionMessage(
  value: unknown,
): value is TakoOpenSessionMessage {
  if (typeof value !== "object" || value === null) return false;
  const message = value as Record<string, unknown>;
  return (
    message.type === TAKO_OPEN_SESSION &&
    message.version === 1 &&
    typeof message.sessionId === "string"
  );
}

let nextId = 1;

/**
 * tako:init が届いたオリジンにだけ依頼を送り、同じ識別子の答えを待つ。
 * tako が受け取ったと知らせたら、答えが届くまで待ち続ける。
 * @returns 答え。tako:init が届いていないか、時間内に答えがなければ null
 */
function askTako<Result extends { id: string }>(
  request: (id: string) => TakoMessageRequest | TakoConverseRequest,
  isResult: (value: unknown) => value is Result,
): Promise<Result | null> {
  const origin = takoOrigin();
  if (origin === null) return Promise.resolve(null);
  const id = `${Date.now()}:${nextId}`;
  nextId += 1;
  return new Promise((resolve) => {
    const done = (result: Result | null) => {
      clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      resolve(result);
    };
    const onMessage = (event: MessageEvent) => {
      const { data } = event;
      if (event.source !== window.parent || event.origin !== origin) return;
      if (isTakoConverseAccepted(data) && data.id === id) clearTimeout(timer);
      else if (isResult(data) && data.id === id) done(data);
    };
    const timer = setTimeout(() => done(null), ANSWER_TIMEOUT_MS);
    window.addEventListener("message", onMessage);
    window.parent.postMessage(request(id), origin);
  });
}

/**
 * プラグインの画面から、tako で開いているセッションの Claude へ、利用者の発言として文を送る。
 * tako は、利用者が画面を操作した直後の数秒だけ受ける。操作の処理の中で呼ぶこと。
 * 文をほかのサイトに渡さないよう、listenTakoInit に tako:init が届いたオリジンにだけ送る。
 * @returns 送れたか。tako:init が届いていないか、セッションを開いていないか、tako が答えないときは false
 */
export async function sendTakoMessage(text: string): Promise<boolean> {
  const result = await askTako(
    (id) => ({ type: TAKO_MESSAGE, version: 1, id, text }),
    isTakoMessageResult,
  );
  return result?.sent ?? false;
}

/**
 * プラグインの画面から、鍵ごとに持つ会話の Claude へ、利用者の発言として文を送る。
 * 会話がなければ tako が始め、止まっているか閉じていれば続きから開く。tako で開いているセッションは変わらない。
 * tako は、利用者が画面を操作した直後の数秒だけ受ける。操作の処理の中で呼ぶこと。
 * @returns 送ったセッションの識別子。送れなかったか、tako が答えないときは null
 */
export async function sendTakoConversation(
  text: string,
  { key, cwd, title }: TakoConversation,
): Promise<string | null> {
  const result = await askTako(
    (id) => ({
      type: TAKO_CONVERSE,
      version: 1,
      id,
      text,
      conversation: { key, cwd, title },
    }),
    isTakoConverseResult,
  );
  return result?.sessionId ?? null;
}

/**
 * セッションを、tako の会話の画面で開く。止まっているか閉じていれば、続きから開く。
 * tako は、利用者が画面を操作した直後の数秒だけ受ける。操作の処理の中で呼ぶこと。
 */
export function openTakoSession(sessionId: string): void {
  const origin = takoOrigin();
  if (origin === null) return;
  const message: TakoOpenSessionMessage = {
    type: TAKO_OPEN_SESSION,
    version: 1,
    sessionId,
  };
  window.parent.postMessage(message, origin);
}
