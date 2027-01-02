import { expect, it } from "vitest";
import { SHOW_TOOL, showViewOf } from "../src/shared/show-view.js";

const show = (view: unknown) => showViewOf(SHOW_TOOL, { view });
const chart = (points: number, series: number, values = points) => ({
  kind: "chart",
  type: "line",
  labels: Array.from({ length: points }, (_, index) => `${index}`),
  series: Array.from({ length: series }, (_, index) => ({
    name: `s${index}`,
    values: Array.from({ length: values }, () => 1),
  })),
});
const table = (columns: number, rows: number, cells = columns) => ({
  kind: "table",
  columns: Array.from({ length: columns }, () => "c"),
  rows: Array.from({ length: rows }, () =>
    Array.from({ length: cells }, () => "x"),
  ),
});
const actions = (count: number) => ({
  kind: "actions",
  actions: Array.from({ length: count }, () => ({
    label: "次へ",
    message: "次へ進めて",
  })),
});

it("上限までの内容を受け取り、超えたものを断る", () => {
  expect(show(chart(500, 8))).not.toBeNull();
  expect(show(chart(501, 1))).toBeNull();
  expect(show(chart(1, 9))).toBeNull();
  expect(show(table(20, 200))).not.toBeNull();
  expect(show(table(21, 1))).toBeNull();
  expect(show(table(1, 201))).toBeNull();
  expect(show(actions(6))).not.toBeNull();
  expect(show(actions(7))).toBeNull();
});

it("数の合わない内容と、逆さの時刻を断る", () => {
  expect(show(chart(3, 1, 2))).toBeNull();
  expect(show(table(3, 1, 2))).toBeNull();
  const comparison = (values: string[]) => ({
    kind: "comparison",
    options: [{ name: "a" }, { name: "b" }],
    criteria: [{ name: "価格", values }],
  });
  expect(show(comparison(["1", "2"]))).not.toBeNull();
  expect(show(comparison(["1"]))).toBeNull();
  const timetable = (value: object) => ({
    kind: "timetable",
    columns: ["月"],
    items: [
      { column: 0, start: "09:00", end: "10:30", name: "会議", ...value },
    ],
  });
  expect(show(timetable({}))).not.toBeNull();
  expect(show(timetable({ column: 1 }))).toBeNull();
  expect(show(timetable({ end: "08:00" }))).toBeNull();
  expect(show(timetable({ end: "25:00" }))).toBeNull();
});

it("ほかのツールの入力は描かない", () => {
  expect(showViewOf("mcp__other__show", { view: chart(1, 1) })).toBeNull();
});
