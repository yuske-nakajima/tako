import { useCallback, useRef, useState } from "react";
import type { SessionSummary } from "../shared/rpc-contract.js";
import { Conversation } from "./Conversation.js";
import { useT } from "./i18n.js";
import { TerminalPanel } from "./TerminalPanel.js";
import { useConversationActions } from "./useConversationActions.js";
import { useSession } from "./useSessions.js";

/** 選んだセッションを読み、操作をサーバーに送る。 */
export function SessionPane({
  sessionId,
  connection,
  sessions = [],
  terminal,
  onNavigate,
  onResume,
  onClosed = () => {},
}: {
  sessionId: string;
  connection: number | null;
  /** 開いているセッション。同じ会話の枝の一覧に使う。 */
  sessions?: SessionSummary[];
  /** ターミナルを開ける。 */
  terminal: boolean;
  onNavigate: (sessionId: string | null) => void;
  /** tako で開いていないセッションを続ける。URL から開いたときに出す。 */
  onResume?: () => void;
  /** 発言のあるセッションを閉じた。閉じる前の概要を渡す。 */
  onClosed?: (summary: SessionSummary) => void;
}) {
  const t = useT();
  const { snapshot, history, branches, error, missing } = useSession(
    sessionId,
    connection,
  );
  // 閉じたあとに、閉じる前の題名と cwd を覚えるため。発言のない会話は claude が保存せず開き直せないので覚えない
  const summary = useRef<SessionSummary | null>(null);
  if (snapshot)
    summary.current = snapshot.entries.some(
      (entry) => entry.kind === "user" || entry.kind === "compaction",
    )
      ? snapshot.summary
      : null;
  const [terminalOpen, setTerminalOpen] = useState(false);
  const rememberClosed = useCallback(() => {
    if (summary.current) onClosed(summary.current);
  }, [onClosed]);
  const { actions, failure } = useConversationActions(
    sessionId,
    onNavigate,
    rememberClosed,
  );

  if (missing && onResume)
    return (
      <div className="not-open">
        <p>{t("session.notOpenHere")}</p>
        <button type="button" onClick={onResume}>
          {t("session.continue")}
        </button>
      </div>
    );
  if (error)
    return (
      <p className="error" role="alert">
        {error}
      </p>
    );
  if (!snapshot) return <p className="muted">{t("main.loading")}</p>;
  return (
    <>
      {failure && (
        <p className="error" role="alert">
          {failure}
        </p>
      )}
      <Conversation
        snapshot={snapshot}
        history={history}
        branches={branches}
        sessions={sessions}
        actions={actions}
        terminal={terminal && !terminalOpen}
        onOpenTerminal={() => setTerminalOpen(true)}
      >
        {terminalOpen && (
          <TerminalPanel
            key={sessionId}
            sessionId={sessionId}
            onClose={() => setTerminalOpen(false)}
          />
        )}
      </Conversation>
    </>
  );
}
