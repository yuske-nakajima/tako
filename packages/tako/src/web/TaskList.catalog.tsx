import type { BackgroundTask } from "../shared/rpc-contract.js";
import { defineCatalog } from "./catalog/defineCatalog.js";
import { TaskList } from "./TaskList.js";

export default defineCatalog<{ tasks: BackgroundTask[] }>({
  title: "Background tasks",
  render: ({ tasks }) => <TaskList tasks={tasks} onStop={() => {}} />,
  stories: [
    {
      name: "Two tasks",
      args: {
        tasks: [
          {
            id: "k1",
            type: "local_bash",
            description: "pnpm test --watch",
            progress: "running 12 tests",
          },
          {
            id: "k2",
            type: "local_agent",
            description: "Review the diff",
            progress: null,
          },
        ],
      },
    },
  ],
});
