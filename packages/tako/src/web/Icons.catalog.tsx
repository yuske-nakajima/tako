import { useState } from "react";
import { defineCatalog } from "./catalog/defineCatalog.js";
import {
  ArrowIcon,
  CheckIcon,
  ClockIcon,
  CloseIcon,
  GlobeIcon,
  PluginIcon,
  PluginsIcon,
  SessionsIcon,
  SunMoonIcon,
} from "./icons.js";
import { pluginColor } from "./pluginColors.js";
import { TakoMark } from "./TakoMark.js";
import { useTheme } from "./theme.js";

const PLUGINS = [
  "markdown",
  "todo",
  "git-graph",
  "db",
  "terminal",
  "editor",
  "unknown",
];

function PluginIcons() {
  const theme = useTheme();
  const [selected, setSelected] = useState("markdown");
  return (
    <div className="catalog-icons">
      {PLUGINS.map((name) => (
        <button
          key={name}
          type="button"
          style={{ color: pluginColor(name)[theme] }}
          onClick={() => setSelected(name)}
        >
          <PluginIcon plugin={name} selected={selected === name} />
          {name}
        </button>
      ))}
    </div>
  );
}

function BandIcons() {
  const [running, setRunning] = useState(false);
  const [dark, setDark] = useState(false);
  return (
    <div className="catalog-icons">
      <button
        type="button"
        className="band-cell"
        onClick={() => setRunning(!running)}
      >
        <ClockIcon running={running} />
        {running ? "Stop" : "Run"}
      </button>
      <button type="button" className="band-cell">
        <PluginsIcon />
        Plugins
      </button>
      <button type="button" className="band-cell">
        <GlobeIcon />
        Language
      </button>
      <button
        type="button"
        className="band-cell"
        onClick={() => setDark(!dark)}
      >
        <SunMoonIcon dark={dark} />
        {dark ? "Moon" : "Sun"}
      </button>
    </div>
  );
}

function SmallIcons() {
  return (
    <div className="catalog-icons">
      <SessionsIcon />
      <CheckIcon />
      <CloseIcon />
      <ArrowIcon to="left" />
      <ArrowIcon to="right" />
    </div>
  );
}

function Mark() {
  const [waiting, setWaiting] = useState(true);
  return (
    <div className="catalog-icons">
      <TakoMark waiting={waiting} highlight={!waiting} />
      <button type="button" onClick={() => setWaiting(!waiting)}>
        {waiting ? "Finish" : "Wait"}
      </button>
    </div>
  );
}

const GROUPS = {
  plugins: PluginIcons,
  band: BandIcons,
  small: SmallIcons,
  mark: Mark,
};
const KINDS = ["plugins", "band", "small", "mark"] as const;

export default defineCatalog<{ group: (typeof KINDS)[number] }>({
  title: "Icons",
  description:
    "Each movement means something. All of them stop when the system asks for reduced motion.",
  render: ({ group }) => {
    const Group = GROUPS[group];
    return <Group />;
  },
  choices: { group: KINDS },
  stories: [
    {
      name: "Plugins",
      note: "The lines are redrawn when the plugin is chosen.",
      args: { group: "plugins" },
    },
    {
      name: "Status band",
      note: "Point at each one, or press the clock and the sun.",
      args: { group: "band" },
    },
    { name: "Small icons", args: { group: "small" } },
    {
      name: "Symbol",
      note: "The legs sway while waiting, and it hops once when done.",
      args: { group: "mark" },
    },
  ],
});
