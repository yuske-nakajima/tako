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
  permissionMode: PermissionMode;
  terminal: boolean;
}>({
  title: "Composer",
  description:
    "The message box, interrupt, and permission mode. Text that starts with ! runs in the shell.",
  render: (args) => (
    <Composer
      {...args}
      onSend={noop}
      onShell={noop}
      onOpenTerminal={noop}
      onInterrupt={noop}
      onModeChange={noop}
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
        terminal: false,
      },
    },
  ],
});
