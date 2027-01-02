import { useCallback, useEffect, useRef, useState } from "react";
import {
  keepOnReturn,
  listenReturn,
  returnedPanes,
  updateLocation,
} from "./router.js";

const FILTER_DELAY_MS = 300;

/**
 * セッションの一覧の検索の文字を URL の ?q= に書く。
 * 打つたびに URL を書き換えると、ブラウザーが履歴の操作の回数を制限するので、打ち終えてから書く。
 * 書く前に履歴を積むときは先に今の項目へ書き、戻る・進むで項目が替わったときは書かずに捨てる。
 */
export function useFilter() {
  const pending = useRef<{
    value: string;
    timer: ReturnType<typeof setTimeout>;
  } | null>(null);
  const flush = useCallback(() => {
    if (!pending.current) return;
    const { value, timer } = pending.current;
    clearTimeout(timer);
    pending.current = null;
    updateLocation({ params: { q: value || null } }, { replace: true });
  }, []);
  const write = useCallback(
    (value: string) => {
      if (pending.current) clearTimeout(pending.current.timer);
      pending.current = { value, timer: setTimeout(flush, FILTER_DELAY_MS) };
    },
    [flush],
  );
  // 戻る・進むのたびに増やし、検索の欄を移った先の URL の文字にそろえさせる
  const [resync, setResync] = useState(0);
  useEffect(() => {
    const discard = () => {
      if (pending.current) clearTimeout(pending.current.timer);
      pending.current = null;
    };
    const off = listenReturn((from, to) => {
      const written = pending.current?.value ?? from.place.params.get("q");
      discard();
      const { kept, inPanes } = returnedPanes(from, to);
      // プラグインの画面の中を移っただけなら、検索の文字は変えない
      keepOnReturn(kept, inPanes ? { q: written || null } : {});
      if (!inPanes) setResync((count) => count + 1);
    });
    return () => {
      off();
      discard();
    };
  }, []);
  return { flush, write, resync };
}
