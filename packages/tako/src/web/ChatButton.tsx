import { useEffect, useRef } from "react";
import { useT } from "./i18n.js";
import { TakoMark } from "./TakoMark.js";

/** 右下の、チャットの欄を開くボタン。答えを待っているものの数と、新しいものがあることを出す。 */
export function ChatButton({
  waiting,
  unseen,
  focus,
  onOpen,
}: {
  waiting: number;
  /** 欄の中に、まだ見ていないものがある。 */
  unseen: boolean;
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
    waiting > 0
      ? t("chat.openWaiting", { count: waiting })
      : t(unseen ? "chat.openUnseen" : "chat.open");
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
      {(waiting > 0 || unseen) && (
        <span className="chat-badge" aria-hidden="true">
          {waiting > 0 ? waiting : "•"}
        </span>
      )}
    </button>
  );
}
