import { type FormEvent, useRef, useState } from "react";
import {
  type PermissionMode,
  permissionModeSchema,
} from "../shared/rpc-contract.js";
import { useT } from "./i18n.js";
import { onModEnter } from "./keys.js";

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
  onStart,
}: {
  disabled: boolean;
  /** prompt が空なら、何も送らずに始める。mode が null なら、設定に任せる。 */
  onStart: (
    cwd: string,
    prompt: string,
    mode: PermissionMode | null,
  ) => Promise<void> | void;
}) {
  const t = useT();
  const [cwd, setCwd] = useState("");
  const [prompt, setPrompt] = useState("");
  const [mode, setMode] = useState<PermissionMode | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  // 描き直す前に 2 回目の送信が届いても、セッションを 2 つ始めない
  const startingRef = useRef(false);
  const canStart = !disabled && !starting && cwd.trim() !== "";

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    if (!canStart || startingRef.current) return;
    startingRef.current = true;
    setStarting(true);
    try {
      await onStart(cwd.trim(), prompt.trim(), mode);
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
      <h2>{t("newSession.title")}</h2>
      <label>
        <span>{t("newSession.directory")}</span>
        <input
          value={cwd}
          placeholder="/path/to/project"
          onChange={(event) => setCwd(event.target.value)}
        />
      </label>
      <label>
        <span>{t("newSession.prompt")}</span>
        <textarea
          value={prompt}
          rows={3}
          placeholder={t("newSession.promptPlaceholder")}
          onChange={(event) => setPrompt(event.target.value)}
          onKeyDown={onModEnter(() => void submit())}
        />
      </label>
      <ModeSelect value={mode} onChange={setMode} />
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
