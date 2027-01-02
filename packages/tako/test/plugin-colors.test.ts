import { themes } from "@yuske-nakajima/tako-plugin-kit";
import { expect, it } from "vitest";
import {
  KNOWN_COLORS,
  OTHER_COLORS,
  pluginColor,
} from "../src/web/pluginColors.js";

function luminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((start) => {
    const value = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [light = 0, dark = 0] = [luminance(a), luminance(b)].sort(
    (x, y) => y - x,
  );
  return (light + 0.05) / (dark + 0.05);
}

it.each([
  ...Object.entries(KNOWN_COLORS),
  ...OTHER_COLORS.map((color, index) => [`other ${index}`, color] as const),
])(
  "%s の色の上の文字は、明るい地でも暗い地でも読める濃さになる",
  (_name, color) => {
    for (const theme of ["light", "dark"] as const)
      expect(
        contrast(color[theme], themes[theme].color.background),
      ).toBeGreaterThanOrEqual(4.5);
  },
);

it("知らない名前にも、いつも同じ色を割り当てる", () => {
  expect(pluginColor("weather")).toBe(pluginColor("weather"));
  expect(OTHER_COLORS).toContain(pluginColor("constructor"));
});
