import type { Chat } from "../shared/rpc-contract.js";
import { useT } from "./i18n.js";
import { ExpandIcon } from "./panes.js";
import { baseName, type ChatActions, type ChatLayout } from "./useChat.js";

/** チャットの欄の見出し。題名と、一覧、新しい会話、広げる、閉じるボタンを出す。 */
export function ChatHead({
  layout,
  actions,
  narrow,
  current,
  listing,
  onToggleList,
  onNew,
}: {
  layout: ChatLayout;
  actions: ChatActions;
  /** 並べて出せない狭い窓。広げるボタンを出さない。 */
  narrow: boolean;
  /** 開いている会話。一覧にまだなければ undefined。 */
  current: Chat | undefined;
  /** 会話の一覧を出している。 */
  listing: boolean;
  onToggleList: () => void;
  onNew: () => void;
}) {
  const t = useT();
  const title = listing
    ? t("chat.list")
    : layout.sessionId === null
      ? t("chat.new")
      : current?.title || t("chat.title");

  const expandLabel = t(layout.maximized ? "chat.restore" : "chat.maximize");

  return (
    <header className="chat-head">
      <button
        type="button"
        className="small"
        aria-pressed={listing}
        onClick={onToggleList}
      >
        {t("chat.list")}
      </button>
      <div className="chat-title">
        <h2 title={title}>{title}</h2>
        {!listing && current && (
          <p className="muted" title={current.repository ?? undefined}>
            {current.repository === null
              ? t("chat.undecided")
              : baseName(current.repository)}
          </p>
        )}
      </div>
      <button
        type="button"
        className="small"
        disabled={!listing && layout.sessionId === null}
        onClick={onNew}
      >
        {t("chat.newShort")}
      </button>
      {!narrow && (
        <button
          type="button"
          className="pane-button"
          aria-pressed={layout.maximized}
          aria-label={expandLabel}
          title={expandLabel}
          onClick={actions.toggleMaximized}
        >
          <ExpandIcon expanded={layout.maximized} />
        </button>
      )}
      <button
        type="button"
        className="small"
        aria-label={t("chat.close")}
        title={t("chat.close")}
        onClick={() => actions.setOpen(false)}
      >
        ×
      </button>
    </header>
  );
}
