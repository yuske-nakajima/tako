import { createContext, useContext } from "react";
import type { Model } from "../shared/rpc-contract.js";
import { useT } from "./i18n.js";

/** 選べるモデル。読めていない間と読めなかったときは空。 */
export const ModelsContext = createContext<Model[]>([]);

/** モデルを選ぶ欄。空は、Claude Code の設定に任せる。 */
export function ModelSelect({
  value,
  hidden,
  onChange,
}: {
  value: string | null;
  hidden?: boolean;
  onChange: (model: string | null) => void;
}) {
  const t = useT();
  const models = useContext(ModelsContext);
  const listed = models.some((model) => model.value === value);
  return (
    <label hidden={hidden}>
      <span>{t("model.label")}</span>
      <select
        value={value ?? ""}
        onChange={(event) => onChange(event.target.value || null)}
      >
        <option value="">{t("model.settings")}</option>
        {value !== null && !listed && <option value={value}>{value}</option>}
        {models.map((model) => (
          <option
            key={model.value}
            value={model.value}
            title={model.description}
          >
            {model.displayName}
          </option>
        ))}
      </select>
    </label>
  );
}
