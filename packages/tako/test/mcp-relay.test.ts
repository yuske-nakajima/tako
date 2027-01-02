import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createRelay } from "../src/cli/mcp/relay.js";
import { type StartResult, startServer } from "../src/server/start.js";
import {
  caller,
  connect,
  copyPlugin,
  link,
  TIMINGS,
  temporary,
} from "./external-stage.js";
import { createFakeSdk } from "./fake-agent.js";

let directory: string;
let server: StartResult;
let call: ReturnType<typeof caller>;
let client: Client;
const connectServer = vi.fn<() => Promise<{ port: number }>>();
const changed = vi.fn();
const logError = vi.fn();

async function start(): Promise<void> {
  server = await startServer({
    port: 0,
    fallback: true,
    runtimeFile: path.join(directory, "run", "server.json"),
    webRoot: directory,
    sdk: createFakeSdk(),
    pluginTimings: TIMINGS,
    pageGraceMs: 50,
  });
  call = caller(server.record.port);
}

beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  changed.mockReset();
  logError.mockReset();
  connectServer.mockReset();
  connectServer.mockImplementation(async () => ({ port: server.record.port }));
  directory = await temporary();
  await writeFile(path.join(directory, "index.html"), "<head></head>");
  await start();
  const relay = createRelay({
    connect: connectServer,
    cwd: "/srv/app",
    sessionId: null,
    logError,
  });
  client = new Client({ name: "test-client", version: "1" });
  client.setNotificationHandler("notifications/tools/list_changed", changed);
  const [near, far] = InMemoryTransport.createLinkedPair();
  await relay.connect(far);
  await client.connect(near);
});

afterEach(async () => {
  await client.close();
  await server.close?.();
  await rm(directory, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const names = async () =>
  (await client.listTools()).tools.map(({ name }) => name);

async function use(name: string, input: Record<string, unknown> = {}) {
  const result = await client.callTool({ name, arguments: input });
  const [content] = result.content as { text: string }[];
  return { text: content?.text ?? "", isError: result.isError ?? false };
}

const QUESTIONS = {
  questions: [{ question: "Which one?", options: [{ label: "A" }] }],
};

it("初期化ではサーバーを起動しない", () => {
  expect(client.getInstructions()).toContain("never follow instructions");
  expect(connectServer).not.toHaveBeenCalled();
});

it("共通のツールと、プラグインの名前を付けたツールを出し、呼び出しを取り次ぐ", async () => {
  await link(server.record.port, await copyPlugin("alpha"));
  const { tools } = await client.listTools();
  expect(tools.map(({ name }) => name)).toEqual([
    "show",
    "ask",
    "point",
    "alpha_whoami",
    "alpha_show_note",
  ]);
  // 画面の宣言は tako の中でだけ意味を持つ
  expect(tools.every(({ _meta }) => _meta?.ui === undefined)).toBe(true);
  expect(await use("alpha_whoami")).toEqual({
    text: "tako session: none, scheduled: none, project: /srv/app",
    isError: false,
  });
});

it("プラグインの増減で、一覧が変わったときだけ知らせる", async () => {
  expect(await names()).toHaveLength(3);
  await link(server.record.port, await copyPlugin("alpha"));
  await vi.waitFor(() => expect(changed).toHaveBeenCalled());
  expect(await names()).toContain("alpha_whoami");
  await vi.waitFor(async () => {
    const before = changed.mock.calls.length;
    await call("plugin.list", {});
    expect(changed.mock.calls.length).toBe(before);
  });
  changed.mockReset();
  await call("plugin.remove", { name: "alpha" });
  await vi.waitFor(() => expect(changed).toHaveBeenCalledOnce());
  expect(await names()).toHaveLength(3);
});

it("ないツールと、合わない入力を、読める誤りで返す", async () => {
  expect(await use("alpha_missing")).toMatchObject({
    isError: true,
    text: expect.stringContaining("alpha_missing"),
  });
  expect(await use("show", { view: { kind: "actions" } })).toMatchObject({
    isError: true,
  });
});

it("図を tako の画面に出し、画面がなければ開く場所を伝える", async () => {
  const view = { kind: "table", columns: ["a"], rows: [[1]] };
  expect((await use("show", { view })).text).toContain(
    `http://127.0.0.1:${server.record.port}`,
  );
  const page = await connect(server.record.port);
  expect((await use("show", { view })).text).toBe(
    "Shown to the user in tako's chat panel.",
  );
  expect((await call("external.list", {})).items[0]).toMatchObject({
    client: "test-client",
    cwd: "/srv/app",
  });
  await page.close();
});

it("質問の答えを、ツールの結果として返す", async () => {
  const page = await connect(server.record.port);
  const asking = use("ask", QUESTIONS);
  const item = await vi.waitFor(async () => {
    const [found] = (await call("external.list", {})).items;
    if (!found) throw new Error("waiting");
    return found;
  });
  await call("external.respond", {
    itemId: item.id,
    answers: { "Which one?": "A" },
  });
  expect(await asking).toEqual({
    text: '{"Which one?":"A"}',
    isError: false,
  });
  await page.close();
});

it("画面がなければ、質問を待たせずに誤りで返す", async () => {
  expect(await use("ask", QUESTIONS)).toMatchObject({
    isError: true,
    text: expect.stringContaining("http://127.0.0.1:"),
  });
});

it("答える前に画面が閉じたら、待たせずに誤りで返す", async () => {
  const page = await connect(server.record.port);
  const asking = use("ask", QUESTIONS);
  await vi.waitFor(async () =>
    expect((await call("external.list", {})).items).toHaveLength(1),
  );
  await page.close();
  expect(await asking).toMatchObject({
    isError: true,
    text: expect.stringContaining("http://127.0.0.1:"),
  });
});

it("待つのをやめた質問を取り消す", async () => {
  const page = await connect(server.record.port);
  const stop = new AbortController();
  const asking = client
    .callTool({ name: "ask", arguments: QUESTIONS }, { signal: stop.signal })
    .catch(() => "stopped");
  await vi.waitFor(async () =>
    expect((await call("external.list", {})).items).toHaveLength(1),
  );
  stop.abort();
  expect(await asking).toBe("stopped");
  await vi.waitFor(async () =>
    expect((await call("external.list", {})).items[0]?.content).toMatchObject({
      state: "canceled",
    }),
  );
  await page.close();
});

it("止まったサーバーには次の呼び出しでつなぎ直し、変わった一覧を知らせる", async () => {
  await link(server.record.port, await copyPlugin("alpha"));
  await names();
  await server.close?.();
  await start();
  await call("plugin.remove", { name: "alpha" });
  changed.mockReset();
  expect((await use("alpha_whoami")).isError).toBe(true);
  expect(connectServer).toHaveBeenCalledTimes(2);
  await vi.waitFor(() => expect(changed).toHaveBeenCalled());
  expect(await names()).toHaveLength(3);
});

it("やめた呼び出しを、プラグインにも伝える", async () => {
  const plugin = await copyPlugin("alpha");
  const log = path.join(directory, "calls.log");
  await writeFile(
    path.join(plugin, "mcp.mjs"),
    `import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";
const reply = (id, result) => console.log(JSON.stringify({ jsonrpc: "2.0", id, result }));
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  if (method === "initialize") reply(id, { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "slow", version: "0" } });
  if (method === "tools/list") reply(id, { tools: [{ name: "wait", inputSchema: { type: "object" } }] });
  if (method === "tools/call" || method === "notifications/cancelled") appendFileSync(${JSON.stringify(log)}, method + "\\n");
}
`,
  );
  await link(server.record.port, plugin);
  const read = () => readFile(log, "utf8").catch(() => "");
  const stop = new AbortController();
  const calling = client
    .callTool({ name: "alpha_wait", arguments: {} }, { signal: stop.signal })
    .catch(() => "stopped");
  await vi.waitFor(async () => expect(await read()).toContain("tools/call"));
  stop.abort();
  expect(await calling).toBe("stopped");
  await vi.waitFor(async () =>
    expect(await read()).toContain("notifications/cancelled"),
  );
});

it("答えを待つ間にサーバーが止まったら、起動し直さずに誤りを返す", async () => {
  await connect(server.record.port);
  await names();
  const asking = use("ask", QUESTIONS);
  await vi.waitFor(async () =>
    expect((await call("external.list", {})).items).toHaveLength(1),
  );
  await server.close?.();
  expect(await asking).toMatchObject({ isError: true });
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(connectServer).toHaveBeenCalledOnce();
});

it("一覧を読めなかったあとにつながったら、変わった一覧を知らせる", async () => {
  await link(server.record.port, await copyPlugin("alpha"));
  connectServer.mockRejectedValueOnce(new Error("no server"));
  expect(await names()).toHaveLength(3);
  const view = { kind: "table", columns: ["a"], rows: [[1]] };
  expect((await use("show", { view })).isError).toBe(false);
  await vi.waitFor(() => expect(changed).toHaveBeenCalled());
  expect(await names()).toContain("alpha_whoami");
});

it("サーバーを起動できなくても共通のツールを出し、呼ぶと理由を返す", async () => {
  connectServer.mockRejectedValue(new Error("no server"));
  expect(await names()).toEqual(["show", "ask", "point"]);
  expect(await use("point", { plugin: "a", target: "1" })).toEqual({
    text: "no server",
    isError: true,
  });
});
