import { spawnSync } from "node:child_process";
import {
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { callServer } from "../src/server/probe.js";
import {
  readRuntimeRecord,
  removeRuntimeRecord,
  withRuntimeLock,
} from "../src/server/runtime-record.js";
import { type StartResult, startServer } from "../src/server/start.js";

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
  respond: (request: IncomingMessage, response: ServerResponse) => void = (
    _request,
    response,
  ) => {
    response.end("{}");
  },
): Promise<number> {
  const server = createServer(respond);
  others.push(server);
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error();
  return address.port;
}

function deadProcess(): number {
  return spawnSync(process.execPath, ["--eval", ""]).pid;
}

beforeEach(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), "tako-start-"));
  runtimeFile = path.join(directory, "run", "server.json");
  await writeFile(
    path.join(directory, "index.html"),
    "<head><title>tako</title></head>",
  );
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
  expect(await readdir(path.dirname(runtimeFile))).toEqual([
    "server.json.lock",
  ]);
});

it("停止の操作で、記録を消してから終了を知らせる", async () => {
  const onShutdown = vi.fn();
  const { record } = await start({ onShutdown });
  await callServer(
    record.port,
    "server.shutdown",
    { instanceId: record.instanceId },
    5_000,
  );
  await vi.waitFor(() => expect(onShutdown).toHaveBeenCalledOnce());
  expect(await readRuntimeRecord(runtimeFile)).toBeNull();
});

it("同時に起動しても 1 つだけが残り、ほかは残ったほうの記録を返す", async () => {
  const results = await Promise.all([start(), start(), start()]);
  expect(results.filter(({ close }) => close !== null)).toHaveLength(1);
  expect(new Set(results.map(({ record }) => record.port)).size).toBe(1);
});

it("同じポートを指定して同時に起動しても、残ったほうの記録を返す", async () => {
  const port = await occupyPort();
  others.pop()?.close();
  const options = { port, fallback: false };
  const results = await Promise.all([start(options), start(options)]);
  expect(results.filter(({ close }) => close !== null)).toHaveLength(1);
  expect(results.map(({ record }) => record.port)).toEqual([port, port]);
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
  const other = await start({ runtimeFile: path.join(directory, "other") });
  const stale = [
    // 誰も待ち受けていない
    first.record,
    // 別の tako が同じポートを使っている
    { ...first.record, port: other.record.port },
    // プロセスが終わり、別のサーバーが同じポートを使っている
    { ...first.record, port: await occupyPort(), pid: deadProcess() },
  ].map((record) => JSON.stringify(record));
  for (const text of [...stale, "{"]) {
    await writeFile(runtimeFile, text);
    const { record, close } = await start();
    expect(close).not.toBeNull();
    expect(JSON.parse(await readFile(runtimeFile, "utf8"))).toEqual(record);
    await close?.();
  }
});

it.each([
  ["応答しない", () => undefined],
  [
    "誤った応答を返す",
    (_request: IncomingMessage, response: ServerResponse) => {
      response.writeHead(502).end();
    },
  ],
])(
  "プロセスが残り、%sサーバーの記録は消さずに失敗する",
  async (_name, respond) => {
    const { record, close } = await start();
    await close?.();
    const doubtful = { ...record, port: await occupyPort(respond) };
    await writeFile(runtimeFile, JSON.stringify(doubtful));
    await expect(start()).rejects.toThrow(
      `tako でなければ ${runtimeFile} を消して`,
    );
    expect(await readRuntimeRecord(runtimeFile)).toEqual(doubtful);
  },
);

it("閉じる途中で接続を切るサーバーは、閉じ終わるのを待って置き換える", async () => {
  const { record, close } = await start();
  await close?.();
  const port = await occupyPort((request) => {
    request.socket.destroy();
    setTimeout(() => others.at(-1)?.close(), 100);
  });
  await writeFile(runtimeFile, JSON.stringify({ ...record, port }));
  expect((await start()).close).not.toBeNull();
});

it("別のサーバーの記録は消さない", async () => {
  const { record } = await start();
  await removeRuntimeRecord(runtimeFile, "other");
  expect(await readRuntimeRecord(runtimeFile)).toEqual(record);
});

it("記録のロックは、失敗しても次に渡る", async () => {
  await expect(
    withRuntimeLock(runtimeFile, () => Promise.reject(new Error("failed"))),
  ).rejects.toThrow("failed");
  const order: string[] = [];
  await Promise.all(
    ["a", "b"].map((name) =>
      withRuntimeLock(runtimeFile, async () => {
        order.push(name);
        await new Promise((resolve) => setTimeout(resolve, 50));
        order.push(name);
      }),
    ),
  );
  expect(order[0]).toBe(order[1]);
  expect(order[2]).toBe(order[3]);
});
