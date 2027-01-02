import { useCallback, useRef } from "react";
import { updateLocation } from "./router.js";

/**
 * 新しいセッションのダイアログ。開いているかは URL の ?new= が決める。
 * @param cwd ?new= の値。ディレクトリーの欄に入れておく。閉じていれば null
 * @param beforePush 履歴に積む前に呼ぶ
 */
export function useNewSession(cwd: string | null, beforePush: () => void) {
  // 開くたびに増やす。始めている間に閉じたり開き直したりしたダイアログに、前の開始の結果を効かせない
  const opening = useRef(0);
  const inUrl = useRef(cwd !== null);
  /** 開始の結果を効かせてよいダイアログが開いているか。 */
  const isOpen = useRef(cwd !== null);
  // このページで履歴に積んだダイアログか。積んだものは、閉じるときに履歴から戻して外す
  const pushed = useRef(false);
  // 閉じ始めたか。履歴から戻すと、popstate が届くまでダイアログが残るので、その間の閉じる操作と開始の結果を受けない
  const closing = useRef(false);
  if (cwd !== null && !inUrl.current) opening.current += 1;
  inUrl.current = cwd !== null;
  if (cwd === null) {
    pushed.current = false;
    closing.current = false;
  }
  isOpen.current = cwd !== null && !closing.current;

  const open = useCallback(
    (cwd: string) => {
      beforePush();
      if (updateLocation({ params: { new: cwd } })) pushed.current = true;
    },
    [beforePush],
  );
  const close = () => {
    if (closing.current) return;
    closing.current = true;
    isOpen.current = false;
    if (pushed.current) {
      pushed.current = false;
      window.history.back();
      return;
    }
    updateLocation({ params: { new: null } }, { replace: true });
    // ブラウザーが書き換えを断ったときは、開いたままにして、もう一度閉じられるようにする
    if (new URLSearchParams(window.location.search).has("new")) {
      closing.current = false;
      isOpen.current = true;
    }
  };
  /**
   * ダイアログの後ろの画面の場所を書く前に呼ぶ。
   * ダイアログの履歴に書いたら、閉じるときに履歴から戻すと消えるので、戻さずに閉じさせる。
   * @returns ダイアログが開いていれば true。履歴に積まずに書き換える
   */
  const writeBehind = useCallback(() => {
    const inDialog = new URLSearchParams(window.location.search).has("new");
    if (inDialog) pushed.current = false;
    return inDialog;
  }, []);
  /** 開始の結果を効かせてよいかを、開始の前に作って後で調べる。 */
  const track = () => {
    const opened = opening.current;
    return () => {
      if (!isOpen.current || opening.current !== opened) return false;
      // ダイアログの履歴を、始めたセッションの画面に置き換える
      pushed.current = false;
      return true;
    };
  };
  return { key: opening.current, open, close, writeBehind, track };
}
