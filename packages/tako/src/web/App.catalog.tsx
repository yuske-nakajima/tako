import { useState } from "react";
import type { SessionState } from "../shared/rpc-contract.js";
import { App } from "./App.js";
import { defineCatalog } from "./catalog/defineCatalog.js";
import { appHandlers, samplePermission } from "./catalog/samples.js";
import { useI18n } from "./i18n.js";

const ROUTES = ["/", "/sessions/s1", "/schedules", "/plugins"] as const;
const PLUGINS = [
  "markdown",
  "todo",
  "git-graph",
  "db",
  "terminal",
  "editor",
  "notes",
];

/** 画面全体は、開く画面、タブ、言語を URL から読む。描く前に URL をそろえる。 */
function Screen({ route, tab }: { route: string; tab?: string }) {
  const { language } = useI18n();
  useState(() => {
    const search = new URLSearchParams(window.location.search);
    search.set("lang", language);
    if (tab) search.set("tab", tab);
    window.history.replaceState(null, "", `${route}?${search}`);
    // 見本どうしは localStorage を共有するので、ほかの見本で選んだタブを引き継がない
    window.localStorage.removeItem("tako.tabs");
  });
  return (
    <div className="catalog-viewport">
      <App />
    </div>
  );
}

export default defineCatalog<{
  executable: string | null;
  state: Partial<SessionState>;
  /** 開く画面。見本は iframe に描くので、URL を変えてもほかの見本に及ばない。 */
  route: (typeof ROUTES)[number];
  /** 入っているプラグインの名前。 */
  plugins?: string[];
  /** 前に出すプラグインの画面の鍵。空なら会話の画面。 */
  tab?: string;
}>({
  title: "Whole screen",
  description:
    "The app with a fake server. Pick the session in the list to open it.",
  render: ({ route, tab }) => <Screen route={route} tab={tab} />,
  server: appHandlers,
  choices: { route: ROUTES },
  stories: [
    {
      name: "Session waiting for permission",
      args: {
        executable: "/usr/local/bin/claude",
        state: { status: "running", permissions: [samplePermission()] },
        route: "/sessions/s1",
      },
    },
    {
      name: "Idle session",
      args: {
        executable: "/usr/local/bin/claude",
        state: { status: "idle" },
        route: "/sessions/s1",
      },
    },
    {
      name: "Plugin view in front",
      note: "The chosen tab takes the color of its plugin. Drag a tab, or press Alt+Left/Right, to reorder.",
      args: {
        executable: "/usr/local/bin/claude",
        state: { status: "running", permissions: [samplePermission()] },
        route: "/sessions/s1",
        plugins: PLUGINS,
        tab: "git-graph/",
      },
    },
    {
      name: "Scheduled runs",
      args: {
        executable: "/usr/local/bin/claude",
        state: { status: "idle" },
        route: "/schedules",
      },
    },
    {
      name: "Nothing open",
      args: { executable: "/usr/local/bin/claude", state: {}, route: "/" },
    },
    {
      name: "claude not found",
      args: { executable: null, state: {}, route: "/" },
    },
  ],
});
