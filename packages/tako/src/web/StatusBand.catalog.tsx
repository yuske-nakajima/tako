import { useState } from "react";
import { defineCatalog } from "./catalog/defineCatalog.js";
import { appHandlers, samplePlugin } from "./catalog/samples.js";
import { StatusBand } from "./StatusBand.js";
import type { ServerStatus } from "./useServerStatus.js";

const PLUGINS = ["markdown", "todo", "git-graph", "db"].map((name) =>
  samplePlugin(name),
);

function Band({ state, thinking }: { state: string; thinking: boolean }) {
  const [hidden, setHidden] = useState<string[]>([]);
  const status: ServerStatus =
    state === "connected"
      ? { state, version: "0.0.0", connection: 1 }
      : { state: state === "connecting" ? state : "disconnected" };
  return (
    // 小窓は上に開くので、その分の高さを空ける
    <div className="catalog-band">
      <StatusBand
        status={status}
        thinking={thinking}
        plugins={PLUGINS}
        hiddenPlugins={hidden}
        onShowPlugin={(plugin, shown) =>
          setHidden(
            shown
              ? hidden.filter((name) => name !== plugin)
              : [...hidden, plugin],
          )
        }
        page={{ view: "none" }}
        params={new URLSearchParams()}
        onNavigate={() => {}}
      />
    </div>
  );
}

const STATES = ["connected", "connecting", "disconnected"] as const;

export default defineCatalog<{
  state: (typeof STATES)[number];
  thinking: boolean;
  /** 予定を実行しているか。 */
  running: boolean;
}>({
  title: "Status band",
  description:
    "The smallest parts of the screen: the connection on the left; scheduled runs, plugins, language, and theme on the right.",
  render: ({ state, thinking }) => <Band state={state} thinking={thinking} />,
  choices: { state: STATES },
  server: ({ running }) => {
    const handlers = appHandlers({ executable: "claude", state: {} });
    return {
      ...handlers,
      "schedule.list": () => {
        const { schedules } = handlers["schedule.list"]?.({}) ?? {
          schedules: [],
        };
        return {
          schedules: schedules.map((schedule, index) => ({
            ...schedule,
            runs: schedule.runs.map((run, order) =>
              running && index === 0 && order === 0
                ? { ...run, status: "running" as const }
                : run,
            ),
          })),
        };
      },
    };
  },
  stories: [
    {
      name: "Connected",
      args: { state: "connected", thinking: false, running: false },
    },
    {
      name: "Claude is thinking",
      note: "The legs of the octopus sway.",
      args: { state: "connected", thinking: true, running: false },
    },
    {
      name: "A scheduled run is in progress",
      note: "The hands of the clock turn.",
      args: { state: "connected", thinking: false, running: true },
    },
    {
      name: "Disconnected",
      note: "The text shows only while there is something to say.",
      args: { state: "disconnected", thinking: false, running: false },
    },
  ],
});
