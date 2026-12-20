import { useCallback, useState } from "react";
import { z } from "zod";

/** ブラウザーに覚える、閉じた会話の数。 */
export const RECENT_LIMIT = 5;
const STORAGE_KEY = "tako.recentlyClosed";

const closedSessionSchema = z.object({
  id: z.string(),
  title: z.string(),
  cwd: z.string(),
});
export type ClosedSession = z.infer<typeof closedSessionSchema>;

function read(): ClosedSession[] {
  try {
    const parsed = z
      .array(closedSessionSchema)
      .safeParse(JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "[]"));
    return parsed.success ? parsed.data.slice(0, RECENT_LIMIT) : [];
  } catch {
    return [];
  }
}

/** 閉じた会話を、新しい順に RECENT_LIMIT 件まで覚える。再読み込みしても残す。 */
export function useRecentlyClosed(): [
  ClosedSession[],
  (session: ClosedSession) => void,
] {
  const [recent, setRecent] = useState(read);
  const remember = useCallback((session: ClosedSession) => {
    setRecent((current) => {
      const next = [
        session,
        ...current.filter((item) => item.id !== session.id),
      ].slice(0, RECENT_LIMIT);
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  }, []);
  return [recent, remember];
}
