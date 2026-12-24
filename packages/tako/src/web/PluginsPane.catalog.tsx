import { defineCatalog } from "./catalog/defineCatalog.js";
import { samplePlugin, sampleStagedPlugin } from "./catalog/samples.js";
import { PluginConfirm, PluginList } from "./PluginsPane.js";

type View = "list" | "empty" | "add" | "update";

export default defineCatalog<{ view: View; disabled: boolean }>({
  title: "Plugins",
  description:
    "The plugins page lists what is installed. Before a plugin is added, or updated to a version that does more than you confirmed, it shows what the plugin will do.",
  render: ({ view, disabled }) =>
    view === "add" || view === "update" ? (
      <PluginConfirm
        pending={{
          kind: "staged",
          staged: sampleStagedPlugin(view === "update"),
          update: view === "update",
        }}
        disabled={disabled}
        onConfirm={() => {}}
        onCancel={() => {}}
      />
    ) : (
      <PluginList
        plugins={
          view === "empty"
            ? []
            : [
                samplePlugin(),
                {
                  ...samplePlugin(),
                  name: "charts",
                  source: sampleStagedPlugin(false).source,
                  server: "failed",
                  problem: "Cannot find module 'server.mjs'",
                },
              ]
        }
        disabled={disabled}
        onUpdate={() => {}}
        onRemove={() => {}}
      />
    ),
  choices: { view: ["list", "empty", "add", "update"] },
  stories: [
    { name: "Installed", args: { view: "list", disabled: false } },
    { name: "None", args: { view: "empty", disabled: false } },
    { name: "Before adding", args: { view: "add", disabled: false } },
    { name: "Before updating", args: { view: "update", disabled: false } },
  ],
});
