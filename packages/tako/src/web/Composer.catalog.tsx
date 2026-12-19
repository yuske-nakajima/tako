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
}>({
  title: "Composer",
  description: "The message box, interrupt, and permission mode.",
  render: (args) => (
    <Composer
      {...args}
      onSend={noop}
      onInterrupt={noop}
      onModeChange={noop}
      onResume={noop}
    />
  ),
  choices: { permissionMode: permissionModeSchema.options },
  stories: [
    {
      name: "Waiting for a message",
      args: { running: false, stopped: false, permissionMode: "default" },
    },
    {
      name: "Claude is working",
      note: "Messages can still be sent; Interrupt stops the current turn.",
      args: { running: true, stopped: false, permissionMode: "acceptEdits" },
    },
    {
      name: "Stopped",
      args: { running: false, stopped: true, permissionMode: "default" },
    },
  ],
});
