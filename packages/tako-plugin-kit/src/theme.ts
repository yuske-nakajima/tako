/** テーマの名前。 */
export type ThemeName = "light" | "dark";

/** 明暗で値が変わる色。 */
export interface ThemeColors {
  /** 画面の地。 */
  background: string;
  /** カードやペインなど、地から一段上がった面。 */
  surface: string;
  /** 本文の文字。 */
  text: string;
  /** 補足の文字。 */
  textMuted: string;
  /** 区切りの線。 */
  border: string;
  /** シンボルと、操作できる部品の色。 */
  brand: string;
  /** brand の上に載せる文字。 */
  onBrand: string;
  /** 失敗を示す文字。 */
  danger: string;
  /** 成功を示す文字。 */
  success: string;
  /** 動いている最中を示す文字。 */
  warning: string;
}

/** 明暗で値が変わる影。 */
export interface ThemeShadows {
  /** 地から少し浮いた面。 */
  raised: string;
  /** ほかの面に重なる面。 */
  overlay: string;
}

/** 明暗のどちらかのテーマ。 */
export interface Theme {
  name: ThemeName;
  color: ThemeColors;
  shadow: ThemeShadows;
}

export const themes: Record<ThemeName, Theme> = {
  light: {
    name: "light",
    color: {
      background: "#ffffff",
      surface: "#f1f7fa",
      text: "#0f1d26",
      textMuted: "#536572",
      border: "#d2e1e9",
      brand: "#0a6aa1",
      onBrand: "#ffffff",
      danger: "#b4232f",
      success: "#16714f",
      warning: "#8a5a00",
    },
    shadow: {
      raised: "0 1px 2px rgb(15 29 38 / 0.08), 0 1px 3px rgb(15 29 38 / 0.06)",
      overlay:
        "0 8px 24px rgb(15 29 38 / 0.14), 0 2px 6px rgb(15 29 38 / 0.08)",
    },
  },
  dark: {
    name: "dark",
    color: {
      background: "#0c151b",
      surface: "#142028",
      text: "#ecf4f8",
      textMuted: "#98aab6",
      border: "#293b47",
      brand: "#5ec2f0",
      onBrand: "#0c151b",
      danger: "#ff8a95",
      success: "#5fd4a6",
      warning: "#f2c14e",
    },
    shadow: {
      raised: "0 1px 2px rgb(0 0 0 / 0.4)",
      overlay: "0 8px 24px rgb(0 0 0 / 0.5), 0 2px 6px rgb(0 0 0 / 0.3)",
    },
  },
};

/** 明暗で変わらない文字の値。 */
export const typography = {
  family: {
    sans: 'system-ui, -apple-system, "Segoe UI", "Hiragino Sans", "Noto Sans JP", sans-serif',
    mono: 'ui-monospace, "SF Mono", Menlo, Consolas, "Noto Sans Mono", monospace',
  },
  /** px。 */
  size: { xs: 11, sm: 12, md: 14, lg: 16, xl: 20, xxl: 28 },
  weight: { regular: 400, medium: 500, bold: 700 },
  lineHeight: { tight: 1.25, normal: 1.6 },
} as const;

/** 余白。px。4 の倍数。 */
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;

/** 角丸。px。button はボタンの角に使う。 */
export const radius = {
  sm: 4,
  button: 6,
  md: 8,
  lg: 12,
  full: 9999,
} as const;

/** 動き。時間は ms。 */
export const motion = {
  duration: { short: 150, medium: 300, long: 600, loop: 2400 },
  /** CSS の transition に使う曲線。anime.js には同じ値を `cubicBezier()` で渡す。 */
  easing: {
    standard: [0.2, 0, 0, 1],
    enter: [0, 0, 0, 1],
    exit: [0.3, 0, 1, 1],
    /** 行き過ぎてから戻る。小さい部品が収まる動きに使う。 */
    spring: [0.3, 1.5, 0.5, 1],
  },
  /** 動きを減らす設定のときの時間。0 は止めることを表す。 */
  reducedDuration: { short: 0, medium: 0, long: 0, loop: 0 },
} as const;

export type EasingName = keyof typeof motion.easing;
export type DurationName = keyof typeof motion.duration;

/** CSS の `cubic-bezier()` の文字列にする。 */
export function cssEasing(name: EasingName): string {
  return `cubic-bezier(${motion.easing[name].join(", ")})`;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** 明暗で変わる値を、`--tako-` で始まる CSS 変数にする。 */
export function themeVariables(theme: Theme): Record<string, string> {
  const variables: Record<string, string> = {};
  for (const [key, value] of Object.entries(theme.color))
    variables[`--tako-color-${kebab(key)}`] = value;
  for (const [key, value] of Object.entries(theme.shadow))
    variables[`--tako-shadow-${kebab(key)}`] = value;
  return variables;
}

/** 明暗で変わらない値を、`--tako-` で始まる CSS 変数にする。 */
export function staticVariables(): Record<string, string> {
  const variables: Record<string, string> = {};
  for (const [key, value] of Object.entries(typography.family))
    variables[`--tako-font-${key}`] = value;
  for (const [key, value] of Object.entries(typography.size))
    variables[`--tako-font-size-${key}`] = `${value}px`;
  for (const [key, value] of Object.entries(typography.weight))
    variables[`--tako-font-weight-${key}`] = String(value);
  for (const [key, value] of Object.entries(typography.lineHeight))
    variables[`--tako-line-height-${key}`] = String(value);
  for (const [key, value] of Object.entries(space))
    variables[`--tako-space-${key}`] = `${value}px`;
  for (const [key, value] of Object.entries(radius))
    variables[`--tako-radius-${key}`] = `${value}px`;
  for (const [key, value] of Object.entries(motion.duration))
    variables[`--tako-duration-${key}`] = `${value}ms`;
  for (const key of Object.keys(motion.easing) as EasingName[])
    variables[`--tako-easing-${key}`] = cssEasing(key);
  return variables;
}

function block(selector: string, variables: Record<string, string>): string {
  const lines = Object.entries(variables).map(
    ([name, value]) => `  ${name}: ${value};`,
  );
  return `${selector} {\n${lines.join("\n")}\n}`;
}

/**
 * トークンを CSS にする。
 * 既定は OS の明暗に従い、`data-tako-theme="light"` か `"dark"` を付けた要素はその値に固定する。
 * 動きを減らす設定では、時間の変数を 0 にする。
 */
export function themeCss(): string {
  const reduced = Object.fromEntries(
    Object.entries(motion.reducedDuration).map(([key, value]) => [
      `--tako-duration-${key}`,
      `${value}ms`,
    ]),
  );
  return [
    block(":root", {
      "color-scheme": "light",
      ...staticVariables(),
      ...themeVariables(themes.light),
    }),
    `@media (prefers-color-scheme: dark) {\n${block(":root", {
      "color-scheme": "dark",
      ...themeVariables(themes.dark),
    })}\n}`,
    block('[data-tako-theme="light"]', {
      "color-scheme": "light",
      ...themeVariables(themes.light),
    }),
    block('[data-tako-theme="dark"]', {
      "color-scheme": "dark",
      ...themeVariables(themes.dark),
    }),
    `@media (prefers-reduced-motion: reduce) {\n${block(":root", reduced)}\n}`,
  ].join("\n\n");
}
