import type { PermissionRequest } from "../shared/rpc-contract.js";
import { defineCatalog } from "./catalog/defineCatalog.js";
import { sampleQuestion } from "./catalog/samples.js";
import { QuestionPrompt, questionsOf } from "./QuestionPrompt.js";

export default defineCatalog<{ request: PermissionRequest }>({
  title: "Question prompt",
  description:
    "Claude's questions. Choose an option or write an answer for each question, then send them together.",
  render: ({ request }) => (
    <QuestionPrompt
      request={request}
      questions={questionsOf(request) ?? []}
      onAnswer={() => {}}
    />
  ),
  stories: [
    { name: "One and several choices", args: { request: sampleQuestion() } },
    {
      name: "With previews",
      note: "Choosing an option shows its preview.",
      args: {
        request: sampleQuestion({
          input: {
            questions: [
              {
                question: "Which layout do you want?",
                header: "Layout",
                multiSelect: false,
                options: [
                  {
                    label: "Side by side",
                    description: "The list stays visible",
                    preview:
                      "+------+--------+\n| list | detail |\n+------+--------+",
                  },
                  {
                    label: "Stacked",
                    description: "Better on narrow screens",
                    preview:
                      "+--------+\n| list   |\n+--------+\n| detail |\n+--------+",
                  },
                ],
              },
            ],
          },
        }),
      },
    },
    {
      name: "tako restarted",
      note: "The questions can no longer be answered. Resuming lets Claude ask again.",
      args: { request: sampleQuestion({ stale: true }) },
    },
  ],
});
