import { useEffect, useState } from "react";
import { rpcCall } from "../shared/rpc-client.js";

const RETRY_MS = 3000;

interface Known {
  id: string;
  cwd: string | null;
}

const placeIn = (sessions: readonly Known[], sessionId: string | null) =>
  sessions.find(({ id, cwd }) => id === sessionId && cwd !== null)?.cwd ?? null;

/**
 * 開いているセッションの作業ディレクトリー。調べている間は undefined、わからなければ null。
 * 一覧には、古いセッションと定期実行の回が載らず、記録から場所を読めないものもあるので、サーバーに聞く。
 * 閉じたときに覚えた場所は、そのあとターミナルの claude で移ることがあるので、記録にないときだけ使う。
 */
export function useSessionPlace(
  sessionId: string | null,
  listed: readonly Known[],
  closed: readonly Known[],
  connection: number | null,
): string | null | undefined {
  const current = placeIn(listed, sessionId);
  const [found, setFound] = useState<Known | null>(null);
  // 一覧から一時的に外れても、わかっている場所を使い続ける
  if (
    sessionId !== null &&
    current !== null &&
    (found?.id !== sessionId || found.cwd !== current)
  )
    setFound({ id: sessionId, cwd: current });
  const place = found?.id === sessionId ? found.cwd : undefined;
  const missing = current === null && !place;

  useEffect(() => {
    if (sessionId === null || connection === null || !missing) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // 前の接続で不明だった場所を、聞き直す間は不明とみなさない
    setFound((known) => (known?.cwd === null ? null : known));
    const ask = async () => {
      try {
        const { cwd } = await rpcCall("session.place", { sessionId });
        if (!disposed) setFound({ id: sessionId, cwd });
      } catch {
        if (!disposed) timer = setTimeout(ask, RETRY_MS);
      }
    };
    void ask();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [sessionId, connection, missing]);

  if (sessionId === null) return null;
  const known = current ?? place;
  return known === null ? placeIn(closed, sessionId) : known;
}
