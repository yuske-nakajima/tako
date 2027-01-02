import { useCallback, useEffect, useMemo, useState } from "react";
import type { PluginSummary } from "../shared/rpc-contract.js";
import { type PluginViewRef, viewKey, viewOf } from "./plugins.js";
import { updateLocation } from "./router.js";

const STORAGE_KEY = "tako.tabs";
/** 右のペインの配置を保存していた鍵。並び順と、前に出していた画面を引き継ぐ。 */
const DOCK_KEY = "tako.pluginDock";

/** タブ列のうち、ブラウザーに保存するもの。 */
export interface TabSettings {
  /** 並び順。画面の鍵。 */
  order: string[];
  /** タブを出さないプラグインの名前。 */
  hidden: string[];
  /** 最後に前に出していた画面の鍵。会話の画面なら null。 */
  active: string | null;
}

/** プラグインの画面 1 つのタブ。 */
export interface PluginTab extends PluginViewRef {
  key: string;
  title: string;
}

const strings = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];

function parseObject(text: string | null): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text ?? "null");
    return typeof value === "object" && value !== null
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** 保存したタブ列を読む。なければ、右のペインの配置から並び順を引き継ぐ。 */
export function parseTabs(
  text: string | null,
  dock: string | null = null,
): TabSettings {
  const saved = parseObject(text);
  const old = saved ? null : parseObject(dock);
  const active = (saved ?? old)?.active;
  const opened = Array.isArray(old?.open) ? old.open : [];
  return {
    order: saved
      ? strings(saved.order)
      : opened.flatMap((view: Partial<PluginViewRef> | null) =>
          typeof view?.plugin === "string" && typeof view.path === "string"
            ? [viewKey({ plugin: view.plugin, path: view.path })]
            : [],
        ),
    hidden: strings(saved?.hidden),
    active: typeof active === "string" && active.includes("/") ? active : null,
  };
}

function readTabs(): TabSettings {
  try {
    return parseTabs(
      window.localStorage.getItem(STORAGE_KEY),
      window.localStorage.getItem(DOCK_KEY),
    );
  } catch {
    return parseTabs(null);
  }
}

/** 変えた項目だけを保存する。ほかのブラウザーのタブで変えた項目は残す。 */
function saveTabs(change: (saved: TabSettings) => Partial<TabSettings>): void {
  const saved = readTabs();
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ ...saved, ...change(saved) }),
    );
  } catch {
    // 保存できなくても、この画面では変えた並びを使う
  }
}

/**
 * 場所を指定せずに開いたとき、最後に前に出していたタブを URL に書く。
 * @returns 書いた画面の鍵。書かなければ null
 */
export function restoreTab(): string | null {
  const { pathname, search } = window.location;
  if (pathname !== "/" || new URLSearchParams(search).has("tab")) return null;
  const { active, hidden } = readTabs();
  if (active === null || hidden.includes(viewOf(active).plugin)) return null;
  updateLocation({ params: { tab: active } }, { replace: true });
  return active;
}

/** 宣言されたすべての画面。保存した順に並べ、初めて見る画面を後ろに足す。 */
function orderedTabs(
  plugins: readonly PluginSummary[],
  order: readonly string[],
): PluginTab[] {
  const declared = plugins.flatMap(({ name, views }) =>
    views.map(({ path, title }) => ({
      plugin: name,
      path,
      title,
      key: viewKey({ plugin: name, path }),
    })),
  );
  const rank = (key: string) => {
    const index = order.indexOf(key);
    return index < 0 ? order.length : index;
  };
  return declared.sort((a, b) => rank(a.key) - rank(b.key));
}

/** タブ列に並べる画面。タブを出さない設定のプラグインも、前に出している間は並べる。 */
export function tabsOf(
  plugins: readonly PluginSummary[],
  settings: Pick<TabSettings, "order" | "hidden">,
  active: string | null,
): PluginTab[] {
  return orderedTabs(plugins, settings.order).filter(
    ({ key, plugin }) => key === active || !settings.hidden.includes(plugin),
  );
}

/** 並べ替えたあとの、保存する順。タブ列に出ていない画面の位置は変えない。 */
export function reorder(
  order: readonly string[],
  next: readonly string[],
): string[] {
  const moved = new Set(next);
  const rest = [...next];
  const kept = order.map((key) =>
    moved.has(key) ? (rest.shift() as string) : key,
  );
  return [...kept, ...rest];
}

/**
 * タブ列の並び順と、出すプラグイン。ブラウザーに保存し、開き直しても同じ並びにする。
 * @param active 前に出している画面の鍵。会話の画面なら null、どのタブでもない画面なら undefined
 */
export function useTabs(
  plugins: PluginSummary[] | null,
  active: string | null | undefined,
) {
  const [settings, setSettings] = useState(readTabs);
  const update = useCallback(
    (change: (current: TabSettings) => Partial<TabSettings>) => {
      saveTabs(change);
      setSettings((current) => ({ ...current, ...change(current) }));
    },
    [],
  );
  useEffect(() => {
    if (active !== undefined) saveTabs(() => ({ active }));
  }, [active]);
  const front = active ?? null;
  const tabs = useMemo(
    () => tabsOf(plugins ?? [], settings, front),
    [plugins, settings, front],
  );
  // 前に出したことのある画面だけを読み込む。裏に回しても、画面の途中の状態を残す
  const [opened, setOpened] = useState<readonly string[]>([]);
  if (front !== null && !opened.includes(front)) setOpened([...opened, front]);
  const move = useCallback(
    (next: string[]) =>
      update(({ order }) => ({
        order: reorder(
          orderedTabs(plugins ?? [], order).map(({ key }) => key),
          next,
        ),
      })),
    [plugins, update],
  );
  const setShown = useCallback(
    (plugin: string, shown: boolean) =>
      update(({ hidden }) => {
        const others = hidden.filter((name) => name !== plugin);
        return { hidden: shown ? others : [...others, plugin] };
      }),
    [update],
  );
  return {
    tabs,
    hidden: settings.hidden,
    /** 描いておく画面。出さなくなった画面は外す。 */
    panels: opened
      .filter((key) => key === front || tabs.some((tab) => tab.key === key))
      .map((key) => ({ key, ...viewOf(key) })),
    move,
    setShown,
  };
}
