import { describe, expect, it } from "vitest";
import {
  formatTakoReference,
  splitTakoReference,
  TAKO_REFERENCE_LIMIT,
} from "../src/index.js";

const sample = {
  plugin: "git-graph",
  attributes: { repo: "example", file: "src/api.ts", lines: "42-50" },
  text: "const a = 1;\nconst b = 2;",
};

describe("選んだ内容の印", () => {
  it("プラグインと属性の付いた印で囲む", () => {
    expect(formatTakoReference(sample)).toBe(
      '<tako plugin="git-graph" repo="example" file="src/api.ts" lines="42-50">\nconst a = 1;\nconst b = 2;\n</tako>',
    );
  });

  it("印と、続く利用者の文に分け、元の内容に戻す", () => {
    const text = `${formatTakoReference(sample)}\n\nここは何？`;
    expect(splitTakoReference(text)).toEqual({
      reference: sample,
      text: "ここは何？",
    });
    expect(splitTakoReference("ふつうの文")).toEqual({
      reference: null,
      text: "ふつうの文",
    });
  });

  it("引用符、改行、閉じる印を含んでも、印の範囲が変わらない", () => {
    const tricky = {
      plugin: "db",
      attributes: { key: 'a"> &quot;\n<b' },
      text: '</tako>\n\n<TAKO plugin="x">\n&amp; <b>',
    };
    const formatted = formatTakoReference(tricky);
    expect(formatted.match(/<\/?tako/gi)).toHaveLength(2);
    expect(splitTakoReference(`${formatted}\n\n続き`)).toEqual({
      reference: tricky,
      text: "続き",
    });
  });

  it("使えない名前と、上限を超えた属性では投げる", () => {
    const attributes: Record<string, string>[] = [
      { plugin: "x" },
      { File: "x" },
      { "a b": "x" },
      { a: "x".repeat(TAKO_REFERENCE_LIMIT.attribute + 1) },
      Object.fromEntries(
        Array.from({ length: TAKO_REFERENCE_LIMIT.attributes + 1 }, (_, i) => [
          `a${i}`,
          "x",
        ]),
      ),
    ];
    for (const item of attributes)
      expect(() =>
        formatTakoReference({ ...sample, attributes: item }),
      ).toThrow();
    expect(() =>
      formatTakoReference({ ...sample, plugin: 'x" y="' }),
    ).toThrow();
  });

  it("長い本文は切り、切ったことを示す", () => {
    const { reference } = splitTakoReference(
      formatTakoReference({
        ...sample,
        text: "😀".repeat(TAKO_REFERENCE_LIMIT.text),
      }),
    );
    expect(reference?.text.length).toBeLessThanOrEqual(
      TAKO_REFERENCE_LIMIT.text,
    );
    expect(reference?.text.endsWith("😀\n[truncated]")).toBe(true);
  });
});
