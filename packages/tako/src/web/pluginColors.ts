import type { ThemeName } from "@yuske-nakajima/tako-plugin-kit";

/** 明るい地と暗い地で使う、プラグインの色。上に載せる文字は、画面の地の色にする。 */
export type PluginColor = Record<ThemeName, string>;

/** 名前で決めた色。値はデジタル庁デザインシステムの色から選んでいる。 */
export const KNOWN_COLORS: Record<string, PluginColor> = {
  markdown: { light: "#0055ad", dark: "#97d3ff" },
  todo: { light: "#197a4b", dark: "#71c598" },
  "git-graph": { light: "#c74700", dark: "#ffa66d" },
  db: { light: "#6f23d0", dark: "#cda6ff" },
  terminal: { light: "#4d4d4d", dark: "#cccccc" },
  editor: { light: "#006f83", dark: "#79e2f2" },
};

/** 名前で決めていないプラグインに割り当てる色。 */
export const OTHER_COLORS: readonly PluginColor[] = [
  { light: "#8b008b", dark: "#ff8eff" },
  { light: "#507500", dark: "#ade830" },
  { light: "#ce0000", dark: "#ff9696" },
  { light: "#927200", dark: "#ffd43d" },
];

/** プラグインの色。知らない名前にも、名前から決まる同じ色をいつも割り当てる。 */
export function pluginColor(name: string): PluginColor {
  if (Object.hasOwn(KNOWN_COLORS, name))
    return KNOWN_COLORS[name] as PluginColor;
  let sum = 0;
  for (const letter of name)
    sum = (sum * 31 + (letter.codePointAt(0) ?? 0)) >>> 0;
  return OTHER_COLORS[sum % OTHER_COLORS.length] as PluginColor;
}
