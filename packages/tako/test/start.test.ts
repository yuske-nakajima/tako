import {
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { createServer, type Server } from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { rpcEndpoint } from "../src/server/probe.js";
import {
  readRuntimeRecord,
  removeRuntimeRecord,
} from "../src/server/runtime-record.js";
import { type StartResult, startServer } from "../src/server/start.js";
import { rpcCall } from "../src/shared/rpc-client.js";

let directory: string;
let runtimeFile: string;
const servers: StartResult[] = [];
const others: Server[] = [];

async function start(
  options: Partial<Parameters<typeof startServer>[0]> = {},
): Promise<StartResult> {
  const server = await startServer({
    port: 0,
    fallback: true,
    runtimeFile,
    webRoot: directory,
    ...options,
  });
  servers.push(server);
  return server;
}

/** tako ではないサーバーが使っているポートを作る。 */
async function occupyPort(
  respond: Parameters<typeof createServer>[1] = (_request, response) => {
    response.end("{}");
  },
): Promise<number> {
  const server = createServer(respond ?? (() => undefined));
  others.push(server);
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error();
  return address.port;
}

beforeEach(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), "tako-start-"));
  runtimeFile = path.join(directory, "run", "server.json");
  await writeFile(path.join(directory, "index.html"), "<title>tako</title>");
});

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close?.();
  for (const server of others.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
  await rm(directory, { recursive: true, force: true });
});

it("127.0.0.1 で待ち受け、本人だけが読める記録を置き、閉じると消す", async () => {
  const { record, close } = await start();
  expect(await readRuntimeRecord(runtimeFile)).toEqual(record);
  expect((await stat(runtimeFile)).mode & 0o777).toBe(0o600);
  expect((await fetch(`http://127.0.0.1:${record.port}/`)).status).toBe(200);
  await close?.();
  expect(await readdir(path.dirname(runtimeFile))).toEqual([]);
});

it("停止の操作で、記録を消してから終了を知らせる", async () => {
  const onShutdown = vi.fn();
  const { record } = await start({ onShutdown });
  await rpcCall(
    "server.shutdown",
    { instanceId: record.instanceId },
    { endpoint: rpcEndpoint(record.port) },
  );
  await vi.waitFor(() => expect(onShutdown).toHaveBeenCalledOnce());
  expect(await readRuntimeRecord(runtimeFile)).toBeNull();
});

it("同時に起動しても 1 つだけが残り、ほかは残ったほうの記録を返す", async () => {
  const results = await Promise.all([start(), start(), start()]);
  expect(results.filter(({ close }) => close !== null)).toHaveLength(1);
  expect(new Set(results.map(({ record }) => record.port)).size).toBe(1);
});

it("使われているポートは、指定が厳密なら失敗し、そうでなければ避ける", async () => {
  const port = await occupyPort();
  await expect(start({ port, fallback: false })).rejects.toThrow(
    `ポート ${port} は使われています`,
  );
  expect(await readRuntimeRecord(runtimeFile)).toBeNull();
  const { record } = await start({ port });
  expect(record.port).not.toBe(port);
});

it("落ちたサーバーの記録と、壊れた記録は置き換える", async () => {
  const first = await start();
  await first.close?.();
  // 別のプロセスが同じポートを使っている状態も、落ちたものとして扱う
  const stale = { ...first.record, port: await occupyPort() };
  for (const text of [JSON.stringify(stale), "{"]) {
    await writeFile(runtimeFile, text);
    const { record, close } = await start();
    expect(close).not.toBeNull();
    expect(JSON.parse(await readFile(runtimeFile, "utf8"))).toEqual(record);
    await close?.();
  }
});

it("応答しないサーバーの記録は消さず、失敗する", async () => {
  const { record, close } = await start();
  await close?.();
  const port = await occupyPort(() => undefined);
  const hung = { ...record, port };
  await writeFile(runtimeFile, JSON.stringify(hung));
  await expect(start()).rejects.toThrow("応答しません");
  expect(await readRuntimeRecord(runtimeFile)).toEqual(hung);
});

it("別のサーバーの記録は消さない", async () => {
  const { record } = await start();
  await removeRuntimeRecord(runtimeFile, "other");
  expect(await readRuntimeRecord(runtimeFile)).toEqual(record);
  expect(await readdir(path.dirname(runtimeFile))).toEqual(["server.json"]);
});
