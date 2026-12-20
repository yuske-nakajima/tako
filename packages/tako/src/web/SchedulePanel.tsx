import { type FormEvent, useState } from "react";
import type {
  Frequency,
  PermissionMode,
  RpcParams,
  Schedule,
  ScheduleRun,
} from "../shared/rpc-contract.js";
import { type MessageKey, type Translate, useI18n, useT } from "./i18n.js";
import { onModEnter } from "./keys.js";
import { ModeSelect } from "./NewSessionForm.js";

export type ScheduleInput = RpcParams<"schedule.create">;

const DAYS = [
  "day.sunday",
  "day.monday",
  "day.tuesday",
  "day.wednesday",
  "day.thursday",
  "day.friday",
  "day.saturday",
] as const satisfies MessageKey[];

export function describeFrequency(frequency: Frequency, t: Translate): string {
  switch (frequency.kind) {
    case "interval":
      return frequency.minutes % 60 === 0
        ? t("frequency.hours", { hours: frequency.minutes / 60 })
        : t("frequency.minutes", { minutes: frequency.minutes });
    case "daily":
      return t("frequency.daily", { time: frequency.time });
    case "weekly":
      return t("frequency.weekly", {
        day: t(DAYS[frequency.day] ?? "day.sunday"),
        time: frequency.time,
      });
  }
}

function formatTime(iso: string, language: string): string {
  return new Date(iso).toLocaleString(language, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

const RUN_STATUS_LABEL = {
  running: "run.running",
  waiting: "run.waiting",
  done: "run.done",
  failed: "run.failed",
  skipped: "run.skipped",
} as const satisfies Record<ScheduleRun["status"], MessageKey>;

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
  const t = useT();
  const [name, setName] = useState("");
  const [cwd, setCwd] = useState("");
  const [prompt, setPrompt] = useState("");
  const [kind, setKind] = useState<Frequency["kind"]>("daily");
  const [minutes, setMinutes] = useState(60);
  const [time, setTime] = useState("09:00");
  const [day, setDay] = useState(1);
  const [tools, setTools] = useState("");
  const [mode, setMode] = useState<PermissionMode | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const frequency: Frequency =
    kind === "interval"
      ? { kind, minutes }
      : kind === "daily"
        ? { kind, time }
        : { kind, day, time };

  const canCreate =
    !disabled &&
    !submitting &&
    name.trim() !== "" &&
    cwd.trim() !== "" &&
    prompt.trim() !== "";

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    if (!canCreate) return;
    setSubmitting(true);
    try {
      await onCreate({
        name: name.trim(),
        cwd: cwd.trim(),
        prompt: prompt.trim(),
        tools: parseTools(tools),
        frequency,
        enabled: true,
        permissionMode: mode,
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
        <span>{t("schedule.name")}</span>
        <input value={name} onChange={(event) => setName(event.target.value)} />
      </label>
      <label>
        <span>{t("schedule.directory")}</span>
        <input
          value={cwd}
          placeholder="/path/to/project"
          onChange={(event) => setCwd(event.target.value)}
        />
      </label>
      <label>
        <span>{t("schedule.prompt")}</span>
        <textarea
          rows={3}
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          onKeyDown={onModEnter(() => void submit())}
        />
      </label>
      <div className="actions">
        <label>
          <span>{t("schedule.frequency")}</span>
          <select
            value={kind}
            onChange={(event) =>
              setKind(event.target.value as Frequency["kind"])
            }
          >
            <option value="interval">{t("schedule.interval")}</option>
            <option value="daily">{t("schedule.daily")}</option>
            <option value="weekly">{t("schedule.weekly")}</option>
          </select>
        </label>
        {kind === "interval" && (
          <label>
            <span>{t("schedule.minutes")}</span>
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
            <span>{t("schedule.day")}</span>
            <select
              value={day}
              onChange={(event) => setDay(Number(event.target.value))}
            >
              {DAYS.map((label, index) => (
                <option key={label} value={index}>
                  {t(label)}
                </option>
              ))}
            </select>
          </label>
        )}
        {kind !== "interval" && (
          <label>
            <span>{t("schedule.time")}</span>
            <input
              type="time"
              value={time}
              onChange={(event) => setTime(event.target.value)}
            />
          </label>
        )}
      </div>
      <label>
        <span>{t("schedule.tools")}</span>
        <input
          value={tools}
          placeholder="Read, Grep, Bash"
          onChange={(event) => setTools(event.target.value)}
        />
      </label>
      <ModeSelect value={mode} onChange={setMode} />
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" disabled={!canCreate}>
        {t("schedule.add")}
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
  const { t, language } = useI18n();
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
              <span className="muted">
                {" · "}
                {t("schedule.fromPlugin", { plugin: schedule.plugin })}
              </span>
            )}
          </p>
          <p className="session-meta">
            {describeFrequency(schedule.frequency, t)}
            {" · "}
            {schedule.nextRunAt
              ? t("schedule.next", {
                  time: formatTime(schedule.nextRunAt, language),
                })
              : t("schedule.off")}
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
            <span>{t("schedule.on")}</span>
          </label>
          <button
            type="button"
            className="small"
            disabled={active}
            onClick={onRun}
          >
            {t("schedule.runNow")}
          </button>
          <button type="button" className="small" onClick={onDelete}>
            {t("schedule.delete")}
          </button>
        </div>
      </div>
      <details>
        <summary>{t("schedule.details")}</summary>
        <pre>{schedule.prompt}</pre>
        <p className="session-meta">
          {t("schedule.toolsValue", {
            tools: schedule.tools
              ? schedule.tools.join(", ")
              : t("schedule.toolsDefault"),
          })}
        </p>
        <p className="session-meta">
          {t("schedule.modeValue", {
            mode: schedule.permissionMode ?? t("mode.settings"),
          })}
        </p>
      </details>
      {schedule.runs.length > 0 && (
        <ol className="schedule-runs">
          {schedule.runs.map((run) => (
            <li key={run.id} data-status={run.status}>
              <p className="session-meta">
                {formatTime(run.startedAt, language)} ·{" "}
                {t(RUN_STATUS_LABEL[run.status])}
                {run.reason && ` · ${run.reason}`}
              </p>
              {run.result && (
                <details>
                  <summary>{t("run.result")}</summary>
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
                  {run.status === "waiting"
                    ? t("run.answer")
                    : t("run.openSession")}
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
  const t = useT();
  return (
    <section className="schedules" aria-label={t("nav.schedules")}>
      <h2>{t("nav.schedules")}</h2>
      <p className="muted">{t("schedule.intro")}</p>
      {schedules.length === 0 ? (
        <p className="muted">{t("schedule.none")}</p>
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
      <h3>{t("schedule.addTitle")}</h3>
      <ScheduleForm disabled={disabled} onCreate={onCreate} />
    </section>
  );
}
