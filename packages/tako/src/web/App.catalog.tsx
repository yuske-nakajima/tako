import type { SessionState } from "../shared/rpc-contract.js";
import { App } from "./App.js";
import { defineCatalog } from "./catalog/defineCatalog.js";
import { appHandlers, samplePermission } from "./catalog/samples.js";

export default defineCatalog<{
  executable: string | null;
  state: Partial<SessionState>;
}>({
  title: "Whole screen",
  description:
    "The app with a fake server. Pick the session in the list to open it.",
  render: () => <App />,
  server: appHandlers,
  stories: [
    {
      name: "Session waiting for permission",
      args: {
        executable: "/usr/local/bin/claude",
        state: { status: "running", permissions: [samplePermission()] },
      },
    },
    {
      name: "claude not found",
      args: { executable: null, state: {} },
    },
  ],
});
