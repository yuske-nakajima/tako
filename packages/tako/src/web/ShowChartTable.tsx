import { useT } from "./i18n.js";
import { ScrollRegion } from "./ScrollRegion.js";
import type { Chart } from "./ShowChart.js";

/** グラフの値の全体を、開くと読める表で出す。 */
export function ShowChartTable({
  view: { labels, series },
  text,
}: {
  view: Chart;
  /** 値を、単位を付けた文字にする。 */
  text: (value: number | null | undefined) => string;
}) {
  const t = useT();
  return (
    <details className="show-data">
      <summary>{t("show.asTable")}</summary>
      <ScrollRegion label={t("show.asTable")}>
        <table>
          <thead>
            <tr>
              <td />
              {series.map(({ name }, index) => (
                <th key={`${index}:${name}`} scope="col" data-number>
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {labels.map((label, at) => (
              <tr key={`${at}:${label}`}>
                <th scope="row">{label}</th>
                {series.map(({ name, values }, index) => (
                  <td key={`${index}:${name}`} data-number>
                    {text(values[at])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </ScrollRegion>
    </details>
  );
}
