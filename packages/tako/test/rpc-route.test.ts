import fastify from "fastify";
import { expect, it, vi } from "vitest";
import type { Commands } from "../src/server/commands.js";
import { registerRpcRoute } from "../src/server/rpc-route.js";

it("終わらない操作の間は空白を送り、終わったら結果を返す", async () => {
  const app = fastify();
  const effect = vi.fn();
  const execute: Commands["execute"] = async (_method, _params, effects) => {
    await new Promise((resolve) => setTimeout(resolve, 100));
    effects.push(effect);
    return { name: "notes" };
  };
  registerRpcRoute(app, { execute } as Commands, vi.fn(), 20);
  const response = await app.inject({
    method: "POST",
    url: "/rpc",
    headers: { "content-type": "application/json" },
    payload: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "plugin.install",
    }),
  });
  expect(response.statusCode).toBe(200);
  expect(response.headers["content-type"]).toContain("application/json");
  expect(response.body).toMatch(/^ {2,}\{/);
  expect(response.json()).toEqual({
    jsonrpc: "2.0",
    id: 1,
    result: { name: "notes" },
  });
  await vi.waitFor(() => expect(effect).toHaveBeenCalledOnce());
  await app.close();
});
