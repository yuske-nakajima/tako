import { type ReactNode, useEffect, useState } from "react";
import { rpcCall } from "../shared/rpc-client.js";
import type { Image, Reference } from "../shared/rpc-contract.js";
import { Conversation } from "./Conversation.js";
import { useT } from "./i18n.js";
import { useRepository } from "./useChat.js";
import { useConversationActions } from "./useConversationActions.js";
import { useSession } from "./useSessions.js";

/** チャットの欄で開いた会話。閉じたセッションも、続きから開き直して出す。 */
export function ChatConversation({
  sessionId,
  connection,
  reference,
  attachment,
  onReferenced,
  onNavigate,
}: {
  sessionId: string;
  connection: number | null;
  /** 次の発言に添える、画面で選んだ内容。 */
  reference: Reference | null;
  /** 入力欄の上に出す札。 */
  attachment: ReactNode;
  /** 添えた内容が Claude に渡った。 */
  onReferenced: () => void;
  onNavigate: (sessionId: string | null) => void;
}) {
  const t = useT();
  const [opened, setOpened] = useState<number | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  // attempt は、開き直しを頼むたびに増える
  useEffect(() => {
    if (connection === null) return;
    let disposed = false;
    setOpenError(null);
    rpcCall("chat.open", { sessionId }).then(
      () => {
        if (!disposed) setOpened(connection);
      },
      (reason) => {
        if (!disposed)
          setOpenError(
            reason instanceof Error ? reason.message : String(reason),
          );
      },
    );
    return () => {
      disposed = true;
    };
  }, [sessionId, connection, attempt]);

  const { snapshot, history, branches, error, missing } = useSession(
    opened === connection ? sessionId : null,
    connection,
  );
  const { actions, sendWith, failure } = useConversationActions(
    sessionId,
    onNavigate,
  );
  const stopped = snapshot?.state.status === "stopped";
  const repository = useRepository(
    stopped ? snapshot.summary.cwd : null,
    connection,
  );

  const problem = openError ?? (missing ? null : error);
  if (problem)
    return (
      <p className="error" role="alert">
        {problem}
      </p>
    );
  if (missing)
    return (
      <div className="not-open">
        <p>{t("session.notOpenHere")}</p>
        <button
          type="button"
          onClick={() => {
            setOpened(null);
            setAttempt((count) => count + 1);
          }}
        >
          {t("session.continue")}
        </button>
      </div>
    );
  if (!snapshot) return <p className="muted">{t("main.loading")}</p>;
  const send = async (text: string, images: Image[]) => {
    if (await sendWith(text, images, reference)) onReferenced();
  };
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
        actions={actions}
        chat={{
          onSend: send,
          attachment,
          stoppedReason:
            stopped && repository === null
              ? t("chat.directoryGone", { cwd: snapshot.summary.cwd })
              : null,
        }}
      />
    </>
  );
}
