import {
  TAKO_READY,
  type ThemeName,
  takoInitMessage,
} from "@yuske-nakajima/tako-plugin-kit";
import { useCallback, useEffect, useRef, useState } from "react";
import { rpcCall } from "../shared/rpc-client.js";
import type { PluginSummary } from "../shared/rpc-contract.js";
import { useT } from "./i18n.js";
import { EdgeResizer, MAIN_MIN, sidebarShownWidth } from "./SidebarResizer.js";
import { onServerEvent } from "./server-events.js";

/** プラグインの画面 1 つ。 */
export interface PluginViewRef {
  plugin: string;
  path: string;
}

/** 配置の保存と、開いているタブの照合に使う鍵。path は / で始まるので、名前との境目は一意になる。 */
export function viewKey(view: PluginViewRef): string {
  return `${view.plugin}${view.path}`;
}

/** プラグインの一覧を読み、サーバーが変化を知らせるたびに読み直す。まだ読めていなければ null。 */
export function usePlugins(connection: number | null): PluginSummary[] | null {
  const [plugins, setPlugins] = useState<PluginSummary[] | null>(null);
  useEffect(() => {
    if (connection === null) return;
    let disposed = false;
    // 遅れて届いた古い応答で、新しい一覧を上書きしない
    let latest = 0;
    const load = async () => {
      const request = ++latest;
      try {
        const result = await rpcCall("plugin.list", {});
        if (!disposed && request === latest) setPlugins(result.plugins);
      } catch {}
    };
    void load();
    const off = onServerEvent((event) => {
      if (event.type === "plugins") void load();
    });
    return () => {
      disposed = true;
      off();
    };
  }, [connection]);
  return plugins;
}

const STORAGE_KEY = "tako.pluginDock";
export const DOCK_WIDTH = { initial: 400, min: 280, max: 960 } as const;

export interface DockLayout {
  /** 開いている画面。タブの並び順。 */
  open: PluginViewRef[];
  /** 前に出している画面の鍵。 */
  active: string | null;
  width: number;
}

const EMPTY_LAYOUT: DockLayout = {
  open: [],
  active: null,
  width: DOCK_WIDTH.initial,
};

function clampWidth(width: number): number {
  return Math.round(Math.min(DOCK_WIDTH.max, Math.max(DOCK_WIDTH.min, width)));
}

function isViewRef(value: unknown): value is PluginViewRef {
  if (typeof value !== "object" || value === null) return false;
  const view = value as Record<string, unknown>;
  return typeof view.plugin === "string" && typeof view.path === "string";
}

/** 保存した配置を読む。形の違うものは捨てて、空から始める。 */
export function parseLayout(text: string | null): DockLayout {
  if (!text) return EMPTY_LAYOUT;
  try {
    const value = JSON.parse(text) as Record<string, unknown>;
    const open = Array.isArray(value.open) ? value.open.filter(isViewRef) : [];
    const active =
      typeof value.active === "string" &&
      open.some((view) => viewKey(view) === value.active)
        ? value.active
        : open[0]
          ? viewKey(open[0])
          : null;
    const width =
      typeof value.width === "number" && Number.isFinite(value.width)
        ? clampWidth(value.width)
        : DOCK_WIDTH.initial;
    return {
      open: open.map(({ plugin, path }) => ({ plugin, path })),
      active,
      width,
    };
  } catch {
    return EMPTY_LAYOUT;
  }
}

function readLayout(): DockLayout {
  try {
    return parseLayout(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return EMPTY_LAYOUT;
  }
}

function saveLayout(layout: DockLayout) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(layout));
  } catch {}
}

export interface DockActions {
  toggle: (view: PluginViewRef) => void;
  close: (key: string) => void;
  select: (key: string) => void;
  /** タブを前（-1）か後ろ（1）へ 1 つ動かす。 */
  move: (key: string, step: -1 | 1) => void;
  resize: (width: number) => void;
}

/** 開いている画面、並び順、幅。ブラウザーに保存し、開き直しても同じ配置で開く。 */
export function useDockLayout(): [DockLayout, DockActions] {
  const [layout, setLayout] = useState(readLayout);
  const update = useCallback((change: (current: DockLayout) => DockLayout) => {
    setLayout((current) => {
      const next = change(current);
      saveLayout(next);
      return next;
    });
  }, []);
  const [actions] = useState<DockActions>(() => ({
    toggle: (view) =>
      update((current) => {
        const key = viewKey(view);
        if (current.open.some((item) => viewKey(item) === key)) {
          const open = current.open.filter((item) => viewKey(item) !== key);
          return {
            ...current,
            open,
            active:
              current.active === key
                ? open[0]
                  ? viewKey(open[0])
                  : null
                : current.active,
          };
        }
        return { ...current, open: [...current.open, view], active: key };
      }),
    close: (key) =>
      update((current) => {
        const index = current.open.findIndex((item) => viewKey(item) === key);
        if (index < 0) return current;
        const open = current.open.filter((_, i) => i !== index);
        const neighbor = open[Math.min(index, open.length - 1)];
        return {
          ...current,
          open,
          active:
            current.active === key
              ? neighbor
                ? viewKey(neighbor)
                : null
              : current.active,
        };
      }),
    select: (key) => update((current) => ({ ...current, active: key })),
    move: (key, step) =>
      update((current) => {
        const index = current.open.findIndex((item) => viewKey(item) === key);
        const target = index + step;
        if (index < 0 || target < 0 || target >= current.open.length)
          return current;
        const open = current.open.filter((_, i) => i !== index);
        open.splice(target, 0, current.open[index] as PluginViewRef);
        return { ...current, open };
      }),
    resize: (width) =>
      update((current) => ({ ...current, width: clampWidth(width) })),
  }));
  return [layout, actions];
}

/** 左の欄と会話の画面を残したあとに、右のペインに使える幅。DOCK_WIDTH.min より狭ければ、ペインは会話の下に並べる。 */
export function dockSpace(windowWidth: number, sidebarWidth: number): number {
  return windowWidth - MAIN_MIN - sidebarShownWidth(sidebarWidth, windowWidth);
}

/** 右のペインの見える幅。使える幅が狭いと、保存した幅より狭く描く。 */
export function dockShownWidth(width: number, space: number): number {
  return Math.max(DOCK_WIDTH.min, Math.min(width, space));
}

/** 窓の幅。変わるたびに描き直させる。 */
export function useWindowWidth(): number {
  const [width, setWidth] = useState(() => window.innerWidth);
  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return width;
}

export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(
    () => window.matchMedia?.(query).matches ?? false,
  );
  useEffect(() => {
    const list = window.matchMedia?.(query);
    if (!list) return;
    const onChange = () => setMatches(list.matches);
    list.addEventListener("change", onChange);
    return () => list.removeEventListener("change", onChange);
  }, [query]);
  return matches;
}

/**
 * プラグインのサーバーの画面を出す iframe。
 * 読み込んだとき、画面が tako:ready を送ったとき、セッションと明暗が変わったときに tako:init を送る。
 * 送り先はプラグインのオリジンに限る。画面がほかのサイトへ移ると、ブラウザーが届けない。
 * 受け取りは送り元の窓とオリジンを照合する。
 */
export function PluginFrame({
  origin,
  path,
  title,
  sessionId,
  hidden,
}: {
  origin: string;
  path: string;
  title: string;
  sessionId: string | null;
  hidden: boolean;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const dark = useMediaQuery("(prefers-color-scheme: dark)");
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const theme: ThemeName = dark ? "dark" : "light";
  const send = useCallback(() => {
    frame.current?.contentWindow?.postMessage(
      takoInitMessage({ theme, reducedMotion, sessionId }),
      origin,
    );
  }, [origin, theme, reducedMotion, sessionId]);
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
      const data = event.data as { type?: unknown } | null;
      if (data?.type === TAKO_READY) send();
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [origin, send]);
  return (
    <iframe
      ref={frame}
      className="plugin-frame"
      title={title}
      src={new URL(path, origin).href}
      // プラグインのサーバーは tako と別のポートなので、allow-same-origin でもプラグイン自身のオリジンになる。
      // cookie はポートで分かれないので、127.0.0.1 の cookie はどのプラグインの画面にも見える
      sandbox="allow-scripts allow-same-origin allow-forms"
      referrerPolicy="no-referrer"
      hidden={hidden}
      onLoad={send}
    />
  );
}

/** 左の欄に出す、プラグインの画面の一覧。押すと右のペインで開閉する。 */
export function PluginViewsNav({
  plugins,
  layout,
  onToggle,
}: {
  plugins: PluginSummary[] | null;
  layout: DockLayout;
  onToggle: (view: PluginViewRef) => void;
}) {
  const t = useT();
  const views = (plugins ?? []).flatMap((plugin) =>
    plugin.views.map((view) => ({ plugin: plugin.name, ...view })),
  );
  if (views.length === 0) return null;
  const open = new Set(layout.open.map(viewKey));
  return (
    <nav className="plugin-views-nav" aria-label={t("plugins.views")}>
      <h2>{t("plugins.views")}</h2>
      <ul>
        {views.map((view) => (
          <li key={viewKey(view)}>
            <button
              type="button"
              className="nav-item"
              aria-pressed={open.has(viewKey(view))}
              title={t("plugins.toggleHint", { plugin: view.plugin })}
              onClick={() => onToggle({ plugin: view.plugin, path: view.path })}
            >
              <span>{view.title}</span>
              <span className="muted">{view.plugin}</span>
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/**
 * 右のペイン。開いたプラグインの画面をタブで並べ、前に出したものを見せる。
 * space が DOCK_WIDTH.min より狭いときは、会話の下に並べ、幅を変える境目を出さない。
 */
export function PluginDock({
  plugins,
  layout,
  actions,
  sessionId,
  space,
}: {
  plugins: PluginSummary[] | null;
  layout: DockLayout;
  actions: DockActions;
  sessionId: string | null;
  space: number;
}) {
  const t = useT();
  if (layout.open.length === 0) return null;
  const found = layout.open.map((view) => {
    const plugin = plugins?.find((item) => item.name === view.plugin);
    const declared = plugin?.views.find((item) => item.path === view.path);
    return { view, key: viewKey(view), plugin, declared };
  });
  // 並べ替えで iframe の要素を動かすと読み直されるので、中身の並びはタブの順に関わらず鍵の順にする
  const panels = [...found].sort((a, b) => (a.key < b.key ? -1 : 1));
  const idOf = (key: string) => found.findIndex((item) => item.key === key);
  return (
    <aside className="plugin-dock" aria-label={t("plugins.dock")}>
      {space >= DOCK_WIDTH.min && (
        <EdgeResizer
          width={layout.width}
          onResize={actions.resize}
          limits={DOCK_WIDTH}
          shown={(width) => dockShownWidth(width, space)}
          edge="left"
          label={t("plugins.resize")}
          className="dock-resizer"
        />
      )}
      <div className="dock-tabs" role="tablist" aria-label={t("plugins.views")}>
        {found.map(({ view, key, declared }, index) => {
          const title = declared?.title ?? view.path;
          return (
            <div key={key} className="dock-tab">
              <button
                type="button"
                role="tab"
                className="dock-tab-select"
                aria-selected={layout.active === key}
                aria-controls={`dock-panel-${index}`}
                id={`dock-tab-${index}`}
                onClick={() => actions.select(key)}
              >
                {title}
              </button>
              <button
                type="button"
                className="small"
                aria-label={t("plugins.moveBefore", { title })}
                disabled={index === 0}
                onClick={() => actions.move(key, -1)}
              >
                ←
              </button>
              <button
                type="button"
                className="small"
                aria-label={t("plugins.moveAfter", { title })}
                disabled={index === found.length - 1}
                onClick={() => actions.move(key, 1)}
              >
                →
              </button>
              <button
                type="button"
                className="small"
                aria-label={t("plugins.close", { title })}
                onClick={() => actions.close(key)}
              >
                ×
              </button>
            </div>
          );
        })}
      </div>
      {panels.map(({ view, key, plugin, declared }) => {
        const hidden = layout.active !== key;
        const title = declared?.title ?? view.path;
        const index = idOf(key);
        return (
          <div
            key={key}
            className="dock-panel"
            role="tabpanel"
            id={`dock-panel-${index}`}
            aria-labelledby={`dock-tab-${index}`}
            hidden={hidden}
          >
            {plugins === null ? (
              <p className="muted">{t("main.loading")}</p>
            ) : !plugin || !declared ? (
              <p className="muted">
                {t("plugins.viewMissing", { plugin: view.plugin })}
              </p>
            ) : plugin.origin === null ? (
              <p className="muted">
                {plugin.problem ??
                  t("plugins.serverNotRunning", { plugin: plugin.name })}
              </p>
            ) : (
              <PluginFrame
                origin={plugin.origin}
                path={declared.path}
                title={title}
                sessionId={sessionId}
                hidden={hidden}
              />
            )}
          </div>
        );
      })}
    </aside>
  );
}
