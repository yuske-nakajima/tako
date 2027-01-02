import type { ShowView } from "../shared/show-view.js";
import { defineCatalog } from "./catalog/defineCatalog.js";
import { ShowViewCard } from "./ShowView.js";

const noop = () => {};
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export default defineCatalog<{ view: ShowView; pressable: boolean }>({
  title: "Generated view",
  description:
    "What Claude shows with the show tool: a chart, a table, a comparison, a timetable, or buttons for next steps.",
  render: ({ view, pressable }) => (
    <ShowViewCard view={view} onAction={pressable ? noop : null} />
  ),
  stories: [
    {
      name: "Line chart",
      note: "Point at the chart, or focus it and press the arrow keys, to read the values. null leaves a gap.",
      args: {
        pressable: true,
        view: {
          kind: "chart",
          type: "line",
          title: "Response time",
          unit: "ms",
          labels: DAYS,
          series: [
            { name: "Search", values: [120, 132, 101, 134, null, 90, 110] },
            { name: "Save", values: [220, 182, 191, 234, 290, 250, 210] },
            { name: "Open", values: [60, 72, 71, 54, 68, 80, 75] },
          ],
        },
      },
    },
    {
      name: "Bar chart with negative values",
      args: {
        pressable: true,
        view: {
          kind: "chart",
          type: "bar",
          title: "Change from last week",
          unit: "%",
          labels: DAYS,
          series: [
            { name: "Visits", values: [12, -4, 8, 15, -9, 3, 6] },
            { name: "Sign-ups", values: [5, 2, -3, 9, 1, -6, 4] },
          ],
        },
      },
    },
    {
      name: "Table",
      args: {
        pressable: true,
        view: {
          kind: "table",
          title: "Slowest tests",
          columns: ["File", "Tests", "Seconds"],
          rows: [
            ["test/date.test.ts", 12, 4.2],
            ["test/server.test.ts", 88, 3.1],
            ["test/search.test.ts", 9, null],
          ],
        },
      },
    },
    {
      name: "Comparison",
      args: {
        pressable: true,
        view: {
          kind: "comparison",
          title: "Where to store the data",
          options: [
            {
              name: "SQLite",
              summary: "One file on this machine",
              recommended: true,
            },
            { name: "PostgreSQL", summary: "A separate server" },
          ],
          criteria: [
            { name: "Setup", values: ["None", "Install and run a server"] },
            { name: "Several writers", values: ["One at a time", "Yes"] },
          ],
        },
      },
    },
    {
      name: "Timetable",
      note: "Items that overlap are placed side by side.",
      args: {
        pressable: true,
        view: {
          kind: "timetable",
          title: "This week",
          columns: ["Mon", "Tue"],
          items: [
            { column: 0, start: "09:00", end: "10:30", name: "Planning" },
            {
              column: 0,
              start: "10:00",
              end: "11:00",
              name: "Review",
              note: "Room 2",
            },
            { column: 1, start: "13:00", end: "14:00", name: "Release" },
          ],
        },
      },
    },
    {
      name: "Next steps",
      args: {
        pressable: true,
        view: {
          kind: "actions",
          title: "What next?",
          actions: [
            { label: "Fix the tests", message: "Fix the failing tests." },
            { label: "Explain", message: "Explain why they fail." },
          ],
        },
      },
    },
    {
      name: "Next steps after the conversation moved on",
      args: {
        pressable: false,
        view: {
          kind: "actions",
          actions: [
            { label: "Fix the tests", message: "Fix the failing tests." },
          ],
        },
      },
    },
  ],
});
