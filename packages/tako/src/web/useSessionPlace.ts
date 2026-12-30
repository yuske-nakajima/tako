import { useEffect, useState } from "react";
import { rpcCall } from "../shared/rpc-client.js";
import { onServerEvent } from "./server-events.js";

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
  const unlisted = current === null;

  useEffect(() => {
    if (sessionId === null || connection === null || !unlisted) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // 遅れて届いた古い答えで、新しい答えを上書きしない
    let latest = 0;
    const ask = async () => {
      const request = ++latest;
      clearTimeout(timer);
      try {
        const { cwd } = await rpcCall("session.place", { sessionId });
        if (request !== latest) return;
        // 記録を一時的に読めないこともあるので、わかっている場所を null で消さない
        setFound((known) =>
          known?.id === sessionId && (cwd === null || cwd === known.cwd)
            ? known
            : { id: sessionId, cwd },
        );
      } catch {
        if (request === latest) timer = setTimeout(ask, RETRY_MS);
      }
    };
    void ask();
    const off = onServerEvent((event) => {
      if (event.type === "sessions") void ask();
    });
    return () => {
      latest = -1;
      clearTimeout(timer);
      off();
    };
  }, [sessionId, connection, unlisted]);

  if (sessionId === null) return null;
  const known = current ?? place;
  return known === null ? placeIn(closed, sessionId) : known;
}
