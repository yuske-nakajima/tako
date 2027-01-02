import { useEffect, useRef, useState } from "react";
import type { Chat } from "../shared/rpc-contract.js";
import { ChatConversation } from "./ChatConversation.js";
import { ChatList } from "./ChatList.js";
import { ChatStart } from "./ChatStart.js";
import { useT } from "./i18n.js";
import { ExpandIcon } from "./panes.js";
import { ReferenceChip } from "./ReferenceCard.js";
import { EdgeResizer } from "./SidebarResizer.js";
import { TakoMark } from "./TakoMark.js";
import {
  baseName,
  CHAT_WIDTH,
  type ChatActions,
  type ChatLayout,
  useRepository,
} from "./useChat.js";
import type { AttachedSelection } from "./useViewing.js";

/** 右下の、チャットの欄を開くボタン。答えを待っている会話の数を出す。 */
export function ChatButton({
  waiting,
  focus,
  onOpen,
}: {
  waiting: number;
  /** 欄を閉じた人の焦点を受ける。 */
  focus: boolean;
  onOpen: () => void;
}) {
  const t = useT();
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (focus) button.current?.focus();
  }, [focus]);
  const label =
    waiting > 0 ? t("chat.openWaiting", { count: waiting }) : t("chat.open");
  return (
    <button
      ref={button}
      type="button"
      className="chat-button"
      aria-label={label}
      aria-expanded={false}
      title={label}
      onClick={onOpen}
    >
      <TakoMark waiting={false} highlight={false} />
      {waiting > 0 && (
        <span className="chat-badge" aria-hidden="true">
          {waiting}
        </span>
      )}
    </button>
  );
}

/** 全プラグインに共通のチャットの欄。 */
export function ChatPanel({
  layout,
  actions,
  overlay,
  narrow,
  width,
  widthLimit,
  chats,
  connection,
  canStart,
  viewedCwd,
  recent,
  attached,
  onDismiss,
}: {
  layout: ChatLayout;
  actions: ChatActions;
  /** ほかの画面に重ねている。 */
  overlay: boolean;
  /** 並べて出せない狭い窓。広げるボタンを出さない。 */
  narrow: boolean;
  /** 重ねていないときの、見える幅。 */
  width: number;
  /** この窓で広げられる幅。 */
  widthLimit: number;
  /** まだ読めていなければ null。 */
  chats: Chat[] | null;
  connection: number | null;
  canStart: boolean;
  /** 前に出している画面のディレクトリー。 */
  viewedCwd: string | null;
  /** 最近のディレクトリー。 */
  recent: string[];
  attached: AttachedSelection | null;
  onDismiss: (attached: AttachedSelection) => void;
}) {
  const t = useT();
  const panel = useRef<HTMLElement>(null);
  const [listing, setListing] = useState(false);
  const { open, sessionId } = layout;
  const wasOpen = useRef(open);
  useEffect(() => {
    if (open && !wasOpen.current)
      (panel.current?.querySelector("textarea") ?? panel.current)?.focus();
    wasOpen.current = open;
  }, [open]);

  const current = chats?.find((chat) => chat.id === sessionId);
  const viewed = useRepository(viewedCwd, connection);
  const elsewhere =
    current && viewed && viewed !== current.repository ? viewed : null;
  const navigate = (next: string | null) => {
    actions.select(next);
    setListing(false);
  };
  const attachment = attached && (
    <ReferenceChip
      plugin={attached.reference.plugin}
      label={attached.label}
      onRemove={() => onDismiss(attached)}
    />
  );
  const consume = () => {
    if (attached) onDismiss(attached);
  };
  const title = listing
    ? t("chat.list")
    : sessionId === null
      ? t("chat.new")
      : current?.title || t("chat.title");

  const expandLabel = t(layout.maximized ? "chat.restore" : "chat.maximize");

  return (
    <aside
      ref={panel}
      className="chat-panel"
      aria-label={t("chat.title")}
      data-overlay={overlay || undefined}
      hidden={!open}
      tabIndex={-1}
      style={overlay ? undefined : { width }}
    >
      {!overlay && (
        <EdgeResizer
          width={layout.width}
          onResize={actions.resize}
          limits={CHAT_WIDTH}
          shown={(next) => Math.min(next, widthLimit)}
          edge="left"
          label={t("chat.resize")}
          className="dock-resizer"
        />
      )}
      <header className="chat-head">
        <button
          type="button"
          className="small"
          aria-pressed={listing}
          onClick={() => setListing((shown) => !shown)}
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
          disabled={!listing && sessionId === null}
          onClick={() => navigate(null)}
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
      {elsewhere && !listing && (
        <p className="chat-switch">
          <button
            type="button"
            className="small"
            onClick={() =>
              navigate(
                chats?.find((chat) => chat.repository === elsewhere)?.id ??
                  null,
              )
            }
          >
            {t("chat.switch", { name: baseName(elsewhere) })}
          </button>
        </p>
      )}
      {listing && (
        <ChatList chats={chats ?? []} current={sessionId} onSelect={navigate} />
      )}
      {/* 一覧を見ている間も、書きかけの文を残す */}
      <div className="chat-body" hidden={listing}>
        {sessionId === null ? (
          <ChatStart
            viewed={viewedCwd}
            recent={recent}
            disabled={!canStart}
            reference={attached?.reference ?? null}
            attachment={attachment}
            onStarted={(started) => {
              consume();
              navigate(started);
            }}
          />
        ) : (
          <ChatConversation
            key={sessionId}
            sessionId={sessionId}
            connection={connection}
            reference={attached?.reference ?? null}
            attachment={attachment}
            onReferenced={consume}
            onNavigate={navigate}
          />
        )}
      </div>
    </aside>
  );
}
