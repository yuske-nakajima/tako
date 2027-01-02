import {
  isTakoConverseRequest,
  isTakoLocateMessage,
  isTakoMessageRequest,
  isTakoOpenSessionMessage,
  isTakoPointResultMessage,
  readTakoViewing,
  TAKO_CONVERSE_ACCEPTED,
  TAKO_CONVERSE_RESULT,
  TAKO_LOCATION,
  TAKO_LOCATION_REQUEST,
  TAKO_MESSAGE_RESULT,
  TAKO_POINT,
  TAKO_READY,
  type TakoConverseAccepted,
  type TakoConverseRequest,
  type TakoConverseResult,
  type TakoLocationMessage,
  type TakoMessageResult,
  type TakoPointKind,
  type TakoPointMessage,
  type TakoViewing,
  type ThemeName,
  takoInitMessage,
} from "@yuske-nakajima/tako-plugin-kit";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { rpcCall } from "../shared/rpc-client.js";
import type { PluginSummary } from "../shared/rpc-contract.js";
import { useT } from "./i18n.js";
import { paneLocation } from "./router.js";
import {
  EdgeResizer,
  MAIN_MIN,
  RAIL_WIDTH,
  sidebarShownWidth,
} from "./SidebarResizer.js";
import { onServerEvent } from "./server-events.js";
import type { PendingPoint, PointAnswer } from "./usePointing.js";

/** 画面が navigate か highlight の 1 つに答えるのを待つ時間。2 つ合わせても、サーバーの待つ時間に収める。 */
export const POINT_STEP_TIMEOUT_MS = 6000;

/** 画面 1 つの場所の、URL に書いたときの長さの上限。 */
const LOCATION_LIMIT = 4096;

/** プラグインの画面 1 つ。 */
export interface PluginViewRef {
  plugin: string;
  path: string;
}

/** 配置の保存と、開いているタブの照合に使う鍵。path は / で始まるので、名前との境目は一意になる。 */
export function viewKey(view: PluginViewRef): string {
  return `${view.plugin}${view.path}`;
}

/** viewKey で作った鍵の画面。 */
export function viewOf(key: string): PluginViewRef {
  const at = key.indexOf("/");
  return { plugin: key.slice(0, at), path: key.slice(at) };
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
  /** 閉じていれば開き、前に出す。 */
  show: (view: PluginViewRef) => void;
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
    show: (view) =>
      update((current) => {
        const key = viewKey(view);
        const open = current.open.some((item) => viewKey(item) === key)
          ? current.open
          : [...current.open, view];
        return { ...current, open, active: key };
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

/** 左の欄と会話の画面を残したあとに、右のペインに使える幅。DOCK_WIDTH.min より狭ければ、ペインは会話の下に並べる。左の欄を隠しているときは、sidebarWidth を null にする。 */
export function dockSpace(
  windowWidth: number,
  sidebarWidth: number | null,
): number {
  return (
    windowWidth -
    MAIN_MIN -
    (sidebarWidth === null
      ? RAIL_WIDTH
      : sidebarShownWidth(sidebarWidth, windowWidth))
  );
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
 * 画面の場所は tako の URL に持つ。枠の中の履歴は、枠が作り直されると戻る・進むが届かなくなる。
 */
export function PluginFrame({
  plugin,
  origin,
  path,
  title,
  sessionId,
  sessionCwd,
  hidden,
  point = null,
  onPointed,
  onLocate,
  onOpenSession,
  onViewing,
  onMessage: onSending,
}: {
  plugin: string;
  origin: string;
  path: string;
  title: string;
  sessionId: string | null;
  /** 開いているセッションの作業ディレクトリー。わからなければ null、調べている間は undefined。 */
  sessionCwd?: string | null | undefined;
  hidden: boolean;
  /** この画面に渡す指し示しの依頼。 */
  point?: PendingPoint | null;
  onPointed?: (requestId: string, outcome: PointAnswer) => void;
  /** 画面が自分の場所を変えたとき。URL に書く。 */
  onLocate?: (location: string, replace: boolean) => void;
  /** 画面が、会話の画面で開くよう頼んだセッション。 */
  onOpenSession?: (sessionId: string) => void;
  /** 画面が、見ている場所と選んだ内容を知らせたとき。読み込み直すか閉じると null。 */
  onViewing?: (viewing: TakoViewing | null) => void;
  /** 利用者の操作で、画面が開いているセッションへ文を送る前。終わってから送る。 */
  onMessage?: () => Promise<void>;
}) {
  const key = viewKey({ plugin, path });
  // 画面が知っている自分の場所。戻る・進むで URL がこれと違うときだけ、画面に伝える
  const located = useRef<string | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  // 答えを待っている依頼。画面が読み込み直したり tako:ready を送ったりしたら、送り直す
  const step = useRef<TakoPointMessage | null>(null);
  const waiting = useRef(new Map<string, (found: boolean | null) => void>());
  const dark = useMediaQuery("(prefers-color-scheme: dark)");
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const theme: ThemeName = dark ? "dark" : "light";
  const send = useCallback(() => {
    frame.current?.contentWindow?.postMessage(
      takoInitMessage({ theme, reducedMotion, sessionId, sessionCwd }),
      origin,
    );
  }, [origin, theme, reducedMotion, sessionId, sessionCwd]);
  const sendStep = useCallback(() => {
    if (step.current)
      frame.current?.contentWindow?.postMessage(step.current, origin);
  }, [origin]);
  const sendLocation = useCallback(() => {
    located.current = paneLocation(key);
    const message: TakoLocationMessage = {
      type: TAKO_LOCATION,
      version: 1,
      location: located.current,
    };
    frame.current?.contentWindow?.postMessage(message, origin);
  }, [key, origin]);
  /**
   * 利用者がこの画面を操作した直後か。画面が勝手に Claude を動かさないよう、文と移動はこの間だけ受ける。
   * userActivation は窓の全体の値なので、フォーカスがこの画面にあることも確かめる。
   */
  const isOperated = useCallback(
    () =>
      !hidden &&
      document.activeElement === frame.current &&
      navigator.userActivation?.isActive === true,
    [hidden],
  );
  /** 画面の文を、開いているセッションへ利用者の発言として送り、送れたかを答える。 */
  const sendMessage = useCallback(
    async ({ id, text }: { id: string; text: string }) => {
      const target = frame.current?.contentWindow;
      const answer = (sent: boolean) => {
        const result: TakoMessageResult = {
          type: TAKO_MESSAGE_RESULT,
          version: 1,
          id,
          sent,
        };
        target?.postMessage(result, origin);
      };
      if (!sessionId || !isOperated()) return answer(false);
      try {
        await onSending?.();
        await rpcCall("session.appMessage", {
          sessionId,
          plugin,
          tool: null,
          text,
        });
        answer(true);
      } catch {
        answer(false);
      }
    },
    [origin, plugin, sessionId, isOperated, onSending],
  );
  /** 画面の文を、プラグインが鍵ごとに持つ会話へ送り、送ったセッションを答える。 */
  const converse = useCallback(
    async ({ id, text, conversation }: TakoConverseRequest) => {
      const target = frame.current?.contentWindow;
      const answer = (sent: string | null) => {
        const result: TakoConverseResult = {
          type: TAKO_CONVERSE_RESULT,
          version: 1,
          id,
          sessionId: sent,
        };
        target?.postMessage(result, origin);
      };
      if (!isOperated()) return answer(null);
      const accepted: TakoConverseAccepted = {
        type: TAKO_CONVERSE_ACCEPTED,
        version: 1,
        id,
      };
      target?.postMessage(accepted, origin);
      const { key, cwd, title } = conversation;
      try {
        const sent = await rpcCall("session.converse", {
          plugin,
          key,
          cwd,
          title,
          text,
        });
        answer(sent.sessionId);
      } catch {
        answer(null);
      }
    },
    [origin, plugin, isOperated],
  );
  useEffect(() => {
    send();
  }, [send]);
  // popstate を配る途中で React が描き直すことがある。描くたびに受け取り口を付け替えると、その回の知らせを取りこぼす
  useEffect(() => {
    const onPopState = () => {
      if (paneLocation(key) !== located.current) sendLocation();
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [key, sendLocation]);
  const reportViewing = useRef(onViewing);
  reportViewing.current = onViewing;
  useEffect(() => () => reportViewing.current?.(null), []);
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (
        event.origin !== origin ||
        event.source !== frame.current?.contentWindow
      )
        return;
      const data = event.data as { type?: unknown } | null;
      const viewing = readTakoViewing(data);
      if (viewing) reportViewing.current?.(viewing);
      else if (data?.type === TAKO_READY) {
        // 読み込み直した画面の、前の選択を残さない。画面は tako:init を受けて知らせ直す
        reportViewing.current?.(null);
        send();
        sendStep();
      } else if (data?.type === TAKO_LOCATION_REQUEST) sendLocation();
      else if (isTakoLocateMessage(data)) {
        const written = new URLSearchParams({ l: data.location }).toString();
        if (written.length - "l=".length > LOCATION_LIMIT) return;
        located.current = data.location;
        // 裏にある画面は利用者が操作できないので、履歴を増やさせない
        onLocate?.(data.location, data.replace || hidden);
      } else if (isTakoPointResultMessage(data))
        waiting.current.get(data.id)?.(data.found);
      else if (isTakoMessageRequest(data)) void sendMessage(data);
      else if (isTakoConverseRequest(data)) void converse(data);
      else if (isTakoOpenSessionMessage(data) && isOperated())
        onOpenSession?.(data.sessionId);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [
    origin,
    send,
    sendStep,
    sendMessage,
    converse,
    isOperated,
    sendLocation,
    onLocate,
    onOpenSession,
    hidden,
  ]);
  useEffect(() => {
    if (!point || !onPointed) return;
    let cancelled = false;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const ask = (kind: TakoPointKind, method: string) =>
      new Promise<boolean | null | "timeout">((resolve) => {
        const id = `${point.requestId}:${kind}`;
        const done = (found: boolean | null | "timeout") => {
          clearTimeout(timer);
          timers.delete(timer);
          waiting.current.delete(id);
          resolve(found);
        };
        const timer = setTimeout(() => done("timeout"), POINT_STEP_TIMEOUT_MS);
        timers.add(timer);
        waiting.current.set(id, done);
        step.current = {
          type: TAKO_POINT,
          version: 1,
          id,
          method,
          kind,
          target: point.target,
          style: point.style,
          message: point.message,
        };
        sendStep();
      });
    const steps: [TakoPointKind, string | null][] = [
      ["navigate", point.navigate],
      ["highlight", point.highlight],
    ];
    void (async () => {
      for (const [kind, method] of steps) {
        if (!method) continue;
        const found = await ask(kind, method);
        if (cancelled) return;
        if (found === true) continue;
        step.current = null;
        onPointed(
          point.requestId,
          found === false
            ? { result: "not-found", reason: null }
            : {
                result: "unavailable",
                reason:
                  found === "timeout"
                    ? "The plugin's view did not answer. It may not handle tako:point."
                    : `The plugin's view does not handle "${method}".`,
              },
        );
        return;
      }
      step.current = null;
      onPointed(point.requestId, { result: "shown", reason: null });
    })();
    return () => {
      cancelled = true;
      step.current = null;
      for (const timer of timers) clearTimeout(timer);
      waiting.current.clear();
    };
  }, [point, onPointed, sendStep]);
  return (
    <iframe
      ref={frame}
      className="plugin-frame"
      title={title}
      src={new URL(path, origin).href}
      // プラグインのサーバーは tako と別のポートなので、allow-same-origin でもプラグイン自身のオリジンになる。
      // cookie はポートで分かれないので、127.0.0.1 の cookie はどのプラグインの画面にも見える
      sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"
      referrerPolicy="no-referrer"
      hidden={hidden}
      onLoad={() => {
        send();
        sendStep();
      }}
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
  sessionCwd,
  space,
  expanded = false,
  before,
  after,
  point = null,
  onPointed,
  onLocate,
  onOpenSession,
  onViewing,
  onMessage,
}: {
  plugins: PluginSummary[] | null;
  layout: DockLayout;
  actions: DockActions;
  sessionId: string | null;
  sessionCwd?: string | null | undefined;
  space: number;
  /** 会話の画面を隠して広げているか。幅を変える境目を出さない。 */
  expanded?: boolean;
  /** タブの前と後ろに置くボタン。 */
  before?: ReactNode;
  after?: ReactNode;
  /** ペインの画面に渡す指し示しの依頼。view の鍵の画面に渡す。 */
  point?: PendingPoint | null;
  onPointed?: (requestId: string, outcome: PointAnswer) => void;
  /** 画面が自分の場所を変えたとき。view は画面の鍵。 */
  onLocate?: (view: string, location: string, replace: boolean) => void;
  /** 画面が、会話の画面で開くよう頼んだセッション。 */
  onOpenSession?: (sessionId: string) => void;
  /** 画面が見ている場所と選んだ内容。view は画面の鍵。 */
  onViewing?: (view: string, viewing: TakoViewing | null) => void;
  /** 利用者の操作で、画面が開いているセッションへ文を送る前。終わってから送る。 */
  onMessage?: () => Promise<void>;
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
      {!expanded && space >= DOCK_WIDTH.min && (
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
      <div className="dock-bar">
        {before}
        <div
          className="dock-tabs"
          role="tablist"
          aria-label={t("plugins.views")}
        >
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
        {after}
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
                plugin={plugin.name}
                origin={plugin.origin}
                path={declared.path}
                title={title}
                sessionId={sessionId}
                // session のイベントでも場所が届くので、その受け取りを利用者が認めたプラグインにだけ渡す
                sessionCwd={
                  plugin.events.includes("session") ? sessionCwd : undefined
                }
                hidden={hidden}
                point={point?.view === key ? point : null}
                onPointed={onPointed}
                onLocate={(location, replace) =>
                  onLocate?.(key, location, replace)
                }
                onOpenSession={onOpenSession}
                onViewing={(viewing) => onViewing?.(key, viewing)}
                onMessage={onMessage}
              />
            )}
          </div>
        );
      })}
    </aside>
  );
}
