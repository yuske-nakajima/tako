import { useMemo, useState } from "react";
import { rpcCall } from "../shared/rpc-client.js";
import type { Image, Reference } from "../shared/rpc-contract.js";
import type { ConversationActions } from "./Conversation.js";
import { callWithPageToken } from "./shell-auth.js";

/** 会話の操作をサーバーに送る。 */
export function useConversationActions(
  sessionId: string,
  onNavigate: (sessionId: string | null) => void,
  /** セッションを閉じたあと、画面を移る前に呼ぶ。 */
  onClosed: () => void = () => {},
): {
  actions: ConversationActions;
  /** 選んだ内容を添えて送る。添えた内容が Claude に渡ったかを返す。 */
  sendWith: (
    text: string,
    images: Image[],
    reference: Reference | null,
  ) => Promise<boolean>;
  /** 最後の操作が失敗した理由。 */
  failure: string | null;
} {
  const [failure, setFailure] = useState<string | null>(null);
  const handlers = useMemo(() => {
    const run = async <T>(action: () => Promise<T>) => {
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
    const sendWith = async (
      text: string,
      images: Image[],
      reference: Reference | null,
    ) => {
      const { referenced } = await run(() =>
        rpcCall("session.send", {
          sessionId,
          text,
          ...(images.length > 0 ? { images } : {}),
          ...(reference ? { reference } : {}),
        }),
      );
      return referenced;
    };
    const actions: ConversationActions = {
      onSend: async (text, images) => {
        await sendWith(text, images, null);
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
          onClosed();
          onNavigate(null);
        }),
    };
    return { actions, sendWith };
  }, [sessionId, onNavigate, onClosed]);
  return { ...handlers, failure };
}
