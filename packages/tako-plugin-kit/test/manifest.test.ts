import { describe, expect, it } from "vitest";
import {
  PLUGIN_CONTRACT_VERSION,
  type PluginManifest,
  validateManifest,
} from "../src/index.js";

it("宣言の全項目と、必須の項目だけの宣言を型で表せる", () => {
  const full = {
    contract: PLUGIN_CONTRACT_VERSION,
    server: { command: "node", args: ["dist/server.js"] },
    views: [{ path: "/", title: "Sample" }],
    navigate: { method: "sample.navigate", styles: ["pulse"] },
    highlight: {
      method: "sample.highlight",
      styles: ["pulse", "trace", "zoom"],
    },
    access: "write",
    data: true,
    schedules: [{ name: "daily", prompt: "Summarize", tools: ["list"] }],
    renderers: [{ tool: "Bash", command: "sample", path: "/render" }],
  } satisfies PluginManifest;
  const minimal: PluginManifest = { contract: 1, access: "read" };
  // @ts-expect-error 対応しない版は型で弾く
  const unsupported: PluginManifest = { contract: 2, access: "read" };

  expect(full.contract).toBe(minimal.contract);
  expect(unsupported.contract).not.toBe(PLUGIN_CONTRACT_VERSION);
});

describe("validateManifest", () => {
  const minimal = { contract: 1, access: "read" };

  it("正しい宣言を受け付ける", () => {
    expect(validateManifest(minimal)).toEqual({ ok: true, manifest: minimal });
    const full = {
      contract: 1,
      server: { command: "node", args: ["dist/server.js"] },
      views: [{ path: "/", title: "Sample" }],
      navigate: { method: "sample.navigate", styles: ["pulse"] },
      access: "write",
      data: true,
      schedules: [{ name: "daily", prompt: "Summarize", tools: ["list"] }],
      renderers: [{ tool: "Bash", command: "sample", path: "/render" }],
      events: ["session", "tool"],
    };
    expect(validateManifest(full).ok).toBe(true);
  });

  it("対応しない contract を、版を示して断る", () => {
    const result = validateManifest({ contract: 2, access: "read" });
    expect(result).toEqual({
      ok: false,
      errors: [expect.stringContaining("contract 2 に対応していません")],
    });
  });

  it("定期実行の、重なる名前、長い名前、見えない文字を断り、指示の改行は受ける", () => {
    const schedule = { name: "Report", prompt: "First\n\tSecond", tools: [] };
    const errorsOf = (...schedules: unknown[]) => {
      const result = validateManifest({ ...minimal, schedules });
      return result.ok ? [] : result.errors;
    };
    expect(errorsOf(schedule)).toEqual([]);
    expect(errorsOf(schedule, { ...schedule, name: " Report " })).toEqual([
      "schedules[1].name がほかの予定と同じです",
    ]);
    expect(errorsOf({ ...schedule, name: "x".repeat(81) })).toEqual([
      "schedules[0].name は 80 文字までです",
    ]);
    expect(
      errorsOf({
        name: "a\u200bb",
        prompt: "hidden\u202e",
        tools: ["Read\u001b"],
      }),
    ).toHaveLength(3);
  });

  it("表にないイベントの種類と、server のない events を断る", () => {
    const result = validateManifest({ ...minimal, events: ["keystroke"] });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toEqual([
      expect.stringContaining('"keystroke" は種類にありません'),
      "events を受け取るには server が要ります",
    ]);
  });

  it("知らない項目と形の違う項目を、それぞれ理由を付けて断る", () => {
    const result = validateManifest({
      contract: 1,
      access: "all",
      event: ["session"],
      server: { command: "" },
      views: [{ path: "index.html", title: "x" }],
      highlight: { method: "m", styles: ["blink"] },
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toEqual([
      "event は宣言の項目にありません",
      "access は read か write にしてください",
      "server.command を書いてください",
      "views[0].path は / から始め、// にしないでください",
      expect.stringContaining("highlight.styles"),
    ]);
  });

  it.each(["server.mjs\u200b", "\u061cnode", "a\ufeff"])(
    "幅のない文字を含む引数 %j を断る",
    (arg) => {
      expect(
        validateManifest({
          contract: 1,
          access: "read",
          server: { command: "node", args: [arg] },
        }).ok,
      ).toBe(false);
    },
  );

  it("別のホストを指せるパスを断る", () => {
    for (const path of ["//evil.example/pane", "/\\evil.example"]) {
      const result = validateManifest({
        contract: 1,
        access: "read",
        views: [{ path, title: "x" }],
        renderers: [{ tool: "Bash", path }],
      });
      expect(result.ok).toBe(false);
    }
  });

  it("renderers のツールとコマンドに、制御文字と向きを変える文字を許さない", () => {
    const result = validateManifest({
      contract: 1,
      access: "read",
      renderers: [
        { tool: "X\r\u001b[2K", path: "/a" },
        { tool: "Bash", command: "git\u202e", path: "/b" },
      ],
    });
    expect(result).toEqual({
      ok: false,
      errors: [
        "renderers[0].tool に制御文字を含めないでください",
        "renderers[1].command に制御文字を含めないでください",
      ],
    });
  });

  it("renderers の command は、Bash のプログラムの名前だけを受け付ける", () => {
    const result = validateManifest({
      contract: 1,
      access: "read",
      renderers: [
        { tool: "Bash", command: "git", path: "/a" },
        { tool: "Bash", command: "git log", path: "/b" },
        { tool: "Bash", command: "/usr/bin/git", path: "/c" },
        { tool: "Read", command: "git", path: "/d" },
      ],
    });
    expect(result).toEqual({
      ok: false,
      errors: [
        "renderers[1].command はプログラムの名前だけにしてください。空白、/、記号は含めません",
        "renderers[2].command はプログラムの名前だけにしてください。空白、/、記号は含めません",
        "renderers[3].command は tool が Bash のときだけ書けます",
      ],
    });
  });

  it("コマンドと引数に、制御文字と向きを変える文字を許さない", () => {
    const result = validateManifest({
      contract: 1,
      access: "read",
      server: {
        command: "node\u001b[2K",
        args: ["-c", "x\rshown", "\u202eevil", "server.mjs\u200b", "\u061c"],
      },
    });
    expect(result).toEqual({
      ok: false,
      errors: [
        "server.command に制御文字を含めないでください",
        "server.args に制御文字を含めないでください",
      ],
    });
  });
});
