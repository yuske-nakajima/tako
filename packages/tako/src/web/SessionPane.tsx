import { useMemo, useRef, useState } from "react";
import { rpcCall } from "../shared/rpc-client.js";
import type { SessionSummary } from "../shared/rpc-contract.js";
import { Conversation, type ConversationActions } from "./Conversation.js";
import { useT } from "./i18n.js";
import { callWithPageToken } from "./shell-auth.js";
import { TerminalPanel } from "./TerminalPanel.js";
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
  const [failure, setFailure] = useState<string | null>(null);
  const [terminalOpen, setTerminalOpen] = useState(false);

  const actions = useMemo<ConversationActions>(() => {
    const run = async <T,>(action: () => Promise<T>) => {
      try {
        const result = await action();
        setFailure(null);
        return result;
      } catch (reason) {
        setFailure(reason instanceof Error ? reason.message : String(reason));
        throw reason;
      }
    };
    const quiet = (action: () => Promise<unknown>) => {
      run(action).catch(() => {});
    };
    return {
      onSend: async (text, images) => {
        await run(() =>
          rpcCall("session.send", {
            sessionId,
            text,
            ...(images.length > 0 ? { images } : {}),
          }),
        );
      },
      onShell: async (command) => {
        await run(() => callWithPageToken("shell.run", { sessionId, command }));
      },
      onStopShell: (runId) =>
        quiet(() => callWithPageToken("shell.stop", { sessionId, runId })),
      onInterrupt: () =>
        quiet(() => rpcCall("session.interrupt", { sessionId })),
      onModeChange: (mode) =>
        quiet(() => rpcCall("session.setPermissionMode", { sessionId, mode })),
      onModelChange: (model) =>
        quiet(() => rpcCall("session.setModel", { sessionId, model })),
      onResume: () => quiet(() => rpcCall("session.resume", { sessionId })),
      onAnswer: (requestId, decision) =>
        quiet(() =>
          rpcCall("permission.respond", { sessionId, requestId, decision }),
        ),
      onFork: (messageId) =>
        quiet(async () => {
          const result = await rpcCall("session.fork", {
            sessionId,
            messageId,
          });
          onNavigate(result.sessionId);
        }),
      onStopTask: (taskId) =>
        quiet(() => rpcCall("session.stopTask", { sessionId, taskId })),
      onSwitch: (next) => onNavigate(next),
      onRename: async (title) => {
        await rpcCall("session.rename", { sessionId, title });
      },
      onLoadStatus: () => rpcCall("session.status", { sessionId }),
      onLoadCommands: async () =>
        (await rpcCall("session.commands", { sessionId })).commands,
      onClose: () =>
        quiet(async () => {
          await rpcCall("session.close", { sessionId });
          if (summary.current) onClosed(summary.current);
          onNavigate(null);
        }),
    };
  }, [sessionId, onNavigate, onClosed]);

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
