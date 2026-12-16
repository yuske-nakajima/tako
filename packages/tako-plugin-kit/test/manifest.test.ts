import { expect, it } from "vitest";
import { PLUGIN_CONTRACT_VERSION, type PluginManifest } from "../src/index.js";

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
