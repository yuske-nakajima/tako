import type { ReactNode } from "react";

/** はみ出した中身を、ポインターでもキーボードでも送れる領域。 */
export function ScrollRegion({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <section
      className="show-scroll"
      aria-label={label}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: 焦点を受けないと、キーボードで送れない
      tabIndex={0}
    >
      {children}
    </section>
  );
}
