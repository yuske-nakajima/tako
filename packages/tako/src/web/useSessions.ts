import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RpcClientError, rpcCall } from "../shared/rpc-client.js";
import {
  type Entry,
  type PastSession,
  RPC_ERROR,
  type RpcResult,
  type SessionSnapshot,
  type SessionSummary,
} from "../shared/rpc-contract.js";
import {
  connectedHistory,
  fillHistory,
  gapBetween,
  type HistoryGap,
  type HistorySegments,
} from "./history.js";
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

/** 要約より前の会話。 */
export interface EarlierHistory {
  /** 読んだ会話。古い順。 */
  entries: Entry[];
  /** まだ読んでいない、さらに前の会話がある。 */
  more: boolean;
  loading: boolean;
  /** 最後に読もうとして失敗した。 */
  failed: boolean;
  /** さらに前の会話を 1 区間読む。 */
  load: () => void;
}

export interface SessionView {
  snapshot: SessionSnapshot | null;
  history: EarlierHistory;
  branches: RpcResult<"session.branches">["points"];
  error: string | null;
  /** tako で開いていないセッション。URL から開いたときなど。 */
  missing: boolean;
  reload: () => void;
}

/** 要約より前の会話を、遡ったときに 1 区間ずつ読む。 */
function useEarlierHistory(
  sessionId: string | null,
  snapshot: SessionSnapshot | null,
) {
  const [segments, setSegments] = useState<HistorySegments>(new Map());
  /** 開いている間に起きた要約の手前で、読めなかった範囲。 */
  const [gaps, setGaps] = useState<HistoryGap[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  // 別のセッションに切り替えたあとに届いた応答を捨てる
  const generation = useRef(0);
  const requested = useRef(false);

  const reset = useCallback(() => {
    generation.current += 1;
    requested.current = false;
    setSegments(new Map());
    setGaps([]);
    setLoading(false);
    setFailed(false);
  }, []);

  const head = snapshot?.earlier ?? null;
  const connected = useMemo(
    () => connectedHistory(segments, head),
    [segments, head],
  );
  const cursor = connected.earlier;
  const gap = gaps[0];

  const read = useCallback(
    (before: string) =>
      rpcCall("session.earlier", { sessionId: sessionId ?? "", before }),
    [sessionId],
  );

  /** 要約の手前を記録から読み、画面に出していた会話と置き換える。 */
  const fill = useCallback(
    async (target: HistoryGap) => {
      const started = generation.current;
      const { filled, missing } = await fillHistory(read, target);
      if (started !== generation.current) return;
      setSegments((current) => {
        const next = new Map([...current, ...filled]);
        // 読めなかった区間には、画面に出していた会話を出しておく
        if (missing !== null && !next.has(missing))
          next.set(missing, target.shown);
        return next;
      });
      setGaps((current) => [
        ...current.filter((item) => item !== target),
        ...(missing === null ? [] : [{ ...target, from: missing }]),
      ]);
      setFailed(missing !== null);
    },
    [read],
  );

  const load = useCallback(() => {
    if ((!gap && cursor === null) || requested.current) return;
    const started = generation.current;
    requested.current = true;
    setLoading(true);
    setFailed(false);
    const loadNext = async (before: string) => {
      const segment = await read(before);
      if (started === generation.current)
        setSegments((current) => new Map(current).set(before, segment));
    };
    (gap ? fill(gap) : loadNext(cursor as string))
      .catch(() => {
        if (started === generation.current) setFailed(true);
      })
      .finally(() => {
        if (started !== generation.current) return;
        requested.current = false;
        setLoading(false);
      });
  }, [read, fill, gap, cursor]);

  /** 会話が置き換わったとき、要約のためなら、それまで出していた会話を前の会話として残す。 */
  const replaced = useCallback(
    (before: SessionSnapshot, next: SessionSnapshot) => {
      const target = gapBetween(before, next);
      if (!target) return;
      setSegments((current) =>
        current.has(target.from)
          ? current
          : new Map(current).set(target.from, target.shown),
      );
      void fill(target);
    },
    [fill],
  );

  const history = useMemo<EarlierHistory>(
    () => ({
      entries: connected.entries,
      more: cursor !== null || gap !== undefined,
      loading,
      failed,
      load,
    }),
    [connected, cursor, gap, loading, failed, load],
  );
  return { history, replaced, reset };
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
  const { history, replaced, reset } = useEarlierHistory(sessionId, snapshot);

  useEffect(() => {
    reset();
    setSnapshot(null);
    setBranches([]);
    setError(null);
    setMissing(false);
    if (sessionId === null || connection === null) return;
    let disposed = false;
    let latestBranches = 0;
    let current: SessionSnapshot | null = null;
    // 番号が飛んで読み直している間も、画面に出している会話
    let shown: SessionSnapshot | null = null;
    const show = (next: SessionSnapshot) => {
      if (shown) replaced(shown, next);
      shown = next;
      setSnapshot(next);
    };
    // 全体を読む間に届いたイベント。読み終えてから、番号が新しいものだけを重ねる
    let queued: Extract<
      Parameters<Parameters<typeof onServerEvent>[0]>[0],
      { type: "session" }
    >[] = [];

    let latestLoad = 0;
    // 開いていないセッションを読んで失敗した。開き直した知らせが届いたら読み直す
    let absent = false;
    const load = async () => {
      const request = ++latestLoad;
      absent = false;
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
        if (current) show(current);
        if (branchRequest === latestBranches) setBranches(branchResult.points);
        setError(null);
        setMissing(false);
      } catch (reason) {
        if (!disposed && request === latestLoad) {
          setError(reason instanceof Error ? reason.message : String(reason));
          absent =
            reason instanceof RpcClientError &&
            reason.code === RPC_ERROR.notFound;
          setMissing(absent);
          // 失敗が届く前に、開き直した知らせが先に届いていた
          if (absent && queued.length > 0) {
            queued = [];
            void load();
          }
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
        earlier: event.reset ? event.earlier : current.earlier,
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
        if (absent) void load();
        queued.push(event);
        return;
      }
      apply(event);
      if (current) show(current);
    });
    void load();
    return () => {
      disposed = true;
      off();
    };
  }, [sessionId, connection, attempt, replaced, reset]);

  return { snapshot, history, branches, error, missing, reload };
}
