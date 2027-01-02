import { describe, expect, it } from "vitest";
import {
  type ThemeName,
  themeCss,
  themes,
  themeVariables,
} from "../src/index.js";

/** WCAG 2.x の相対輝度。 */
function luminance(hex: string): number {
  const channels = [1, 3, 5].map((start) => {
    const value = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const [r = 0, g = 0, b = 0] = channels;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05);
}

describe.each<ThemeName>(["light", "dark"])("%s のテーマ", (name) => {
  const { color } = themes[name];

  it.each([
    ["text", "background"],
    ["text", "surface"],
    ["textMuted", "background"],
    ["textMuted", "surface"],
    ["brand", "background"],
    ["brand", "surface"],
    ["onBrand", "brand"],
    ["danger", "background"],
    ["success", "background"],
    ["warning", "background"],
  ] as const)("%s と %s のコントラスト比が WCAG AA の 4.5 以上", (fg, bg) => {
    expect(contrast(color[fg], color[bg])).toBeGreaterThanOrEqual(4.5);
  });

  it("色と影の変数の名前が、もう一方のテーマと揃っている", () => {
    const other = themes[name === "light" ? "dark" : "light"];
    expect(Object.keys(themeVariables(themes[name]))).toEqual(
      Object.keys(themeVariables(other)),
    );
  });
});

describe("themeCss", () => {
  const css = themeCss();

  it("OS の設定と data-tako-theme の両方で明暗を切り替える", () => {
    expect(css).toContain("@media (prefers-color-scheme: dark)");
    expect(css).toContain('[data-tako-theme="light"]');
    expect(css).toContain('[data-tako-theme="dark"]');
    expect(css.indexOf("prefers-color-scheme")).toBeLessThan(
      css.indexOf("data-tako-theme"),
    );
  });

  it("最も小さい文字、ボタンの角、弾む曲線を変数にする", () => {
    expect(css).toContain("--tako-font-size-xs: 11px;");
    expect(css).toContain("--tako-radius-button: 6px;");
    expect(css).toContain(
      "--tako-easing-spring: cubic-bezier(0.3, 1.5, 0.5, 1);",
    );
  });

  it("動きを減らす設定で、時間の変数を 0 にする", () => {
    const reduced = css.slice(css.indexOf("prefers-reduced-motion"));
    expect(reduced).toContain("--tako-duration-long: 0ms;");
    expect(reduced).toContain("--tako-duration-loop: 0ms;");
  });
});
