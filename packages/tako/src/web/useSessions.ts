import { useCallback, useEffect, useState } from "react";
import { rpcCall } from "../shared/rpc-client.js";
import type {
  Entry,
  PastSession,
  RpcResult,
  SessionSnapshot,
  SessionSummary,
} from "../shared/rpc-contract.js";
import { onServerEvent } from "./server-events.js";

export interface SessionLists {
  open: SessionSummary[];
  past: PastSession[];
}

/** セッションの一覧。サーバーが変化を知らせるたび、つなぎ直すたびに読み直す。 */
export function useSessionLists(connection: number | null): SessionLists {
  const [lists, setLists] = useState<SessionLists>({ open: [], past: [] });

  useEffect(() => {
    if (connection === null) return;
    let disposed = false;
    const load = async () => {
      try {
        const next = await rpcCall("session.list", {});
        if (!disposed) setLists(next);
      } catch {}
    };
    void load();
    const off = onServerEvent((event) => {
      if (event.type === "sessions") void load();
    });
    return () => {
      disposed = true;
      off();
    };
  }, [connection]);

  return lists;
}

function merge(entries: Entry[], changed: Entry[]): Entry[] {
  const next = [...entries];
  for (const entry of changed) {
    const index = next.findIndex((item) => item.id === entry.id);
    if (index < 0) next.push(entry);
    else next[index] = entry;
  }
  return next;
}

export interface SessionView {
  snapshot: SessionSnapshot | null;
  branches: RpcResult<"session.branches">["points"];
  error: string | null;
  reload: () => void;
}

/**
 * 1 つのセッションの状態。最初に全体を読み、そのあとはイベントを重ねる。
 * イベントの番号が飛んだら、取りこぼしとして全体を読み直す。
 */
export function useSession(
  sessionId: string | null,
  connection: number | null,
): SessionView {
  const [snapshot, setSnapshot] = useState<SessionSnapshot | null>(null);
  const [branches, setBranches] = useState<SessionView["branches"]>([]);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const reload = useCallback(() => setAttempt((count) => count + 1), []);

  useEffect(() => {
    setSnapshot(null);
    setBranches([]);
    setError(null);
    if (sessionId === null || connection === null) return;
    let disposed = false;
    let current: SessionSnapshot | null = null;
    // 全体を読む間に届いたイベント。読み終えてから、番号が新しいものだけを重ねる
    let queued: Extract<
      Parameters<Parameters<typeof onServerEvent>[0]>[0],
      { type: "session" }
    >[] = [];

    const load = async () => {
      try {
        const [next, branchResult] = await Promise.all([
          rpcCall("session.get", { sessionId }),
          rpcCall("session.branches", { sessionId }),
        ]);
        if (disposed) return;
        current = next;
        for (const event of queued) apply(event);
        queued = [];
        setSnapshot(current);
        setBranches(branchResult.points);
        setError(null);
      } catch (reason) {
        if (!disposed)
          setError(reason instanceof Error ? reason.message : String(reason));
      }
    };

    const apply = (event: (typeof queued)[number]) => {
      if (!current || event.seq <= current.seq) return;
      if (event.seq !== current.seq + 1) {
        current = null;
        void load();
        return;
      }
      current = {
        ...current,
        seq: event.seq,
        entries: event.reset
          ? event.entries
          : merge(current.entries, event.entries),
        state: event.state ?? current.state,
        summary: event.state
          ? {
              ...current.summary,
              status: event.state.status,
              waiting: event.state.permissions.some((item) => !item.stale),
            }
          : current.summary,
      };
    };

    const off = onServerEvent((event) => {
      if (event.type === "sessions") {
        rpcCall("session.branches", { sessionId })
          .then((result) => {
            if (!disposed) setBranches(result.points);
          })
          .catch(() => {});
        return;
      }
      if (event.sessionId !== sessionId) return;
      if (!current) {
        queued.push(event);
        return;
      }
      apply(event);
      if (current) setSnapshot(current);
    });
    void load();
    return () => {
      disposed = true;
      off();
    };
  }, [sessionId, connection, attempt]);

  return { snapshot, branches, error, reload };
}
