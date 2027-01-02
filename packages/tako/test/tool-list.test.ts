import { expect, it } from "vitest";
import { nameTools } from "../src/cli/mcp/tool-list.js";

it("画面の宣言は、古い書き方のものも外し、ほかの情報は残す", () => {
  const definition = {
    name: "show.note",
    inputSchema: { type: "object" as const },
    _meta: {
      ui: { resourceUri: "ui://a" },
      "ui/resourceUri": "ui://a",
      other: 1,
    },
  };
  const named = nameTools([{ plugin: "alpha", definition }]);
  expect(named.get("alpha_show_note")?.definition._meta).toEqual({ other: 1 });
});
