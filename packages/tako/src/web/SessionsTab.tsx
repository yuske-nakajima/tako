import {
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import { useT } from "./i18n.js";
import { isModKey } from "./keys.js";
import { type PaneActions, SidebarToggle } from "./panes.js";
import { SessionList } from "./SessionList.js";
import { SidebarResizer, useSidebarWidth } from "./SidebarResizer.js";
import { panelId, SESSIONS_TAB, tabId } from "./TabBar.js";

/**
 * セッションのタブ。左にセッションの一覧、右に会話の画面を出す。
 * 裏に回しても大きさを変えず、読んでいる位置、書きかけの文、ターミナルの桁数を残す。
 */
export function SessionsTab({
  shown,
  sidebarHidden,
  paneActions,
  canStart,
  onNew,
  list,
  children,
}: {
  /** 前に出しているか。 */
  shown: boolean;
  sidebarHidden: boolean;
  paneActions: PaneActions;
  canStart: boolean;
  onNew: () => void;
  list: ComponentProps<typeof SessionList>;
  /** 会話の画面。 */
  children: ReactNode;
}) {
  const t = useT();
  const [width, setWidth] = useSidebarWidth();
  const button = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  // ボタンは欄とともに別の場所へ移るので、押した人の焦点を移った先に付け直す
  useLayoutEffect(() => {
    void sidebarHidden;
    if (!refocus.current) return;
    refocus.current = false;
    button.current?.focus();
  }, [sidebarHidden]);
  useEffect(() => {
    if (!shown) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat || !isModKey(event, "b")) return;
      event.preventDefault();
      const focused = document.activeElement;
      refocus.current =
        focused !== null &&
        (focused === button.current || focused.closest(".sidebar") !== null);
      paneActions.toggleSidebar();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shown, paneActions]);
  const toggle = (
    <SidebarToggle
      hidden={sidebarHidden}
      buttonRef={button}
      onToggle={() => {
        refocus.current = true;
        paneActions.toggleSidebar();
      }}
    />
  );
  return (
    <div
      className="tab-panel sessions-tab"
      role="tabpanel"
      id={panelId(SESSIONS_TAB)}
      aria-labelledby={tabId(SESSIONS_TAB)}
      inert={!shown}
      data-sidebar={sidebarHidden ? "hidden" : undefined}
      style={
        {
          visibility: shown ? undefined : "hidden",
          "--sidebar-width": `${width}px`,
        } as CSSProperties
      }
    >
      {sidebarHidden && <div className="sidebar-rail">{toggle}</div>}
      <aside className="sidebar" hidden={sidebarHidden}>
        <SidebarResizer width={width} onResize={setWidth} />
        <div className="sidebar-top">
          <button
            type="button"
            className="new-session-button"
            disabled={!canStart}
            aria-keyshortcuts="Alt+N"
            onClick={onNew}
          >
            {t("newSession.open")}
          </button>
          {!sidebarHidden && toggle}
        </div>
        <div className="sidebar-lists">
          <SessionList {...list} />
        </div>
      </aside>
      <main className="main">{children}</main>
    </div>
  );
}
