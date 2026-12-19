import { useCallback, useEffect, useState } from "react";
import { rpcCall } from "../shared/rpc-client.js";
import { NewSessionForm } from "./NewSessionForm.js";
import { SessionList } from "./SessionList.js";
import { SessionPane } from "./SessionPane.js";
import { SetupNotice } from "./SetupNotice.js";
import { TakoMark } from "./TakoMark.js";
import { type ServerStatus, useServerStatus } from "./useServerStatus.js";
import { useSessionLists } from "./useSessions.js";

const SESSION_HASH = /^#\/session\/(.+)$/;

function statusText(status: ServerStatus): string {
  switch (status.state) {
    case "connecting":
      return "Connecting…";
    case "connected":
      return `Connected to tako v${status.version}`;
    case "disconnected":
      return "Disconnected. Run tako to start the server again.";
  }
}

function sessionFromHash(): string | null {
  const match = SESSION_HASH.exec(window.location.hash);
  return match?.[1] ? decodeURIComponent(match[1]) : null;
}

/** 選んだセッションは URL の hash に持ち、再読み込みしても同じセッションを開く。 */
function useSelectedSession(): [string | null, (id: string | null) => void] {
  const [selected, setSelected] = useState(sessionFromHash);
  useEffect(() => {
    const update = () => setSelected(sessionFromHash());
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  const select = useCallback((id: string | null) => {
    window.location.hash = id ? `/session/${encodeURIComponent(id)}` : "";
    setSelected(id);
  }, []);
  return [selected, select];
}

export function App() {
  const status = useServerStatus();
  const connected = status.state === "connected";
  const connection = connected ? status.connection : null;
  const lists = useSessionLists(connection);
  const [selected, select] = useSelectedSession();
  const [executable, setExecutable] = useState<string | null | undefined>();
  const [terminal, setTerminal] = useState(false);
  // 再開のたびに増やし、同じセッションを選んだままでも読み直させる
  const [resumed, setResumed] = useState(0);

  useEffect(() => {
    if (connection === null) return;
    rpcCall("agent.status", {})
      .then((result) => {
        setExecutable(result.executable);
        setTerminal(result.terminal);
      })
      .catch(() => {});
  }, [connection]);

  return (
    <div className="app">
      <aside className="sidebar">
        <header className="brand">
          <TakoMark waiting={!connected} highlight={connected} />
          <div>
            <h1>tako</h1>
            <p role="status">{statusText(status)}</p>
          </div>
        </header>
        {executable === null && <SetupNotice reason="missing-claude" />}
        <NewSessionForm
          disabled={!connected || !executable}
          onStart={async (cwd, prompt) => {
            const { sessionId } = await rpcCall("session.start", {
              cwd,
              prompt,
            });
            select(sessionId);
          }}
        />
        <SessionList
          open={lists.open}
          past={lists.past}
          selected={selected}
          onSelect={select}
          onResume={async (sessionId) => {
            try {
              await rpcCall("session.resume", { sessionId });
              select(sessionId);
              setResumed((count) => count + 1);
            } catch {}
          }}
        />
      </aside>
      <main className="main">
        {selected ? (
          <SessionPane
            key={`${selected}:${resumed}`}
            sessionId={selected}
            connection={connection}
            terminal={terminal}
            onNavigate={select}
          />
        ) : (
          <p className="muted">Start a session or pick one from the list.</p>
        )}
      </main>
    </div>
  );
}
