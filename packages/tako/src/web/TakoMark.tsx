import {
  useEffect,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from "react";
import symbolSource from "../../../../design/symbol/symbol.svg?raw";
import {
  playHighlight,
  playStartup,
  playWaiting,
  prefersReducedMotion,
} from "./motion.js";

const REDUCED_QUERY = "(prefers-reduced-motion: reduce)";

function subscribeReducedMotion(onChange: () => void): () => void {
  if (typeof window.matchMedia !== "function") return () => {};
  const query = window.matchMedia(REDUCED_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribeReducedMotion, prefersReducedMotion);
}

interface TakoMarkProps {
  /** 応答を待っている間は true。 */
  waiting: boolean;
  /** true になるたびに一度だけ弾む。 */
  highlight: boolean;
}

/** 動きの付いたシンボル。 */
export function TakoMark({ waiting, highlight }: TakoMarkProps) {
  const ref = useRef<HTMLSpanElement>(null);
  const reduced = useReducedMotion();

  // 描画の前に始めの形にしないと、完成した形が一瞬見えてから動き出す
  useLayoutEffect(() => {
    const mark = ref.current?.firstElementChild;
    return mark ? playStartup(mark, reduced) : undefined;
  }, [reduced]);

  useEffect(() => {
    const mark = ref.current?.firstElementChild;
    return mark && waiting ? playWaiting(mark, reduced) : undefined;
  }, [waiting, reduced]);

  useEffect(() => {
    const mark = ref.current?.firstElementChild;
    return mark && highlight ? playHighlight(mark, reduced) : undefined;
  }, [highlight, reduced]);

  return (
    <span
      ref={ref}
      className="tako-mark"
      aria-hidden="true"
      // 原本の SVG をそのまま描き、動きは中の円と線に付ける。埋め込むのはリポジトリの中の SVG だけ
      dangerouslySetInnerHTML={{ __html: symbolSource }}
    />
  );
}
