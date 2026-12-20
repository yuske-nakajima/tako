import { useState } from "react";
import type { PastSession, SessionSummary } from "../shared/rpc-contract.js";
import { type Activity, activityOf } from "./activity.js";
import { type MessageKey, useT } from "./i18n.js";
import { RenameField } from "./RenameField.js";
import type { ClosedSession } from "./recent.js";

const ACTIVITY_LABEL = {
  working: "session.running",
  waiting: "session.waiting",
  done: "session.done",
  idle: "session.idle",
  stopped: "session.stopped",
} as const satisfies Record<Activity, MessageKey>;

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
  unread = new Set(),
  selected,
  onSelect,
  onResume,
  onRename,
}: {
  open: SessionSummary[];
  past: PastSession[];
  /** ブラウザーに覚えた、最近閉じた会話。新しい順。 */
  recent?: ClosedSession[];
  /** 開いていない間に動き終えたセッション。 */
  unread?: Set<string>;
  selected: string | null;
  onSelect: (sessionId: string) => void;
  /** 開いていないセッションを、tako で続ける。 */
  onResume: (sessionId: string) => void;
  onRename?: (sessionId: string, title: string) => Promise<void> | void;
}) {
  const t = useT();
  const [filter, setFilter] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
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
          {open.map((session) => {
            const activity = activityOf(session, unread.has(session.id));
            const title = session.title || t("session.untitled");
            return (
              <li key={session.id} className="session-entry">
                {renaming === session.id && onRename ? (
                  <RenameField
                    title={session.title}
                    onRename={(next) => onRename(session.id, next)}
                    onDone={() => setRenaming(null)}
                  />
                ) : (
                  <>
                    <button
                      type="button"
                      className="session-item"
                      aria-current={
                        session.id === selected ? "page" : undefined
                      }
                      data-activity={activity}
                      onClick={() => onSelect(session.id)}
                    >
                      <span className="session-title">
                        <span className="status-dot" aria-hidden="true" />
                        {title}
                      </span>
                      <span className="session-meta">
                        {t(ACTIVITY_LABEL[activity])}
                        {session.forkOf && ` · ${t("session.branch")}`}
                      </span>
                      <span className="session-cwd">{session.cwd}</span>
                    </button>
                    {onRename && (
                      <button
                        type="button"
                        className="small rename-button"
                        aria-label={t("session.renameNamed", { title })}
                        title={t("session.rename")}
                        onClick={() => setRenaming(session.id)}
                      >
                        ✎
                      </button>
                    )}
                  </>
                )}
              </li>
            );
          })}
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
