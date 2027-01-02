import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { rpcCall } from "../shared/rpc-client.js";
import type { Model, SessionSummary } from "../shared/rpc-contract.js";
import { useUnread } from "./activity.js";
import { ChatButton } from "./ChatButton.js";
import { ChatPanel } from "./ChatPanel.js";
import { I18nProvider, LanguageSelect, type Translate, useT } from "./i18n.js";
import { isModKey } from "./keys.js";
import { ModelsContext } from "./ModelSelect.js";
import { NewSessionDialog } from "./NewSessionForm.js";
import {
  DOCK_WIDTH,
  dockShownWidth,
  dockSpace,
  PluginDock,
  PluginViewsNav,
  useDockLayout,
  usePlugins,
  useWindowWidth,
  viewOf,
} from "./PluginDock.js";
import { PluginsPane } from "./PluginsPane.js";
import {
  ConfirmationsContext,
  ExpandToggle,
  restored,
  SidebarToggle,
  useHiddenPanes,
} from "./panes.js";
import { PluginsContext } from "./RendererFrame.js";
import { useRecentlyClosed } from "./recent.js";
import {
  hrefFor,
  isPlainClick,
  keepOnReturn,
  listenReturn,
  migrateLegacyHash,
  type Page,
  pagePath,
  paneLocation,
  returnedPanes,
  updateLocation,
  updatePaneLocation,
  usePlace,
} from "./router.js";
import { SchedulesPane } from "./SchedulesPane.js";
import { SessionList } from "./SessionList.js";
import { SessionPane } from "./SessionPane.js";
import { SetupNotice } from "./SetupNotice.js";
import { SidebarResizer, useSidebarWidth } from "./SidebarResizer.js";
import { TakoMark } from "./TakoMark.js";
import { chatPlace, useChatLayout, useChats } from "./useChat.js";
import { usePointing } from "./usePointing.js";
import { type ServerStatus, useServerStatus } from "./useServerStatus.js";
import { useSessionPlace } from "./useSessionPlace.js";
import { useSessionLists } from "./useSessions.js";
import { useViewing } from "./useViewing.js";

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

/** チャットを始めるディレクトリーの候補の数。 */
const RECENT_DIRECTORIES = 10;

const FILTER_DELAY_MS = 300;
/** モデルの一覧を読めなかったときに、聞き直すまでの長さ。 */
const MODELS_RETRY_MS = 60_000;

/** ページの題名。会話の画面では、その会話の題名にする。 */
function pageTitle(
  page: Page,
  lists: { open: SessionSummary[]; past: { id: string; title: string }[] },
  t: Translate,
): string | null {
  switch (page.view) {
    case "schedules":
      return t("nav.schedules");
    case "plugins":
      return t("nav.plugins");
    case "session": {
      const found =
        lists.open.find((session) => session.id === page.sessionId) ??
        lists.past.find((session) => session.id === page.sessionId);
      return found?.title || null;
    }
    case "none":
      return null;
  }
}

/** 画面を移るリンク。ふつうの押下はページを読み直さずに移り、修飾キー付きの押下は新しいタブなどで開く。 */
function PageLink({
  page,
  params,
  current,
  className,
  onNavigate,
  children,
}: {
  page: Page;
  params: URLSearchParams;
  current: boolean;
  className: string;
  onNavigate: (page: Page) => void;
  children: ReactNode;
}) {
  return (
    <a
      className={className}
      href={hrefFor(page, params)}
      aria-current={current ? "page" : undefined}
      onClick={(event) => {
        if (!isPlainClick(event)) return;
        event.preventDefault();
        onNavigate(page);
      }}
    >
      {children}
    </a>
  );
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
  // 子の部品が URL を読む前に、hash の古い URL をパスの URL に置き換える
  useState(migrateLegacyHash);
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
  const place = usePlace();
  const route = place.page;
  const filter = place.params.get("q") ?? "";
  // 打つたびに URL を書き換えると、ブラウザーが履歴の操作の回数を制限するので、打ち終えてから書く。
  // 書く前に履歴を積むときは先に今の項目へ書き、戻る・進むで項目が替わったときは書かずに捨てる
  const pendingFilter = useRef<{
    value: string;
    timer: ReturnType<typeof setTimeout>;
  } | null>(null);
  const flushFilter = useCallback(() => {
    const pending = pendingFilter.current;
    if (!pending) return;
    clearTimeout(pending.timer);
    pendingFilter.current = null;
    updateLocation({ params: { q: pending.value || null } }, { replace: true });
  }, []);
  const writeFilter = useCallback(
    (next: string) => {
      if (pendingFilter.current) clearTimeout(pendingFilter.current.timer);
      pendingFilter.current = {
        value: next,
        timer: setTimeout(flushFilter, FILTER_DELAY_MS),
      };
    },
    [flushFilter],
  );
  const [dock, dockActions] = useDockLayout();
  const [hiddenPanes, paneActions] = useHiddenPanes();
  // 戻る・進むのたびに増やし、検索の欄を移った先の URL の文字にそろえさせる
  const [filterResync, setFilterResync] = useState(0);
  useEffect(() => {
    const discard = () => {
      if (pendingFilter.current) clearTimeout(pendingFilter.current.timer);
      pendingFilter.current = null;
    };
    const off = listenReturn((from, to) => {
      const written =
        pendingFilter.current?.value ?? from.place.params.get("q");
      discard();
      const { moved, kept, inPanes } = returnedPanes(from, to);
      if (pagePath(from.place.page) !== pagePath(to.place.page))
        paneActions.restore();
      // ペインの中を移っただけなら、検索の文字は変えない
      keepOnReturn(kept, inPanes ? { q: written || null } : {});
      if (!inPanes) setFilterResync((count) => count + 1);
      // 閉じた画面や裏の画面の場所に来たときは、前に出して見せる
      const shown = moved.find((key) => key in to.panes);
      if (inPanes && shown) dockActions.show(viewOf(shown));
    });
    return () => {
      off();
      discard();
    };
  }, [dockActions, paneActions]);
  const navigate = useCallback(
    (page: Page, options: { replace?: boolean } = {}) => {
      flushFilter();
      updateLocation({ page }, options);
      // 移った先は会話の画面の場所に出るので、隠していれば出す
      paneActions.restore();
    },
    [flushFilter, paneActions],
  );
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
  const [chat, chatActions] = useChatLayout();
  // 閉じたまま始めたページでは、会話を動かさない。1 度開いたら、閉じても会話と書きかけの文を残す
  const chatOpened = useRef(chat.open);
  const chatRestored = useRef(chat.open);
  if (chat.open) chatOpened.current = true;
  const chats = useChats(connection);
  // プラグインの画面がつながるセッション。会話の画面を先にする。チャットは閉じていてもつなぐ
  const linked = selected ?? chat.sessionId;
  const linkedCwd = useSessionPlace(
    linked,
    [...lists.open, ...lists.past],
    recent,
    connection,
  );
  const select = useCallback(
    (sessionId: string | null) =>
      navigate(sessionId ? { view: "session", sessionId } : { view: "none" }),
    [navigate],
  );
  const [resumeError, setResumeError] = useState<string | null>(null);
  const resume = async (
    sessionId: string,
    { keepPane = false }: { keepPane?: boolean } = {},
  ) => {
    try {
      await rpcCall("session.resume", { sessionId });
      setResumeError(null);
      select(sessionId);
      if (!keepPane) setResumed((count) => count + 1);
    } catch (error) {
      setResumeError(error instanceof Error ? error.message : String(error));
      // 失敗の知らせは左の欄に出る
      paneActions.showSidebar();
    }
  };
  /** 一覧にあるセッションは、会話の画面を作り直さずに開き、書きかけの文とターミナルを残す。 */
  const openSession = (sessionId: string) => {
    const open = lists.open.find(({ id }) => id === sessionId);
    if (open && open.status !== "stopped") select(sessionId);
    else void resume(sessionId, { keepPane: open !== undefined });
  };
  const [executable, setExecutable] = useState<string | null | undefined>();
  const [terminal, setTerminal] = useState(false);
  const [models, setModels] = useState<Model[]>([]);
  // 再開のたびに増やし、同じセッションを選んだままでも読み直させる
  const [resumed, setResumed] = useState(0);
  /** 新しいセッションのダイアログ。URL の ?new= に、ディレクトリーの欄に入れておく値を持つ。 */
  const newCwd = place.params.get("new");
  // 開くたびに増やす。始めている間に閉じたり開き直したりしたダイアログに、前の開始の結果を効かせない
  const dialogOpening = useRef(0);
  const dialogInUrl = useRef(newCwd !== null);
  /** 開始の結果を効かせてよいダイアログが開いているか。 */
  const dialogOpen = useRef(newCwd !== null);
  // このページで履歴に積んだダイアログか。積んだものは、閉じるときに履歴から戻して外す
  const dialogPushed = useRef(false);
  // 閉じ始めたか。履歴から戻すと、popstate が届くまでダイアログが残るので、その間の閉じる操作と開始の結果を受けない
  const dialogClosing = useRef(false);
  if (newCwd !== null && !dialogInUrl.current) dialogOpening.current += 1;
  dialogInUrl.current = newCwd !== null;
  if (newCwd === null) {
    dialogPushed.current = false;
    dialogClosing.current = false;
  }
  dialogOpen.current = newCwd !== null && !dialogClosing.current;
  const openNewSession = useCallback(
    (cwd: string) => {
      flushFilter();
      if (updateLocation({ params: { new: cwd } })) dialogPushed.current = true;
    },
    [flushFilter],
  );
  const closeNewSession = () => {
    if (dialogClosing.current) return;
    dialogClosing.current = true;
    dialogOpen.current = false;
    if (dialogPushed.current) {
      dialogPushed.current = false;
      window.history.back();
      return;
    }
    updateLocation({ params: { new: null } }, { replace: true });
    // ブラウザーが書き換えを断ったときは、開いたままにして、もう一度閉じられるようにする
    if (new URLSearchParams(window.location.search).has("new")) {
      dialogClosing.current = false;
      dialogOpen.current = true;
    }
  };
  /** ペインの画面の場所を URL に書く。 */
  const locate = useCallback(
    (view: string, location: string, replace: boolean) => {
      if (paneLocation(view) === location) return;
      flushFilter();
      const inDialog = new URLSearchParams(window.location.search).has("new");
      // ダイアログの履歴に場所を書いたら、閉じるときに履歴から戻すと消えるので、戻さずに閉じさせる
      if (inDialog) dialogPushed.current = false;
      updatePaneLocation(view, location, { replace: replace || inDialog });
    },
    [flushFilter],
  );
  const canStart = connected && Boolean(executable);
  const [sidebarWidth, setSidebarWidth] = useSidebarWidth();
  const plugins = usePlugins(connection);
  const pointing = usePointing({
    sessionId: selected,
    chatSessionId: chat.sessionId,
    plugins,
    layout: dock,
    actions: dockActions,
  });
  const docked = dock.open.length > 0;
  const viewing = useViewing(dock);
  const fullWidth = useWindowWidth();
  const chatRoom = chatPlace(chat, fullWidth);
  const windowWidth = fullWidth - chatRoom.column;
  const covered = chat.open && chatRoom.overlay;
  const showLinkedChat = useCallback(async () => {
    if (selected !== null || chat.sessionId === null) return;
    // 見えていない会話へ、送ったことがわからないまま文を届けない
    chatActions.setOpen(true);
    // 止まった会話は、開き直すまで文を受け取れない
    await rpcCall("chat.open", { sessionId: chat.sessionId });
  }, [selected, chat.sessionId, chatActions]);
  const pointed = pointing.pending?.requestId ?? null;
  const uncovered = useRef<string | null>(null);
  useEffect(() => {
    // Claude が指し示した場所を、チャットの下に隠したままにしない。
    // 退けるのは依頼ごとに 1 度だけにし、利用者が開き直した欄を閉じない
    if (pointed === null || pointed === uncovered.current) return;
    uncovered.current = pointed;
    if (covered) chatActions.uncover(chatRoom.narrow);
  }, [pointed, covered, chatRoom.narrow, chatActions]);
  const sidebarHidden = hiddenPanes.sidebar;
  const expanded = hiddenPanes.main && docked;
  // 隠した会話は読まれていないので、終わったら一覧に印を付ける
  const unread = useUnread(lists.open, expanded ? null : selected);
  // 広げたペインをすべて閉じたら、会話の画面を戻す
  useEffect(() => {
    if (!docked) paneActions.restore();
  }, [docked, paneActions]);
  const sidebarButton = useRef<HTMLButtonElement>(null);
  const refocusSidebarButton = useRef(false);
  // ボタンは欄とともに別の場所へ移るので、押した人の焦点を移った先に付け直す
  useLayoutEffect(() => {
    if (!refocusSidebarButton.current) return;
    refocusSidebarButton.current = false;
    sidebarButton.current?.focus();
  }, [sidebarHidden]);
  const sidebarToggle = (
    <SidebarToggle
      hidden={sidebarHidden}
      disconnected={status.state === "disconnected"}
      buttonRef={sidebarButton}
      onToggle={() => {
        refocusSidebarButton.current = true;
        paneActions.toggleSidebar();
      }}
    />
  );
  // 広げたペインは、この配置の上に重ねる。会話の画面の大きさが変わらず、読んでいる位置とターミナルの桁数を保てる
  const railed = restored(hiddenPanes).sidebar;
  const space = dockSpace(windowWidth, railed ? null : sidebarWidth);
  const [confirmations, setConfirmations] = useState(0);
  const countConfirmations = useCallback(
    (change: 1 | -1) => setConfirmations((count) => count + change),
    [],
  );
  // 左の欄と会話の画面を残すと右に収まらないときは、ペインを会話の下に並べる
  const appClass = [
    "app",
    docked && "with-dock",
    docked && space < DOCK_WIDTH.min && "dock-below",
    expanded && "dock-expanded",
    expanded && sidebarHidden && "dock-full",
    railed && "sidebar-hidden",
    !chat.open && "chat-closed",
  ]
    .filter(Boolean)
    .join(" ");
  const recentDirectories = [
    ...new Set(
      [
        // リポジトリを決めない会話の場所は、「決めない」で選ぶ
        ...(chats ?? []).filter(({ repository }) => repository !== null),
        ...lists.open,
        ...lists.past,
      ].flatMap(({ id, cwd }) =>
        cwd === null ||
        chats?.some((item) => item.id === id && item.repository === null)
          ? []
          : [cwd],
      ),
    ),
  ].slice(0, RECENT_DIRECTORIES);
  const title = pageTitle(route, lists, t);
  useEffect(() => {
    document.title = title ? `${title} · tako` : "tako";
  }, [title]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat || !isModKey(event, "b")) return;
      event.preventDefault();
      const focused = document.activeElement;
      refocusSidebarButton.current =
        focused !== null &&
        (focused === sidebarButton.current ||
          focused.closest(".sidebar") !== null);
      paneActions.toggleSidebar();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [paneActions]);

  // ⌘N はブラウザーが新しい窓に使い、ページに渡さないので、Option+N（Alt+N）で開く。
  // Mac の Option+N は ñ などを打つ合成のキーなので、文字を打つ欄の中では受けない
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.code !== "KeyN") return;
      if (isEditable(event.target)) return;
      if (!event.altKey || event.metaKey || event.ctrlKey || event.shiftKey)
        return;
      event.preventDefault();
      if (!new URLSearchParams(window.location.search).has("new"))
        openNewSession("");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openNewSession]);

  useEffect(() => {
    if (connection === null) return;
    rpcCall("agent.status", {})
      .then((result) => {
        setExecutable(result.executable);
        // claude がないという案内は左の欄に出る
        if (result.executable === null) paneActions.showSidebar();
        setTerminal(result.terminal);
      })
      .catch(() => {});
  }, [connection, paneActions]);

  // 一覧はサーバーが覚えているので、始めるダイアログを開くたびに聞き直してよい
  const choosing = newCwd !== null;
  useEffect(() => {
    if (connection === null || !executable) return;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let active = true;
    const ask = async () => {
      const models = await rpcCall("agent.models", {}).then(
        (result) => result.models,
        () => null,
      );
      if (!active) return;
      // 読めないあいだは、前に読めた一覧を残す
      if (models) setModels(models);
      else retry = setTimeout(ask, MODELS_RETRY_MS);
    };
    void ask();
    return () => {
      active = false;
      clearTimeout(retry);
    };
  }, [connection, executable, choosing]);

  return (
    <ModelsContext.Provider value={models}>
      <div
        className={appClass}
        // 全体に重ねたチャットの下の画面は、見えないので操作させない
        inert={covered}
        style={
          {
            "--sidebar-width": `${sidebarWidth}px`,
            "--chat-column": `${chatRoom.column}px`,
            "--dock-width": `${dockShownWidth(dock.width, space)}px`,
          } as CSSProperties
        }
      >
        {railed && (
          <div className="sidebar-rail">{!expanded && sidebarToggle}</div>
        )}
        <aside
          className="sidebar"
          hidden={railed}
          inert={sidebarHidden && !railed}
        >
          <SidebarResizer width={sidebarWidth} onResize={setSidebarWidth} />
          <div className="sidebar-top">
            <header className="brand">
              <TakoMark waiting={!connected} highlight={connected} />
              <div>
                <h1>tako</h1>
                <p role="status">{statusText(status, t)}</p>
              </div>
              {!sidebarHidden && sidebarToggle}
            </header>
            <LanguageSelect />
            <PageLink
              className="nav-item"
              page={{ view: "schedules" }}
              params={place.params}
              current={route.view === "schedules"}
              onNavigate={navigate}
            >
              {t("nav.schedules")}
            </PageLink>
            <PageLink
              className="nav-item"
              page={{ view: "plugins" }}
              params={place.params}
              current={route.view === "plugins"}
              onNavigate={navigate}
            >
              {t("nav.plugins")}
            </PageLink>
            {executable === null && <SetupNotice reason="missing-claude" />}
            <button
              type="button"
              className="new-session-button"
              disabled={!canStart}
              aria-keyshortcuts="Alt+N"
              onClick={() => openNewSession("")}
            >
              {t("newSession.open")}
            </button>
          </div>
          {newCwd !== null && (
            <NewSessionDialog
              key={dialogOpening.current}
              initialCwd={newCwd}
              disabled={!canStart}
              onClose={closeNewSession}
              onStart={async (cwd, prompt, mode, model) => {
                const opened = dialogOpening.current;
                const { sessionId } = await rpcCall("session.start", {
                  cwd,
                  ...(prompt ? { prompt } : {}),
                  ...(mode ? { permissionMode: mode } : {}),
                  ...(model ? { model } : {}),
                });
                if (!dialogOpen.current || dialogOpening.current !== opened)
                  return;
                // ダイアログの履歴を、始めたセッションの画面に置き換える
                dialogPushed.current = false;
                navigate({ view: "session", sessionId }, { replace: true });
              }}
            />
          )}
          <div className="sidebar-lists">
            <PluginViewsNav
              plugins={plugins}
              layout={dock}
              onToggle={dockActions.toggle}
            />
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
              onNew={canStart ? openNewSession : undefined}
              filter={filter}
              filterResync={filterResync}
              onFilterChange={writeFilter}
              onSearch={() => flushSync(paneActions.showSidebar)}
              hrefFor={(sessionId) =>
                hrefFor({ view: "session", sessionId }, place.params)
              }
            />
            {resumeError && (
              <p className="error" role="alert">
                {resumeError}
              </p>
            )}
          </div>
        </aside>
        <main className="main" inert={expanded}>
          <ConfirmationsContext.Provider value={countConfirmations}>
            <PluginsContext.Provider value={plugins}>
              {selected ? (
                <SessionPane
                  key={`${selected}:${resumed}`}
                  sessionId={selected}
                  connection={connection}
                  sessions={lists.open}
                  terminal={terminal}
                  onNavigate={select}
                  onResume={() => resume(selected)}
                  onClosed={closed}
                />
              ) : route.view === "schedules" ? (
                <SchedulesPane
                  connection={connection}
                  plugins={plugins}
                  onOpenSession={resume}
                />
              ) : route.view === "plugins" ? (
                <PluginsPane plugins={plugins} connected={connected} />
              ) : (
                <p className="muted">{t("main.empty")}</p>
              )}
            </PluginsContext.Provider>
          </ConfirmationsContext.Provider>
        </main>
        <PluginDock
          plugins={plugins}
          layout={dock}
          actions={dockActions}
          sessionId={linked}
          sessionCwd={linkedCwd}
          space={space}
          expanded={expanded}
          before={sidebarHidden && expanded && sidebarToggle}
          after={
            <ExpandToggle
              expanded={expanded}
              waiting={
                confirmations > 0 ||
                lists.open.some(({ id, waiting }) => id === selected && waiting)
              }
              onToggle={expanded ? paneActions.restore : paneActions.expand}
            />
          }
          point={pointing.pending}
          onPointed={pointing.finish}
          onLocate={locate}
          onOpenSession={openSession}
          onViewing={viewing.report}
          onMessage={showLinkedChat}
        />
      </div>
      {!chat.open && (
        <ChatButton
          waiting={chats?.filter(({ waiting }) => waiting).length ?? 0}
          focus={chatOpened.current}
          onOpen={() => chatActions.setOpen(true)}
        />
      )}
      {chatOpened.current && (
        <PluginsContext.Provider value={plugins}>
          <ChatPanel
            layout={chat}
            restored={chatRestored.current}
            actions={chatActions}
            overlay={chatRoom.overlay}
            narrow={chatRoom.narrow}
            width={chatRoom.width}
            widthLimit={chatRoom.limit}
            chats={chats}
            connection={connection}
            canStart={canStart}
            viewedCwd={viewing.cwd}
            recent={recentDirectories}
            attached={viewing.attached}
            onDismiss={viewing.dismiss}
          />
        </PluginsContext.Provider>
      )}
    </ModelsContext.Provider>
  );
}
