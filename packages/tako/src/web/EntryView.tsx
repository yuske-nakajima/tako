import { memo } from "react";
import type { Entry, Image } from "../shared/rpc-contract.js";
import { type MessageKey, useT } from "./i18n.js";
import { imageSource } from "./images.js";
import { Markdown } from "./Markdown.js";
import { ReferenceCard } from "./ReferenceCard.js";
import { toolLabel } from "./turns.js";
import { ZoomableFigure, ZoomablePre } from "./Zoom.js";

const STATUS_LABEL = {
  running: "tool.running",
  success: "tool.done",
  error: "tool.failed",
  denied: "tool.denied",
} as const satisfies Record<string, MessageKey>;

/** 行の右端の小さな印。確認待ちだけは文字で目立たせる。 */
const STATUS_MARK = {
  running: "",
  success: "✓",
  error: "✕",
  denied: "⊘",
} as const;

/** 画像を、置ける幅に縮めて並べる。押すと広げて見られる。 */
function ImageList({ images }: { images: Image[] }) {
  const t = useT();
  if (images.length === 0) return null;
  return (
    <div className="entry-images">
      {images.map((image, index) => {
        const alt = t("entry.imageAlt", { number: index + 1 });
        return (
          <ZoomableFigure
            key={`${index}:${image.data.slice(0, 16)}`}
            label={alt}
          >
            <img src={imageSource(image)} alt={alt} />
          </ZoomableFigure>
        );
      })}
    </div>
  );
}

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
  waiting = false,
}: {
  entry: Extract<Entry, { kind: "tool" }>;
  /** このツールの許可の確認に、答えを待っている。 */
  waiting?: boolean;
}) {
  const t = useT();
  const summary = inputSummary(entry.input);
  const status =
    waiting && entry.status === "running" ? "waiting" : entry.status;
  return (
    <div className="tool-entry">
      <details className="tool-card" data-status={status}>
        <summary>
          <span className="tool-name" title={entry.name}>
            {toolLabel(entry.name)}
          </span>
          {summary && <code className="tool-summary">{summary}</code>}
          {status === "waiting" ? (
            <span className="tool-status">{t("tool.waiting")}</span>
          ) : (
            <span
              className="tool-mark"
              role="img"
              aria-label={t(STATUS_LABEL[entry.status])}
              title={t(STATUS_LABEL[entry.status])}
            >
              {STATUS_MARK[entry.status]}
            </span>
          )}
        </summary>
        <div className="tool-body">
          <p className="tool-label">{t("tool.input")}</p>
          <ZoomablePre label={`${entry.name} · ${t("tool.input")}`}>
            {formatJson(entry.input)}
          </ZoomablePre>
          {entry.output !== null && (
            <>
              <p className="tool-label">{t("tool.output")}</p>
              <ZoomablePre label={`${entry.name} · ${t("tool.output")}`}>
                {entry.output}
              </ZoomablePre>
            </>
          )}
        </div>
      </details>
      <ImageList images={entry.images} />
    </div>
  );
}

const SHELL_STATUS_LABEL = {
  running: "shell.running",
  exited: "shell.exited",
  stopped: "shell.stopped",
} as const satisfies Record<string, MessageKey>;

/** `!` で動かしたコマンド 1 件。 */
export function ShellCard({
  entry,
  onStop,
  rendered = false,
}: {
  entry: Extract<Entry, { kind: "shell" }>;
  onStop?: (runId: string) => void;
  /** 出力をプラグインの画面で描く。元の出力はたたんで残す。 */
  rendered?: boolean;
}) {
  const t = useT();
  const status =
    entry.status === "exited" && entry.exitCode !== null
      ? t("shell.exitedWith", { code: entry.exitCode })
      : t(SHELL_STATUS_LABEL[entry.status]);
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
          <span className="muted">{t("shell.pending")}</span>
        )}
        {onStop && entry.status === "running" && (
          <button
            type="button"
            className="small"
            onClick={() => onStop(entry.id)}
          >
            {t("shell.stop")}
          </button>
        )}
      </p>
      {rendered ? (
        (entry.stdout || entry.stderr) && (
          <details className="shell-original">
            <summary className="shell-original-toggle">
              {t("renderer.original")}
            </summary>
            {entry.stdout && <pre>{entry.stdout}</pre>}
            {entry.stderr && <pre className="shell-stderr">{entry.stderr}</pre>}
          </details>
        )
      ) : (
        <>
          {entry.stdout && <pre>{entry.stdout}</pre>}
          {entry.stderr && <pre className="shell-stderr">{entry.stderr}</pre>}
        </>
      )}
    </div>
  );
}

/** 会話の 1 項目。 */
export const EntryView = memo(function EntryView({
  entry,
  onFork,
  onStopShell,
  waiting = false,
  rendered = false,
}: {
  entry: Entry;
  /** 書き終えた返答から枝分かれする。 */
  onFork?: (messageId: string) => void;
  onStopShell?: (runId: string) => void;
  /** ツールの許可の確認に、答えを待っている。 */
  waiting?: boolean;
  /** 出力をプラグインの画面で描く。 */
  rendered?: boolean;
}) {
  const t = useT();
  switch (entry.kind) {
    case "user":
      return (
        <div className="entry entry-user">
          {entry.app && (
            <span className="entry-source">
              {t("app.from", {
                view: [entry.app.plugin, entry.app.tool]
                  .filter(Boolean)
                  .join(" · "),
              })}
            </span>
          )}
          {entry.reference && <ReferenceCard reference={entry.reference} />}
          <ImageList images={entry.images} />
          {entry.text && <p className="entry-text">{entry.text}</p>}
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
              {t("entry.branch")}
            </button>
          )}
        </div>
      );
    case "tool":
      return <ToolCard entry={entry} waiting={waiting} />;
    case "shell":
      return (
        <ShellCard entry={entry} onStop={onStopShell} rendered={rendered} />
      );
    case "compaction":
      return (
        <details className="entry entry-compaction">
          <summary>
            <span>{t("entry.compacted")}</span>
          </summary>
          <div className="entry-compaction-text">
            <Markdown text={entry.text} />
          </div>
        </details>
      );
    case "notice":
      return (
        <p className="entry entry-notice" data-level={entry.level}>
          {entry.text}
        </p>
      );
  }
});
