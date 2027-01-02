import { type PointerEvent, type RefObject, useRef } from "react";
import { flushSync } from "react-dom";
import { playSlide, stopSlide } from "./motion.js";

/** 押したまま、この距離を動いたら並べ替えを始める。 */
const DRAG_START = 6;
/** 端からこの距離に入ったら、列を送る。 */
const SCROLL_EDGE = 40;
const SCROLL_STEP = 8;

/**
 * 動かしているタブが、隣のタブの幅の半分を越えたか。
 * @param widths タブの幅。並び順
 * @param dx 並び順どおりの位置からのずれ
 * @param fixed 先頭から数えて、動かせないタブの数
 * @returns 後ろへ 1 つ動かすなら 1、前へ 1 つ動かすなら -1、動かさなければ 0
 */
export function swapStep(
  widths: readonly number[],
  index: number,
  dx: number,
  fixed: number,
): -1 | 0 | 1 {
  const next = widths[index + 1];
  if (next !== undefined && dx > next / 2) return 1;
  const previous = index > fixed ? widths[index - 1] : undefined;
  return previous !== undefined && -dx > previous / 2 ? -1 : 0;
}

/** 並びの 1 つを、前か後ろへ 1 つ動かす。 */
export function moved<T>(
  items: readonly T[],
  index: number,
  step: -1 | 1,
): T[] {
  const next = [...items];
  next.splice(index + step, 0, ...next.splice(index, 1));
  return next;
}

interface Drag {
  key: string;
  pointer: number;
  /** 押したときの、ポインターの位置、タブの左端、列の送り。 */
  x: number;
  left: number;
  scroll: number;
  /** 並び順どおりの位置からのずれ。 */
  dx: number;
  started: boolean;
}

/** ポインターで引いて、タブを並べ替える。 */
export function useTabDrag({
  row,
  scroller,
  keys,
  fixed,
  reduced,
  onMove,
  onDrag,
}: {
  row: RefObject<HTMLDivElement | null>;
  scroller: RefObject<HTMLDivElement | null>;
  /** タブの鍵。並び順。 */
  keys: readonly string[];
  fixed: number;
  reduced: boolean;
  onMove: (keys: string[]) => void;
  /** 引いているタブのずれ。終わると null。 */
  onDrag: (offset: { key: string; dx: number } | null) => void;
}) {
  const drag = useRef<Drag | null>(null);
  /** 引いた直後のクリックを、タブを選ぶ操作にしない。 */
  const dragged = useRef(false);
  const latest = useRef(keys);
  latest.current = keys;
  const buttons = () =>
    Array.from(
      row.current?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [],
    );

  function onPointerDown(event: PointerEvent, key: string) {
    dragged.current = false;
    const index = latest.current.indexOf(key);
    // 指で触ったときは、列を送る操作に譲る
    if (event.button !== 0 || event.pointerType === "touch" || index < fixed)
      return;
    drag.current = {
      key,
      pointer: event.pointerId,
      x: event.clientX,
      left: buttons()[index]?.offsetLeft ?? 0,
      scroll: scroller.current?.scrollLeft ?? 0,
      dx: 0,
      started: false,
    };
  }

  function onPointerMove(event: PointerEvent) {
    const current = drag.current;
    const list = scroller.current;
    if (!current || !list || event.pointerId !== current.pointer) return;
    // 捕捉する前に、列の外でボタンを離した
    if (event.buttons === 0) return onPointerEnd();
    if (!current.started) {
      if (Math.abs(event.clientX - current.x) < DRAG_START) return;
      current.started = true;
      dragged.current = true;
      const item = buttons()[latest.current.indexOf(current.key)];
      if (item) stopSlide(item);
      // 並べ替えで要素が動くと捕捉が外れるので、動かない列の要素で捕捉する
      row.current?.setPointerCapture?.(current.pointer);
    }
    const box = list.getBoundingClientRect();
    if (event.clientX > box.right - SCROLL_EDGE) list.scrollLeft += SCROLL_STEP;
    if (event.clientX < box.left + SCROLL_EDGE) list.scrollLeft -= SCROLL_STEP;
    const left =
      current.left +
      event.clientX -
      current.x +
      list.scrollLeft -
      current.scroll;
    for (;;) {
      const items = buttons();
      const index = latest.current.indexOf(current.key);
      const item = items[index];
      if (!item) return;
      const dx = left - item.offsetLeft;
      const step = swapStep(
        items.map(({ offsetWidth }) => offsetWidth),
        index,
        dx,
        fixed,
      );
      if (step === 0) {
        current.dx = dx;
        return onDrag({ key: current.key, dx });
      }
      const other = items[index + step];
      const before = other?.offsetLeft ?? 0;
      flushSync(() => onMove(moved(latest.current, index, step)));
      // 並びが変わらなければ、同じ入れ替えを繰り返さない
      if (latest.current.indexOf(current.key) === index) return;
      if (other) playSlide(other, before - other.offsetLeft, reduced);
    }
  }

  function onPointerEnd() {
    const current = drag.current;
    drag.current = null;
    if (!current?.started) return;
    // 引いた直後のクリックは、この処理のあとに続けて届く。届かないこともある
    setTimeout(() => {
      dragged.current = false;
    });
    onDrag(null);
    const item = buttons()[latest.current.indexOf(current.key)];
    if (item) playSlide(item, current.dx, reduced);
  }

  /** 引いている途中か。 */
  const isDragging = () => drag.current?.started === true;

  return { dragged, isDragging, onPointerDown, onPointerMove, onPointerEnd };
}
