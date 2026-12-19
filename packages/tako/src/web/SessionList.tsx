import { useState } from "react";
import type { PastSession, SessionSummary } from "../shared/rpc-contract.js";
import { useT } from "./i18n.js";
import type { ClosedSession } from "./recent.js";

const STATUS_LABEL = {
  idle: "session.idle",
  running: "session.running",
  stopped: "session.stopped",
} as const;

/** 題名かパスに filter を含むものを残し、cwd が同じものを先に並べる。 */
export function filterSessions<T extends { title: string; cwd: string | null }>(
  sessions: T[],
  filter: string,
  cwd: string | null,
): T[] {
  const needle = filter.trim().toLowerCase();
  const matched = needle
    ? sessions.filter(
        (session) =>
          session.title.toLowerCase().includes(needle) ||
          (session.cwd ?? "").toLowerCase().includes(needle),
      )
    : sessions;
  if (!cwd) return matched;
  return [
    ...matched.filter((session) => session.cwd === cwd),
    ...matched.filter((session) => session.cwd !== cwd),
  ];
}

/** tako で開いたセッション、最近閉じた会話、ターミナルなどで始めたセッションの一覧。 */
export function SessionList({
  open,
  past,
  recent = [],
  selected,
  onSelect,
  onResume,
}: {
  open: SessionSummary[];
  past: PastSession[];
  /** ブラウザーに覚えた、最近閉じた会話。新しい順。 */
  recent?: ClosedSession[];
  selected: string | null;
  onSelect: (sessionId: string) => void;
  /** 開いていないセッションを、tako で続ける。 */
  onResume: (sessionId: string) => void;
}) {
  const t = useT();
  const [filter, setFilter] = useState("");
  const openIds = new Set(open.map((session) => session.id));
  const closed = recent.filter((session) => !openIds.has(session.id));
  const currentCwd =
    open.find((session) => session.id === selected)?.cwd ?? null;
  const others = filterSessions(past, filter, currentCwd);
  return (
    <div className="session-list">
      <h2>{t("sessions.title")}</h2>
      {open.length === 0 ? (
        <p className="muted">{t("sessions.none")}</p>
      ) : (
        <ul>
          {open.map((session) => (
            <li key={session.id}>
              <button
                type="button"
                className="session-item"
                aria-current={session.id === selected ? "page" : undefined}
                data-waiting={session.waiting || undefined}
                onClick={() => onSelect(session.id)}
              >
                <span className="session-title">
                  {session.title || t("session.untitled")}
                </span>
                <span className="session-meta">
                  {session.waiting
                    ? t("session.waiting")
                    : t(STATUS_LABEL[session.status])}
                  {session.forkOf && ` · ${t("session.branch")}`}
                </span>
                <span className="session-cwd">{session.cwd}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {closed.length > 0 && (
        <>
          <h2>{t("sessions.recent")}</h2>
          <ul aria-label={t("sessions.recent")}>
            {closed.map((session) => (
              <li key={session.id}>
                <button
                  type="button"
                  className="session-item"
                  onClick={() => onResume(session.id)}
                >
                  <span className="session-title">
                    {session.title || t("session.untitled")}
                  </span>
                  <span className="session-cwd">{session.cwd}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {past.length > 0 && (
        <details>
          <summary>{t("sessions.others", { count: past.length })}</summary>
          <label className="session-filter">
            <span className="visually-hidden">{t("sessions.filter")}</span>
            <input
              type="search"
              value={filter}
              placeholder={t("sessions.filter")}
              onChange={(event) => setFilter(event.target.value)}
            />
          </label>
          {others.length === 0 ? (
            <p className="muted">{t("sessions.noMatch")}</p>
          ) : (
            <ul>
              {others.map((session) => (
                <li key={session.id}>
                  <button
                    type="button"
                    className="session-item"
                    disabled={!session.cwd}
                    onClick={() => onResume(session.id)}
                  >
                    <span className="session-title">
                      {session.title || t("session.untitled")}
                    </span>
                    <span className="session-cwd">{session.cwd ?? ""}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </details>
      )}
    </div>
  );
}
