import {
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { pluginToolOf } from "../shared/plugin-tool.js";
import type {
  Entry,
  Image,
  PermissionMode,
  SessionSnapshot,
  SessionStatus,
  SessionSummary,
  SlashCommand,
  Workspace,
} from "../shared/rpc-contract.js";
import { BranchList } from "./BranchList.js";
import { BranchSwitcher } from "./BranchSwitcher.js";
import { Composer } from "./Composer.js";
import { EntryView } from "./EntryView.js";
import { joinHistory } from "./history.js";
import { type Translate, useT } from "./i18n.js";
import { McpAppFrame } from "./McpAppFrame.js";
import { type PermissionAnswer, PermissionPrompt } from "./PermissionPrompt.js";
import { RenameField } from "./RenameField.js";
import { PluginsContext, RendererFrame, rendererFor } from "./RendererFrame.js";
import {
  CopyButton,
  resumeCommand,
  SessionStatusPanel,
} from "./SessionStatusPanel.js";
import { SetupNotice } from "./SetupNotice.js";
import { ShowViewCard, shownView } from "./ShowView.js";
import { TaskList } from "./TaskList.js";
import { groupTurns, toolCounts } from "./turns.js";
import type { EarlierHistory } from "./useSessions.js";

/** 末尾からこの距離の内にいるときだけ、増えた文に合わせて下へ送る。 */
const FOLLOW_THRESHOLD_PX = 48;
/** 先頭からこの距離まで遡ったら、要約より前の会話を読む。 */
const EARLIER_THRESHOLD_PX = 400;

/** 読んでいる位置。いちばん上に見えている行と、その画面での高さ。 */
interface ReadingPosition {
  row: Element | null;
  top: number;
  fromBottom: number;
}

function readingPosition(scroller: HTMLElement): ReadingPosition {
  const edge = scroller.getBoundingClientRect().top;
  const row =
    [...scroller.querySelectorAll(":scope > :not(.earlier-history)")].find(
      (element) => element.getBoundingClientRect().bottom > edge,
    ) ?? null;
  return {
    row,
    top: row?.getBoundingClientRect().top ?? 0,
    fromBottom: scroller.scrollHeight - scroller.scrollTop,
  };
}

/** 読んでいた行が同じ高さに見えるように戻す。行がなくなっていれば、末尾からの距離で戻す。 */
function restorePosition(scroller: HTMLElement, position: ReadingPosition) {
  if (position.row?.isConnected)
    scroller.scrollTop +=
      position.row.getBoundingClientRect().top - position.top;
  else scroller.scrollTop = scroller.scrollHeight - position.fromBottom;
}

const NO_HISTORY: EarlierHistory = {
  entries: [],
  more: false,
  loading: false,
  failed: false,
  load: () => {},
};

export interface ConversationActions {
  onSend: (text: string, images: Image[]) => Promise<void> | void;
  onShell: (command: string) => Promise<void> | void;
  onStopShell: (runId: string) => void;
  onInterrupt: () => void;
  onModeChange: (mode: PermissionMode) => void;
  onModelChange: (model: string | null) => void;
  onResume: () => void;
  onAnswer: (requestId: string, answer: PermissionAnswer) => void;
  onFork: (messageId: string) => void;
  onStopTask: (taskId: string) => void;
  onSwitch: (sessionId: string) => void;
  onClose: () => void;
  onRename: (title: string) => Promise<void> | void;
  onLoadStatus: () => Promise<SessionStatus>;
  onLoadCommands: () => Promise<SlashCommand[]>;
}

/** チャットの欄に出すときの違い。見出し、`!`、ターミナルは出さない。 */
export interface ChatSlot {
  /** 入力欄から送る。画面で選んだ内容を添える。 */
  onSend: ConversationActions["onSend"];
  /** 入力欄の上に出す札。 */
  attachment: ReactNode;
  /** 会話を続けられない理由。 */
  stoppedReason: string | null;
}

/** 入力欄で打つと、claude に送らずに tako の状態の欄を開く。 */
const STATUS_COMMAND = "/status";

/** cwd の概要を 1 行にする。読めない項目は出さない。 */
export function workspaceText(workspace: Workspace, t: Translate): string {
  if (!workspace.readable) return t("workspace.unreadable");
  const parts: string[] = [];
  if (workspace.branch)
    parts.push(t("workspace.branch", { branch: workspace.branch }));
  if (workspace.readmeTitle)
    parts.push(t("workspace.readme", { title: workspace.readmeTitle }));
  if (workspace.entryCount !== null)
    parts.push(t("workspace.entries", { count: workspace.entryCount }));
  return parts.join(" · ");
}

/**
 * 1 つのセッションの会話。読んでいる位置が末尾にあるときだけ下へ送り、
 * 遡って読んでいる間や文を選んでいる間は、位置を動かさない。
 */
export function Conversation({
  snapshot,
  history = NO_HISTORY,
  branches,
  sessions = [],
  actions,
  terminal = false,
  onOpenTerminal = () => {},
  chat,
  children,
}: {
  snapshot: SessionSnapshot;
  /** 要約より前の会話。 */
  history?: EarlierHistory;
  branches: { messageId: string; sessionIds: string[] }[];
  /** 開いているセッション。同じ会話から分かれたものを、先頭に並べる。 */
  sessions?: SessionSummary[];
  actions: ConversationActions;
  /** ターミナルを開ける。 */
  terminal?: boolean;
  onOpenTerminal?: () => void;
  chat?: ChatSlot;
  /** 入力欄の上に出す。開いたターミナルなど。 */
  children?: ReactNode;
}) {
  const t = useT();
  const scroller = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const { state, summary, workspace } = snapshot;
  const entries = useMemo(
    () => joinHistory(history.entries, snapshot.entries),
    [history.entries, snapshot.entries],
  );
  // 要約より前の返答からは枝分かれしない
  const forkable = useMemo(
    () => new Set(snapshot.entries.map((entry) => entry.id)),
    [snapshot.entries],
  );
  // 前の会話を足すと読んでいる位置がずれるので、足す前の位置を取っておく
  const shownHistory = useRef(history.entries);
  const position = useRef<ReadingPosition | null>(null);
  if (shownHistory.current !== history.entries) {
    shownHistory.current = history.entries;
    if (scroller.current && !following.current)
      position.current = readingPosition(scroller.current);
  }
  const pending = state.permissions.filter((request) => !request.stale);
  const waitingTools = new Set(pending.map((request) => request.toolUseId));
  const [renaming, setRenaming] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const plugins = useContext(PluginsContext);
  const rendererOf = (entry: Entry) =>
    rendererFor(plugins, entry, waitingTools.has(entry.id));
  // プラグインのツールと、プラグインが描く出力は画面を出す。まとめて閉じると画面が読み直されて消えるので、まとめない
  const rows = groupTurns(
    entries,
    state.status === "running" || pending.length > 0,
    (entry) =>
      (entry.kind === "tool" && pluginToolOf(entry.name) !== null) ||
      shownView(entry) !== null ||
      rendererOf(entry) !== null,
  );
  const send = (text: string, images: Image[]) => {
    if (text.trim() === STATUS_COMMAND && images.length === 0) {
      setStatusOpen(true);
      return;
    }
    return (chat ?? actions).onSend(text, images);
  };
  // ボタンは、会話がそこから先に進んでいない間だけ押せる
  const lastUser = entries.findLastIndex((entry) => entry.kind === "user");
  const actionable = new Set(
    state.status === "idle" && pending.length === 0
      ? entries.slice(lastUser + 1)
      : [],
  );

  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const before = position.current;
    position.current = null;
    if (!following.current) {
      if (before) restorePosition(element, before);
      return;
    }
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed) return;
    element.scrollTop = element.scrollHeight;
  });

  /** 先頭の近くにいれば、前の会話を読む。失敗したあとは、ボタンを押したときだけ読み直す。 */
  const loadNearTop = () => {
    const element = scroller.current;
    if (
      element &&
      element.scrollTop < EARLIER_THRESHOLD_PX &&
      history.more &&
      !history.loading &&
      !history.failed
    )
      history.load();
  };
  // 読んだ区間が短いと、先頭の近くのままスクロールが起きないので、読み終えたときにも確かめる
  useEffect(() => {
    if (!following.current) loadNearTop();
  }, [history.entries, history.loading]);

  const branchAt = new Map(
    branches.map((point) => [point.messageId, point.sessionIds]),
  );
  const entryRow = (entry: Entry) => {
    const shown = shownView(entry);
    if (shown)
      return (
        <div key={entry.id} className="entry-row">
          <ShowViewCard
            view={shown}
            onAction={
              actionable.has(entry)
                ? (message) => actions.onSend(message, [])
                : null
            }
          />
        </div>
      );
    const renderer = rendererOf(entry);
    return (
      <div key={entry.id} className="entry-row">
        <EntryView
          entry={entry}
          onFork={forkable.has(entry.id) ? actions.onFork : undefined}
          onStopShell={actions.onStopShell}
          waiting={waitingTools.has(entry.id)}
          rendered={renderer !== null}
        />
        {entry.kind === "tool" && (
          <McpAppFrame
            entry={entry}
            sessionId={summary.id}
            waiting={waitingTools.has(entry.id)}
          />
        )}
        {renderer && (entry.kind === "tool" || entry.kind === "shell") && (
          <RendererFrame
            key={`${renderer.plugin}${renderer.path}`}
            entry={entry}
            target={renderer}
            sessionId={summary.id}
          />
        )}
        {entry.kind === "assistant" &&
          entry.messageId &&
          branchAt.has(entry.messageId) && (
            <BranchSwitcher
              sessionIds={branchAt.get(entry.messageId) ?? []}
              current={summary.id}
              onSwitch={actions.onSwitch}
            />
          )}
      </div>
    );
  };
  const title = summary.title || t("session.untitled");

  return (
    <section className="conversation" aria-label={summary.title}>
      {!chat && (
        <header className="conversation-head">
          <div className="conversation-title">
            {renaming ? (
              <RenameField
                title={summary.title}
                onRename={actions.onRename}
                onDone={() => setRenaming(false)}
              />
            ) : (
              <h2>
                {title}
                <button
                  type="button"
                  className="small rename-button"
                  aria-label={t("session.renameNamed", { title })}
                  title={t("session.rename")}
                  onClick={() => setRenaming(true)}
                >
                  ✎
                </button>
              </h2>
            )}
            <p className="muted">{summary.cwd}</p>
            {workspace && (
              <p className="workspace-summary">{workspaceText(workspace, t)}</p>
            )}
          </div>
          <div className="conversation-actions">
            <CopyButton
              text={resumeCommand(summary.cwd, summary.id)}
              label={t("session.copyResume")}
            />
            <button
              type="button"
              className="small"
              aria-expanded={statusOpen}
              onClick={() => setStatusOpen((open) => !open)}
            >
              {t("sessionStatus.open")}
            </button>
            <button type="button" className="small" onClick={actions.onClose}>
              {t("session.close")}
            </button>
          </div>
        </header>
      )}
      {statusOpen && (
        <SessionStatusPanel
          summary={summary}
          state={state}
          load={actions.onLoadStatus}
        />
      )}
      {!chat && (
        <BranchList
          sessions={sessions}
          current={summary.id}
          onSwitch={actions.onSwitch}
        />
      )}
      {state.problem && state.problem.kind !== "crashed" && (
        <SetupNotice reason={state.problem.kind} />
      )}
      {state.pluginErrors.length > 0 && (
        <ul className="plugin-errors" role="status">
          {state.pluginErrors.map((error) => (
            <li key={`${error.path}\n${error.message}`}>
              {t("plugins.loadFailed", error)}
            </li>
          ))}
        </ul>
      )}
      <div
        ref={scroller}
        className="conversation-scroll"
        onScroll={(event) => {
          const element = event.currentTarget;
          following.current =
            element.scrollHeight - element.scrollTop - element.clientHeight <
            FOLLOW_THRESHOLD_PX;
          loadNearTop();
        }}
      >
        {history.more && (
          <div className="earlier-history">
            {history.failed && (
              <p className="error" role="alert">
                {t("history.failed")}
              </p>
            )}
            <button
              type="button"
              className="small"
              disabled={history.loading}
              onClick={history.load}
            >
              {t(history.loading ? "history.loading" : "history.load")}
            </button>
          </div>
        )}
        {rows.map((row) =>
          row.kind === "entry" ? (
            entryRow(row.entry)
          ) : (
            <details key={row.id} className="work-group">
              <summary>
                {t("work.summary", {
                  count: row.entries.filter((entry) => entry.kind === "tool")
                    .length,
                })}
                <span className="work-tools">
                  {toolCounts(row.entries)
                    .map(([name, count]) => `${name} ${count}`)
                    .join(" · ")}
                </span>
              </summary>
              <div className="work-entries">{row.entries.map(entryRow)}</div>
            </details>
          ),
        )}
        {state.permissions.map((request) => (
          <PermissionPrompt
            key={request.id}
            request={request}
            onAnswer={(answer) => actions.onAnswer(request.id, answer)}
          />
        ))}
      </div>
      <TaskList tasks={state.tasks} onStop={actions.onStopTask} />
      {children}
      <Composer
        running={state.status === "running"}
        stopped={state.status === "stopped"}
        permissionMode={state.permissionMode}
        unsupportedMode={state.unsupportedMode}
        model={state.model}
        waiting={pending.length}
        terminal={terminal}
        shell={chat === undefined}
        attachment={chat?.attachment}
        stoppedReason={chat?.stoppedReason}
        onSend={send}
        loadCommands={actions.onLoadCommands}
        onShell={actions.onShell}
        onOpenTerminal={onOpenTerminal}
        onInterrupt={actions.onInterrupt}
        onModeChange={actions.onModeChange}
        onModelChange={actions.onModelChange}
        onResume={actions.onResume}
      />
    </section>
  );
}
