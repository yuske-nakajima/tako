import { memo } from "react";
import type { Entry } from "../shared/rpc-contract.js";
import { Markdown } from "./Markdown.js";

const STATUS_LABEL = {
  running: "Running",
  success: "Done",
  error: "Failed",
  denied: "Denied",
} as const;

function formatJson(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value, null, 2);
}

/** ツールの入力の要約。よく使う引数を先に見せる。 */
function inputSummary(input: unknown): string {
  if (typeof input !== "object" || input === null) return "";
  const record = input as Record<string, unknown>;
  for (const key of ["command", "file_path", "path", "pattern", "url"])
    if (typeof record[key] === "string") return record[key];
  return "";
}

/** ツールの手順 1 件。開くと入力と出力を見られる。 */
export function ToolCard({
  entry,
}: {
  entry: Extract<Entry, { kind: "tool" }>;
}) {
  const summary = inputSummary(entry.input);
  return (
    <details className="tool-card" data-status={entry.status}>
      <summary>
        <span className="tool-name">{entry.name}</span>
        {summary && <code className="tool-summary">{summary}</code>}
        <span className="tool-status">{STATUS_LABEL[entry.status]}</span>
      </summary>
      <div className="tool-body">
        <p className="tool-label">Input</p>
        <pre>{formatJson(entry.input)}</pre>
        {entry.output !== null && (
          <>
            <p className="tool-label">Output</p>
            <pre>{entry.output}</pre>
          </>
        )}
      </div>
    </details>
  );
}

const SHELL_STATUS_LABEL = {
  running: "Running",
  exited: "Exited",
  stopped: "Stopped",
} as const;

/** `!` で動かしたコマンド 1 件。 */
export function ShellCard({
  entry,
  onStop,
}: {
  entry: Extract<Entry, { kind: "shell" }>;
  onStop?: (runId: string) => void;
}) {
  const status =
    entry.status === "exited" && entry.exitCode !== null
      ? `${SHELL_STATUS_LABEL.exited} ${entry.exitCode}`
      : SHELL_STATUS_LABEL[entry.status];
  return (
    <div
      className="entry shell-card"
      data-status={entry.status}
      aria-busy={entry.status === "running"}
    >
      <p className="shell-head">
        <code className="shell-command">! {entry.command}</code>
        <span className="tool-status">{status}</span>
        {!entry.sent && entry.status !== "running" && (
          <span className="muted">Sent with your next message</span>
        )}
        {onStop && entry.status === "running" && (
          <button
            type="button"
            className="small"
            onClick={() => onStop(entry.id)}
          >
            Stop
          </button>
        )}
      </p>
      {entry.stdout && <pre>{entry.stdout}</pre>}
      {entry.stderr && <pre className="shell-stderr">{entry.stderr}</pre>}
    </div>
  );
}

/** 会話の 1 項目。 */
export const EntryView = memo(function EntryView({
  entry,
  onFork,
  onStopShell,
}: {
  entry: Entry;
  /** 書き終えた返答から枝分かれする。 */
  onFork?: (messageId: string) => void;
  onStopShell?: (runId: string) => void;
}) {
  switch (entry.kind) {
    case "user":
      return (
        <div className="entry entry-user">
          <p className="entry-text">{entry.text}</p>
        </div>
      );
    case "assistant":
      return (
        <div className="entry entry-assistant" aria-busy={entry.streaming}>
          <Markdown text={entry.text} />
          {onFork && entry.messageId && (
            <button
              type="button"
              className="small"
              onClick={() => onFork(entry.messageId as string)}
            >
              Branch from here
            </button>
          )}
        </div>
      );
    case "tool":
      return <ToolCard entry={entry} />;
    case "shell":
      return <ShellCard entry={entry} onStop={onStopShell} />;
    case "notice":
      return (
        <p className="entry entry-notice" data-level={entry.level}>
          {entry.text}
        </p>
      );
  }
});
