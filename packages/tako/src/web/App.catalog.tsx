import type { SessionState } from "../shared/rpc-contract.js";
import { App } from "./App.js";
import { defineCatalog } from "./catalog/defineCatalog.js";
import { appHandlers, samplePermission } from "./catalog/samples.js";

const ROUTES = ["", "#/session/s1", "#/schedules"] as const;

export default defineCatalog<{
  executable: string | null;
  state: Partial<SessionState>;
  /** 開く画面。見本は iframe に描くので、URL を変えてもほかの見本に及ばない。 */
  route: (typeof ROUTES)[number];
}>({
  title: "Whole screen",
  description:
    "The app with a fake server. Pick the session in the list to open it.",
  render: ({ route }) => {
    window.history.replaceState(null, "", route || window.location.pathname);
    return (
      <div className="catalog-viewport">
        <App />
      </div>
    );
  },
  server: appHandlers,
  choices: { route: ROUTES },
  stories: [
    {
      name: "Session waiting for permission",
      args: {
        executable: "/usr/local/bin/claude",
        state: { status: "running", permissions: [samplePermission()] },
        route: "#/session/s1",
      },
    },
    {
      name: "Idle session",
      args: {
        executable: "/usr/local/bin/claude",
        state: { status: "idle" },
        route: "#/session/s1",
      },
    },
    {
      name: "Scheduled runs",
      args: {
        executable: "/usr/local/bin/claude",
        state: { status: "idle" },
        route: "#/schedules",
      },
    },
    {
      name: "Nothing open",
      args: { executable: "/usr/local/bin/claude", state: {}, route: "" },
    },
    {
      name: "claude not found",
      args: { executable: null, state: {}, route: "" },
    },
  ],
});
