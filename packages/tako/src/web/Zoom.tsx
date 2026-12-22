import {
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useT } from "./i18n.js";

const MIN_SCALE = 0.25;
const MAX_SCALE = 8;
const STEP = 1.25;

function clamp(scale: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
}

/** 画面いっぱいに広げた表示。拡大・縮小・ドラッグでの移動ができ、Esc で閉じる。 */
export function ZoomView({
  label,
  onClose,
  children,
}: {
  label: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const t = useT();
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number } | null>(null);
  const close = useRef<HTMLButtonElement>(null);
  // 親が描き直すたびに onClose が変わっても、開いた時の 1 回だけ焦点を動かす
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    close.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCloseRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      previous?.focus();
    };
  }, []);

  const reset = () => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  };
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    drag.current = { x: event.clientX - offset.x, y: event.clientY - offset.y };
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // 有効でないポインターでは掴めないが、ドラッグ自体は続けられる
    }
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    setOffset({
      x: event.clientX - drag.current.x,
      y: event.clientY - drag.current.y,
    });
  };

  return createPortal(
    <div className="zoom-overlay" role="dialog" aria-modal aria-label={label}>
      <div className="zoom-toolbar">
        <span className="zoom-label">{label}</span>
        <button
          type="button"
          className="small"
          onClick={() => setScale((value) => clamp(value / STEP))}
        >
          {t("zoom.out")}
        </button>
        <span className="zoom-scale">{Math.round(scale * 100)}%</span>
        <button
          type="button"
          className="small"
          onClick={() => setScale((value) => clamp(value * STEP))}
        >
          {t("zoom.in")}
        </button>
        <button type="button" className="small" onClick={reset}>
          {t("zoom.reset")}
        </button>
        <button ref={close} type="button" className="small" onClick={onClose}>
          {t("zoom.close")}
        </button>
      </div>
      <div
        className="zoom-stage"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={() => {
          drag.current = null;
        }}
        onWheel={(event) => {
          setScale((value) =>
            clamp(event.deltaY < 0 ? value * STEP : value / STEP),
          );
        }}
      >
        <div
          className="zoom-content"
          style={{
            transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})`,
          }}
        >
          {children}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** 押すと広げて見られる、図や画像。 */
export function ZoomableFigure({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="zoomable"
        aria-label={t("zoom.open", { label })}
        onClick={() => setOpen(true)}
      >
        {children}
      </button>
      {open && (
        <ZoomView label={label} onClose={() => setOpen(false)}>
          {children}
        </ZoomView>
      )}
    </>
  );
}

/** 隅のボタンで広げて見られる、文字の欄。中の文字は選べる。 */
export function ZoomablePre({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <div className="zoomable-pre">
      <pre className={className}>{children}</pre>
      <button
        type="button"
        className="small zoom-button"
        aria-label={t("zoom.open", { label })}
        title={t("zoom.open", { label })}
        onClick={() => setOpen(true)}
      >
        ⤢
      </button>
      {open && (
        <ZoomView label={label} onClose={() => setOpen(false)}>
          <pre className="zoom-text">{children}</pre>
        </ZoomView>
      )}
    </div>
  );
}
