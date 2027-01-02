import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import type { ShowView } from "../shared/show-view.js";
import { axisTicks, barPath, linePath } from "./chart-scale.js";
import { useT } from "./i18n.js";
import { ScrollRegion } from "./ScrollRegion.js";

type Chart = Extract<ShowView, { kind: "chart" }>;

const HEIGHT = 240;
const TOP = 12;
const BOTTOM = 28;
const RIGHT = 12;
/** 横の軸の名前 1 つに使う幅。入らない分は間引く。 */
const LABEL_WIDTH = 72;

const color = (index: number) => `var(--show-series-${index + 1})`;
const shorten = (label: string) =>
  label.length > 10 ? `${label.slice(0, 9)}…` : label;

/** 折れ線か棒のグラフ。指すか左右のキーで、その位置の値を読める。値の全体は表でも出す。 */
export function ShowChart({ view }: { view: Chart }) {
  const t = useT();
  const root = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(560);
  const [active, setActive] = useState<number | null>(null);
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      if (element.clientWidth > 0) setWidth(element.clientWidth);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const { labels, series, type } = view;
  const text = (value: number | null | undefined) =>
    value == null
      ? "–"
      : `${value.toLocaleString()}${view.unit ? ` ${view.unit}` : ""}`;
  const ticks = axisTicks(
    series.flatMap(({ values }) => values.filter((value) => value !== null)),
  );
  const low = ticks[0] ?? 0;
  const high = ticks.at(-1) ?? 1;
  const left =
    12 + 7 * Math.max(...ticks.map((tick) => tick.toLocaleString().length));
  const slot = (width - left - RIGHT) / labels.length;
  const x = (index: number) => left + slot * (index + 0.5);
  const y = (value: number) =>
    TOP + ((high - value) / (high - low)) * (HEIGHT - TOP - BOTTOM);
  const every = Math.max(1, Math.ceil(LABEL_WIDTH / slot));
  const gap = slot / series.length > 6 ? 2 : 0;
  const bar = Math.min(40, (slot * 0.8) / series.length);

  const point = (clientX: number) => {
    const edge = root.current?.getBoundingClientRect().left ?? 0;
    const index = Math.floor((clientX - edge - left) / slot);
    setActive(Math.max(0, Math.min(labels.length - 1, index)));
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    setActive((current) =>
      current === null
        ? 0
        : Math.max(0, Math.min(labels.length - 1, current + step)),
    );
  };
  const reading =
    active === null
      ? ""
      : `${labels[active]}: ${series
          .map(({ name, values }) => `${name} ${text(values[active])}`)
          .join(", ")}`;

  return (
    <div className="show-chart">
      {series.length > 1 && (
        <ul className="show-legend">
          {series.map(({ name }, index) => (
            <li key={`${index}:${name}`}>
              <i style={{ background: color(index) }} />
              {name}
            </li>
          ))}
        </ul>
      )}
      <div
        ref={root}
        className="show-plot"
        role="img"
        aria-label={`${view.title ?? t("show.chart")}. ${reading}`}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: 左右のキーで値を読めるようにする
        tabIndex={0}
        onKeyDown={onKeyDown}
        onPointerMove={(event) => point(event.clientX)}
        onPointerDown={(event) => point(event.clientX)}
        onPointerLeave={() => setActive(null)}
        onBlur={() => setActive(null)}
      >
        <svg width={width} height={HEIGHT} aria-hidden="true">
          {ticks.map((tick) => (
            <g key={tick}>
              <line
                className={tick === 0 ? "show-base" : "show-grid"}
                x1={left}
                x2={width - RIGHT}
                y1={y(tick)}
                y2={y(tick)}
              />
              <text x={left - 8} y={y(tick) + 4} textAnchor="end">
                {tick.toLocaleString()}
              </text>
            </g>
          ))}
          {labels.map(
            (label, index) =>
              index % every === 0 && (
                <text
                  key={`${index}:${label}`}
                  x={x(index)}
                  y={HEIGHT - 8}
                  textAnchor="middle"
                >
                  {shorten(label)}
                </text>
              ),
          )}
          {active !== null && (
            <line
              className="show-cursor"
              x1={x(active)}
              x2={x(active)}
              y1={TOP}
              y2={HEIGHT - BOTTOM}
            />
          )}
          {series.map(({ name, values }, index) =>
            type === "line" ? (
              <g key={`${index}:${name}`}>
                <path
                  className="show-line"
                  d={linePath(values, x, y)}
                  stroke={color(index)}
                />
                {active !== null && values[active] != null && (
                  <circle
                    className="show-dot"
                    cx={x(active)}
                    cy={y(values[active])}
                    r={4}
                    fill={color(index)}
                  />
                )}
              </g>
            ) : (
              <path
                key={`${index}:${name}`}
                fill={color(index)}
                d={values
                  .map((value, at) =>
                    value === null || value === 0
                      ? ""
                      : barPath(
                          x(at) + (index - series.length / 2) * bar + gap / 2,
                          bar - gap,
                          y(0),
                          y(value),
                        ),
                  )
                  .join("")}
              />
            ),
          )}
        </svg>
        {active !== null && (
          <div
            className="show-tooltip"
            style={
              x(active) > width / 2
                ? { right: width - x(active) + 12 }
                : { left: x(active) + 12 }
            }
          >
            <strong>{labels[active]}</strong>
            {series.map(({ name, values }, index) => (
              <span key={`${index}:${name}`}>
                <i style={{ background: color(index) }} />
                {name} <b>{text(values[active])}</b>
              </span>
            ))}
          </div>
        )}
      </div>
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
    </div>
  );
}
