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
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    input.current?.select();
  }, []);

  async function save() {
    const next = value.trim();
    if (!next || next === title) return onDone();
    setSaving(true);
    setError(null);
    try {
      await onRename(next);
      onDone();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setSaving(false);
      // 止めていた間に外れた入力を、続けて直せるよう戻す
      requestAnimationFrame(() => input.current?.focus());
    }
  }

  return (
    <span className="rename-wrap">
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
      {error && (
        <span className="error" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}
