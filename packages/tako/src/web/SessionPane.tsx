import { useMemo, useState } from "react";
import { rpcCall } from "../shared/rpc-client.js";
import { Conversation, type ConversationActions } from "./Conversation.js";
import { callWithPageToken } from "./shell-auth.js";
import { TerminalPanel } from "./TerminalPanel.js";
import { useSession } from "./useSessions.js";

/** 選んだセッションを読み、操作をサーバーに送る。 */
export function SessionPane({
  sessionId,
  connection,
  terminal,
  onNavigate,
}: {
  sessionId: string;
  connection: number | null;
  /** ターミナルを開ける。 */
  terminal: boolean;
  onNavigate: (sessionId: string | null) => void;
}) {
  const { snapshot, branches, error } = useSession(sessionId, connection);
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
      onSend: async (text) => {
        await run(() => rpcCall("session.send", { sessionId, text }));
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
      onClose: () =>
        quiet(async () => {
          await rpcCall("session.close", { sessionId });
          onNavigate(null);
        }),
    };
  }, [sessionId, onNavigate]);

  if (error)
    return (
      <p className="error" role="alert">
        {error}
      </p>
    );
  if (!snapshot) return <p className="muted">Loading…</p>;
  return (
    <>
      {failure && (
        <p className="error" role="alert">
          {failure}
        </p>
      )}
      <Conversation
        snapshot={snapshot}
        branches={branches}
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
