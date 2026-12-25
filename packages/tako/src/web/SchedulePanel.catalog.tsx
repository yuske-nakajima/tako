import type { Schedule } from "../shared/rpc-contract.js";
import { defineCatalog } from "./catalog/defineCatalog.js";
import { sampleSchedules } from "./catalog/samples.js";
import { SchedulePanel } from "./SchedulePanel.js";

const noop = () => {};

export default defineCatalog<{ schedules: Schedule[]; disabled: boolean }>({
  title: "Scheduled runs",
  description:
    "Schedules, their runs, and the form to add one. A run that needs permission waits until you answer it in its session.",
  render: (args) => (
    <SchedulePanel
      {...args}
      plugins={["example-reports"]}
      onCreate={async () => {}}
      onUpdate={noop}
      onSave={async () => {}}
      onDelete={noop}
      onRun={noop}
      onOpenSession={noop}
    />
  ),
  stories: [
    {
      name: "With runs",
      note: "Waiting, done, failed, and skipped runs. The second schedule came from a plugin and is off.",
      args: { schedules: sampleSchedules(), disabled: false },
    },
    {
      name: "No directory yet",
      note: "A plugin adds its schedules without a directory. They cannot be turned on or run until the user chooses one.",
      args: {
        schedules: sampleSchedules()
          .filter((schedule) => schedule.plugin !== null)
          .map((schedule) => ({ ...schedule, cwd: null, runs: [] })),
        disabled: false,
      },
    },
    {
      name: "Empty",
      args: { schedules: [], disabled: false },
    },
    {
      name: "Disconnected",
      args: { schedules: [], disabled: true },
    },
  ],
});
