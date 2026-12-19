import { useState } from "react";
import type { PermissionRequest } from "../shared/rpc-contract.js";

export type PermissionAnswer =
  | { behavior: "allow"; updatedInput?: Record<string, unknown> }
  | { behavior: "deny"; message: string };

const DENY_MESSAGE = "The user denied this.";

function parseInput(text: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? value
      : null;
  } catch {
    return null;
  }
}

/** ツールの許可の確認。許可、拒否、入力を直して許可、から選ぶ。 */
export function PermissionPrompt({
  request,
  onAnswer,
}: {
  request: PermissionRequest;
  onAnswer: (answer: PermissionAnswer) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(() =>
    JSON.stringify(request.input, null, 2),
  );
  const edited = parseInput(draft);

  return (
    <section
      className="permission"
      data-stale={request.stale || undefined}
      aria-label={`Permission for ${request.toolName}`}
    >
      <p className="permission-title">
        {request.title ?? `Claude wants to use ${request.toolName}`}
      </p>
      {request.description && (
        <p className="permission-description">{request.description}</p>
      )}
      {editing ? (
        <label className="permission-edit">
          <span>Input (JSON)</span>
          <textarea
            value={draft}
            spellCheck={false}
            rows={Math.min(draft.split("\n").length + 1, 16)}
            aria-invalid={edited === null}
            onChange={(event) => setDraft(event.target.value)}
          />
        </label>
      ) : (
        <pre>{JSON.stringify(request.input, null, 2)}</pre>
      )}
      {request.stale ? (
        <p className="permission-stale">
          tako stopped before this was answered. Resume the session to let
          Claude ask again.
        </p>
      ) : (
        <div className="actions">
          {editing ? (
            <button
              type="button"
              className="primary"
              disabled={edited === null}
              onClick={() =>
                edited && onAnswer({ behavior: "allow", updatedInput: edited })
              }
            >
              Allow with changes
            </button>
          ) : (
            <button
              type="button"
              className="primary"
              onClick={() => onAnswer({ behavior: "allow" })}
            >
              Allow
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              onAnswer({ behavior: "deny", message: DENY_MESSAGE })
            }
          >
            Deny
          </button>
          <button type="button" onClick={() => setEditing(!editing)}>
            {editing ? "Cancel edit" : "Edit input"}
          </button>
        </div>
      )}
    </section>
  );
}
