import {
  AppBridge,
  type McpUiHostContext,
  type McpUiStyles,
  PostMessageTransport,
} from "@modelcontextprotocol/ext-apps/app-bridge";
import {
  radius,
  type ThemeName,
  themes,
  typography,
} from "@yuske-nakajima/tako-plugin-kit";
import { useEffect, useRef, useState } from "react";
import { pluginToolOf } from "../shared/plugin-tool.js";
import { rpcCall } from "../shared/rpc-client.js";
import type { AppTool, Entry } from "../shared/rpc-contract.js";
import { useT } from "./i18n.js";
import { useMediaQuery } from "./PluginDock.js";
import { useConfirming } from "./panes.js";
import { onServerEvent } from "./server-events.js";

type ToolEntry = Extract<Entry, { kind: "tool" }>;

const MIN_HEIGHT = 48;
const MAX_HEIGHT = 720;
const INITIAL_HEIGHT = 160;

/** 同じツールを何度も問い合わせないよう、ページを開いている間だけ覚える。 */
const appTools = new Map<string, Promise<AppTool | null>>();
let sandboxUrl: Promise<string> | null = null;

function appToolOf(plugin: string, tool: string): Promise<AppTool | null> {
  const key = `${plugin}\n${tool}`;
  let found = appTools.get(key);
  if (!found) {
    found = rpcCall("plugin.appTool", { plugin, tool }).then(
      (result) => result.tool,
    );
    // 失敗はプラグインが動いていないときなど。次に開いたときに問い合わせ直す
    found.catch(() => appTools.delete(key));
    appTools.set(key, found);
  }
  return found;
}

function sandbox(): Promise<string> {
  if (!sandboxUrl) {
    sandboxUrl = rpcCall("plugin.sandbox", {}).then((result) => result.url);
    sandboxUrl.catch(() => {
      sandboxUrl = null;
    });
  }
  return sandboxUrl;
}

/** テスト用。覚えた問い合わせの結果を捨てる。 */
export function resetMcpAppCache(): void {
  appTools.clear();
  sandboxUrl = null;
}

/** tako の色と文字を、MCP Apps の標準の CSS 変数にする。 */
export function mcpAppStyles(theme: ThemeName): Partial<McpUiStyles> {
  const { color, shadow } = themes[theme];
  return {
    "--color-background-primary": color.background,
    "--color-background-secondary": color.surface,
    "--color-text-primary": color.text,
    "--color-text-secondary": color.textMuted,
    "--color-text-danger": color.danger,
    "--color-text-success": color.success,
    "--color-text-warning": color.warning,
    "--color-border-primary": color.border,
    "--color-ring-primary": color.brand,
    "--font-sans": typography.family.sans,
    "--font-mono": typography.family.mono,
    "--border-radius-sm": `${radius.sm}px`,
    "--border-radius-md": `${radius.md}px`,
    "--border-radius-lg": `${radius.lg}px`,
    "--border-radius-full": `${radius.full}px`,
    "--shadow-sm": shadow.raised,
    "--shadow-md": shadow.overlay,
  };
}

function hostContext(theme: ThemeName, locale: string): McpUiHostContext {
  return {
    theme,
    // 標準の変数のうち、tako に対応する値があるものだけを渡す。渡さない変数は画面の既定の値になる
    styles: { variables: mcpAppStyles(theme) as McpUiStyles },
    displayMode: "inline",
    availableDisplayModes: ["inline"],
    locale,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    userAgent: "tako",
  };
}

/** ツールの呼び出しの入力。MCP のツールの引数は名前付きの値に限る。 */
function argumentsOf(input: unknown): Record<string, unknown> {
  return typeof input === "object" && input !== null && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : {};
}

function isHttpUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

let confirmationIds = 0;

interface Confirmation {
  id: number;
  tool: string;
  answer: (allowed: boolean) => void;
}

/** 画面を出すツールの呼び出しなら、その画面。ほかのツールでは何も出さない。 */
export function McpAppFrame({
  entry,
  sessionId,
  waiting = false,
}: {
  entry: ToolEntry;
  sessionId: string;
  /** 呼び出しが許可を待っている。許されるまで、画面を開かず、画面からの呼び出しも受けない。 */
  waiting?: boolean;
}) {
  const target = pluginToolOf(entry.name);
  const [tool, setTool] = useState<AppTool | null>(null);
  useEffect(() => {
    if (!target) return;
    let active = true;
    const load = () =>
      appToolOf(target.plugin, target.tool).then(
        (found) => {
          if (active) setTool(found);
        },
        () => {},
      );
    void load();
    // 入れ直しや外したあとは、ツールの宣言を問い合わせ直す
    const off = onServerEvent((event) => {
      if (event.type !== "plugins") return;
      appTools.clear();
      void load();
    });
    return () => {
      active = false;
      off();
    };
  }, [target?.plugin, target?.tool]);
  if (!target || !tool?.resourceUri || entry.status === "denied" || waiting)
    return null;
  return (
    <AppView
      entry={entry}
      sessionId={sessionId}
      plugin={target.plugin}
      tool={target.tool}
      resourceUri={tool.resourceUri}
    />
  );
}

interface Resource {
  html: string;
  csp: unknown;
  permissions: unknown;
  src: string;
}

function AppView({
  entry,
  sessionId,
  plugin,
  tool,
  resourceUri,
}: {
  entry: ToolEntry;
  sessionId: string;
  plugin: string;
  tool: string;
  resourceUri: string;
}) {
  const t = useT();
  const frame = useRef<HTMLIFrameElement>(null);
  const bridge = useRef<AppBridge | null>(null);
  const dark = useMediaQuery("(prefers-color-scheme: dark)");
  const theme: ThemeName = dark ? "dark" : "light";
  const locale = document.documentElement.lang || navigator.language;
  const [resource, setResource] = useState<Resource | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [initialized, setInitialized] = useState(false);
  const [height, setHeight] = useState(INITIAL_HEIGHT);
  // 画面は確認の答えを待たずに次を呼べるので、出ている確認を順に並べる
  const pending = useRef<Confirmation[]>([]);
  const [confirmations, setConfirmations] = useState<Confirmation[]>([]);
  useConfirming(confirmations.length > 0);
  // 画面からの呼び出しは、最新の入力と結果を読む
  const latest = useRef({ entry, theme, locale, sessionId });
  latest.current = { entry, theme, locale, sessionId };

  useEffect(() => {
    let active = true;
    Promise.all([
      rpcCall("plugin.readAppResource", { plugin, uri: resourceUri }),
      sandbox(),
    ]).then(
      ([read, url]) => {
        if (!active) return;
        const src = new URL(url);
        src.searchParams.set("csp", JSON.stringify(read.csp ?? {}));
        setResource({ ...read, src: src.href });
      },
      (error: unknown) => {
        if (active)
          setFailure(error instanceof Error ? error.message : String(error));
      },
    );
    return () => {
      active = false;
    };
  }, [plugin, resourceUri]);

  useEffect(() => {
    const window_ = frame.current?.contentWindow;
    if (!resource || !frame.current || !window_) return;
    const view = new AppBridge(
      null,
      { name: "tako", version: "1" },
      {
        openLinks: {},
        serverTools: {},
        message: { text: {} },
      },
      { hostContext: hostContext(latest.current.theme, latest.current.locale) },
    );
    view.onsandboxready = () => {
      void view.sendSandboxResourceReady({
        html: resource.html,
        csp: resource.csp as never,
        permissions: resource.permissions as never,
      });
    };
    view.oninitialized = () => {
      void view.sendToolInput({
        arguments: argumentsOf(latest.current.entry.input),
      });
      setInitialized(true);
    };
    view.onsizechange = ({ height: next }) => {
      if (typeof next === "number")
        setHeight(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.ceil(next))));
    };
    view.onopenlink = async ({ url }) => {
      if (!isHttpUrl(url)) return { isError: true };
      window.open(url, "_blank", "noopener,noreferrer");
      return {};
    };
    view.onmessage = async ({ content }) => {
      const text = content
        .flatMap((block) => (block.type === "text" ? [block.text] : []))
        .join("\n")
        .trim();
      if (!text) return { isError: true };
      try {
        await rpcCall("session.appMessage", {
          sessionId: latest.current.sessionId,
          plugin,
          tool,
          text,
        });
        return {};
      } catch {
        return { isError: true };
      }
    };
    view.oncalltool = async ({ name, arguments: input }) => {
      // 入れ直しで書き込みに変わったプラグインも確かめるよう、覚えた結果を使わない
      const { tool: called } = await rpcCall("plugin.appTool", {
        plugin,
        tool: name,
      });
      let confirmed = false;
      if (called?.confirm) {
        confirmed = await new Promise<boolean>((resolve) => {
          confirmationIds += 1;
          const confirmation: Confirmation = {
            id: confirmationIds,
            tool: name,
            answer: (allowed) => {
              pending.current = pending.current.filter(
                (item) => item !== confirmation,
              );
              setConfirmations(pending.current);
              resolve(allowed);
            },
          };
          pending.current = [...pending.current, confirmation];
          setConfirmations(pending.current);
        });
        if (!confirmed)
          return {
            content: [{ type: "text", text: "The user declined this call." }],
            isError: true,
          };
      }
      const { result } = await rpcCall("plugin.callAppTool", {
        plugin,
        tool: name,
        arguments: input ?? {},
        confirmed,
      });
      return result as never;
    };
    bridge.current = view;
    // 送り先を枠のページのオリジンに限る。枠がほかのページへ移ると、ブラウザーが届けない
    const origin = new URL(resource.src).origin;
    const target = {
      postMessage: (message: unknown) => window_.postMessage(message, origin),
    } as unknown as Window;
    void view.connect(new PostMessageTransport(target, window_)).then(() => {
      if (frame.current) frame.current.src = resource.src;
    });
    return () => {
      bridge.current = null;
      setInitialized(false);
      for (const confirmation of pending.current) confirmation.answer(false);
      void view.teardownResource({}).catch(() => {});
      void view.close();
    };
  }, [resource, plugin, tool]);

  useEffect(() => {
    bridge.current?.setHostContext(hostContext(theme, locale));
  }, [theme, locale]);

  const { status, output, structuredContent } = entry;
  useEffect(() => {
    const view = bridge.current;
    if (!initialized || !view) return;
    if (status === "success" || status === "error")
      void view.sendToolResult({
        content: output ? [{ type: "text", text: output }] : [],
        ...(structuredContent ? { structuredContent } : {}),
        ...(status === "error" ? { isError: true } : {}),
      });
  }, [initialized, status, output, structuredContent]);

  if (failure)
    return (
      <p className="app-frame-error" role="status">
        {t("app.loadFailed", { plugin, message: failure })}
      </p>
    );
  return (
    <div className="app-frame">
      {resource && (
        <iframe
          ref={frame}
          title={t("app.title", { plugin, tool })}
          sandbox="allow-scripts allow-same-origin allow-forms"
          referrerPolicy="no-referrer"
          style={{ height }}
        />
      )}
      {confirmations.map((confirmation) => (
        <div key={confirmation.id} className="app-confirm" role="alertdialog">
          <p>{t("app.confirm", { plugin, tool: confirmation.tool })}</p>
          <div className="app-confirm-actions">
            <button
              type="button"
              className="small"
              onClick={() => confirmation.answer(false)}
            >
              {t("app.deny")}
            </button>
            <button
              type="button"
              className="small primary"
              onClick={() => confirmation.answer(true)}
            >
              {t("app.allow")}
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
