import type { BackgroundTask } from "../shared/rpc-contract.js";

/** 裏で動いているタスクの一覧。進み具合を見て、止められる。 */
export function TaskList({
  tasks,
  onStop,
}: {
  tasks: BackgroundTask[];
  onStop: (taskId: string) => void;
}) {
  if (tasks.length === 0) return null;
  return (
    <section className="task-list" aria-label="Background tasks">
      <p className="task-list-title">Background tasks</p>
      <ul>
        {tasks.map((task) => (
          <li key={task.id}>
            <span>{task.description || task.type}</span>
            {task.progress && <code>{task.progress}</code>}
            <button
              type="button"
              className="small"
              onClick={() => onStop(task.id)}
            >
              Stop
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
