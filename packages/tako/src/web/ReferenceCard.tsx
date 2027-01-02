import type { Reference } from "../shared/rpc-contract.js";
import { useT } from "./i18n.js";

/** 入力欄の上に出す、画面で選んだ内容の札。押すと外す。 */
export function ReferenceChip({
  plugin,
  label,
  onRemove,
}: {
  plugin: string;
  label: string;
  onRemove: () => void;
}) {
  const t = useT();
  return (
    <p className="reference-chip">
      <span className="reference-plugin">{plugin}</span>
      <span className="reference-label" title={label}>
        {label}
      </span>
      <button
        type="button"
        className="small"
        aria-label={t("chat.removeSelection", { label })}
        onClick={onRemove}
      >
        ×
      </button>
    </p>
  );
}

/** 発言に添えた内容。記録には属性と本文だけが残るので、名前は属性から作る。 */
export function ReferenceCard({ reference }: { reference: Reference }) {
  const { plugin, attributes, text } = reference;
  return (
    <details className="reference-card">
      <summary>
        <span className="reference-plugin">{plugin}</span>
        <span className="reference-label">
          {Object.entries(attributes)
            .map(([name, value]) => `${name}: ${value}`)
            .join(" · ")}
        </span>
      </summary>
      <pre>{text}</pre>
    </details>
  );
}
