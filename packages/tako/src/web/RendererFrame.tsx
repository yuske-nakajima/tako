import {
  TAKO_READY,
  TAKO_RENDER,
  TAKO_SIZE,
  type TakoRenderMessage,
  type ThemeName,
  takoInitMessage,
} from "@yuske-nakajima/tako-plugin-kit";
import {
  createContext,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  findRenderer,
  type RendererTarget,
  renderSubject,
} from "../shared/plugin-renderer.js";
import type { Entry, PluginSummary } from "../shared/rpc-contract.js";
import { useT } from "./i18n.js";
import { useMediaQuery } from "./PluginDock.js";

/** 読み込んだプラグインの一覧。会話の中で、出力を描くプラグインを選ぶのに使う。 */
export const PluginsContext = createContext<PluginSummary[] | null>(null);

const HEIGHT = { initial: 160, min: 48, max: 720 } as const;

/** 出力を描くプラグインの画面。拒まれたツールと、許可の確認を待っているツールには出さない。 */
export function rendererFor(
  plugins: readonly PluginSummary[] | null,
  entry: Entry,
  waiting: boolean,
): RendererTarget | null {
  if (!plugins || waiting) return null;
  if (entry.kind === "tool" && entry.status === "denied") return null;
  const subject = renderSubject(entry);
  return subject ? findRenderer(plugins, subject) : null;
}

/** 画面に送る出力。 */
export function renderMessage(
  entry: Extract<Entry, { kind: "tool" | "shell" }>,
): TakoRenderMessage {
  if (entry.kind === "shell")
    return {
      type: TAKO_RENDER,
      version: 1,
      tool: "Bash",
      source: "user",
      input: { command: entry.command },
      command: entry.command,
      status:
        entry.status === "running"
          ? "running"
          : entry.status === "stopped"
            ? "error"
            : entry.exitCode === null
              ? "done"
              : entry.exitCode === 0
                ? "success"
                : "error",
      output: entry.stdout,
      stderr: entry.stderr,
      exitCode: entry.exitCode,
    };
  const subject = renderSubject(entry);
  return {
    type: TAKO_RENDER,
    version: 1,
    tool: entry.name,
    source: "claude",
    input: entry.input ?? null,
    command: subject?.command ?? null,
    status: entry.status === "denied" ? "error" : entry.status,
    output: entry.output ?? "",
    stderr: "",
    exitCode: null,
  };
}

/**
 * ツールやコマンドの出力を、プラグインのサーバーの画面で描く iframe。
 * 読み込んだとき、画面が tako:ready を送ったとき、出力、セッション、明暗が変わったときに、tako:init と tako:render を送る。
 * 送り先はプラグインのオリジンに限り、受け取りは送り元の窓とオリジンを照合する。
 */
export function RendererFrame({
  entry,
  target,
  sessionId,
  sessionCwd,
}: {
  entry: Extract<Entry, { kind: "tool" | "shell" }>;
  target: RendererTarget;
  sessionId: string;
  sessionCwd: string;
}) {
  const t = useT();
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState<number>(HEIGHT.initial);
  const dark = useMediaQuery("(prefers-color-scheme: dark)");
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const theme: ThemeName = dark ? "dark" : "light";
  const message = useMemo(() => renderMessage(entry), [entry]);
  const { origin } = target;
  const send = useCallback(() => {
    const view = frame.current?.contentWindow;
    if (!view) return;
    view.postMessage(
      takoInitMessage({ theme, reducedMotion, sessionId, sessionCwd }),
      origin,
    );
    view.postMessage(message, origin);
  }, [origin, theme, reducedMotion, sessionId, sessionCwd, message]);
  useEffect(() => {
    send();
  }, [send]);
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (
        event.origin !== origin ||
        event.source !== frame.current?.contentWindow
      )
        return;
      const data = event.data as { type?: unknown; height?: unknown } | null;
      if (data?.type === TAKO_READY) send();
      else if (
        data?.type === TAKO_SIZE &&
        typeof data.height === "number" &&
        Number.isFinite(data.height)
      )
        setHeight(
          Math.round(Math.min(HEIGHT.max, Math.max(HEIGHT.min, data.height))),
        );
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [origin, send]);
  return (
    <iframe
      ref={frame}
      className="renderer-frame"
      title={t("renderer.title", { plugin: target.plugin })}
      src={new URL(target.path, origin).href}
      // プラグインのサーバーの画面と同じ扱い。tako と別のポートなので、プラグイン自身のオリジンになる
      sandbox="allow-scripts allow-same-origin allow-forms"
      referrerPolicy="no-referrer"
      style={{ height }}
      onLoad={send}
    />
  );
}
