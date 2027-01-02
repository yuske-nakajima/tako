import type { Entry } from "../shared/rpc-contract.js";
import { defineCatalog } from "./catalog/defineCatalog.js";
import { MARKDOWN, SAMPLE_IMAGE } from "./catalog/samples.js";
import { EntryView } from "./EntryView.js";

const noop = () => {};

export default defineCatalog<{
  entry: Entry;
  forkable: boolean;
  waiting: boolean;
}>({
  title: "Conversation entry",
  description:
    "One item in a conversation: the user's message, Claude's reply, a tool step, a ! command, a summary of the conversation so far, or a notice.",
  render: ({ entry, forkable, waiting }) => (
    <EntryView
      entry={entry}
      waiting={waiting}
      onFork={forkable ? noop : undefined}
      onStopShell={noop}
    />
  ),
  stories: [
    {
      name: "User message",
      args: {
        entry: {
          kind: "user",
          id: "u1",
          text: "Fix the failing date tests.",
          images: [],
          app: null,
          reference: null,
        },
        forkable: false,
        waiting: false,
      },
    },
    {
      name: "User message with an image",
      args: {
        entry: {
          kind: "user",
          id: "u2",
          text: "The chart looks wrong here.",
          images: [SAMPLE_IMAGE],
          app: null,
          reference: null,
        },
        forkable: false,
        waiting: false,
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
        waiting: false,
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
        waiting: false,
      },
    },
    {
      name: "Conversation summarized",
      note: "Claude Code replaced the conversation above with a summary. Open it to read the summary.",
      args: {
        entry: {
          kind: "compaction",
          id: "c1",
          text: "The user asked to fix the failing date tests.",
          at: "2026-01-01T00:00:00Z",
        },
        forkable: false,
        waiting: false,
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
          images: [],
          structuredContent: null,
        },
        forkable: false,
        waiting: false,
      },
    },
    {
      name: "Tool waiting for permission",
      note: "The tool has not run yet: its permission request is waiting for an answer.",
      args: {
        entry: {
          kind: "tool",
          id: "t1",
          name: "Bash",
          input: { command: "pnpm test" },
          status: "running",
          output: null,
          images: [],
          structuredContent: null,
        },
        forkable: false,
        waiting: true,
      },
    },
    {
      name: "Tool result with an image",
      note: "Images that Claude reads are shown, scaled to fit.",
      args: {
        entry: {
          kind: "tool",
          id: "t3",
          name: "Read",
          input: { file_path: "docs/chart.png" },
          status: "success",
          output: "",
          images: [SAMPLE_IMAGE],
          structuredContent: null,
        },
        forkable: false,
        waiting: false,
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
          images: [],
          structuredContent: null,
        },
        forkable: false,
        waiting: false,
      },
    },
    {
      name: "! command running",
      args: {
        entry: {
          kind: "shell",
          id: "r1",
          command: "pnpm test --watch",
          stdout: " RUN  v5.1.2\n ✓ test/date.test.ts (12 tests)\n",
          stderr: "",
          status: "running",
          exitCode: null,
          sent: false,
        },
        forkable: false,
        waiting: false,
      },
    },
    {
      name: "! command finished",
      note: "The output goes to Claude with the next message.",
      args: {
        entry: {
          kind: "shell",
          id: "r2",
          command: "git status --short",
          stdout: " M src/date.ts\n?? test/date.test.ts\n",
          stderr: "",
          status: "exited",
          exitCode: 0,
          sent: false,
        },
        forkable: false,
        waiting: false,
      },
    },
    {
      name: "! command failed",
      args: {
        entry: {
          kind: "shell",
          id: "r3",
          command: "cat missing.txt",
          stdout: "",
          stderr: "cat: missing.txt: No such file or directory\n",
          status: "exited",
          exitCode: 1,
          sent: true,
        },
        forkable: false,
        waiting: false,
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
        waiting: false,
      },
    },
  ],
});
