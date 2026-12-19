import type { PastSession, SessionSummary } from "../shared/rpc-contract.js";

const STATUS_LABEL = {
  idle: "Idle",
  running: "Running",
  stopped: "Stopped",
} as const;

/** tako で開いたセッションと、ターミナルなどで始めたセッションの一覧。 */
export function SessionList({
  open,
  past,
  selected,
  onSelect,
  onResume,
}: {
  open: SessionSummary[];
  past: PastSession[];
  selected: string | null;
  onSelect: (sessionId: string) => void;
  /** tako の外で始めたセッションを、tako で続ける。 */
  onResume: (sessionId: string) => void;
}) {
  return (
    <div className="session-list">
      <h2>Sessions</h2>
      {open.length === 0 ? (
        <p className="muted">No open sessions.</p>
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
                  {session.title || "Untitled"}
                </span>
                <span className="session-meta">
                  {session.waiting
                    ? "Waiting for you"
                    : STATUS_LABEL[session.status]}
                  {session.forkOf && " · branch"}
                </span>
                <span className="session-cwd">{session.cwd}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {past.length > 0 && (
        <details>
          <summary>Other sessions ({past.length})</summary>
          <ul>
            {past.map((session) => (
              <li key={session.id}>
                <button
                  type="button"
                  className="session-item"
                  disabled={!session.cwd}
                  onClick={() => onResume(session.id)}
                >
                  <span className="session-title">
                    {session.title || "Untitled"}
                  </span>
                  <span className="session-cwd">{session.cwd ?? ""}</span>
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
