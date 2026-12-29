import {
  type KeyboardEvent,
  type PointerEvent,
  useCallback,
  useRef,
  useState,
} from "react";
import { useT } from "./i18n.js";
import { capturePointer } from "./pointer.js";

const STORAGE_KEY = "tako.sidebarWidth";
export const SIDEBAR_WIDTH = { initial: 288, min: 224, max: 560 } as const;
const KEY_STEP = 16;
/** 会話の画面に残す幅。CSS の grid-template-columns と同じ値。 */
export const MAIN_MIN = 480;
/** 左の欄を隠したときに残す、出すボタンの列の幅。CSS の --sidebar-column と同じ値。 */
export const RAIL_WIDTH = 44;

function clamp(width: number): number {
  return Math.round(
    Math.min(SIDEBAR_WIDTH.max, Math.max(SIDEBAR_WIDTH.min, width)),
  );
}

/** 今の窓で見える幅。窓が狭いと、保存した幅より狭く描く。CSS の .app の 1 列目と同じ計算。 */
export function sidebarShownWidth(
  width: number,
  windowWidth = window.innerWidth,
): number {
  return Math.max(SIDEBAR_WIDTH.min, Math.min(width, windowWidth - MAIN_MIN));
}

const shownWidth = (width: number) => sidebarShownWidth(width);

function readWidth(): number {
  try {
    const value = Number(window.localStorage.getItem(STORAGE_KEY));
    return Number.isFinite(value) && value > 0
      ? clamp(value)
      : SIDEBAR_WIDTH.initial;
  } catch {
    return SIDEBAR_WIDTH.initial;
  }
}

function saveWidth(width: number) {
  try {
    window.localStorage.setItem(STORAGE_KEY, String(width));
  } catch {}
}

/** 左の欄の幅（px）。ブラウザーに保存し、開き直しても同じ幅で開く。 */
export function useSidebarWidth(): [number, (width: number) => void] {
  const [width, setWidth] = useState(readWidth);
  const update = useCallback((next: number) => {
    const clamped = clamp(next);
    setWidth(clamped);
    saveWidth(clamped);
  }, []);
  return [width, update];
}

/**
 * 欄の端の境目。ドラッグか左右の矢印キーで幅を変え、ダブルクリックで元の幅に戻す。
 * edge は境目が欄のどちらの端にあるか。左端なら、左へ動かすほど広くなる。
 */
export function EdgeResizer({
  width,
  onResize,
  limits,
  shown,
  edge,
  label,
  className,
}: {
  width: number;
  onResize: (width: number) => void;
  limits: { initial: number; min: number; max: number };
  /** 今の窓で見える幅にする。 */
  shown: (width: number) => number;
  edge: "left" | "right";
  label: string;
  className: string;
}) {
  const t = useT();
  const drag = useRef<{ x: number; width: number } | null>(null);
  const direction = edge === "right" ? 1 : -1;

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    drag.current = { x: event.clientX, width: shown(width) };
    capturePointer(event.currentTarget, event.pointerId);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    onResize(
      shown(drag.current.width + direction * (event.clientX - drag.current.x)),
    );
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowLeft: -KEY_STEP, ArrowRight: KEY_STEP }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    onResize(shown(shown(width) + direction * step));
  };

  return (
    // biome-ignore lint/a11y/useSemanticElements: 幅を変える境目は、値を持つ separator で表す。hr は焦点を受けられない
    <div
      className={className}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={limits.min}
      aria-valuemax={limits.max}
      aria-valuenow={shown(width)}
      tabIndex={0}
      title={t("sidebar.resizeHint")}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={() => {
        drag.current = null;
      }}
      onPointerCancel={() => {
        drag.current = null;
      }}
      onDoubleClick={() => onResize(limits.initial)}
      onKeyDown={onKeyDown}
    />
  );
}

/** 左の欄の右端の境目。 */
export function SidebarResizer({
  width,
  onResize,
}: {
  width: number;
  onResize: (width: number) => void;
}) {
  const t = useT();
  return (
    <EdgeResizer
      width={width}
      onResize={onResize}
      limits={SIDEBAR_WIDTH}
      shown={shownWidth}
      edge="right"
      label={t("sidebar.resize")}
      className="sidebar-resizer"
    />
  );
}
