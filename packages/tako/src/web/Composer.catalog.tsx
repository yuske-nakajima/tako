import {
  type PermissionMode,
  permissionModeSchema,
} from "../shared/rpc-contract.js";
import { Composer } from "./Composer.js";
import { defineCatalog } from "./catalog/defineCatalog.js";

const noop = () => {};

export default defineCatalog<{
  running: boolean;
  stopped: boolean;
  permissionMode: PermissionMode | null;
  waiting: number;
  terminal: boolean;
}>({
  title: "Composer",
  description:
    "The message box, interrupt, permission mode, and model. Text that starts with ! runs in the shell. Paste or drop PNG, JPEG, GIF or WebP images to attach them.",
  render: (args) => (
    <Composer
      {...args}
      onSend={noop}
      onShell={noop}
      onOpenTerminal={noop}
      onInterrupt={noop}
      onModeChange={noop}
      onModelChange={noop}
      onResume={noop}
    />
  ),
  choices: { permissionMode: permissionModeSchema.options },
  stories: [
    {
      name: "Waiting for a message",
      args: {
        running: false,
        stopped: false,
        permissionMode: "default",
        waiting: 0,
        terminal: true,
      },
    },
    {
      name: "Permission requests are waiting",
      note: "A message sent now denies every waiting request and tells Claude why. A ! command runs without answering.",
      args: {
        running: true,
        stopped: false,
        permissionMode: "default",
        waiting: 2,
        terminal: true,
      },
    },
    {
      name: "Mode not reported yet",
      note: "The session started without a chosen mode, and Claude Code has not reported the mode from the settings yet.",
      args: {
        running: false,
        stopped: false,
        permissionMode: null,
        waiting: 0,
        terminal: true,
      },
    },
    {
      name: "Claude is working",
      note: "Messages can still be sent; Interrupt stops the current turn.",
      args: {
        running: true,
        stopped: false,
        permissionMode: "acceptEdits",
        waiting: 0,
        terminal: true,
      },
    },
    {
      name: "Stopped",
      note: "Only ! commands run until the session is resumed.",
      args: {
        running: false,
        stopped: true,
        permissionMode: "default",
        waiting: 0,
        terminal: true,
      },
    },
    {
      name: "Terminal not available",
      note: "The PTY dependency could not be loaded on this system.",
      args: {
        running: false,
        stopped: false,
        permissionMode: "default",
        waiting: 0,
        terminal: false,
      },
    },
  ],
});
