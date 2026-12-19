import { type FormEvent, useState } from "react";
import type {
  Frequency,
  RpcParams,
  Schedule,
  ScheduleRun,
} from "../shared/rpc-contract.js";

export type ScheduleInput = RpcParams<"schedule.create">;

const DAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

export function describeFrequency(frequency: Frequency): string {
  switch (frequency.kind) {
    case "interval":
      return frequency.minutes % 60 === 0
        ? `Every ${frequency.minutes / 60} h`
        : `Every ${frequency.minutes} min`;
    case "daily":
      return `Daily at ${frequency.time}`;
    case "weekly":
      return `${DAYS[frequency.day]}s at ${frequency.time}`;
  }
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

const RUN_STATUS_LABEL: Record<ScheduleRun["status"], string> = {
  running: "Running",
  waiting: "Waiting for permission",
  done: "Done",
  failed: "Failed",
  skipped: "Skipped",
};

/** 使えるツールの欄。空なら Claude Code の既定のまま。 */
function parseTools(text: string): string[] | null {
  const tools = text
    .split(",")
    .map((tool) => tool.trim())
    .filter(Boolean);
  return tools.length > 0 ? tools : null;
}

/** 定期実行の予定を足す欄。 */
export function ScheduleForm({
  disabled,
  onCreate,
}: {
  disabled: boolean;
  onCreate: (input: ScheduleInput) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [cwd, setCwd] = useState("");
  const [prompt, setPrompt] = useState("");
  const [kind, setKind] = useState<Frequency["kind"]>("daily");
  const [minutes, setMinutes] = useState(60);
  const [time, setTime] = useState("09:00");
  const [day, setDay] = useState(1);
  const [tools, setTools] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const frequency: Frequency =
    kind === "interval"
      ? { kind, minutes }
      : kind === "daily"
        ? { kind, time }
        : { kind, day, time };

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      await onCreate({
        name: name.trim(),
        cwd: cwd.trim(),
        prompt: prompt.trim(),
        tools: parseTools(tools),
        frequency,
        enabled: true,
      });
      setName("");
      setPrompt("");
      setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className="schedule-form" onSubmit={submit}>
      <label>
        <span>Name</span>
        <input value={name} onChange={(event) => setName(event.target.value)} />
      </label>
      <label>
        <span>Directory</span>
        <input
          value={cwd}
          placeholder="/path/to/project"
          onChange={(event) => setCwd(event.target.value)}
        />
      </label>
      <label>
        <span>Prompt</span>
        <textarea
          rows={3}
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
        />
      </label>
      <div className="actions">
        <label>
          <span>Frequency</span>
          <select
            value={kind}
            onChange={(event) =>
              setKind(event.target.value as Frequency["kind"])
            }
          >
            <option value="interval">Every N minutes</option>
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
          </select>
        </label>
        {kind === "interval" && (
          <label>
            <span>Minutes</span>
            <input
              type="number"
              min={5}
              value={minutes}
              onChange={(event) => setMinutes(Number(event.target.value))}
            />
          </label>
        )}
        {kind === "weekly" && (
          <label>
            <span>Day</span>
            <select
              value={day}
              onChange={(event) => setDay(Number(event.target.value))}
            >
              {DAYS.map((label, index) => (
                <option key={label} value={index}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        )}
        {kind !== "interval" && (
          <label>
            <span>Time</span>
            <input
              type="time"
              value={time}
              onChange={(event) => setTime(event.target.value)}
            />
          </label>
        )}
      </div>
      <label>
        <span>Tools (comma-separated, empty for the default set)</span>
        <input
          value={tools}
          placeholder="Read, Grep, Bash"
          onChange={(event) => setTools(event.target.value)}
        />
      </label>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={
          disabled ||
          submitting ||
          !name.trim() ||
          !cwd.trim() ||
          !prompt.trim()
        }
      >
        Add schedule
      </button>
    </form>
  );
}

/** 1 つの予定と、その回の記録。 */
export function ScheduleItem({
  schedule,
  onToggle,
  onRun,
  onDelete,
  onOpenSession,
}: {
  schedule: Schedule;
  onToggle: (enabled: boolean) => void;
  onRun: () => void;
  onDelete: () => void;
  onOpenSession: (sessionId: string) => void;
}) {
  const active = schedule.runs.some(
    (run) => run.status === "running" || run.status === "waiting",
  );
  return (
    <li className="schedule-item">
      <div className="schedule-head">
        <div>
          <p className="schedule-name">
            {schedule.name}
            {schedule.plugin && (
              <span className="muted"> · from {schedule.plugin}</span>
            )}
          </p>
          <p className="session-meta">
            {describeFrequency(schedule.frequency)}
            {schedule.nextRunAt
              ? ` · next ${formatTime(schedule.nextRunAt)}`
              : " · off"}
          </p>
          <p className="session-cwd">{schedule.cwd}</p>
        </div>
        <div className="actions">
          <label>
            <input
              type="checkbox"
              checked={schedule.enabled}
              onChange={(event) => onToggle(event.target.checked)}
            />
            <span>On</span>
          </label>
          <button
            type="button"
            className="small"
            disabled={active}
            onClick={onRun}
          >
            Run now
          </button>
          <button type="button" className="small" onClick={onDelete}>
            Delete
          </button>
        </div>
      </div>
      <details>
        <summary>Prompt and tools</summary>
        <pre>{schedule.prompt}</pre>
        <p className="session-meta">
          Tools: {schedule.tools ? schedule.tools.join(", ") : "default"}
        </p>
      </details>
      {schedule.runs.length > 0 && (
        <ol className="schedule-runs">
          {schedule.runs.map((run) => (
            <li key={run.id} data-status={run.status}>
              <p className="session-meta">
                {formatTime(run.startedAt)} · {RUN_STATUS_LABEL[run.status]}
                {run.reason && ` · ${run.reason}`}
              </p>
              {run.result && (
                <details>
                  <summary>Result</summary>
                  <pre>{run.result}</pre>
                </details>
              )}
              {run.sessionId && (
                <button
                  type="button"
                  className={
                    run.status === "waiting" ? "small primary" : "small"
                  }
                  onClick={() => onOpenSession(run.sessionId as string)}
                >
                  {run.status === "waiting" ? "Answer" : "Open session"}
                </button>
              )}
            </li>
          ))}
        </ol>
      )}
    </li>
  );
}

/** 定期実行の予定の一覧と、足す欄。 */
export function SchedulePanel({
  schedules,
  disabled,
  onCreate,
  onUpdate,
  onDelete,
  onRun,
  onOpenSession,
}: {
  schedules: Schedule[];
  disabled: boolean;
  onCreate: (input: ScheduleInput) => Promise<void>;
  onUpdate: (scheduleId: string, enabled: boolean) => void;
  onDelete: (scheduleId: string) => void;
  onRun: (scheduleId: string) => void;
  onOpenSession: (sessionId: string) => void;
}) {
  return (
    <section className="schedules" aria-label="Scheduled runs">
      <h2>Scheduled runs</h2>
      <p className="muted">
        tako starts a session at each time. Permission requests are not answered
        automatically: the run waits until you answer.
      </p>
      {schedules.length === 0 ? (
        <p className="muted">No schedules yet.</p>
      ) : (
        <ul className="schedule-list">
          {schedules.map((schedule) => (
            <ScheduleItem
              key={schedule.id}
              schedule={schedule}
              onToggle={(enabled) => onUpdate(schedule.id, enabled)}
              onRun={() => onRun(schedule.id)}
              onDelete={() => onDelete(schedule.id)}
              onOpenSession={onOpenSession}
            />
          ))}
        </ul>
      )}
      <h3>Add a schedule</h3>
      <ScheduleForm disabled={disabled} onCreate={onCreate} />
    </section>
  );
}
