import { type ReactNode, useLayoutEffect, useRef } from "react";
import type {
  Image,
  PermissionMode,
  SessionSnapshot,
  SessionSummary,
  Workspace,
} from "../shared/rpc-contract.js";
import { BranchList } from "./BranchList.js";
import { BranchSwitcher } from "./BranchSwitcher.js";
import { Composer } from "./Composer.js";
import { EntryView } from "./EntryView.js";
import { type Translate, useT } from "./i18n.js";
import { type PermissionAnswer, PermissionPrompt } from "./PermissionPrompt.js";
import { SetupNotice } from "./SetupNotice.js";
import { TaskList } from "./TaskList.js";

/** 末尾からこの距離の内にいるときだけ、増えた文に合わせて下へ送る。 */
const FOLLOW_THRESHOLD_PX = 48;

export interface ConversationActions {
  onSend: (text: string, images: Image[]) => Promise<void> | void;
  onShell: (command: string) => Promise<void> | void;
  onStopShell: (runId: string) => void;
  onInterrupt: () => void;
  onModeChange: (mode: PermissionMode) => void;
  onResume: () => void;
  onAnswer: (requestId: string, answer: PermissionAnswer) => void;
  onFork: (messageId: string) => void;
  onStopTask: (taskId: string) => void;
  onSwitch: (sessionId: string) => void;
  onClose: () => void;
}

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
  branches,
  sessions = [],
  actions,
  terminal = false,
  onOpenTerminal = () => {},
  children,
}: {
  snapshot: SessionSnapshot;
  branches: { messageId: string; sessionIds: string[] }[];
  /** 開いているセッション。同じ会話から分かれたものを、先頭に並べる。 */
  sessions?: SessionSummary[];
  actions: ConversationActions;
  /** ターミナルを開ける。 */
  terminal?: boolean;
  onOpenTerminal?: () => void;
  /** 入力欄の上に出す。開いたターミナルなど。 */
  children?: ReactNode;
}) {
  const t = useT();
  const scroller = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const { state, summary, entries, workspace } = snapshot;
  const pending = state.permissions.filter((request) => !request.stale);
  const waitingTools = new Set(pending.map((request) => request.toolUseId));

  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element || !following.current) return;
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed) return;
    element.scrollTop = element.scrollHeight;
  });

  const branchAt = new Map(
    branches.map((point) => [point.messageId, point.sessionIds]),
  );

  return (
    <section className="conversation" aria-label={summary.title}>
      <header className="conversation-head">
        <div>
          <h2>{summary.title || t("session.untitled")}</h2>
          <p className="muted">{summary.cwd}</p>
          {workspace && (
            <p className="workspace-summary">{workspaceText(workspace, t)}</p>
          )}
        </div>
        <button type="button" className="small" onClick={actions.onClose}>
          {t("session.close")}
        </button>
      </header>
      <BranchList
        sessions={sessions}
        current={summary.id}
        onSwitch={actions.onSwitch}
      />
      {state.problem && state.problem.kind !== "crashed" && (
        <SetupNotice reason={state.problem.kind} />
      )}
      <div
        ref={scroller}
        className="conversation-scroll"
        onScroll={(event) => {
          const element = event.currentTarget;
          following.current =
            element.scrollHeight - element.scrollTop - element.clientHeight <
            FOLLOW_THRESHOLD_PX;
        }}
      >
        {entries.map((entry) => (
          <div key={entry.id} className="entry-row">
            <EntryView
              entry={entry}
              onFork={actions.onFork}
              onStopShell={actions.onStopShell}
              waiting={waitingTools.has(entry.id)}
            />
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
        ))}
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
        waiting={pending.length}
        terminal={terminal}
        onSend={actions.onSend}
        onShell={actions.onShell}
        onOpenTerminal={onOpenTerminal}
        onInterrupt={actions.onInterrupt}
        onModeChange={actions.onModeChange}
        onResume={actions.onResume}
      />
    </section>
  );
}
