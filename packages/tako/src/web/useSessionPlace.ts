import { useEffect, useState } from "react";
import { rpcCall } from "../shared/rpc-client.js";

interface Known {
  id: string;
  cwd: string | null;
}

/**
 * 開いているセッションの作業ディレクトリー。調べている間は undefined、わからなければ null。
 * 一覧には、古いセッションと定期実行の回が載らず、記録から場所を読めないものもあるので、サーバーに聞く。
 */
export function useSessionPlace(
  sessionId: string | null,
  sessions: readonly Known[],
  connection: number | null,
): string | null | undefined {
  const listed =
    sessions.find(({ id, cwd }) => id === sessionId && cwd !== null)?.cwd ??
    null;
  const [found, setFound] = useState<Known | null>(null);
  // 一覧から一時的に外れても、わかっている場所を使い続ける
  if (
    sessionId !== null &&
    listed !== null &&
    (found?.id !== sessionId || found.cwd !== listed)
  )
    setFound({ id: sessionId, cwd: listed });
  const place = found?.id === sessionId ? found.cwd : undefined;
  const missing = listed === null && !place;

  useEffect(() => {
    if (sessionId === null || connection === null || !missing) return;
    let disposed = false;
    rpcCall("session.place", { sessionId })
      .then(({ cwd }) => cwd)
      .catch(() => null)
      .then((cwd) => {
        if (!disposed) setFound({ id: sessionId, cwd });
      });
    return () => {
      disposed = true;
    };
  }, [sessionId, connection, missing]);

  return sessionId === null ? null : (listed ?? place);
}
