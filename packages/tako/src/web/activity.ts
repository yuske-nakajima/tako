import { useEffect, useRef, useState } from "react";
import type { SessionSummary } from "../shared/rpc-contract.js";

/**
 * 一覧の色の印で示す、セッションの様子。
 * done は、返答が出たあとにまだ開いていない会話。
 */
export type Activity = "working" | "waiting" | "done" | "idle" | "stopped";

export function activityOf(session: SessionSummary, unread: boolean): Activity {
  if (session.waiting) return "waiting";
  if (session.status === "running") return "working";
  if (session.status === "stopped") return "stopped";
  return unread ? "done" : "idle";
}

/**
 * 開いていない間に動き終えたセッション。開いたら外す。
 * ブラウザーで見ていた間の変化だけを数え、読み直すと空から始める。
 */
export function useUnread(
  sessions: SessionSummary[],
  selected: string | null,
): Set<string> {
  const [unread, setUnread] = useState<Set<string>>(() => new Set());
  const previous = useRef(new Map<string, SessionSummary["status"]>());

  useEffect(() => {
    const finished = sessions.filter(
      (session) =>
        session.id !== selected &&
        session.status === "idle" &&
        previous.current.get(session.id) === "running",
    );
    previous.current = new Map(
      sessions.map((session) => [session.id, session.status]),
    );
    setUnread((current) => {
      const next = new Set(
        [...current].filter(
          (id) => id !== selected && previous.current.has(id),
        ),
      );
      for (const session of finished) next.add(session.id);
      return next.size === current.size &&
        [...next].every((id) => current.has(id))
        ? current
        : next;
    });
  }, [sessions, selected]);

  return unread;
}
