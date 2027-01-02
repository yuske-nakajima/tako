import {
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

/** 送るボタンを 1 度押して送る、見えている幅に対する割合。 */
const NUDGE = 0.7;

/** 並びきらないタブ列を、横に送る。 */
export function useTabScroll({
  scroller,
  tabOf,
  reduced,
  onResize,
}: {
  scroller: RefObject<HTMLDivElement | null>;
  tabOf: (key: string | null) => HTMLElement | undefined;
  reduced: boolean;
  /** 列の幅が変わったとき。 */
  onResize: () => void;
}) {
  /** 左右に、見えていないタブがあるか。 */
  const [edges, setEdges] = useState({ left: false, right: false });
  const measure = useCallback(() => {
    const list = scroller.current;
    if (!list) return;
    const max = list.scrollWidth - list.clientWidth;
    const next = {
      left: list.scrollLeft > 2,
      right: list.scrollLeft < max - 2,
    };
    setEdges((current) =>
      current.left === next.left && current.right === next.right
        ? current
        : next,
    );
  }, [scroller]);

  /** タブが列の中央に見えるよう送る。 */
  const reveal = useCallback(
    (key: string | null) => {
      const list = scroller.current;
      const tab = tabOf(key);
      if (!list || !tab) return;
      list.scrollTo?.({
        left: tab.offsetLeft - (list.clientWidth - tab.offsetWidth) / 2,
        behavior: reduced ? "instant" : "smooth",
      });
    },
    [scroller, tabOf, reduced],
  );

  const resized = useRef(onResize);
  resized.current = onResize;
  useEffect(() => {
    const list = scroller.current;
    if (!list) return;
    // 縦の回転も横の送りに使う。React の onWheel では既定の動きを止められない
    const onWheel = (event: WheelEvent) => {
      if (
        Math.abs(event.deltaY) <= Math.abs(event.deltaX) ||
        list.scrollWidth <= list.clientWidth
      )
        return;
      event.preventDefault();
      list.scrollLeft += event.deltaY;
    };
    list.addEventListener("wheel", onWheel, { passive: false });
    // 監視を始めた直後にも知らせが届き、滑っている地を止めるので、タブを選ぶたびに始め直さない
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            resized.current();
            measure();
          });
    observer?.observe(list);
    return () => {
      list.removeEventListener("wheel", onWheel);
      observer?.disconnect();
    };
  }, [scroller, measure]);

  /** 見えている幅の一部だけ、左か右へ送る。 */
  const nudge = (direction: 1 | -1) => {
    const list = scroller.current;
    list?.scrollBy?.({
      left: direction * list.clientWidth * NUDGE,
      behavior: reduced ? "instant" : "smooth",
    });
  };

  return { edges, measure, reveal, nudge };
}
