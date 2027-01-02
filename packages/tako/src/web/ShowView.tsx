import { useState } from "react";
import type { Entry } from "../shared/rpc-contract.js";
import { type ShowView, showViewOf } from "../shared/show-view.js";
import { useT } from "./i18n.js";
import { ScrollRegion } from "./ScrollRegion.js";
import { ShowChart } from "./ShowChart.js";
import { ShowTimetable } from "./ShowTimetable.js";

type Kind<K extends ShowView["kind"]> = Extract<ShowView, { kind: K }>;

// 会話は文が届くたびに描き直すので、大きな表を毎回確かめ直さない
const parsed = new WeakMap<Entry, ShowView | null>();

/** ツール show が出した内容。ほかの項目と、失敗した呼び出しは null。 */
export function shownView(entry: Entry): ShowView | null {
  if (entry.kind !== "tool" || entry.status !== "success") return null;
  const known = parsed.get(entry);
  if (known !== undefined) return known;
  const view = showViewOf(entry.name, entry.input);
  parsed.set(entry, view);
  return view;
}

/** 数だけの列か。見出しを数と同じ側にそろえる。 */
function isNumeric(rows: Kind<"table">["rows"], column: number): boolean {
  const cells = rows.map((row) => row[column]).filter((cell) => cell != null);
  return cells.length > 0 && cells.every((cell) => typeof cell === "number");
}

function Table({ view }: { view: Kind<"table"> }) {
  const t = useT();
  return (
    <ScrollRegion label={view.title ?? t("show.table")}>
      <table>
        <thead>
          <tr>
            {view.columns.map((column, index) => (
              <th
                key={`${index}:${column}`}
                scope="col"
                data-number={isNumeric(view.rows, index) || undefined}
              >
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {view.rows.map((row, index) => (
            <tr key={`${index}:${row[0]}`}>
              {row.map((cell, column) => (
                <td
                  key={`${column}:${view.columns[column]}`}
                  data-number={typeof cell === "number" || undefined}
                >
                  {typeof cell === "number" ? cell.toLocaleString() : cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </ScrollRegion>
  );
}

function Comparison({ view }: { view: Kind<"comparison"> }) {
  const t = useT();
  return (
    <ScrollRegion label={view.title ?? t("show.comparison")}>
      <table className="show-comparison">
        <thead>
          <tr>
            <td />
            {view.options.map((option, index) => (
              <th
                key={`${index}:${option.name}`}
                scope="col"
                data-recommended={option.recommended || undefined}
              >
                {option.name}
                {option.recommended && (
                  <span className="show-badge">{t("show.recommended")}</span>
                )}
                {option.summary && <small>{option.summary}</small>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {view.criteria.map((criterion, index) => (
            <tr key={`${index}:${criterion.name}`}>
              <th scope="row">{criterion.name}</th>
              {criterion.values.map((value, option) => (
                <td
                  key={`${option}:${view.options[option]?.name}`}
                  data-recommended={
                    view.options[option]?.recommended || undefined
                  }
                >
                  {value}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </ScrollRegion>
  );
}

function Actions({
  view,
  onAction,
}: {
  view: Kind<"actions">;
  onAction: ((message: string) => Promise<void> | void) | null;
}) {
  // 送った発言が会話に届くまでの 2 回目の押下で、2 通送らない
  const [sending, setSending] = useState(false);
  return (
    <div className="show-actions">
      {view.actions.map((action, index) => (
        <button
          key={`${index}:${action.label}`}
          type="button"
          title={action.message}
          disabled={onAction === null || sending}
          onClick={async () => {
            setSending(true);
            try {
              await onAction?.(action.message);
            } catch {
              // 送れなかった理由は、会話の上に出る
              setSending(false);
            }
          }}
        >
          {action.label}
        </button>
      ))}
    </div>
  );
}

/** ツール show が会話に出す、グラフ、表、比較、時間割、次の指示のボタン。 */
export function ShowViewCard({
  view,
  onAction,
}: {
  view: ShowView;
  /** ボタンの文を送る。null は、会話が先に進んだなどで押せない。 */
  onAction: ((message: string) => Promise<void> | void) | null;
}) {
  return (
    <figure className="show-view">
      {view.title && <figcaption>{view.title}</figcaption>}
      {view.kind === "chart" && <ShowChart view={view} />}
      {view.kind === "table" && <Table view={view} />}
      {view.kind === "comparison" && <Comparison view={view} />}
      {view.kind === "timetable" && <ShowTimetable view={view} />}
      {view.kind === "actions" && <Actions view={view} onAction={onAction} />}
    </figure>
  );
}
