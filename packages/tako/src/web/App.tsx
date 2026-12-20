import {
  type CSSProperties,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { rpcCall } from "../shared/rpc-client.js";
import type { SessionSummary } from "../shared/rpc-contract.js";
import { useUnread } from "./activity.js";
import { I18nProvider, LanguageSelect, type Translate, useT } from "./i18n.js";
import { NewSessionDialog } from "./NewSessionForm.js";
import { useRecentlyClosed } from "./recent.js";
import { SchedulesPane } from "./SchedulesPane.js";
import { SessionList } from "./SessionList.js";
import { SessionPane } from "./SessionPane.js";
import { SetupNotice } from "./SetupNotice.js";
import { SidebarResizer, useSidebarWidth } from "./SidebarResizer.js";
import { TakoMark } from "./TakoMark.js";
import { type ServerStatus, useServerStatus } from "./useServerStatus.js";
import { useSessionLists } from "./useSessions.js";

const SESSION_HASH = /^#\/session\/(.+)$/;
const SCHEDULES_HASH = "#/schedules";

function statusText(status: ServerStatus, t: Translate): string {
  switch (status.state) {
    case "connecting":
      return t("status.connecting");
    case "connected":
      return t("status.connected", { version: status.version });
    case "disconnected":
      return t("status.disconnected");
  }
}

type Route =
  | { view: "session"; sessionId: string }
  | { view: "schedules" }
  | { view: "none" };

function routeFromHash(): Route {
  if (window.location.hash === SCHEDULES_HASH) return { view: "schedules" };
  const match = SESSION_HASH.exec(window.location.hash);
  return match?.[1]
    ? { view: "session", sessionId: decodeURIComponent(match[1]) }
    : { view: "none" };
}

function hashOf(route: Route): string {
  switch (route.view) {
    case "session":
      return `/session/${encodeURIComponent(route.sessionId)}`;
    case "schedules":
      return SCHEDULES_HASH.slice(1);
    case "none":
      return "";
  }
}

/** 開いている画面は URL の hash に持ち、再読み込みしても同じ画面を開く。 */
function useRoute(): [Route, (route: Route) => void] {
  const [route, setRoute] = useState(routeFromHash);
  useEffect(() => {
    const update = () => setRoute(routeFromHash());
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  const navigate = useCallback((next: Route) => {
    window.location.hash = hashOf(next);
    setRoute(next);
  }, []);
  return [route, navigate];
}

function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  );
}

export function App() {
  return (
    <I18nProvider>
      <TakoApp />
    </I18nProvider>
  );
}

function TakoApp() {
  const t = useT();
  const status = useServerStatus();
  const connected = status.state === "connected";
  const connection = connected ? status.connection : null;
  const lists = useSessionLists(connection);
  const [route, navigate] = useRoute();
  const [recent, rememberClosed] = useRecentlyClosed();
  const closed = useCallback(
    (summary: SessionSummary) =>
      rememberClosed({
        id: summary.id,
        title: summary.title,
        cwd: summary.cwd,
      }),
    [rememberClosed],
  );
  const selected = route.view === "session" ? route.sessionId : null;
  const unread = useUnread(lists.open, selected);
  const select = useCallback(
    (sessionId: string | null) =>
      navigate(sessionId ? { view: "session", sessionId } : { view: "none" }),
    [navigate],
  );
  const [resumeError, setResumeError] = useState<string | null>(null);
  const resume = async (sessionId: string) => {
    try {
      await rpcCall("session.resume", { sessionId });
      setResumeError(null);
      select(sessionId);
      setResumed((count) => count + 1);
    } catch (error) {
      setResumeError(error instanceof Error ? error.message : String(error));
    }
  };
  const [executable, setExecutable] = useState<string | null | undefined>();
  const [terminal, setTerminal] = useState(false);
  // 再開のたびに増やし、同じセッションを選んだままでも読み直させる
  const [resumed, setResumed] = useState(0);
  /** 開いている新しいセッションのダイアログと、ディレクトリーの欄に入れておく値。 */
  const [newSession, setNewSession] = useState<{ cwd: string } | null>(null);
  // 始めている間に閉じたり開き直したりしたダイアログに、前の開始の結果を効かせない
  const newSessionRef = useRef(newSession);
  newSessionRef.current = newSession;
  const canStart = connected && Boolean(executable);
  const [sidebarWidth, setSidebarWidth] = useSidebarWidth();

  // ⌘N はブラウザーが新しい窓に使い、ページに渡さないので、Option+N（Alt+N）で開く。
  // Mac の Option+N は ñ などを打つ合成のキーなので、文字を打つ欄の中では受けない
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.code !== "KeyN") return;
      if (isEditable(event.target)) return;
      if (!event.altKey || event.metaKey || event.ctrlKey || event.shiftKey)
        return;
      event.preventDefault();
      setNewSession((current) => current ?? { cwd: "" });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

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
    <div
      className="app"
      style={{ "--sidebar-width": `${sidebarWidth}px` } as CSSProperties}
    >
      <aside className="sidebar">
        <SidebarResizer width={sidebarWidth} onResize={setSidebarWidth} />
        <div className="sidebar-top">
          <header className="brand">
            <TakoMark waiting={!connected} highlight={connected} />
            <div>
              <h1>tako</h1>
              <p role="status">{statusText(status, t)}</p>
            </div>
          </header>
          <LanguageSelect />
          <button
            type="button"
            className="nav-item"
            aria-current={route.view === "schedules" ? "page" : undefined}
            onClick={() => navigate({ view: "schedules" })}
          >
            {t("nav.schedules")}
          </button>
          {executable === null && <SetupNotice reason="missing-claude" />}
          <button
            type="button"
            className="new-session-button"
            disabled={!canStart}
            aria-keyshortcuts="Alt+N"
            onClick={() => setNewSession({ cwd: "" })}
          >
            {t("newSession.open")}
          </button>
        </div>
        {newSession && (
          <NewSessionDialog
            initialCwd={newSession.cwd}
            disabled={!canStart}
            onClose={() => setNewSession(null)}
            onStart={async (cwd, prompt, mode) => {
              const opened = newSession;
              const { sessionId } = await rpcCall("session.start", {
                cwd,
                ...(prompt ? { prompt } : {}),
                ...(mode ? { permissionMode: mode } : {}),
              });
              if (newSessionRef.current !== opened) return;
              setNewSession(null);
              select(sessionId);
            }}
          />
        )}
        <div className="sidebar-lists">
          <SessionList
            open={lists.open}
            past={lists.past}
            recent={recent}
            branches={lists.branches}
            starred={lists.starred}
            onStar={async (sessionId, starred) => {
              await rpcCall("session.star", { sessionId, starred });
            }}
            unread={unread}
            selected={selected}
            onSelect={select}
            onResume={resume}
            onRename={async (sessionId, title) => {
              await rpcCall("session.rename", { sessionId, title });
            }}
            onNew={canStart ? (cwd) => setNewSession({ cwd }) : undefined}
          />
          {resumeError && (
            <p className="error" role="alert">
              {resumeError}
            </p>
          )}
        </div>
      </aside>
      <main className="main">
        {selected ? (
          <SessionPane
            key={`${selected}:${resumed}`}
            sessionId={selected}
            connection={connection}
            sessions={lists.open}
            terminal={terminal}
            onNavigate={select}
            onClosed={closed}
          />
        ) : route.view === "schedules" ? (
          <SchedulesPane connection={connection} onOpenSession={resume} />
        ) : (
          <p className="muted">{t("main.empty")}</p>
        )}
      </main>
    </div>
  );
}
