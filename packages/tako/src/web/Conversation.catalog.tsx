import type { SessionSnapshot } from "../shared/rpc-contract.js";
import { Conversation, type ConversationActions } from "./Conversation.js";
import { defineCatalog } from "./catalog/defineCatalog.js";
import { samplePermission, sampleSnapshot } from "./catalog/samples.js";

const noop = () => {};
const actions: ConversationActions = {
  onSend: noop,
  onShell: noop,
  onStopShell: noop,
  onInterrupt: noop,
  onModeChange: noop,
  onResume: noop,
  onAnswer: noop,
  onFork: noop,
  onStopTask: noop,
  onSwitch: noop,
  onClose: noop,
};

export default defineCatalog<{
  snapshot: SessionSnapshot;
  branches: { messageId: string; sessionIds: string[] }[];
}>({
  title: "Conversation",
  description:
    "One session: entries, permission prompts, tasks, and the composer.",
  render: (args) => <Conversation {...args} actions={actions} />,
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
      },
    },
    {
      name: "Branched reply",
      args: {
        snapshot: sampleSnapshot(),
        branches: [{ messageId: "a1", sessionIds: ["s1", "s2"] }],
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
      },
    },
  ],
});
