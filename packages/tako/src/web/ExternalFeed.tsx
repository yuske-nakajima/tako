import { useState } from "react";
import type { ExternalItem } from "../shared/external.js";
import { rpcCall } from "../shared/rpc-client.js";
import { useI18n } from "./i18n.js";
import { CloseIcon } from "./icons.js";
import type { PermissionAnswer } from "./PermissionPrompt.js";
import { QuestionPrompt } from "./QuestionPrompt.js";
import { ShowViewCard } from "./ShowView.js";
import { baseName } from "./useChat.js";

type Questions = Extract<ExternalItem["content"], { kind: "questions" }>;

/** QuestionPrompt は会話の確認の形で質問と答えを受け渡すので、その形に合わせる。 */
function requestOf(id: string) {
  return {
    id,
    toolName: "ask",
    toolUseId: id,
    input: {},
    title: null,
    description: null,
    stale: false,
  };
}

function answersOf(answer: PermissionAnswer): Record<string, string> | null {
  return answer.behavior === "allow"
    ? (answer.updatedInput?.answers as Record<string, string>)
    : null;
}

function ClosedQuestions({ content }: { content: Questions }) {
  const { t } = useI18n();
  return (
    <>
      <dl className="external-answers">
        {content.questions.map(({ question }) => (
          <div key={question}>
            <dt>{question}</dt>
            {content.answers[question] && <dd>{content.answers[question]}</dd>}
          </div>
        ))}
      </dl>
      {content.state === "declined" && (
        <p className="muted">{t("external.declined")}</p>
      )}
      {content.state === "canceled" && (
        <p className="muted">{t("external.canceled")}</p>
      )}
    </>
  );
}

function ExternalCard({ item }: { item: ExternalItem }) {
  const { t, language } = useI18n();
  const [error, setError] = useState<string | null>(null);
  const { content } = item;
  const run = async (work: Promise<unknown>) => {
    try {
      await work;
      setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };
  const time = new Date(item.at).toLocaleTimeString(language, {
    hour: "2-digit",
    minute: "2-digit",
  });
  return (
    <li className="external-item">
      <header>
        <p className="muted" title={item.cwd ?? undefined}>
          {[item.client, item.cwd && baseName(item.cwd), time]
            .filter(Boolean)
            .join(" · ")}
        </p>
        <button
          type="button"
          className="icon-button"
          aria-label={t("external.dismiss")}
          title={t("external.dismiss")}
          onClick={() => run(rpcCall("external.dismiss", { itemId: item.id }))}
        >
          <CloseIcon />
        </button>
      </header>
      {content.kind === "view" ? (
        <ShowViewCard view={content.view} onAction={null} />
      ) : content.state === "waiting" ? (
        <QuestionPrompt
          request={requestOf(item.id)}
          questions={content.questions}
          onAnswer={(answer) =>
            run(
              rpcCall("external.respond", {
                itemId: item.id,
                answers: answersOf(answer),
              }),
            )
          }
        />
      ) : (
        <ClosedQuestions content={content} />
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </li>
  );
}

/** tako の外の Claude が MCP で出した図と質問。新しいものを上に並べる。 */
export function ExternalFeed({ items }: { items: readonly ExternalItem[] }) {
  const { t } = useI18n();
  if (items.length === 0) return null;
  return (
    <section className="external-feed" aria-labelledby="external-feed-title">
      <h3 id="external-feed-title">{t("external.title")}</h3>
      <ul>
        {items.toReversed().map((item) => (
          <ExternalCard key={item.id} item={item} />
        ))}
      </ul>
    </section>
  );
}
