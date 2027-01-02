import {
  type CSSProperties,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { rpcCall } from "../shared/rpc-client.js";
import type { Chat, SessionSummary } from "../shared/rpc-contract.js";
import { useUnread } from "./activity.js";
import { ChatButton } from "./ChatButton.js";
import { ChatPanel } from "./ChatPanel.js";
import { I18nProvider, type Translate, useT } from "./i18n.js";
import { CloseIcon } from "./icons.js";
import { ModelsContext } from "./ModelSelect.js";
import { useWindowWidth } from "./media.js";
import { NewSessionDialog } from "./NewSessionForm.js";
import { PluginPanels } from "./PluginPanels.js";
import { PluginsPane } from "./PluginsPane.js";
import { ConfirmationsContext, useHiddenSidebar } from "./panes.js";
import { usePlugins, viewKey } from "./plugins.js";
import { PluginsContext } from "./RendererFrame.js";
import { useRecentlyClosed } from "./recent.js";
import {
  hrefFor,
  migrateLegacyHash,
  type Page,
  paneLocation,
  parsePage,
  updateLocation,
  updatePaneLocation,
  usePlace,
} from "./router.js";
import { SchedulesPane } from "./SchedulesPane.js";
import { SessionPane } from "./SessionPane.js";
import { SessionsTab } from "./SessionsTab.js";
import { SetupNotice } from "./SetupNotice.js";
import { StatusBand } from "./StatusBand.js";
import { SESSIONS_TAB, TabBar } from "./TabBar.js";
import { useAgent } from "./useAgent.js";
import { chatPlace, useChatLayout, useChats } from "./useChat.js";
import { useExternalFeed } from "./useExternal.js";
import { useFilter } from "./useFilter.js";
import { useNewSession } from "./useNewSession.js";
import { usePointing } from "./usePointing.js";
import { useServerStatus } from "./useServerStatus.js";
import { useSessionPlace } from "./useSessionPlace.js";
import { useSessionLists } from "./useSessions.js";
import { restoreTab, useTabs } from "./useTabs.js";
import { useViewing } from "./useViewing.js";

/** チャットを始めるディレクトリーの候補の数。 */
const RECENT_DIRECTORIES = 10;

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

function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  );
}

/** チャットを始めるディレクトリーの候補。新しいものから並べる。 */
function recentDirectories(
  chats: readonly Chat[],
  sessions: readonly { id: string; cwd: string | null }[],
): string[] {
  // リポジトリを決めない会話の場所は、「決めない」で選ぶ
  const undecided = new Set(
    chats.filter(({ repository }) => repository === null).map(({ id }) => id),
  );
  const directories = [...chats, ...sessions].flatMap(({ id, cwd }) =>
    cwd === null || undecided.has(id) ? [] : [cwd],
  );
  return [...new Set(directories)].slice(0, RECENT_DIRECTORIES);
}

export function App() {
  // 子の部品が URL を読む前に、hash の古い URL をパスの URL に置き換え、最後に見ていたタブを書く
  const [restoredTab] = useState(() => {
    migrateLegacyHash();
    return restoreTab();
  });
  return (
    <I18nProvider>
      <TakoApp restoredTab={restoredTab} />
    </I18nProvider>
  );
}

function TakoApp({
  restoredTab,
}: {
  /** 開いたときに、前に見ていたタブとして前に出した画面の鍵。 */
  restoredTab: string | null;
}) {
  const t = useT();
  const status = useServerStatus();
  const connected = status.state === "connected";
  const connection = connected ? status.connection : null;
  const lists = useSessionLists(connection);
  const place = usePlace();
  const route = place.page;
  const filter = useFilter();
  const flushFilter = filter.flush;
  const newCwd = place.params.get("new");
  const dialog = useNewSession(newCwd, flushFilter);
  const { writeBehind, open: openNewSession } = dialog;
  const [sidebarHidden, paneActions] = useHiddenSidebar();

  const inTabs = route.view === "none" || route.view === "session";
  /** 前に出しているプラグインの画面の鍵。会話の画面なら null、タブでない画面なら undefined。 */
  const activeTab = inTabs ? place.params.get("tab") : undefined;
  const activeView = activeTab ?? null;
  const sessionsShown = activeTab === null;
  // 定期実行などの画面からタブに戻るときは、前に開いていた会話に戻る
  const conversation = useRef<Page>({ view: "none" });
  if (inTabs) conversation.current = route;
  const selectTab = useCallback(
    (key: string | null) => {
      flushFilter();
      const replace = writeBehind();
      const { view } = parsePage(window.location.pathname);
      const outside = view === "schedules" || view === "plugins";
      updateLocation(
        {
          ...(outside ? { page: conversation.current } : {}),
          params: {
            tab: key,
            // ダイアログの後ろでタブが移っても、書きかけの文を残す
            ...(replace
              ? { new: new URLSearchParams(window.location.search).get("new") }
              : {}),
          },
        },
        { replace },
      );
    },
    [flushFilter, writeBehind],
  );
  const navigate = useCallback(
    (page: Page, options: { replace?: boolean } = {}) => {
      flushFilter();
      updateLocation({ page }, options);
    },
    [flushFilter],
  );
  const plugins = usePlugins(connection);
  const tabs = useTabs(plugins, activeTab);
  const { setShown } = tabs;
  // 前に見ていた画面がなくなっていたら、会話の画面で始める
  const restoredGone =
    restoredTab !== null &&
    activeView === restoredTab &&
    plugins !== null &&
    !tabs.tabs.some(({ key }) => key === restoredTab);
  useEffect(() => {
    if (restoredGone)
      updateLocation({ params: { tab: null } }, { replace: true });
  }, [restoredGone]);
  // 画面は、選んだタブのある側から入ってくる
  const position = sessionsShown
    ? -1
    : tabs.tabs.findIndex(({ key }) => key === activeView);
  const lastPosition = useRef(position);
  const entering = useRef(1);
  if (lastPosition.current !== position) {
    entering.current = position > lastPosition.current ? 1 : -1;
    lastPosition.current = position;
  }

  const [recent, rememberClosed] = useRecentlyClosed();
  const closed = useCallback(
    ({ id, title, cwd }: SessionSummary) => rememberClosed({ id, title, cwd }),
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
  // 再開のたびに増やし、同じセッションを選んだままでも読み直させる
  const [resumed, setResumed] = useState(0);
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
    }
  };
  /** 一覧にあるセッションは、会話の画面を作り直さずに開き、書きかけの文とターミナルを残す。 */
  const openSession = (sessionId: string) => {
    const open = lists.open.find(({ id }) => id === sessionId);
    if (open && open.status !== "stopped") select(sessionId);
    else void resume(sessionId, { keepPane: open !== undefined });
  };
  const { executable, terminal, models } = useAgent(
    connection,
    newCwd !== null,
  );
  const canStart = connected && Boolean(executable);
  /** プラグインの画面の場所を URL に書く。 */
  const locate = useCallback(
    (view: string, location: string, replace: boolean) => {
      if (paneLocation(view) === location) return;
      flushFilter();
      const inDialog = writeBehind();
      updatePaneLocation(view, location, { replace: replace || inDialog });
    },
    [flushFilter, writeBehind],
  );
  const pointing = usePointing({
    sessionId: selected,
    chatSessionId: chat.sessionId,
    plugins,
    views: { open: tabs.tabs, active: activeView },
    // タブを出さない設定のプラグインも、前に出している間はタブが並ぶ
    show: (view) => selectTab(viewKey(view)),
  });
  const viewing = useViewing(activeView);
  const chatRoom = chatPlace(chat, useWindowWidth());
  const covered = chat.open && chatRoom.overlay;
  const external = useExternalFeed({
    connection,
    open: chat.open,
    overlay: chatRoom.overlay,
    openQuietly: chatActions.openQuietly,
  });
  // 見えていない会話へ、送ったことがわからないまま文を届けない
  const openLinked = useCallback(async () => {
    if (selected !== null || chat.sessionId === null) return;
    chatActions.setOpen(true);
    // 止まった会話は、開き直すまで文を受け取れない
    await rpcCall("chat.open", { sessionId: chat.sessionId });
  }, [selected, chat.sessionId, chatActions]);
  // 会話の画面に移ると送った画面が隠れるので、送れなかった知らせを見せるために、届いてから移る
  const showSent = useCallback(() => {
    const front = new URLSearchParams(window.location.search).get("tab");
    // 送っている間に利用者が別の画面へ移っていたら、連れ戻さない
    if (selected !== null && front === activeView) selectTab(null);
  }, [selected, activeView, selectTab]);
  const pointed = pointing.pending?.requestId ?? null;
  const uncovered = useRef<string | null>(null);
  useEffect(() => {
    // Claude が指し示した場所を、チャットの下に隠したままにしない。
    // 退けるのは依頼ごとに 1 度だけにし、利用者が開き直した欄を閉じない
    if (pointed === null || pointed === uncovered.current) return;
    uncovered.current = pointed;
    if (covered) chatActions.uncover(chatRoom.narrow);
  }, [pointed, covered, chatRoom.narrow, chatActions]);

  // 裏に回した会話は読まれていないので、終わったら印を付ける
  const unread = useUnread(lists.open, sessionsShown ? selected : null);
  const [confirmations, setConfirmations] = useState(0);
  const countConfirmations = useCallback(
    (change: 1 | -1) => setConfirmations((count) => count + change),
    [],
  );
  const inChat = new Set(chats?.map(({ id }) => id));
  // 待っているチャットの会話は、閉じていればチャットのボタンに、利用者が開いた欄ならその会話だけが欄に出る
  const waiting =
    confirmations > 0 ||
    lists.open.some(
      ({ id, waiting }) =>
        waiting &&
        !(chat.open ? !chat.quiet && id === chat.sessionId : inChat.has(id)),
    );
  const finished = [...unread].some((id) => !inChat.has(id));
  const sessionsMark = waiting ? "waiting" : finished ? "done" : null;
  const thinking = [...lists.open, ...(chats ?? [])].some(
    ({ status }) => status === "running",
  );

  const title = pageTitle(route, lists, t);
  useEffect(() => {
    document.title = title ? `${title} · tako` : "tako";
  }, [title]);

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

  return (
    <ModelsContext.Provider value={models}>
      <PluginsContext.Provider value={plugins}>
        <div
          className="app"
          // 全体に重ねたチャットの下の画面は、見えないので操作させない
          inert={covered}
          data-chat={chat.open ? "open" : "closed"}
          style={{ "--chat-column": `${chatRoom.column}px` } as CSSProperties}
        >
          <h1 className="visually-hidden">tako</h1>
          <TabBar
            tabs={[
              {
                key: SESSIONS_TAB,
                title: t("tabs.sessions"),
                plugin: null,
                mark: sessionsShown ? null : sessionsMark,
              },
              ...tabs.tabs.map(({ key, title, plugin }) => ({
                key,
                title,
                plugin,
                mark: pointing.pending?.view === key ? ("busy" as const) : null,
              })),
            ]}
            active={sessionsShown ? SESSIONS_TAB : activeView}
            onSelect={(key) => selectTab(key === SESSIONS_TAB ? null : key)}
            onMove={tabs.move}
          />
          <div className="app-notices">
            {executable === null && <SetupNotice reason="missing-claude" />}
            {resumeError && (
              <div className="app-error">
                <p className="error" role="alert">
                  {resumeError}
                </p>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={t("dialog.close")}
                  onClick={() => setResumeError(null)}
                >
                  <CloseIcon />
                </button>
              </div>
            )}
          </div>
          <div
            className="stage"
            style={{ "--enter-from": entering.current } as CSSProperties}
          >
            <SessionsTab
              shown={sessionsShown}
              sidebarHidden={sidebarHidden}
              paneActions={paneActions}
              canStart={canStart}
              onNew={() => openNewSession("")}
              list={{
                open: lists.open,
                past: lists.past,
                recent,
                branches: lists.branches,
                starred: lists.starred,
                onStar: async (sessionId, starred) => {
                  await rpcCall("session.star", { sessionId, starred });
                },
                unread,
                selected,
                onSelect: select,
                onResume: resume,
                onRename: async (sessionId, title) => {
                  await rpcCall("session.rename", { sessionId, title });
                },
                onNew: canStart ? openNewSession : undefined,
                filter: place.params.get("q") ?? "",
                filterResync: filter.resync,
                onFilterChange: filter.write,
                // 検索の欄に焦点を移せるよう、先に描き終える
                onSearch: () =>
                  flushSync(() => {
                    if (!sessionsShown) selectTab(null);
                    paneActions.showSidebar();
                  }),
                hrefFor: (sessionId) =>
                  hrefFor({ view: "session", sessionId }, place.params),
              }}
            >
              <ConfirmationsContext.Provider value={countConfirmations}>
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
                ) : (
                  <p className="muted">{t("main.empty")}</p>
                )}
              </ConfirmationsContext.Provider>
            </SessionsTab>
            <PluginPanels
              plugins={plugins}
              panels={tabs.panels}
              active={activeView}
              sessionId={linked}
              sessionCwd={linkedCwd}
              point={pointing.pending}
              onPointed={pointing.finish}
              onLocate={locate}
              onOpenSession={openSession}
              onViewing={viewing.report}
              onMessage={openLinked}
              onMessageSent={showSent}
            />
            {!inTabs && (
              <main className="main page">
                {route.view === "schedules" ? (
                  <SchedulesPane
                    connection={connection}
                    plugins={plugins}
                    onOpenSession={resume}
                  />
                ) : (
                  <PluginsPane plugins={plugins} connected={connected} />
                )}
              </main>
            )}
          </div>
          <StatusBand
            status={status}
            thinking={thinking}
            plugins={plugins}
            hiddenPlugins={tabs.hidden}
            onShowPlugin={(plugin, shown) => {
              setShown(plugin, shown);
              // 出さなくしたタブを、前に出したままにしない
              if (!shown && activeView?.startsWith(`${plugin}/`))
                selectTab(null);
            }}
            page={route}
            params={place.params}
            onNavigate={navigate}
          />
        </div>
        {newCwd !== null && (
          <NewSessionDialog
            key={dialog.key}
            initialCwd={newCwd}
            disabled={!canStart}
            onClose={dialog.close}
            onStart={async (cwd, prompt, mode, model) => {
              const isCurrent = dialog.track();
              const { sessionId } = await rpcCall("session.start", {
                cwd,
                ...(prompt ? { prompt } : {}),
                ...(mode ? { permissionMode: mode } : {}),
                ...(model ? { model } : {}),
              });
              if (isCurrent())
                navigate({ view: "session", sessionId }, { replace: true });
            }}
          />
        )}
        {!chat.open && (
          <ChatButton
            waiting={
              external.waiting +
              (chats?.filter(({ waiting }) => waiting).length ?? 0)
            }
            unseen={external.unseen}
            focus={chatOpened.current}
            onOpen={() => chatActions.setOpen(true)}
          />
        )}
        {chatOpened.current && (
          <ChatPanel
            layout={chat}
            restored={chatRestored.current}
            external={external.items}
            actions={chatActions}
            overlay={chatRoom.overlay}
            narrow={chatRoom.narrow}
            width={chatRoom.width}
            widthLimit={chatRoom.limit}
            chats={chats}
            connection={connection}
            canStart={canStart}
            viewedCwd={viewing.cwd}
            recent={recentDirectories(chats ?? [], [
              ...lists.open,
              ...lists.past,
            ])}
            attached={viewing.attached}
            onDismiss={viewing.dismiss}
          />
        )}
      </PluginsContext.Provider>
    </ModelsContext.Provider>
  );
}
