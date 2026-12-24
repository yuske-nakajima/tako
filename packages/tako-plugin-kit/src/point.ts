import { POINTING_STYLES, type PointingStyle } from "./manifest.js";
import { motion } from "./theme.js";
import { isTakoOrigin, TAKO_READY } from "./view.js";

/** tako がプラグインの画面へ送る、指し示しの依頼。 */
export const TAKO_POINT = "tako:point";
/** プラグインの画面が tako へ返す、指し示しの結果。 */
export const TAKO_POINT_RESULT = "tako:point-result";

/** navigate は対象まで移る。highlight は対象を光らせる。 */
export type TakoPointKind = "navigate" | "highlight";

export interface TakoPointMessage {
  type: typeof TAKO_POINT;
  version: 1;
  /** 依頼ごとに変わる識別子。同じ依頼が 2 度届いても、結果は 1 度だけ求める。 */
  id: string;
  /** 宣言の `navigate.method` か `highlight.method`。 */
  method: string;
  kind: TakoPointKind;
  /** 指し示す対象。形はプラグインが決める。 */
  target: string;
  /** 宣言の `highlight.styles` にあるもの。対応しない見せ方は tako が pulse にして送る。 */
  style: PointingStyle;
  /** 吹き出しに添える説明。なければ null。 */
  message: string | null;
}

export interface TakoPointResultMessage {
  type: typeof TAKO_POINT_RESULT;
  version: 1;
  id: string;
  /** 対象が見つかったか。method を受け持つ処理がないか、処理が失敗したときは null。 */
  found: boolean | null;
}

/** listenTakoPoint の処理が受け取る依頼。 */
export type TakoPointRequest = Pick<
  TakoPointMessage,
  "kind" | "target" | "style" | "message"
>;

/** 処理は、対象が見つかったかを返す。 */
export type TakoPointHandler = (
  request: TakoPointRequest,
) => boolean | Promise<boolean>;

/** 受け取ったメッセージが tako:point の形かを確かめる。 */
export function isTakoPointMessage(value: unknown): value is TakoPointMessage {
  if (typeof value !== "object" || value === null) return false;
  const message = value as Record<string, unknown>;
  return (
    message.type === TAKO_POINT &&
    message.version === 1 &&
    typeof message.id === "string" &&
    typeof message.method === "string" &&
    (message.kind === "navigate" || message.kind === "highlight") &&
    typeof message.target === "string" &&
    POINTING_STYLES.includes(message.style as PointingStyle) &&
    (message.message === null || typeof message.message === "string")
  );
}

/** 受け取ったメッセージが tako:point-result の形かを確かめる。 */
export function isTakoPointResultMessage(
  value: unknown,
): value is TakoPointResultMessage {
  if (typeof value !== "object" || value === null) return false;
  const message = value as Record<string, unknown>;
  return (
    message.type === TAKO_POINT_RESULT &&
    message.version === 1 &&
    typeof message.id === "string" &&
    (message.found === null || typeof message.found === "boolean")
  );
}

/**
 * プラグインの画面で、tako からの tako:point を受け取り、宣言の method の名前で処理を選んで呼ぶ。
 * 受け取る条件と tako:ready の知らせは listenTakoInit と同じ。
 * 結果は、依頼が届いたオリジンにだけ返す。
 * 返す関数を呼ぶと受け取りをやめる。
 */
export function listenTakoPoint(
  handlers: Record<string, TakoPointHandler>,
): () => void {
  const answered = new Map<string, Promise<boolean | null>>();
  const run = async (message: TakoPointMessage): Promise<boolean | null> => {
    if (!Object.hasOwn(handlers, message.method)) return null;
    const handler = handlers[message.method] as TakoPointHandler;
    try {
      const found: unknown = await handler({
        kind: message.kind,
        target: message.target,
        style: message.style,
        message: message.message,
      });
      // JavaScript の処理が何も返さないときも、tako が待ち続けないよう null で答える
      return typeof found === "boolean" ? found : null;
    } catch {
      return null;
    }
  };
  const onMessage = (event: MessageEvent) => {
    if (
      event.source !== window.parent ||
      !isTakoOrigin(event.origin) ||
      !isTakoPointMessage(event.data)
    )
      return;
    const message = event.data;
    let found = answered.get(message.id);
    if (!found) {
      found = run(message);
      answered.set(message.id, found);
    }
    void found.then((value) => {
      const result: TakoPointResultMessage = {
        type: TAKO_POINT_RESULT,
        version: 1,
        id: message.id,
        found: value,
      };
      window.parent.postMessage(result, event.origin);
    });
  };
  window.addEventListener("message", onMessage);
  if (window.parent !== window)
    window.parent.postMessage({ type: TAKO_READY }, "*");
  return () => window.removeEventListener("message", onMessage);
}

export interface ShowTakoHighlightOptions {
  style: PointingStyle;
  /** 吹き出しに出す説明。省くか null なら吹き出しを出さない。 */
  message?: string | null;
  /** 動きを減らすか。省くとブラウザーの設定に従う。tako:init の reducedMotion を渡してよい。 */
  reducedMotion?: boolean;
  /** 光る枠と吹き出しを出しておく時間（ミリ秒）。0 なら消さない。既定は 4000。 */
  duration?: number;
}

const OVERLAY_Z_INDEX = "2147483647";
const RING_GAP = 4;

function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function play(
  element: Element,
  keyframes: Keyframe[],
  options: KeyframeAnimationOptions,
): void {
  // jsdom など、Web Animations のない環境では動かさずに出す
  if (typeof element.animate === "function")
    element.animate(keyframes, options);
}

/**
 * 画面の要素を、光る枠で囲み、説明の吹き出しを添える。要素が見えるところまでスクロールする。
 * 枠と吹き出しは要素の位置を追い、色と角丸は tako:init の `--tako-` の CSS 変数を使う。
 * 返す関数を呼ぶと、時間を待たずに消す。
 */
export function showTakoHighlight(
  element: Element,
  options: ShowTakoHighlightOptions,
): () => void {
  const reduced = options.reducedMotion ?? prefersReducedMotion();
  element.scrollIntoView?.({
    block: "nearest",
    inline: "nearest",
    behavior: reduced ? "auto" : "smooth",
  });

  const overlay = document.createElement("div");
  overlay.dataset.takoHighlight = options.style;
  Object.assign(overlay.style, {
    position: "fixed",
    inset: "0",
    pointerEvents: "none",
    zIndex: OVERLAY_Z_INDEX,
  });

  const ring = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  Object.assign(ring.style, { position: "fixed", overflow: "visible" });
  const outline = document.createElementNS(
    "http://www.w3.org/2000/svg",
    "rect",
  );
  outline.setAttribute("pathLength", "1");
  outline.setAttribute("fill", "none");
  outline.setAttribute("stroke-width", "2");
  Object.assign(outline.style, {
    stroke: "var(--tako-color-brand, #0a6aa1)",
  });
  ring.append(outline);
  overlay.append(ring);

  let bubble: HTMLDivElement | null = null;
  if (options.message) {
    bubble = document.createElement("div");
    bubble.setAttribute("role", "status");
    bubble.textContent = options.message;
    Object.assign(bubble.style, {
      position: "fixed",
      maxWidth: "280px",
      padding: "6px 10px",
      font: "14px/1.5 var(--tako-font-sans, sans-serif)",
      color: "var(--tako-color-text, #0f1d26)",
      background: "var(--tako-color-surface, #f1f7fa)",
      border: "1px solid var(--tako-color-brand, #0a6aa1)",
      borderRadius: "var(--tako-radius-md, 8px)",
      boxShadow: "var(--tako-shadow-overlay, none)",
    });
    overlay.append(bubble);
  }
  document.body.append(overlay);

  const place = () => {
    const rect = element.getBoundingClientRect();
    const width = rect.width + RING_GAP * 2;
    const height = rect.height + RING_GAP * 2;
    Object.assign(ring.style, {
      left: `${rect.left - RING_GAP}px`,
      top: `${rect.top - RING_GAP}px`,
      width: `${width}px`,
      height: `${height}px`,
    });
    outline.setAttribute("width", String(width));
    outline.setAttribute("height", String(height));
    outline.setAttribute("rx", String(Math.min(8, width / 2, height / 2)));
    if (bubble) {
      const below = rect.bottom + RING_GAP * 2;
      const room = window.innerHeight - below;
      const bubbleHeight = bubble.getBoundingClientRect().height;
      Object.assign(bubble.style, {
        left: `${Math.max(RING_GAP, rect.left)}px`,
        top:
          room >= bubbleHeight
            ? `${below}px`
            : `${Math.max(RING_GAP, rect.top - RING_GAP * 2 - bubbleHeight)}px`,
      });
    }
  };
  place();
  let frame = requestAnimationFrame(function follow() {
    place();
    frame = requestAnimationFrame(follow);
  });

  if (!reduced) {
    const { short, medium, long } = motion.duration;
    if (options.style === "pulse")
      play(ring, [{ opacity: 1 }, { opacity: 0.3 }, { opacity: 1 }], {
        duration: long,
        iterations: 3,
      });
    else if (options.style === "trace")
      play(
        outline,
        [
          { strokeDasharray: "1", strokeDashoffset: "1" },
          { strokeDasharray: "1", strokeDashoffset: "0" },
        ],
        { duration: long, fill: "forwards" },
      );
    else
      play(
        ring,
        [
          { transform: "scale(1.6)", opacity: 0 },
          { transform: "scale(1)", opacity: 1 },
        ],
        { duration: medium, fill: "forwards" },
      );
    if (bubble)
      play(bubble, [{ opacity: 0 }, { opacity: 1 }], {
        duration: short,
        delay: medium,
        fill: "backwards",
      });
  }

  let removed = false;
  const remove = () => {
    if (removed) return;
    removed = true;
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    overlay.remove();
  };
  const duration = options.duration ?? 4000;
  const timer = duration > 0 ? setTimeout(remove, duration) : undefined;
  return remove;
}
