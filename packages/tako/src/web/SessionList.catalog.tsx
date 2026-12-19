import type { PastSession, SessionSummary } from "../shared/rpc-contract.js";
import { defineCatalog } from "./catalog/defineCatalog.js";
import { SAMPLE_CWD, sampleSummary } from "./catalog/samples.js";
import type { ClosedSession } from "./recent.js";
import { SessionList } from "./SessionList.js";

const noop = () => {};

export default defineCatalog<{
  open: SessionSummary[];
  past: PastSession[];
  recent: ClosedSession[];
  selected: string | null;
}>({
  title: "Session list",
  description:
    "Open sessions, recently closed conversations, and sessions started elsewhere. Other sessions can be filtered by title or path; ones in the selected session's directory come first.",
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
          {
            id: "s5",
            cwd: "/srv/projects/other",
            title: "Another project",
            lastModified: 0,
          },
        ],
        recent: [{ id: "s6", title: "Release notes", cwd: SAMPLE_CWD }],
        selected: "s1",
      },
    },
    {
      name: "Empty",
      args: { open: [], past: [], recent: [], selected: null },
    },
  ],
});
