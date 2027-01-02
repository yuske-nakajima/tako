import type { ReactNode } from "react";
import { hrefFor, isPlainClick, type Page } from "./router.js";

/** 画面を移るリンク。ふつうの押下はページを読み直さずに移り、修飾キー付きの押下は新しいタブなどで開く。 */
export function PageLink({
  page,
  params,
  current,
  className,
  onNavigate,
  children,
}: {
  page: Page;
  params: URLSearchParams;
  current: boolean;
  className?: string;
  onNavigate: (page: Page) => void;
  children: ReactNode;
}) {
  return (
    <a
      className={className}
      href={hrefFor(page, params)}
      aria-current={current ? "page" : undefined}
      onClick={(event) => {
        if (!isPlainClick(event)) return;
        event.preventDefault();
        onNavigate(page);
      }}
    >
      {children}
    </a>
  );
}
