import { useState } from "react";
import type { PermissionRequest } from "../shared/rpc-contract.js";
import { type Translate, useT } from "./i18n.js";
import { onModEnter } from "./keys.js";
import { QuestionPrompt, questionsOf } from "./QuestionPrompt.js";
import { ZoomablePre } from "./Zoom.js";

export type PermissionAnswer =
  | { behavior: "allow"; updatedInput?: Record<string, unknown> }
  | { behavior: "deny"; message: string };

/** Claude に渡す断りの理由。Claude が読むので、画面の言語によらず英語にする。 */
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

function stringField(
  input: Record<string, unknown>,
  key: string,
): string | null {
  const value = input[key];
  return typeof value === "string" ? value : null;
}

/** 欄の名前と中身。中身は折り返し、長ければ高さを決めて縦に送る。 */
function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="permission-field">
      <p className="tool-label">{label}</p>
      <ZoomablePre label={label} className="permission-value">
        {value}
      </ZoomablePre>
    </div>
  );
}

/** 欄に分けなかった引数。許す前にすべての引数を見られるよう、残りを JSON で出す。 */
function Rest({
  input,
  shown,
  t,
}: {
  input: Record<string, unknown>;
  shown: string[];
  t: Translate;
}) {
  const rest = Object.fromEntries(
    Object.entries(input).filter(([key]) => !shown.includes(key)),
  );
  if (Object.keys(rest).length === 0) return null;
  return (
    <Field
      label={t("permission.otherInput")}
      value={JSON.stringify(rest, null, 2)}
    />
  );
}

/** ツールごとに、確かめたい引数を読みやすく並べ、残りの引数も示す。知らないツールは JSON で出す。 */
export function PermissionInput({
  toolName,
  input,
  t,
}: {
  toolName: string;
  input: Record<string, unknown>;
  t: Translate;
}) {
  const command = stringField(input, "command");
  const filePath = stringField(input, "file_path");
  if (toolName === "Bash" && command !== null) {
    const description = stringField(input, "description");
    return (
      <>
        {description && (
          <Field label={t("permission.description")} value={description} />
        )}
        <Field label={t("permission.command")} value={command} />
        <Rest input={input} shown={["description", "command"]} t={t} />
      </>
    );
  }
  const content = stringField(input, "content");
  if (toolName === "Write" && filePath !== null && content !== null)
    return (
      <>
        <Field label={t("permission.path")} value={filePath} />
        <Field label={t("permission.content")} value={content} />
        <Rest input={input} shown={["file_path", "content"]} t={t} />
      </>
    );
  const oldString = stringField(input, "old_string");
  const newString = stringField(input, "new_string");
  if (
    toolName === "Edit" &&
    filePath !== null &&
    oldString !== null &&
    newString !== null
  )
    return (
      <>
        <Field label={t("permission.path")} value={filePath} />
        <Field label={t("permission.oldString")} value={oldString} />
        <Field label={t("permission.newString")} value={newString} />
        <Rest
          input={input}
          shown={["file_path", "old_string", "new_string"]}
          t={t}
        />
      </>
    );
  return (
    <Field
      label={t("permission.input")}
      value={JSON.stringify(input, null, 2)}
    />
  );
}

/** 出ている確認。Claude の質問は答える欄で、ほかのツールは許可の確認の欄で出す。 */
export function PermissionPrompt({
  request,
  onAnswer,
}: {
  request: PermissionRequest;
  onAnswer: (answer: PermissionAnswer) => void;
}) {
  const questions = questionsOf(request);
  return questions ? (
    <QuestionPrompt
      request={request}
      questions={questions}
      onAnswer={onAnswer}
    />
  ) : (
    <ToolPermission request={request} onAnswer={onAnswer} />
  );
}

/** ツールの許可の確認。許可、拒否、入力を直して許可、から選ぶ。 */
function ToolPermission({
  request,
  onAnswer,
}: {
  request: PermissionRequest;
  onAnswer: (answer: PermissionAnswer) => void;
}) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(() =>
    JSON.stringify(request.input, null, 2),
  );
  const edited = parseInput(draft);
  const allowEdited = () =>
    edited && onAnswer({ behavior: "allow", updatedInput: edited });

  return (
    <section
      className="permission"
      data-stale={request.stale || undefined}
      aria-label={t("permission.label", { tool: request.toolName })}
    >
      <p className="permission-title">
        {request.title ?? t("permission.title", { tool: request.toolName })}
      </p>
      {request.description && (
        <p className="permission-description">{request.description}</p>
      )}
      {editing ? (
        <label className="permission-edit">
          <span>{t("permission.editLabel")}</span>
          <textarea
            value={draft}
            spellCheck={false}
            rows={Math.min(draft.split("\n").length + 1, 16)}
            aria-invalid={edited === null}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onModEnter(() => {
              if (!request.stale) allowEdited();
            })}
          />
        </label>
      ) : (
        <PermissionInput
          toolName={request.toolName}
          input={request.input}
          t={t}
        />
      )}
      {request.stale ? (
        <p className="permission-stale">{t("permission.stale")}</p>
      ) : (
        <div className="actions">
          {editing ? (
            <button
              type="button"
              className="primary"
              disabled={edited === null}
              onClick={allowEdited}
            >
              {t("permission.allowEdited")}
            </button>
          ) : (
            <button
              type="button"
              className="primary"
              onClick={() => onAnswer({ behavior: "allow" })}
            >
              {t("permission.allow")}
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              onAnswer({ behavior: "deny", message: DENY_MESSAGE })
            }
          >
            {t("permission.deny")}
          </button>
          <button type="button" onClick={() => setEditing(!editing)}>
            {editing ? t("permission.cancelEdit") : t("permission.edit")}
          </button>
        </div>
      )}
    </section>
  );
}
