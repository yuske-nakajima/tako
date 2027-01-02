import type { ExternalItem } from "../shared/external.js";
import { defineCatalog } from "./catalog/defineCatalog.js";
import {
  sampleExternalQuestions,
  sampleExternalView,
} from "./catalog/samples.js";
import { ExternalFeed } from "./ExternalFeed.js";

export default defineCatalog<{ items: ExternalItem[] }>({
  title: "From Claude outside tako",
  description:
    "Charts, tables, and questions that Claude sends through the tako MCP server. They appear at the top of the chat panel, newest first.",
  render: ({ items }) => <ExternalFeed items={items} />,
  server: () => ({
    "external.respond": () => ({ ok: true as const }),
    "external.dismiss": () => ({ ok: true as const }),
  }),
  stories: [
    {
      name: "A waiting question above a table",
      args: { items: [sampleExternalView(), sampleExternalQuestions()] },
    },
    {
      name: "Answered",
      args: {
        items: [
          sampleExternalQuestions({
            state: "answered",
            answers: { "Which color should I use?": "Blue" },
          }),
        ],
      },
    },
    {
      name: "Claude stopped waiting",
      args: { items: [sampleExternalQuestions({ state: "canceled" })] },
    },
  ],
});
