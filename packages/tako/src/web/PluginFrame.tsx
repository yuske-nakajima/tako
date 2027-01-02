import {
  isTakoConverseRequest,
  isTakoLocateMessage,
  isTakoMessageRequest,
  isTakoOpenSessionMessage,
  isTakoPointResultMessage,
  readTakoViewing,
  TAKO_CONVERSE_ACCEPTED,
  TAKO_CONVERSE_RESULT,
  TAKO_LOCATION,
  TAKO_LOCATION_REQUEST,
  TAKO_MESSAGE_RESULT,
  TAKO_POINT,
  TAKO_READY,
  type TakoConverseAccepted,
  type TakoConverseRequest,
  type TakoConverseResult,
  type TakoLocationMessage,
  type TakoMessageResult,
  type TakoPointKind,
  type TakoPointMessage,
  type TakoViewing,
  takoInitMessage,
} from "@yuske-nakajima/tako-plugin-kit";
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { rpcCall } from "../shared/rpc-client.js";
import { useReducedMotion } from "./media.js";
import { viewKey } from "./plugins.js";
import { paneLocation } from "./router.js";
import { useTheme } from "./theme.js";
import type { PendingPoint, PointAnswer } from "./usePointing.js";

/** 画面が navigate か highlight の 1 つに答えるのを待つ時間。2 つ合わせても、サーバーの待つ時間に収める。 */
export const POINT_STEP_TIMEOUT_MS = 6000;

/** 画面 1 つの場所の、URL に書いたときの長さの上限。 */
const LOCATION_LIMIT = 4096;

/**
 * プラグインのサーバーの画面を出す iframe。
 * 読み込んだとき、画面が tako:ready を送ったとき、セッションと明暗が変わったときに tako:init を送る。
 * 送り先はプラグインのオリジンに限る。画面がほかのサイトへ移ると、ブラウザーが届けない。
 * 受け取りは送り元の窓とオリジンを照合する。
 * 画面の場所は tako の URL に持つ。枠の中の履歴は、枠が作り直されると戻る・進むが届かなくなる。
 */
export function PluginFrame({
  plugin,
  origin,
  path,
  title,
  sessionId,
  sessionCwd,
  hidden,
  point = null,
  onPointed,
  onLocate,
  onOpenSession,
  onViewing,
  onMessage: onSending,
  onMessageSent: onSent,
}: {
  plugin: string;
  origin: string;
  path: string;
  title: string;
  sessionId: string | null;
  /** 開いているセッションの作業ディレクトリー。わからなければ null、調べている間は undefined。 */
  sessionCwd?: string | null | undefined;
  hidden: boolean;
  /** この画面に渡す指し示しの依頼。 */
  point?: PendingPoint | null;
  onPointed?: (requestId: string, outcome: PointAnswer) => void;
  /** 画面が自分の場所を変えたとき。URL に書く。 */
  onLocate?: (location: string, replace: boolean) => void;
  /** 画面が、会話の画面で開くよう頼んだセッション。 */
  onOpenSession?: (sessionId: string) => void;
  /** 画面が、見ている場所と選んだ内容を知らせたとき。読み込み直すか閉じると null。 */
  onViewing?: (viewing: TakoViewing | null) => void;
  /** 利用者の操作で、画面が開いているセッションへ文を送る前。終わってから送る。 */
  onMessage?: () => Promise<void>;
  /** その文が会話に届いたあと。 */
  onMessageSent?: () => void;
}) {
  const key = viewKey({ plugin, path });
  // 画面が知っている自分の場所。戻る・進むで URL がこれと違うときだけ、画面に伝える
  const located = useRef<string | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  // 答えを待っている依頼。画面が読み込み直したり tako:ready を送ったりしたら、送り直す
  const step = useRef<TakoPointMessage | null>(null);
  const waiting = useRef(new Map<string, (found: boolean | null) => void>());
  const theme = useTheme();
  const reducedMotion = useReducedMotion();
  const send = useCallback(() => {
    frame.current?.contentWindow?.postMessage(
      takoInitMessage({ theme, reducedMotion, sessionId, sessionCwd }),
      origin,
    );
  }, [origin, theme, reducedMotion, sessionId, sessionCwd]);
  const sendStep = useCallback(() => {
    if (step.current)
      frame.current?.contentWindow?.postMessage(step.current, origin);
  }, [origin]);
  const sendLocation = useCallback(() => {
    located.current = paneLocation(key);
    const message: TakoLocationMessage = {
      type: TAKO_LOCATION,
      version: 1,
      location: located.current,
    };
    frame.current?.contentWindow?.postMessage(message, origin);
  }, [key, origin]);
  /**
   * 利用者がこの画面を操作した直後か。画面が勝手に Claude を動かさないよう、文と移動はこの間だけ受ける。
   * userActivation は窓の全体の値なので、フォーカスがこの画面にあることも確かめる。
   */
  const isOperated = useCallback(
    () =>
      !hidden &&
      document.activeElement === frame.current &&
      navigator.userActivation?.isActive === true,
    [hidden],
  );
  /** 画面の文を、開いているセッションへ利用者の発言として送り、送れたかを答える。 */
  const sendMessage = useCallback(
    async ({ id, text }: { id: string; text: string }) => {
      const target = frame.current?.contentWindow;
      const answer = (sent: boolean) => {
        const result: TakoMessageResult = {
          type: TAKO_MESSAGE_RESULT,
          version: 1,
          id,
          sent,
        };
        target?.postMessage(result, origin);
      };
      if (!sessionId || !isOperated()) return answer(false);
      try {
        await onSending?.();
        await rpcCall("session.appMessage", {
          sessionId,
          plugin,
          tool: null,
          text,
        });
      } catch {
        return answer(false);
      }
      answer(true);
      onSent?.();
    },
    [origin, plugin, sessionId, isOperated, onSending, onSent],
  );
  /** 画面の文を、プラグインが鍵ごとに持つ会話へ送り、送ったセッションを答える。 */
  const converse = useCallback(
    async ({ id, text, conversation }: TakoConverseRequest) => {
      const target = frame.current?.contentWindow;
      const answer = (sent: string | null) => {
        const result: TakoConverseResult = {
          type: TAKO_CONVERSE_RESULT,
          version: 1,
          id,
          sessionId: sent,
        };
        target?.postMessage(result, origin);
      };
      if (!isOperated()) return answer(null);
      const accepted: TakoConverseAccepted = {
        type: TAKO_CONVERSE_ACCEPTED,
        version: 1,
        id,
      };
      target?.postMessage(accepted, origin);
      const { key, cwd, title } = conversation;
      try {
        const sent = await rpcCall("session.converse", {
          plugin,
          key,
          cwd,
          title,
          text,
        });
        answer(sent.sessionId);
      } catch {
        answer(null);
      }
    },
    [origin, plugin, isOperated],
  );
  useEffect(() => {
    send();
  }, [send]);
  // popstate を配る途中で React が描き直すことがある。描くたびに受け取り口を付け替えると、その回の知らせを取りこぼす
  useEffect(() => {
    const onPopState = () => {
      if (paneLocation(key) !== located.current) sendLocation();
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [key, sendLocation]);
  const reportViewing = useRef(onViewing);
  reportViewing.current = onViewing;
  useEffect(() => () => reportViewing.current?.(null), []);
  // iframe を画面に出すのと同時に受け取り始める。useEffect では、描いてから登録するまでに届いた知らせを取りこぼす
  useLayoutEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (
        event.origin !== origin ||
        event.source !== frame.current?.contentWindow
      )
        return;
      const data = event.data as { type?: unknown } | null;
      const viewing = readTakoViewing(data);
      if (viewing) reportViewing.current?.(viewing);
      else if (data?.type === TAKO_READY) {
        // 読み込み直した画面の、前の選択を残さない。画面は tako:init を受けて知らせ直す
        reportViewing.current?.(null);
        send();
        sendStep();
      } else if (data?.type === TAKO_LOCATION_REQUEST) sendLocation();
      else if (isTakoLocateMessage(data)) {
        const written = new URLSearchParams({ l: data.location }).toString();
        if (written.length - "l=".length > LOCATION_LIMIT) return;
        located.current = data.location;
        // 裏にある画面は利用者が操作できないので、履歴を増やさせない
        onLocate?.(data.location, data.replace || hidden);
      } else if (isTakoPointResultMessage(data))
        waiting.current.get(data.id)?.(data.found);
      else if (isTakoMessageRequest(data)) void sendMessage(data);
      else if (isTakoConverseRequest(data)) void converse(data);
      else if (isTakoOpenSessionMessage(data) && isOperated())
        onOpenSession?.(data.sessionId);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [
    origin,
    send,
    sendStep,
    sendMessage,
    converse,
    isOperated,
    sendLocation,
    onLocate,
    onOpenSession,
    hidden,
  ]);
  useEffect(() => {
    if (!point || !onPointed) return;
    let cancelled = false;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const ask = (kind: TakoPointKind, method: string) =>
      new Promise<boolean | null | "timeout">((resolve) => {
        const id = `${point.requestId}:${kind}`;
        const done = (found: boolean | null | "timeout") => {
          clearTimeout(timer);
          timers.delete(timer);
          waiting.current.delete(id);
          resolve(found);
        };
        const timer = setTimeout(() => done("timeout"), POINT_STEP_TIMEOUT_MS);
        timers.add(timer);
        waiting.current.set(id, done);
        step.current = {
          type: TAKO_POINT,
          version: 1,
          id,
          method,
          kind,
          target: point.target,
          style: point.style,
          message: point.message,
        };
        sendStep();
      });
    const steps: [TakoPointKind, string | null][] = [
      ["navigate", point.navigate],
      ["highlight", point.highlight],
    ];
    void (async () => {
      for (const [kind, method] of steps) {
        if (!method) continue;
        const found = await ask(kind, method);
        if (cancelled) return;
        if (found === true) continue;
        step.current = null;
        onPointed(
          point.requestId,
          found === false
            ? { result: "not-found", reason: null }
            : {
                result: "unavailable",
                reason:
                  found === "timeout"
                    ? "The plugin's view did not answer. It may not handle tako:point."
                    : `The plugin's view does not handle "${method}".`,
              },
        );
        return;
      }
      step.current = null;
      onPointed(point.requestId, { result: "shown", reason: null });
    })();
    return () => {
      cancelled = true;
      step.current = null;
      for (const timer of timers) clearTimeout(timer);
      waiting.current.clear();
    };
  }, [point, onPointed, sendStep]);
  return (
    <iframe
      ref={frame}
      className="plugin-frame"
      title={title}
      src={new URL(path, origin).href}
      // プラグインのサーバーは tako と別のポートなので、allow-same-origin でもプラグイン自身のオリジンになる。
      // cookie はポートで分かれないので、127.0.0.1 の cookie はどのプラグインの画面にも見える
      sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"
      referrerPolicy="no-referrer"
      hidden={hidden}
      onLoad={() => {
        send();
        sendStep();
      }}
    />
  );
}
