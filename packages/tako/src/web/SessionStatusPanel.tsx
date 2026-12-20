import { useEffect, useState } from "react";
import type {
  SessionState,
  SessionStatus,
  SessionSummary,
} from "../shared/rpc-contract.js";
import { useT } from "./i18n.js";

/** シェルにそのまま貼れるよう、必要なときだけ単引用符で囲む。 */
function shellQuote(value: string): string {
  return /^[\w@%+=:,./-]+$/.test(value)
    ? value
    : `'${value.replaceAll("'", "'\\''")}'`;
}

/** ターミナルで同じ会話を続けるコマンド。 */
export function resumeCommand(cwd: string, sessionId: string): string {
  return `cd ${shellQuote(cwd)} && claude --resume ${sessionId}`;
}

/** 押すと text をクリップボードに写し、しばらく写したことを示す。 */
export function CopyButton({ text, label }: { text: string; label: string }) {
  const t = useT();
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (state === "idle") return;
    const timer = setTimeout(() => setState("idle"), 2000);
    return () => clearTimeout(timer);
  }, [state]);
  return (
    <button
      type="button"
      className="small"
      onClick={() =>
        navigator.clipboard.writeText(text).then(
          () => setState("copied"),
          () => setState("failed"),
        )
      }
    >
      {state === "copied"
        ? t("copy.copied")
        : state === "failed"
          ? t("copy.failed")
          : label}
    </button>
  );
}

/** Claude Code の /status の代わりに、セッションの状態をまとめて見せる。 */
export function SessionStatusPanel({
  summary,
  state,
  load,
}: {
  summary: SessionSummary;
  state: SessionState;
  load: () => Promise<SessionStatus>;
}) {
  const t = useT();
  const [status, setStatus] = useState<SessionStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let disposed = false;
    load().then(
      (result) => {
        if (!disposed) setStatus(result);
      },
      (reason: unknown) => {
        if (!disposed)
          setError(reason instanceof Error ? reason.message : String(reason));
      },
    );
    return () => {
      disposed = true;
    };
  }, [load]);

  const account = status?.account;
  const rows: [string, string | null][] = [
    [t("sessionStatus.model"), status?.model ?? null],
    [t("sessionStatus.version"), status?.claudeCodeVersion ?? null],
    [t("sessionStatus.mode"), state.unsupportedMode ?? state.permissionMode],
    [t("sessionStatus.cwd"), summary.cwd],
    [t("sessionStatus.sessionId"), summary.id],
    [
      t("sessionStatus.account"),
      account
        ? [account.email, account.organization, account.subscriptionType]
            .filter(Boolean)
            .join(" · ") || null
        : null,
    ],
    [t("sessionStatus.provider"), account?.apiProvider ?? null],
  ];
  const command = resumeCommand(summary.cwd, summary.id);

  return (
    <section className="status-panel" aria-label={t("sessionStatus.title")}>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <dl>
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value ?? t("sessionStatus.unknown")}</dd>
          </div>
        ))}
        <div>
          <dt>{t("sessionStatus.resume")}</dt>
          <dd className="status-resume">
            <code>{command}</code>
            <CopyButton text={command} label={t("copy.copy")} />
          </dd>
        </div>
      </dl>
    </section>
  );
}
