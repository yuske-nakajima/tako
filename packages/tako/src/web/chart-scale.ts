/** 縦の軸の目盛り。0 を含み、切りのよい値で 4〜6 本にする。 */
export function axisTicks(values: number[]): number[] {
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  const span = high - low || 1;
  const rough = span / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step =
    ([1, 2, 2.5, 5, 10].find((unit) => unit * power >= rough) ?? 10) * power;
  const first = Math.floor(low / step);
  const last = Math.ceil((high || low + span) / step);
  return Array.from({ length: last - first + 1 }, (_, index) =>
    Number(((first + index) * step).toPrecision(12)),
  );
}

/** 折れ線の道筋。null で線を切り、両隣が null の点は、点だけが見える長さ 0 の線にする。 */
export function linePath(
  values: (number | null)[],
  x: (index: number) => number,
  y: (value: number) => number,
): string {
  let drawing = false;
  let path = "";
  for (const [index, value] of values.entries()) {
    if (value === null) {
      drawing = false;
      continue;
    }
    const point = `${x(index).toFixed(1)},${y(value).toFixed(1)}`;
    path += drawing ? `L${point}` : `M${point}L${point}`;
    drawing = true;
  }
  return path;
}

/** 値の側の角だけを丸めた棒。 */
export function barPath(
  left: number,
  width: number,
  base: number,
  end: number,
): string {
  const radius = Math.min(4, width / 2, Math.abs(end - base));
  const inner = end + (end < base ? radius : -radius);
  const right = left + width;
  return `M${left},${base}V${inner}Q${left},${end} ${left + radius},${end}H${right - radius}Q${right},${end} ${right},${inner}V${base}Z`;
}
