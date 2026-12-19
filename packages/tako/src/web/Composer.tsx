import { type FormEvent, useState } from "react";
import {
  type PermissionMode,
  permissionModeSchema,
} from "../shared/rpc-contract.js";

/** `!` で始まる文は、Claude に送らずにシェルで動かす。 */
export function shellCommandOf(text: string): string | null {
  const value = text.trim();
  if (!value.startsWith("!")) return null;
  const command = value.slice(1).trim();
  return command || null;
}

/** 送る文の入力欄と、中断、許可のモードの切り替え。 */
export function Composer({
  running,
  stopped,
  permissionMode,
  terminal,
  onSend,
  onShell,
  onInterrupt,
  onModeChange,
  onResume,
  onOpenTerminal,
}: {
  running: boolean;
  stopped: boolean;
  permissionMode: PermissionMode;
  /** ターミナルを開ける。 */
  terminal: boolean;
  onSend: (text: string) => Promise<void> | void;
  onShell: (command: string) => Promise<void> | void;
  onInterrupt: () => void;
  onModeChange: (mode: PermissionMode) => void;
  onResume: () => void;
  onOpenTerminal: () => void;
}) {
  const [text, setText] = useState("");
  // 応答を待つ間の 2 回目の送信で、同じコマンドを 2 度動かさない
  const [submitting, setSubmitting] = useState(false);
  const command = shellCommandOf(text);
  // 止まっている間も `!` は動かせる。結果は再開したあとの最初のメッセージに付ける
  const canSubmit = command !== null || (!stopped && text.trim() !== "");

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    if (!canSubmit || submitting) return;
    setSubmitting(true);
    try {
      if (command !== null) await onShell(command);
      else await onSend(text.trim());
      setText("");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form
      className="composer"
      data-shell={command !== null || undefined}
      onSubmit={submit}
    >
      {stopped && (
        <div className="actions">
          <p>The session is stopped.</p>
          <button type="button" className="primary" onClick={onResume}>
            Resume
          </button>
        </div>
      )}
      <label className="composer-input">
        <span className="visually-hidden">Message</span>
        <textarea
          value={text}
          rows={3}
          placeholder={
            stopped
              ? "Run a shell command with ! (⌘ + Enter to run)"
              : "Message Claude, or run a shell command with ! (⌘ + Enter to send)"
          }
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              (event.metaKey || event.ctrlKey) &&
              !event.repeat
            )
              void submit();
          }}
        />
      </label>
      <div className="actions">
        <label hidden={stopped}>
          <span>Mode</span>
          <select
            value={permissionMode}
            onChange={(event) =>
              onModeChange(permissionModeSchema.parse(event.target.value))
            }
          >
            {permissionModeSchema.options.map((mode) => (
              <option key={mode}>{mode}</option>
            ))}
          </select>
        </label>
        {terminal && (
          <button type="button" onClick={onOpenTerminal}>
            Terminal
          </button>
        )}
        {running && (
          <button type="button" onClick={onInterrupt}>
            Interrupt
          </button>
        )}
        <button type="submit" disabled={!canSubmit || submitting}>
          {command !== null ? "Run" : "Send"}
        </button>
      </div>
    </form>
  );
}
