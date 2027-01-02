import {
  createContext,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";
import { useT } from "./i18n.js";
import { isMac } from "./keys.js";
import { parsePage } from "./router.js";

const STORAGE_KEY = "tako.hiddenPanes";

/** 隠している欄。 */
export interface HiddenPanes {
  sidebar: boolean;
  /** 会話の画面。隠すと、プラグインのペインを窓いっぱいに広げる。 */
  main: boolean;
  /** 会話の画面を隠す前に、左の欄を隠していたか。戻すときに使う。 */
  sidebarBefore: boolean;
}

const ALL_SHOWN: HiddenPanes = {
  sidebar: false,
  main: false,
  sidebarBefore: false,
};

export interface PaneActions {
  toggleSidebar: () => void;
  showSidebar: () => void;
  /** 左の欄と会話の画面を隠す。 */
  expand: () => void;
  /** 会話の画面を出し、左の欄を広げる前の様子に戻す。広げたあとに出した左の欄は、出したままにする。 */
  restore: () => void;
}

/** 保存した様子を読む。形の違うものは、すべて出した様子にする。 */
export function parseHidden(text: string | null): HiddenPanes {
  try {
    const value = JSON.parse(text ?? "null") as Record<string, unknown> | null;
    return {
      sidebar: value?.sidebar === true,
      main: value?.main === true,
      sidebarBefore: value?.sidebarBefore === true,
    };
  } catch {
    return ALL_SHOWN;
  }
}

/** 会話の画面を出したときの様子。広げている間も、ペインの下の配置はこれに合わせる。 */
export function restored(panes: HiddenPanes): HiddenPanes {
  if (!panes.main) return panes;
  const sidebar = panes.sidebar && panes.sidebarBefore;
  return { sidebar, main: false, sidebarBefore: false };
}

/** tako の画面の URL を開いたか。再読み込みと、履歴から戻ったときは含めない。 */
function openedPage(): boolean {
  const [entry] = performance.getEntriesByType?.("navigation") ?? [];
  return (
    (entry as PerformanceNavigationTiming | undefined)?.type === "navigate" &&
    parsePage(window.location.pathname).view !== "none"
  );
}

/** タブで覚えた様子を先に使う。ほかのタブで変えた様子が、再読み込みで及ばないようにする。 */
function readHidden(): HiddenPanes {
  try {
    const panes = parseHidden(
      window.sessionStorage.getItem(STORAGE_KEY) ??
        window.localStorage.getItem(STORAGE_KEY),
    );
    const shown = openedPage() ? restored(panes) : panes;
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(shown));
    return shown;
  } catch {
    return ALL_SHOWN;
  }
}

function saveHidden(panes: HiddenPanes) {
  const text = JSON.stringify(panes);
  for (const storage of ["sessionStorage", "localStorage"] as const)
    try {
      window[storage].setItem(STORAGE_KEY, text);
    } catch {}
}

/** 会話の中の確認が出たときに 1、消えたときに -1 を渡す。 */
export const ConfirmationsContext = createContext<(change: 1 | -1) => void>(
  () => {},
);

/** 会話の中に、サーバーの知らない確認が出ていることを知らせる。 */
export function useConfirming(confirming: boolean) {
  const report = useContext(ConfirmationsContext);
  useEffect(() => {
    if (!confirming) return;
    report(1);
    return () => report(-1);
  }, [confirming, report]);
}

/** 隠している欄。ブラウザーに保存し、開き直しても同じ様子で開く。 */
export function useHiddenPanes(): [HiddenPanes, PaneActions] {
  const [panes, setPanes] = useState(readHidden);
  const update = useCallback(
    (change: (current: HiddenPanes) => HiddenPanes) => {
      setPanes((current) => {
        const next = change(current);
        if (next !== current) saveHidden(next);
        return next;
      });
    },
    [],
  );
  const [actions] = useState<PaneActions>(() => ({
    toggleSidebar: () =>
      update((current) => ({ ...current, sidebar: !current.sidebar })),
    showSidebar: () =>
      update((current) =>
        current.sidebar ? { ...current, sidebar: false } : current,
      ),
    expand: () =>
      update((current) =>
        current.main
          ? current
          : { sidebar: true, main: true, sidebarBefore: current.sidebar },
      ),
    restore: () => update(restored),
  }));
  return [panes, actions];
}

/** 左の欄を出し入れするボタン。 */
export function SidebarToggle({
  hidden,
  disconnected,
  buttonRef,
  onToggle,
}: {
  /** 左の欄を隠しているか。 */
  hidden: boolean;
  /** サーバーとの接続が切れているか。左の欄の知らせが見えないときに、印で示す。 */
  disconnected: boolean;
  buttonRef: RefObject<HTMLButtonElement | null>;
  onToggle: () => void;
}) {
  const t = useT();
  const keys = isMac() ? "⌘B" : "Ctrl+B";
  const alerting = hidden && disconnected;
  const label = [
    t(hidden ? "sidebar.show" : "sidebar.hide"),
    alerting ? t("status.disconnected") : "",
  ]
    .filter(Boolean)
    .join(" — ");
  return (
    <button
      ref={buttonRef}
      type="button"
      className="pane-button"
      aria-label={label}
      aria-expanded={!hidden}
      aria-keyshortcuts={isMac() ? "Meta+B" : "Control+B"}
      title={`${label} (${keys})`}
      data-alert={alerting || undefined}
      onClick={onToggle}
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
        <path d="M6 2.5v11" />
      </svg>
    </button>
  );
}

/** 広げるか、元に戻すかを示す矢印。 */
export function ExpandIcon({ expanded }: { expanded: boolean }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      {expanded ? (
        <path d="M14 2 9.5 6.5M9.5 3v3.5H13M2 14l4.5-4.5M6.5 13V9.5H3" />
      ) : (
        <path d="M9.5 6.5 14 2M10.5 2H14v3.5M6.5 9.5 2 14M5.5 14H2v-3.5" />
      )}
    </svg>
  );
}

/** プラグインのペインを窓いっぱいに広げ、元に戻すボタン。 */
export function ExpandToggle({
  expanded,
  waiting,
  onToggle,
}: {
  expanded: boolean;
  /** 開いている会話が許可の確認などを待っているか。会話が見えないときに、印で示す。 */
  waiting: boolean;
  onToggle: () => void;
}) {
  const t = useT();
  const alerting = expanded && waiting;
  const label = t(
    alerting
      ? "plugins.restoreWaiting"
      : expanded
        ? "plugins.restore"
        : "plugins.expand",
  );
  return (
    <button
      type="button"
      className="pane-button"
      aria-label={label}
      aria-pressed={expanded}
      title={label}
      data-alert={alerting || undefined}
      onClick={onToggle}
    >
      <ExpandIcon expanded={expanded} />
    </button>
  );
}
