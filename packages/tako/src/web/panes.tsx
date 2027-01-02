import {
  createContext,
  type RefObject,
  useContext,
  useEffect,
  useState,
} from "react";
import { useT } from "./i18n.js";
import { isMac } from "./keys.js";

const STORAGE_KEY = "tako.hiddenPanes";

export interface PaneActions {
  toggleSidebar: () => void;
  showSidebar: () => void;
}

/** 保存した様子を読み、左の欄を隠しているかを返す。形の違うものは、出した様子にする。 */
export function parseHidden(text: string | null): boolean {
  try {
    const value = JSON.parse(text ?? "null") as Record<string, unknown> | null;
    // main は、プラグインの画面を広げるために左の欄ごと隠した様子。広げる前の左の欄に戻す
    return (
      value?.sidebar === true &&
      (value.main !== true || value.sidebarBefore === true)
    );
  } catch {
    return false;
  }
}

/** ブラウザーのタブで覚えた様子を先に使う。ほかのタブで変えた様子が、再読み込みで及ばないようにする。 */
function readHidden(): boolean {
  try {
    const hidden = parseHidden(
      window.sessionStorage.getItem(STORAGE_KEY) ??
        window.localStorage.getItem(STORAGE_KEY),
    );
    window.sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ sidebar: hidden }),
    );
    return hidden;
  } catch {
    return false;
  }
}

function saveHidden(sidebar: boolean) {
  const text = JSON.stringify({ sidebar });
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

/** 左の欄を隠しているか。ブラウザーに保存し、開き直しても同じ様子で開く。 */
export function useHiddenSidebar(): [boolean, PaneActions] {
  const [hidden, setHidden] = useState(readHidden);
  const [actions] = useState<PaneActions>(() => {
    const update = (change: (current: boolean) => boolean) =>
      setHidden((current) => {
        const next = change(current);
        if (next !== current) saveHidden(next);
        return next;
      });
    return {
      toggleSidebar: () => update((current) => !current),
      showSidebar: () => update(() => false),
    };
  });
  return [hidden, actions];
}

/** 左の欄を出し入れするボタン。 */
export function SidebarToggle({
  hidden,
  buttonRef,
  onToggle,
}: {
  /** 左の欄を隠しているか。 */
  hidden: boolean;
  buttonRef: RefObject<HTMLButtonElement | null>;
  onToggle: () => void;
}) {
  const t = useT();
  const label = t(hidden ? "sidebar.show" : "sidebar.hide");
  return (
    <button
      ref={buttonRef}
      type="button"
      className="pane-button"
      aria-label={label}
      aria-expanded={!hidden}
      aria-keyshortcuts={isMac() ? "Meta+B" : "Control+B"}
      title={`${label} (${isMac() ? "⌘B" : "Ctrl+B"})`}
      onClick={onToggle}
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path d="M1.5 2.5h13v11h-13zM6 2.5v11" />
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
