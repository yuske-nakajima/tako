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
  branches: Record<string, string | null>;
  starred: string[];
  selected: string | null;
}>({
  title: "Session list",
  description:
    "Sessions grouped by directory, with the git branch. Only the group of the open conversation is expanded; starred sessions are listed above the groups. The search box (⌘K) filters every group by title, path, branch, or session ID.",
  render: (args) => (
    <SessionList
      {...args}
      onSelect={noop}
      onResume={noop}
      onRename={noop}
      onStar={noop}
    />
  ),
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
        branches: {
          [SAMPLE_CWD]: "feat/date-parsing",
          "/srv/projects/other": "main",
        },
        starred: ["s4"],
        selected: "s1",
      },
    },
    {
      name: "Waiting in a collapsed group",
      args: {
        open: [
          sampleSummary(),
          sampleSummary({
            id: "s2",
            cwd: "/srv/projects/api",
            title: "Migrate the database",
            status: "running",
            waiting: true,
          }),
        ],
        past: [],
        recent: [],
        branches: {
          [SAMPLE_CWD]: "main",
          "/srv/projects/api": "feat/migration",
        },
        starred: [],
        selected: "s1",
      },
    },
    {
      name: "Empty",
      args: {
        open: [],
        past: [],
        recent: [],
        branches: {},
        starred: [],
        selected: null,
      },
    },
  ],
});
