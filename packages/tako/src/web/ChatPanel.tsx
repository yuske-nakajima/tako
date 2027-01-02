import { useEffect, useRef, useState } from "react";
import type { ExternalItem } from "../shared/external.js";
import type { Chat } from "../shared/rpc-contract.js";
import { ChatConversation } from "./ChatConversation.js";
import { ChatHead } from "./ChatHead.js";
import { ChatList } from "./ChatList.js";
import { ChatStart } from "./ChatStart.js";
import { ExternalFeed } from "./ExternalFeed.js";
import { useT } from "./i18n.js";
import { ReferenceChip } from "./ReferenceCard.js";
import { EdgeResizer } from "./SidebarResizer.js";
import {
  baseName,
  CHAT_WIDTH,
  type ChatActions,
  type ChatLayout,
  useRepository,
} from "./useChat.js";
import type { AttachedSelection } from "./useViewing.js";

/** 全プラグインに共通のチャットの欄。 */
export function ChatPanel({
  layout,
  restored,
  quiet,
  external,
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
  /** ページを読み込んだときから開いていた。利用者が開いたのではないので、焦点を移さない。 */
  restored: boolean;
  /** 外の Claude が出したものを見せるために開いた。焦点を移さない。 */
  quiet: boolean;
  /** 外の Claude が出したもの。古い順。 */
  external: readonly ExternalItem[];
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
  const wasOpen = useRef(restored);
  useEffect(() => {
    if (open && !wasOpen.current && !quiet)
      // 外の Claude の質問にも入力欄があるので、会話の欄の中から探す
      (
        panel.current?.querySelector<HTMLElement>(".chat-body textarea") ??
        panel.current
      )?.focus();
    wasOpen.current = open;
  }, [open, quiet]);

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
          className="chat-resizer"
        />
      )}
      <ChatHead
        layout={layout}
        actions={actions}
        narrow={narrow}
        current={current}
        listing={listing}
        onToggleList={() => setListing((shown) => !shown)}
        onNew={() => navigate(null)}
      />
      <ExternalFeed items={external} />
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
