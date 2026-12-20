import { useCallback, useEffect, useState } from "react";
import { RpcClientError, rpcCall } from "../shared/rpc-client.js";
import {
  type Entry,
  type PastSession,
  RPC_ERROR,
  type RpcResult,
  type SessionSnapshot,
  type SessionSummary,
} from "../shared/rpc-contract.js";
import { onServerEvent } from "./server-events.js";

export interface SessionLists {
  open: SessionSummary[];
  past: PastSession[];
  branches: Record<string, string | null>;
  starred: string[];
}

/** セッションの一覧。サーバーが変化を知らせるたび、つなぎ直すたびに読み直す。 */
export function useSessionLists(connection: number | null): SessionLists {
  const [lists, setLists] = useState<SessionLists>({
    open: [],
    past: [],
    branches: {},
    starred: [],
  });

  useEffect(() => {
    if (connection === null) return;
    let disposed = false;
    // 遅れて届いた古い応答で、新しい一覧を上書きしない
    let latest = 0;
    const load = async () => {
      const request = ++latest;
      try {
        const next = await rpcCall("session.list", {});
        if (!disposed && request === latest) setLists(next);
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
  /** tako で開いていないセッション。URL から開いたときなど。 */
  missing: boolean;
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
  const [missing, setMissing] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const reload = useCallback(() => setAttempt((count) => count + 1), []);

  useEffect(() => {
    setSnapshot(null);
    setBranches([]);
    setError(null);
    setMissing(false);
    if (sessionId === null || connection === null) return;
    let disposed = false;
    let latestBranches = 0;
    let current: SessionSnapshot | null = null;
    // 全体を読む間に届いたイベント。読み終えてから、番号が新しいものだけを重ねる
    let queued: Extract<
      Parameters<Parameters<typeof onServerEvent>[0]>[0],
      { type: "session" }
    >[] = [];

    let latestLoad = 0;
    const load = async () => {
      const request = ++latestLoad;
      const branchRequest = ++latestBranches;
      try {
        const [next, branchResult] = await Promise.all([
          rpcCall("session.get", { sessionId }),
          rpcCall("session.branches", { sessionId }),
        ]);
        // 読み直しが重なったときは、最後に頼んだものだけを使う
        if (disposed || request !== latestLoad) return;
        current = next;
        for (const event of queued) apply(event);
        queued = [];
        setSnapshot(current);
        if (branchRequest === latestBranches) setBranches(branchResult.points);
        setError(null);
      } catch (reason) {
        if (!disposed && request === latestLoad) {
          setError(reason instanceof Error ? reason.message : String(reason));
          setMissing(
            reason instanceof RpcClientError &&
              reason.code === RPC_ERROR.notFound,
          );
        }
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
        const request = ++latestBranches;
        rpcCall("session.branches", { sessionId })
          .then((result) => {
            if (!disposed && request === latestBranches)
              setBranches(result.points);
          })
          .catch(() => {});
        return;
      }
      if (event.type !== "session" || event.sessionId !== sessionId) return;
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

  return { snapshot, branches, error, missing, reload };
}
