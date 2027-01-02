import { expect, it } from "vitest";
import { axisTicks, barPath, linePath } from "../src/web/chart-scale.js";
import { placeItems } from "../src/web/ShowTimetable.js";

it("目盛りは 0 を含み、値の全体を覆う", () => {
  expect(axisTicks([3, 97])).toEqual([0, 25, 50, 75, 100]);
  expect(axisTicks([-9, 15])).toEqual([-10, 0, 10, 20]);
  expect(axisTicks([0.1, 0.3])[0]).toBe(0);
  for (const values of [[0], [], [5], [-5], [1e9], [0.0004]]) {
    const ticks = axisTicks(values);
    expect(ticks.length).toBeGreaterThan(1);
    expect(ticks).toContain(0);
    expect(Math.min(...ticks)).toBeLessThanOrEqual(Math.min(0, ...values));
    expect(Math.max(...ticks)).toBeGreaterThanOrEqual(Math.max(0, ...values));
  }
});

it("null で折れ線を切り、孤立した点も残す", () => {
  const path = linePath(
    [1, null, 2],
    (index) => index,
    (value) => value,
  );
  expect(path).toBe("M0.0,1.0L0.0,1.0M2.0,2.0L2.0,2.0");
});

it("負の棒は、下の端を丸める", () => {
  expect(barPath(0, 10, 100, 50)).toContain("V54Q0,50 4,50");
  expect(barPath(0, 10, 100, 150)).toContain("V146Q0,150 4,150");
});

it("重なる予定だけを横に並べる", () => {
  const item = (start: string, end: string) => ({
    column: 0,
    name: start,
    start,
    end,
  });
  const placed = placeItems([
    item("09:00", "10:30"),
    item("10:00", "11:00"),
    item("10:30", "12:00"),
    item("13:00", "14:00"),
  ]);
  expect(placed.map(({ lane, lanes }) => [lane, lanes])).toEqual([
    [0, 2],
    [1, 2],
    [0, 2],
    [0, 1],
  ]);
});
