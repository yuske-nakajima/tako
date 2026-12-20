import { useEffect, useRef, useState } from "react";
import { useT } from "./i18n.js";

/** 名前を書き換える欄。Enter で決め、Esc か欄の外を押すと元に戻す。 */
export function RenameField({
  title,
  onRename,
  onDone,
}: {
  title: string;
  onRename: (title: string) => Promise<void> | void;
  onDone: () => void;
}) {
  const t = useT();
  const [value, setValue] = useState(title);
  const [saving, setSaving] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    input.current?.select();
  }, []);

  async function save() {
    const next = value.trim();
    if (!next || next === title) return onDone();
    setSaving(true);
    try {
      await onRename(next);
      onDone();
    } finally {
      setSaving(false);
    }
  }

  return (
    <input
      ref={input}
      className="rename-field"
      aria-label={t("session.renameLabel")}
      value={value}
      maxLength={200}
      disabled={saving}
      onChange={(event) => setValue(event.target.value)}
      onBlur={() => {
        if (!saving) onDone();
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") {
          event.preventDefault();
          void save();
        }
        if (event.key === "Escape") onDone();
      }}
    />
  );
}
