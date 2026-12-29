import type {
  SessionSnapshot,
  SessionSummary,
} from "../shared/rpc-contract.js";
import { Conversation, type ConversationActions } from "./Conversation.js";
import { defineCatalog } from "./catalog/defineCatalog.js";
import {
  samplePermission,
  sampleSnapshot,
  sampleSummary,
} from "./catalog/samples.js";
import type { EarlierHistory } from "./useSessions.js";

const noop = () => {};
const actions: ConversationActions = {
  onSend: noop,
  onShell: noop,
  onStopShell: noop,
  onInterrupt: noop,
  onModeChange: noop,
  onModelChange: noop,
  onResume: noop,
  onAnswer: noop,
  onFork: noop,
  onStopTask: noop,
  onSwitch: noop,
  onClose: noop,
  onRename: noop,
  onLoadStatus: async () => ({
    model: "claude-opus-5-5",
    claudeCodeVersion: "3.1.0",
    account: {
      email: "someone@example.com",
      organization: null,
      subscriptionType: "max",
      apiProvider: "firstParty",
    },
  }),
  onLoadCommands: async () => [
    {
      name: "compact",
      description: "Compact the conversation",
      argumentHint: "<instructions>",
    },
    { name: "context", description: "Show context usage", argumentHint: "" },
  ],
};

export default defineCatalog<{
  snapshot: SessionSnapshot;
  history?: Omit<EarlierHistory, "load">;
  branches: { messageId: string; sessionIds: string[] }[];
  sessions: SessionSummary[];
}>({
  title: "Conversation",
  description:
    "One session: the directory summary, branches, entries, permission prompts, tasks, and the composer.",
  render: ({ history, ...args }) => (
    <Conversation
      {...args}
      history={history && { ...history, load: noop }}
      actions={actions}
    />
  ),
  stories: [
    {
      name: "Waiting for permission",
      args: {
        snapshot: sampleSnapshot({
          status: "running",
          permissions: [samplePermission()],
          tasks: [
            {
              id: "k1",
              type: "local_bash",
              description: "pnpm test --watch",
              progress: null,
            },
          ],
        }),
        branches: [],
        sessions: [],
      },
    },
    {
      name: "Branched reply",
      args: {
        snapshot: sampleSnapshot(),
        branches: [{ messageId: "a1", sessionIds: ["s1", "s2"] }],
        sessions: [
          sampleSummary(),
          sampleSummary({
            id: "s2",
            title: "Try a different parser",
            forkOf: { sessionId: "s1", messageId: "a1", localMessageId: null },
          }),
          sampleSummary({
            id: "s3",
            title: "Keep the old parser",
            forkOf: { sessionId: "s2", messageId: "a2", localMessageId: null },
          }),
        ],
      },
    },
    {
      name: "Earlier conversation could not be loaded",
      note: "The conversation before a summary loads as you scroll up. After a failure, the button tries again.",
      args: {
        snapshot: sampleSnapshot(),
        history: {
          entries: [],
          more: true,
          loading: false,
          failed: true,
        },
        branches: [],
        sessions: [],
      },
    },
    {
      name: "Not signed in",
      args: {
        snapshot: sampleSnapshot({
          status: "stopped",
          problem: {
            kind: "unauthenticated",
            message: "authentication_failed",
          },
        }),
        branches: [],
        sessions: [],
      },
    },
  ],
});
