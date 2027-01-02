import {
  type CSSProperties,
  type KeyboardEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import { flushSync } from "react-dom";
import { type MessageKey, useT } from "./i18n.js";
import { ArrowIcon, PluginIcon, SessionsIcon } from "./icons.js";
import { useReducedMotion } from "./media.js";
import { pluginColor } from "./pluginColors.js";
import { moved, useTabDrag } from "./tabDrag.js";
import { useTabScroll } from "./tabScroll.js";
import { useTheme } from "./theme.js";

/** 会話の画面のタブの鍵。画面の鍵は / を含むので重ならない。 */
export const SESSIONS_TAB = "sessions";

export const tabId = (key: string) => `tab-${encodeURIComponent(key)}`;
export const panelId = (key: string) => `panel-${encodeURIComponent(key)}`;

/** タブに付ける印。waiting: 答えを待っている / done: 終わった / busy: Claude が使っている */
export type TabMark = "waiting" | "done" | "busy";

export interface TabItem {
  key: string;
  title: string;
  /** プラグインの名前。会話の画面なら null で、先頭から動かせない。 */
  plugin: string | null;
  mark?: TabMark | null;
}

const MARK_LABEL = {
  waiting: "tabs.waiting",
  done: "tabs.done",
  busy: "tabs.busy",
} as const satisfies Record<TabMark, MessageKey>;

/** 最上段のタブ列。引くか Alt と左右の矢印で並べ替える。並びきらないときは横に送る。 */
export function TabBar({
  tabs,
  active,
  onSelect,
  onMove,
}: {
  tabs: TabItem[];
  /** 前に出しているタブの鍵。どのタブでもない画面なら null。 */
  active: string | null;
  onSelect: (key: string) => void;
  /** 並べ替えたあとの、プラグインの画面の鍵。 */
  onMove: (keys: string[]) => void;
}) {
  const t = useT();
  const theme = useTheme();
  const reduced = useReducedMotion();
  const scroller = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const ink = useRef<HTMLDivElement>(null);
  const keys = tabs.map(({ key }) => key);
  const fixed = tabs.filter(({ plugin }) => plugin === null).length;
  const order = keys.join("\n");

  const tabOf = useCallback(
    (key: string | null) =>
      key === null
        ? undefined
        : Array.from(
            row.current?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [],
          ).find(({ id }) => id === tabId(key)),
    [],
  );
  /** 選んだタブの地を、タブの位置に合わせる。 */
  const placeInk = useCallback(
    (dx: number, still: boolean) => {
      const tab = tabOf(active);
      const element = ink.current;
      if (!element) return;
      element.toggleAttribute("data-still", still);
      element.style.width = `${tab?.offsetWidth ?? 0}px`;
      if (tab) element.style.transform = `translateX(${tab.offsetLeft + dx}px)`;
    },
    [active, tabOf],
  );
  const { edges, measure, reveal, nudge } = useTabScroll({
    scroller,
    tabOf,
    reduced,
    onResize: () => placeInk(0, true),
  });
  const move = (next: string[]) => onMove(next.slice(fixed));
  const drag = useTabDrag({
    row,
    scroller,
    keys,
    fixed,
    reduced,
    onMove: move,
    onDrag: (offset) => {
      for (const tab of row.current?.querySelectorAll<HTMLElement>(
        "[data-dragging]",
      ) ?? [])
        if (!offset || tab.id !== tabId(offset.key)) {
          tab.style.transform = "";
          tab.removeAttribute("data-dragging");
        }
      const tab = tabOf(offset?.key ?? null);
      if (offset && tab) {
        tab.dataset.dragging = "";
        tab.style.transform = `translateX(${offset.dx}px)`;
      }
      const following = offset !== null && offset.key === active;
      placeInk(following ? offset.dx : 0, following);
    },
  });

  const placed = useRef(false);
  const titles = tabs.map(({ title }) => title).join("\n");
  // 並び順か題名が変わると、選んだタブの位置と幅が変わる
  useLayoutEffect(() => {
    void order;
    void titles;
    placeInk(0, !placed.current);
    placed.current = true;
    measure();
  }, [order, titles, placeInk, measure]);

  const isDragging = useRef(drag.isDragging);
  isDragging.current = drag.isDragging;
  useEffect(() => {
    void order;
    // 引いている間に送ると、引いているタブがポインターから離れる
    if (!isDragging.current()) reveal(active);
  }, [active, order, reveal]);

  function onKeyDown(event: KeyboardEvent, key: string) {
    const index = keys.indexOf(key);
    const last = keys.length - 1;
    const target = {
      ArrowLeft: index - 1,
      ArrowRight: index + 1,
      Home: 0,
      End: last,
    }[event.key];
    if (target === undefined || event.metaKey || event.ctrlKey) return;
    event.preventDefault();
    if (event.altKey) {
      const step = target - index;
      if (index < fixed || target < fixed || target > last) return;
      if (step === 1 || step === -1)
        flushSync(() => move(moved(keys, index, step)));
      // 並べ替えで要素が動くと、焦点が外れる
      tabOf(key)?.focus({ preventScroll: true });
      reveal(key);
      return;
    }
    const next = keys[target];
    if (next === undefined) return;
    onSelect(next);
    tabOf(next)?.focus({ preventScroll: true });
  }

  const colorOf = (plugin: string | null) =>
    plugin === null ? "var(--tako-color-brand)" : pluginColor(plugin)[theme];
  const front = tabs.find(({ key }) => key === active);
  const overflowing = edges.left || edges.right;
  return (
    <div
      className="tab-bar"
      style={
        {
          "--tab-color": front
            ? colorOf(front.plugin)
            : "var(--tako-color-border)",
        } as CSSProperties
      }
    >
      {overflowing && (
        <button
          type="button"
          className="tab-nudge"
          aria-label={t("tabs.scrollLeft")}
          disabled={!edges.left}
          onClick={() => nudge(-1)}
        >
          <ArrowIcon to="left" />
        </button>
      )}
      <div
        ref={scroller}
        className="tab-scroller"
        data-left={edges.left || undefined}
        data-right={edges.right || undefined}
        onScroll={measure}
      >
        <div
          ref={row}
          className="tab-row"
          role="tablist"
          aria-label={t("tabs.label")}
          onPointerMove={drag.onPointerMove}
          onPointerUp={drag.onPointerEnd}
          onPointerCancel={drag.onPointerEnd}
        >
          <div ref={ink} className="tab-ink" data-still="" />
          {tabs.map(({ key, title, plugin, mark }, index) => {
            const selected = key === active;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                className="tab"
                id={tabId(key)}
                aria-selected={selected}
                aria-controls={selected ? panelId(key) : undefined}
                aria-keyshortcuts={
                  plugin === null ? undefined : "Alt+ArrowLeft Alt+ArrowRight"
                }
                tabIndex={selected || (!front && index === 0) ? 0 : -1}
                title={plugin === null ? undefined : t("tabs.hint", { plugin })}
                data-mark={mark ?? undefined}
                style={{ "--own-color": colorOf(plugin) } as CSSProperties}
                onPointerDown={(event) => drag.onPointerDown(event, key)}
                onClick={() => {
                  if (!drag.dragged.current) onSelect(key);
                  drag.dragged.current = false;
                }}
                onKeyDown={(event) => onKeyDown(event, key)}
              >
                {plugin === null ? (
                  <SessionsIcon />
                ) : (
                  <PluginIcon plugin={plugin} selected={selected} />
                )}
                <span>{title}</span>
                {mark && (
                  <span className="visually-hidden">
                    {" — "}
                    {t(MARK_LABEL[mark])}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
      {overflowing && (
        <button
          type="button"
          className="tab-nudge"
          aria-label={t("tabs.scrollRight")}
          disabled={!edges.right}
          onClick={() => nudge(1)}
        >
          <ArrowIcon to="right" />
        </button>
      )}
    </div>
  );
}
