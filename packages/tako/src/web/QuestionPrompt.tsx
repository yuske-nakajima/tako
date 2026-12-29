import { useId, useState } from "react";
import { z } from "zod";
import type { PermissionRequest } from "../shared/rpc-contract.js";
import { useT } from "./i18n.js";
import { onModEnter } from "./keys.js";
import type { PermissionAnswer } from "./PermissionPrompt.js";
import { ZoomablePre } from "./Zoom.js";

const QUESTION_TOOL = "AskUserQuestion";

/** Claude に渡す、答えなかったことの知らせ。Claude が読むので、画面の言語によらず英語にする。 */
const DECLINE_MESSAGE = "The user chose not to answer these questions.";

const questionSchema = z.object({
  question: z.string().min(1),
  header: z.string().optional(),
  options: z
    .array(
      z.object({
        label: z.string().min(1),
        description: z.string().optional(),
        preview: z.string().optional(),
      }),
    )
    .min(1),
  multiSelect: z.boolean().default(false),
});
type Question = z.infer<typeof questionSchema>;

/** 質問に答える欄で出せる確認の、質問。ほかのツールと、形が読めないものは null。 */
export function questionsOf(request: PermissionRequest): Question[] | null {
  if (request.toolName !== QUESTION_TOOL) return null;
  const parsed = z
    .object({ questions: z.array(questionSchema).min(1) })
    .safeParse(request.input);
  if (!parsed.success) return null;
  const { questions } = parsed.data;
  // 答えは質問の文を鍵にして返すので、同じ文が並ぶと区別できない
  const texts = new Set(questions.map(({ question }) => question));
  return texts.size === questions.length ? questions : null;
}

interface Draft {
  /** 選んだ選択肢の番号。 */
  picked: number[];
  /** 選択肢にない答えを選んでいる。 */
  other: boolean;
  text: string;
}

const EMPTY: Draft = { picked: [], other: false, text: "" };

function answerOf(question: Question, draft: Draft): string {
  const labels = question.options
    .filter((_, index) => draft.picked.includes(index))
    .map(({ label }) => label);
  const text = draft.other ? draft.text.trim() : "";
  return [...labels, ...(text ? [text] : [])].join(", ");
}

/** Claude の質問。選択肢を選ぶか、文で答える。 */
export function QuestionPrompt({
  request,
  questions,
  onAnswer,
}: {
  request: PermissionRequest;
  questions: Question[];
  onAnswer: (answer: PermissionAnswer) => void;
}) {
  const t = useT();
  const id = useId();
  const [drafts, setDrafts] = useState<Draft[]>(() =>
    questions.map(() => EMPTY),
  );
  const drafted = questions.map((question, index) => {
    const draft = drafts[index] ?? EMPTY;
    // 「その他」を選んで文を書いていない間は、答えが決まっていない
    const complete = !draft.other || draft.text.trim() !== "";
    return { question, draft, answer: answerOf(question, draft), complete };
  });
  const ready =
    !request.stale &&
    drafted.every(({ answer, complete }) => complete && answer !== "");

  const update = (index: number, change: (draft: Draft) => Draft) =>
    setDrafts((current) =>
      current.map((draft, at) => (at === index ? change(draft) : draft)),
    );
  const submit = () => {
    if (!ready) return;
    const previews = drafted.flatMap(({ question, draft }) => {
      const preview = question.options[draft.picked[0] ?? -1]?.preview;
      return preview && !question.multiSelect
        ? [[question.question, { preview }] as const]
        : [];
    });
    onAnswer({
      behavior: "allow",
      updatedInput: {
        ...request.input,
        answers: Object.fromEntries(
          drafted.map(({ question, answer }) => [question.question, answer]),
        ),
        ...(previews.length > 0
          ? { annotations: Object.fromEntries(previews) }
          : {}),
      },
    });
  };

  return (
    <section
      className="permission question"
      data-stale={request.stale || undefined}
      aria-label={t("question.title")}
    >
      <p className="permission-title">{t("question.title")}</p>
      {drafted.map(({ question, draft }, index) => {
        const type = question.multiSelect ? "checkbox" : "radio";
        const name = `${id}-${index}`;
        const preview = question.multiSelect
          ? undefined
          : question.options[draft.picked[0] ?? -1]?.preview;
        return (
          <fieldset
            key={question.question}
            className="question-item"
            disabled={request.stale}
          >
            <legend>
              {question.header && (
                <span className="question-header">{question.header}</span>
              )}
              {question.question}
            </legend>
            {question.multiSelect && (
              <p className="permission-description">{t("question.multiple")}</p>
            )}
            {question.options.map((option, at) => (
              <label key={option.label} className="question-option">
                <input
                  type={type}
                  name={name}
                  checked={draft.picked.includes(at)}
                  onChange={(event) => {
                    const { checked } = event.target;
                    update(index, (current) =>
                      question.multiSelect
                        ? {
                            ...current,
                            picked: checked
                              ? [...current.picked, at]
                              : current.picked.filter((item) => item !== at),
                          }
                        : { ...current, picked: [at], other: false },
                    );
                  }}
                />
                <span>
                  <span className="question-label">{option.label}</span>
                  {option.description && (
                    <span className="permission-description">
                      {option.description}
                    </span>
                  )}
                </span>
              </label>
            ))}
            <div className="question-option">
              <input
                type={type}
                name={name}
                aria-label={t("question.other")}
                checked={draft.other}
                onChange={(event) => {
                  const { checked } = event.target;
                  update(index, (current) => ({
                    ...current,
                    picked: question.multiSelect ? current.picked : [],
                    other: checked,
                  }));
                }}
              />
              <textarea
                rows={1}
                value={draft.text}
                placeholder={t("question.otherPlaceholder")}
                aria-label={t("question.otherText")}
                onChange={(event) => {
                  const text = event.target.value;
                  update(index, (current) => ({
                    picked:
                      question.multiSelect || text === "" ? current.picked : [],
                    other: text !== "",
                    text,
                  }));
                }}
                onKeyDown={onModEnter(submit)}
              />
            </div>
            {preview && (
              <ZoomablePre
                label={t("question.preview")}
                className="permission-value"
              >
                {preview}
              </ZoomablePre>
            )}
          </fieldset>
        );
      })}
      {request.stale ? (
        <p className="permission-stale">{t("permission.stale")}</p>
      ) : (
        <div className="actions">
          <button
            type="button"
            className="primary"
            disabled={!ready}
            onClick={submit}
          >
            {t("question.answer")}
          </button>
          <button
            type="button"
            onClick={() =>
              onAnswer({ behavior: "deny", message: DECLINE_MESSAGE })
            }
          >
            {t("question.decline")}
          </button>
        </div>
      )}
    </section>
  );
}
