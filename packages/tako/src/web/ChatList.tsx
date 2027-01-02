import type { Chat } from "../shared/rpc-contract.js";
import { useT } from "./i18n.js";
import { baseName } from "./useChat.js";

/** チャットで始めた会話の一覧。リポジトリごとにまとめ、どちらも最後に使った順に並べる。 */
export function ChatList({
  chats,
  current,
  onSelect,
}: {
  /** 最後に使った順。 */
  chats: Chat[];
  current: string | null;
  onSelect: (sessionId: string) => void;
}) {
  const t = useT();
  if (chats.length === 0)
    return <p className="muted chat-empty">{t("chat.none")}</p>;
  const groups = new Map<string | null, Chat[]>();
  for (const chat of chats)
    groups.set(chat.repository, [...(groups.get(chat.repository) ?? []), chat]);
  return (
    <div className="chat-list">
      {[...groups].map(([repository, items]) => (
        <section key={repository ?? ""}>
          <h3 title={repository ?? undefined}>
            {repository === null ? t("chat.undecided") : baseName(repository)}
          </h3>
          {repository !== null && <p className="muted">{repository}</p>}
          <ul>
            {items.map((chat) => (
              <li key={chat.id}>
                <button
                  type="button"
                  className="nav-item"
                  aria-current={chat.id === current || undefined}
                  onClick={() => onSelect(chat.id)}
                >
                  <span>{chat.title || t("session.untitled")}</span>
                  {chat.waiting ? (
                    <strong className="chat-waiting">
                      {t("chat.waiting")}
                    </strong>
                  ) : (
                    chat.status === "running" && (
                      <span className="muted">{t("chat.running")}</span>
                    )
                  )}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
