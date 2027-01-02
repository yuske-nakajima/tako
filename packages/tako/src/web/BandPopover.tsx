import { type ReactNode, useEffect, useId, useRef, useState } from "react";

/** 帯のボタンと、押すと上に開く小窓。Esc、外側を押す、もう一度押す、のどれかで閉じる。 */
export function BandPopover({
  label,
  icon,
  text,
  current = false,
  children,
}: {
  /** ボタンと小窓の名前。 */
  label: string;
  icon: ReactNode;
  /** ボタンに出す文字。 */
  text: string;
  /** 小窓から移る画面を開いているか。 */
  current?: boolean;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const close = () => {
    setOpen(false);
    button.current?.focus();
  };
  useEffect(() => {
    if (!open) return;
    popover.current?.focus();
    const onPointerDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return;
      setOpen(false);
      button.current?.focus();
    };
    // プラグインの画面を押しても、このページには押したことが届かず、窓の焦点だけが移る
    const onBlur = () => {
      if (document.activeElement instanceof HTMLIFrameElement) setOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", onBlur);
    };
  }, [open]);
  return (
    <div ref={root} className="band-part">
      <button
        ref={button}
        type="button"
        className="band-cell"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-current={current ? "page" : undefined}
        title={label}
        onClick={() => setOpen(!open)}
      >
        {icon}
        <span className="band-name">{text}</span>
      </button>
      {open && (
        <div
          ref={popover}
          id={id}
          className="band-popover"
          role="dialog"
          aria-label={label}
          tabIndex={-1}
        >
          <h2>{label}</h2>
          {children(close)}
        </div>
      )}
    </div>
  );
}
