import { type FormEvent, useState } from "react";
import {
  type PermissionMode,
  permissionModeSchema,
} from "../shared/rpc-contract.js";

/** 送る文の入力欄と、中断、許可のモードの切り替え。 */
export function Composer({
  running,
  stopped,
  permissionMode,
  onSend,
  onInterrupt,
  onModeChange,
  onResume,
}: {
  running: boolean;
  stopped: boolean;
  permissionMode: PermissionMode;
  onSend: (text: string) => Promise<void> | void;
  onInterrupt: () => void;
  onModeChange: (mode: PermissionMode) => void;
  onResume: () => void;
}) {
  const [text, setText] = useState("");

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    const value = text.trim();
    if (!value || stopped) return;
    await onSend(value);
    setText("");
  }

  if (stopped)
    return (
      <div className="composer">
        <p>The session is stopped.</p>
        <button type="button" onClick={onResume}>
          Resume
        </button>
      </div>
    );

  return (
    <form className="composer" onSubmit={submit}>
      <label className="composer-input">
        <span className="visually-hidden">Message</span>
        <textarea
          value={text}
          rows={3}
          placeholder="Message Claude (⌘ + Enter to send)"
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey))
              void submit();
          }}
        />
      </label>
      <div className="actions">
        <label>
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
        {running && (
          <button type="button" onClick={onInterrupt}>
            Interrupt
          </button>
        )}
        <button type="submit" disabled={!text.trim()}>
          Send
        </button>
      </div>
    </form>
  );
}
