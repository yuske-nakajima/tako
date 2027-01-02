import type { Chat } from "../shared/rpc-contract.js";
import { ChatButton } from "./ChatButton.js";
import { ChatPanel } from "./ChatPanel.js";
import { defineCatalog } from "./catalog/defineCatalog.js";
import { appHandlers, SAMPLE_CWD } from "./catalog/samples.js";

const noop = () => {};

const chats: Chat[] = [
  {
    id: "s1",
    title: "Why do the date tests fail?",
    cwd: SAMPLE_CWD,
    repository: SAMPLE_CWD,
    status: "idle",
    waiting: false,
    usedAt: 2,
  },
  {
    id: "s2",
    title: "Plan the release",
    cwd: "/srv/tako/chat",
    repository: null,
    status: "running",
    waiting: true,
    usedAt: 1,
  },
];

export default defineCatalog<{
  open: boolean;
  quiet: boolean;
  sessionId: string | null;
  viewedCwd: string | null;
  selected: boolean;
}>({
  title: "Chat panel",
  description:
    "The chat shared by every plugin. It opens from the octopus button at the bottom right.",
  render: ({ open, quiet, sessionId, viewedCwd, selected }) => (
    <div className="catalog-viewport">
      {!open && (
        <ChatButton waiting={1} unseen={false} focus={false} onOpen={noop} />
      )}
      <ChatPanel
        layout={{ open, quiet, maximized: false, width: 400, sessionId }}
        restored
        external={[]}
        actions={{
          select: noop,
          setOpen: noop,
          openQuietly: noop,
          toggleMaximized: noop,
          resize: noop,
          uncover: noop,
        }}
        overlay={false}
        narrow={false}
        width={400}
        widthLimit={400}
        chats={chats}
        connection={1}
        canStart
        viewedCwd={viewedCwd}
        recent={[SAMPLE_CWD]}
        attached={
          selected
            ? {
                view: "git-graph/",
                label: "src/date.ts 42-50",
                reference: {
                  plugin: "git-graph",
                  attributes: { file: "src/date.ts", lines: "42-50" },
                  text: "return new Date(value);",
                },
              }
            : null
        }
        onDismiss={noop}
      />
    </div>
  ),
  server: () =>
    appHandlers({
      executable: "/usr/local/bin/claude",
      state: { status: "idle" },
    }),
  stories: [
    {
      name: "New chat with a selection",
      args: {
        open: true,
        quiet: false,
        sessionId: null,
        viewedCwd: SAMPLE_CWD,
        selected: true,
      },
    },
    {
      name: "Conversation while viewing another repository",
      args: {
        open: true,
        quiet: false,
        sessionId: "s1",
        viewedCwd: "/srv/projects/other",
        selected: false,
      },
    },
    {
      name: "Opened by Claude outside tako",
      args: {
        open: true,
        quiet: true,
        sessionId: "s1",
        viewedCwd: null,
        selected: false,
      },
    },
    {
      name: "Closed while a chat waits for an answer",
      args: {
        open: false,
        quiet: false,
        sessionId: null,
        viewedCwd: null,
        selected: false,
      },
    },
  ],
});
