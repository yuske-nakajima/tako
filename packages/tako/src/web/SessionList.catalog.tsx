import type { PastSession, SessionSummary } from "../shared/rpc-contract.js";
import { defineCatalog } from "./catalog/defineCatalog.js";
import { SAMPLE_CWD, sampleSummary } from "./catalog/samples.js";
import { SessionList } from "./SessionList.js";

const noop = () => {};

export default defineCatalog<{
  open: SessionSummary[];
  past: PastSession[];
  selected: string | null;
}>({
  title: "Session list",
  render: (args) => <SessionList {...args} onSelect={noop} onResume={noop} />,
  stories: [
    {
      name: "Open and past sessions",
      args: {
        open: [
          sampleSummary(),
          sampleSummary({
            id: "s2",
            title: "Add a dark theme",
            status: "running",
            waiting: true,
          }),
          sampleSummary({
            id: "s3",
            title: "Add a dark theme",
            status: "stopped",
            forkOf: { sessionId: "s2", messageId: "a1", localMessageId: null },
          }),
        ],
        past: [
          {
            id: "s4",
            cwd: SAMPLE_CWD,
            title: "Started in a terminal",
            lastModified: 0,
          },
        ],
        selected: "s1",
      },
    },
    { name: "Empty", args: { open: [], past: [], selected: null } },
  ],
});
