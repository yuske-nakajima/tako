import { useState } from "react";
import { defineCatalog } from "./catalog/defineCatalog.js";
import { SESSIONS_TAB, TabBar, type TabItem } from "./TabBar.js";

const tab = (
  plugin: string,
  title: string,
  mark?: TabItem["mark"],
): TabItem => ({ key: `${plugin}/`, plugin, title, mark: mark ?? null });
const sessions = (mark: TabItem["mark"] = null): TabItem => ({
  key: SESSIONS_TAB,
  plugin: null,
  title: "Sessions",
  mark,
});
const TABS = [
  tab("markdown", "Markdown"),
  tab("todo", "Todo"),
  tab("git-graph", "Git Graph"),
  tab("db", "Database"),
  tab("terminal", "Terminal"),
  tab("editor", "Editor"),
];

function Tabs({ tabs, active }: { tabs: TabItem[]; active: string | null }) {
  const [order, setOrder] = useState(tabs);
  const [front, setFront] = useState(active);
  return (
    <TabBar
      tabs={order}
      active={front}
      onSelect={setFront}
      onMove={(keys) =>
        setOrder([
          ...order.filter(({ plugin }) => plugin === null),
          ...keys.flatMap((key) => order.filter((item) => item.key === key)),
        ])
      }
    />
  );
}

export default defineCatalog<{ tabs: TabItem[]; active: string | null }>({
  title: "Tab bar",
  description:
    "One tab per plugin view. The chosen tab is filled with the color of its plugin, and the fill slides to the next tab.",
  render: (args) => <Tabs {...args} />,
  stories: [
    { name: "Default", args: { tabs: [sessions(), ...TABS], active: "todo/" } },
    {
      name: "Marks",
      note: "Waiting for an answer, finished, and in use by Claude.",
      args: {
        tabs: [
          sessions("waiting"),
          tab("markdown", "Markdown", "busy"),
          tab("todo", "Todo", "done"),
          tab("db", "Database", "busy"),
        ],
        active: "db/",
      },
    },
    {
      name: "More tabs than fit",
      note: "Scroll sideways, or use the arrows. Unknown plugins get a color from their name.",
      args: {
        tabs: [
          sessions(),
          ...TABS,
          ...["weather", "music", "mail", "calendar", "maps", "photos"].map(
            (name) => tab(name, `${name} overview`),
          ),
        ],
        active: "db/",
      },
    },
    {
      name: "No tab in front",
      args: { tabs: [sessions(), ...TABS], active: null },
    },
  ],
});
