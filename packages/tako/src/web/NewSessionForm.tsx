import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  type PermissionMode,
  permissionModeSchema,
} from "../shared/rpc-contract.js";
import { useT } from "./i18n.js";
import { onModEnter } from "./keys.js";
import { ModelSelect } from "./ModelSelect.js";

/** 許可のモードを選ぶ欄。空は、設定の permissions.defaultMode に任せる。 */
export function ModeSelect({
  value,
  onChange,
}: {
  value: PermissionMode | null;
  onChange: (mode: PermissionMode | null) => void;
}) {
  const t = useT();
  return (
    <label>
      <span>{t("mode.label")}</span>
      <select
        value={value ?? ""}
        onChange={(event) => {
          const parsed = permissionModeSchema.safeParse(event.target.value);
          onChange(parsed.success ? parsed.data : null);
        }}
      >
        <option value="">{t("mode.settings")}</option>
        {permissionModeSchema.options.map((mode) => (
          <option key={mode} value={mode}>
            {mode}
          </option>
        ))}
      </select>
    </label>
  );
}

/** 新しいセッションを、作業するディレクトリーで始める。最初の文は省ける。 */
export function NewSessionForm({
  disabled,
  initialCwd = "",
  titleId,
  onStart,
}: {
  disabled: boolean;
  /** 開いたときにディレクトリーの欄に入れておく値。 */
  initialCwd?: string;
  /** 見出しの id。ダイアログの名前に使う。 */
  titleId?: string;
  /** prompt が空なら、何も送らずに始める。mode と model が null なら、設定に任せる。 */
  onStart: (
    cwd: string,
    prompt: string,
    mode: PermissionMode | null,
    model: string | null,
  ) => Promise<void> | void;
}) {
  const t = useT();
  const [cwd, setCwd] = useState(initialCwd);
  const [prompt, setPrompt] = useState("");
  const [mode, setMode] = useState<PermissionMode | null>(null);
  const [model, setModel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  // 描き直す前に 2 回目の送信が届いても、セッションを 2 つ始めない
  const startingRef = useRef(false);
  const directory = useRef<HTMLInputElement>(null);
  const message = useRef<HTMLTextAreaElement>(null);
  // ディレクトリーが入っていれば、次に打つ最初の発言の欄から始める
  useEffect(() => {
    (initialCwd ? message : directory).current?.focus();
  }, [initialCwd]);
  const canStart = !disabled && !starting && cwd.trim() !== "";

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    if (!canStart || startingRef.current) return;
    startingRef.current = true;
    setStarting(true);
    try {
      await onStart(cwd.trim(), prompt.trim(), mode, model);
      setPrompt("");
      setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      startingRef.current = false;
      setStarting(false);
    }
  }

  return (
    <form className="new-session" onSubmit={submit}>
      <h2 id={titleId}>{t("newSession.title")}</h2>
      <label>
        <span>{t("newSession.directory")}</span>
        <input
          ref={directory}
          value={cwd}
          placeholder="/path/to/project"
          onChange={(event) => setCwd(event.target.value)}
        />
      </label>
      <label>
        <span>{t("newSession.prompt")}</span>
        <textarea
          ref={message}
          value={prompt}
          rows={3}
          placeholder={t("newSession.promptPlaceholder")}
          onChange={(event) => setPrompt(event.target.value)}
          onKeyDown={onModEnter(() => void submit())}
        />
      </label>
      <ModeSelect value={mode} onChange={setMode} />
      <ModelSelect value={model} onChange={setModel} />
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" disabled={!canStart}>
        {t("newSession.start")}
      </button>
    </form>
  );
}

/** 新しいセッションを始めるダイアログ。外側を押すか Esc で閉じる。 */
export function NewSessionDialog({
  initialCwd,
  disabled,
  inline = false,
  onStart,
  onClose,
}: {
  initialCwd: string;
  /** 見本で、ページの外に出さずに描く。 */
  inline?: boolean;
  disabled: boolean;
  onStart: (
    cwd: string,
    prompt: string,
    mode: PermissionMode | null,
    model: string | null,
  ) => Promise<void> | void;
  onClose: () => void;
}) {
  const t = useT();
  const titleId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.isComposing) onCloseRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      previous?.focus();
    };
  }, []);

  const dialog = (
    <div
      className="dialog-backdrop"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="dialog"
        role="dialog"
        aria-modal
        aria-labelledby={titleId}
      >
        <NewSessionForm
          disabled={disabled}
          initialCwd={initialCwd}
          titleId={titleId}
          onStart={onStart}
        />
        <button type="button" className="small dialog-close" onClick={onClose}>
          {t("dialog.close")}
        </button>
      </div>
    </div>
  );
  return inline ? dialog : createPortal(dialog, document.body);
}
