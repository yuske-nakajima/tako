import type { Entry } from "../shared/rpc-contract.js";
import { defineCatalog } from "./catalog/defineCatalog.js";
import { MARKDOWN } from "./catalog/samples.js";
import { EntryView } from "./EntryView.js";

const noop = () => {};

export default defineCatalog<{ entry: Entry; forkable: boolean }>({
  title: "Conversation entry",
  description:
    "One item in a conversation: the user's message, Claude's reply, a tool step, or a notice.",
  render: ({ entry, forkable }) => (
    <EntryView entry={entry} onFork={forkable ? noop : undefined} />
  ),
  stories: [
    {
      name: "User message",
      args: {
        entry: { kind: "user", id: "u1", text: "Fix the failing date tests." },
        forkable: false,
      },
    },
    {
      name: "Reply with Markdown",
      note: "Tables, code with highlighting, task lists, and a mermaid diagram. Raw HTML is dropped.",
      args: {
        entry: {
          kind: "assistant",
          id: "m1:t0",
          text: MARKDOWN,
          streaming: false,
          messageId: "a1",
        },
        forkable: true,
      },
    },
    {
      name: "Reply being written",
      args: {
        entry: {
          kind: "assistant",
          id: "m1:t0",
          text: "Looking at `src/date.ts`",
          streaming: true,
          messageId: null,
        },
        forkable: true,
      },
    },
    {
      name: "Tool running",
      args: {
        entry: {
          kind: "tool",
          id: "t1",
          name: "Bash",
          input: { command: "pnpm test" },
          status: "running",
          output: null,
        },
        forkable: false,
      },
    },
    {
      name: "Tool denied",
      args: {
        entry: {
          kind: "tool",
          id: "t2",
          name: "Bash",
          input: { command: "rm -r build" },
          status: "denied",
          output: "The user denied this.",
        },
        forkable: false,
      },
    },
    {
      name: "Error notice",
      args: {
        entry: {
          kind: "notice",
          id: "n1",
          level: "error",
          text: "The Claude process stopped: exit code 1",
        },
        forkable: false,
      },
    },
  ],
});
