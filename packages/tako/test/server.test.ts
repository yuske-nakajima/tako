import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { request } from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { createApp } from "../src/server/app.js";
import { ChatManager } from "../src/server/chats.js";
import { type Commands, createCommands } from "../src/server/commands.js";
import { EventHub } from "../src/server/event-hub.js";
import { ExternalBoard } from "../src/server/external-board.js";
import { ExternalClients } from "../src/server/external-clients.js";
import { PluginEventHub } from "../src/server/plugin-events.js";
import { PluginManager } from "../src/server/plugins.js";
import { PointingHub } from "../src/server/pointing.js";
import { ScheduleManager } from "../src/server/schedules.js";
import { SessionManager } from "../src/server/sessions.js";
import { TerminalManager } from "../src/server/terminal.js";
import { RpcClientError, rpcCall } from "../src/shared/rpc-client.js";
import { RPC_ERROR } from "../src/shared/rpc-contract.js";
import { createFakeSdk, type FakeSdk, success } from "./fake-agent.js";

const INSTANCE_ID = "test-instance";
const PAGE_TOKEN = "test-page-token";

let directory: string;
let app: FastifyInstance;
let port: number;
let events: EventHub;
let sdk: FakeSdk;
let sessions: SessionManager;
let schedules: ScheduleManager;
let plugins: PluginManager;
let pointing: PointingHub;
const shutdown = vi.fn();
const logError = vi.fn();

async function start(commands: Commands): Promise<void> {
  app = await createApp({
    commands,
    events,
    externals: new EventHub(),
    webRoot: directory,
    pageToken: PAGE_TOKEN,
    logError,
  });
  await app.listen({ host: "127.0.0.1", port: 0 });
  const address = app.server.address();
  if (address === null || typeof address === "string") throw new Error();
  port = address.port;
}

beforeEach(async () => {
  shutdown.mockReset();
  logError.mockReset();
  directory = await mkdtemp(path.join(os.tmpdir(), "tako-server-"));
  await writeFile(
    path.join(directory, "index.html"),
    "<head><title>tako</title></head>",
  );
  await mkdir(path.join(directory, "assets"));
  await writeFile(path.join(directory, "assets", "app.js"), "export {};");
  events = new EventHub();
  sdk = createFakeSdk();
  sessions = await SessionManager.create({
    sdk,
    storeFile: path.join(directory, "sessions.json"),
    publish: (event) => events.publish(event),
    logError,
  });
  schedules = await ScheduleManager.create({
    storeFile: path.join(directory, "schedules.json"),
    sessions,
    publish: (event) => events.publish(event),
    logError,
    pluginState: () => "missing",
  });
  plugins = await PluginManager.create({
    configFile: path.join(directory, "config.json"),
    runDirectory: path.join(directory, "run"),
    dataDirectory: path.join(directory, "data"),
    pluginDirectory: path.join(directory, "plugins"),
    log: () => {},
    logError,
    onChange: () => {},
  });
  pointing = new PointingHub({
    plugin: (name) => plugins.pointing(name),
    publish: (event) => events.publish(event),
  });
  await start(
    createCommands({
      instanceId: INSTANCE_ID,
      shutdown,
      sessions,
      chats: new ChatManager({
        sessions,
        directory: path.join(directory, "chat"),
        logError: (error) => {
          throw error;
        },
      }),
      schedules,
      plugins,
      pointing,
      pluginEvents: new PluginEventHub({
        takoInstanceId: INSTANCE_ID,
        takoUrl: () => `http://127.0.0.1:${port}`,
        receivers: () => plugins.eventReceivers(),
      }),
      externals: new ExternalClients({
        plugins,
        isConnected: () => false,
        isScheduled: () => null,
        notify: () => {},
        logError,
      }),
      externalBoard: new ExternalBoard({
        publish: () => events.publish({ type: "external" }),
        answer: () => {},
        watched: () => false,
      }),
      sdk,
      terminals: new TerminalManager({
        load: async () => null,
        send: (connectionId, event) => events.sendTo(connectionId, event),
      }),
      isConnected: (connectionId) => events.has(connectionId),
      pageToken: PAGE_TOKEN,
      sandboxUrl: () => "http://127.0.0.1:4200/sandbox.html",
    }),
  );
});

afterEach(async () => {
  await schedules.stop();
  await sessions.shutdown();
  await app.close();
  await rm(directory, { recursive: true, force: true });
});

/** fetch は Host を変えられないため、http で送る。 */
function send(options: {
  path?: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}): Promise<{
  status: number;
  body: string;
  type: string | undefined;
  headers: Record<string, string | string[] | undefined>;
}> {
  return new Promise((resolve, reject) => {
    const outgoing = request(
      {
        host: "127.0.0.1",
        port,
        path: options.path ?? "/",
        method: options.method ?? "GET",
        headers: options.headers,
      },
      async (response) => {
        let body = "";
        for await (const chunk of response) body += chunk;
        resolve({
          status: response.statusCode ?? 0,
          body,
          type: response.headers["content-type"],
          headers: response.headers,
        });
      },
    );
    outgoing.once("error", reject);
    outgoing.end(options.body);
  });
}

function rpc(body: unknown, headers: Record<string, string> = {}) {
  return send({
    path: "/rpc",
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function connect(headers: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers });
    socket.once("open", () => {
      socket.close();
      resolve(101);
    });
    socket.once("unexpected-response", (outgoing, response) => {
      outgoing.destroy();
      resolve(response.statusCode ?? 0);
    });
    socket.once("error", reject);
  });
}

function upgradeRequest(target: string, origin: string): string {
  return [
    `GET ${target} HTTP/1.1`,
    `Host: 127.0.0.1:${port}`,
    `Origin: ${origin}`,
    "Connection: Upgrade",
    "Upgrade: websocket",
    "Sec-WebSocket-Version: 13",
    "Sec-WebSocket-Key: AAAAAAAAAAAAAAAAAAAAAA==",
    "\r\n",
  ].join("\r\n");
}

const HEALTH = { jsonrpc: "2.0", id: 1, method: "server.health" };

describe("Host の検証", () => {
  it.each([
    (port: number) => `127.0.0.1:${port}`,
    (port: number) => `localhost:${port}`,
    (port: number) => `LOCALHOST:${port}`,
  ])("待ち受けているホスト名とポートを通す: %#", async (host) => {
    const headers = { host: host(port) };
    expect((await send({ headers })).status).toBe(200);
    expect((await rpc(HEALTH, headers)).status).toBe(200);
    expect(await connect(headers)).toBe(101);
  });

  it.each([
    (port: number) => `attacker.example:${port}`,
    (port: number) => `127.0.0.1.attacker.example:${port}`,
    (port: number) => `attacker.example@127.0.0.1:${port}`,
    (port: number) => `127.0.0.1:${port + 1}`,
    () => "127.0.0.1",
  ])("ほかの Host を、どの入口でも拒否する: %#", async (host) => {
    const headers = { host: host(port) };
    expect((await send({ headers })).status).toBe(403);
    expect((await send({ headers, path: "/assets/app.js" })).status).toBe(403);
    expect((await send({ headers, path: "/missing" })).status).toBe(403);
    expect((await send({ headers, path: "/%zz" })).status).toBe(403);
    expect((await rpc(HEALTH, headers)).status).toBe(403);
    expect(await connect(headers)).toBe(403);
  });
});

it("Host のない要求を拒否する", async () => {
  const socket = net.connect(port, "127.0.0.1");
  socket.end("GET / HTTP/1.0\r\n\r\n");
  let response = "";
  for await (const chunk of socket) response += chunk;
  expect(response).toMatch(/^HTTP\/1\.1 403 /);
});

it.each(["/ws", "/missing", "/%zz"])(
  "受け付けなかった WebSocket の接続を、相手が閉じなくても閉じる: %s",
  async (target) => {
    const socket = net.connect(port, "127.0.0.1");
    socket.write(upgradeRequest(target, "https://attacker.example"));
    let response = "";
    for await (const chunk of socket) response += chunk;
    expect(response).toMatch(/^HTTP\/1\.1 403 /);
  },
);

describe("Origin の検証", () => {
  it("同じオリジンと、Origin のない接続を通す", async () => {
    expect(await connect({ origin: `http://127.0.0.1:${port}` })).toBe(101);
    expect(await connect({})).toBe(101);
  });

  it.each([
    () => "https://attacker.example",
    (port: number) => `https://127.0.0.1:${port}`,
    // プラグインの画面は、同じホスト名の別のポートで動く
    (port: number) => `http://127.0.0.1:${port + 1}`,
    (port: number) => `http://localhost:${port}`,
    () => "null",
  ])("ほかの Origin を拒否する: %#", async (origin) => {
    const headers = { origin: origin(port) };
    expect(await connect(headers)).toBe(403);
    expect((await rpc(HEALTH, headers)).status).toBe(403);
  });
});

it("不正な URL を、パスを返さずに拒否する", async () => {
  const response = await send({ path: "/%zz" });
  expect(response.status).toBe(400);
  expect(response.body).not.toContain("%zz");
});

it("close に応じない WebSocket の相手がいても、停止が終わる", async () => {
  const socket = net.connect(port, "127.0.0.1");
  socket.on("error", () => undefined);
  socket.write(upgradeRequest("/ws", `http://127.0.0.1:${port}`));
  await once(socket, "data");
  socket.pause();
  const started = Date.now();
  await app.close();
  expect(Date.now() - started).toBeLessThan(2_000);
  socket.destroy();
});

describe("画面の配信", () => {
  it("起動のあとにファイルが変わっても、起動時の内容を返す", async () => {
    await writeFile(path.join(directory, "index.html"), "changed");
    await rm(path.join(directory, "assets"), { recursive: true });
    expect((await send({})).body).toContain("<title>tako</title>");
    expect((await send({ path: "/assets/app.js" })).status).toBe(200);
  });

  it("画面に起動ごとのトークンを埋め込み、残さないよう指示する", async () => {
    const page = await send({});
    expect(page.body).toContain(
      `<meta name="tako-page-token" content="${PAGE_TOKEN}" />`,
    );
  });

  it.each(["/", "/assets/app.js"])(
    "ほかのページの枠の中に読み込ませない: %s",
    async (pathname) => {
      const { headers } = await send({ path: pathname });
      expect(headers["content-security-policy"]).toBe(
        "frame-ancestors 'none'; frame-src http://127.0.0.1:* http://localhost:*",
      );
      expect(headers["x-frame-options"]).toBe("DENY");
    },
  );

  it("画面とアセットを、種類を付けて返す", async () => {
    const page = await send({});
    expect(page.body).toContain("<title>tako</title>");
    expect(page.type).toContain("text/html");
    const asset = await send({ path: "/assets/app.js" });
    expect(asset.status).toBe(200);
    expect(asset.type).toContain("text/javascript");
  });

  it.each(["/schedules", "/sessions/abc-123"])(
    "画面の場所のパスにも、トークン入りの同じ画面を返す: %s",
    async (pathname) => {
      const page = await send({ path: pathname });
      expect(page.status).toBe(200);
      expect(page.type).toContain("text/html");
      expect(page.headers["cache-control"]).toBe("no-store");
      expect(page.body).toContain(
        `<meta name="tako-page-token" content="${PAGE_TOKEN}" />`,
      );
    },
  );

  it.each(["/sessions", "/sessions/a/b", "/unknown"])(
    "画面の場所でないパスには画面を返さない: %s",
    async (pathname) => {
      expect((await send({ path: pathname })).status).toBe(404);
    },
  );

  it.each(["/assets/../../package.json", "/assets/..%2f..%2fpackage.json"])(
    "配信する場所の外を返さない: %s",
    async (target) => {
      expect((await send({ path: target })).status).toBe(404);
    },
  );
});

describe("JSON-RPC", () => {
  it("共有クライアントから操作を呼べる", async () => {
    const endpoint = `http://127.0.0.1:${port}/rpc`;
    const health = await rpcCall("server.health", {}, { endpoint });
    expect(health).toMatchObject({ name: "tako", instanceId: INSTANCE_ID });
    await expect(
      rpcCall("server.shutdown", { instanceId: "other" }, { endpoint }),
    ).rejects.toThrow(RpcClientError);
    expect(shutdown).not.toHaveBeenCalled();
  });

  it("停止は、応答を返してから動かす", async () => {
    const response = await rpc({
      jsonrpc: "2.0",
      id: 1,
      method: "server.shutdown",
      params: { instanceId: INSTANCE_ID },
    });
    expect(JSON.parse(response.body).result).toEqual({ ok: true });
    await vi.waitFor(() => expect(shutdown).toHaveBeenCalledOnce());
  });

  it.each([
    ["{", -32700],
    [[], -32600],
    [{ id: 1, method: "server.health" }, -32600],
    [{ ...HEALTH, id: {} }, -32600],
    [{ ...HEALTH, method: "toString" }, -32601],
    [{ ...HEALTH, params: { extra: true } }, -32602],
    [{ ...HEALTH, params: [1] }, -32602],
  ])("誤った要求に標準のエラーを返す: %j", async (body, code) => {
    const response = await rpc(body);
    expect(response.status).toBe(200);
    expect(JSON.parse(response.body).error.code).toBe(code);
  });

  it("notification には応答せず、batch は順に処理して失敗のあとも続ける", async () => {
    const notification = { jsonrpc: "2.0", method: "missing" };
    expect(await rpc(notification)).toMatchObject({ status: 204, body: "" });
    expect(logError).toHaveBeenCalledOnce();

    const response = await rpc([
      { ...HEALTH, id: "a", method: "missing" },
      notification,
      { ...HEALTH, id: "b" },
    ]);
    const results = JSON.parse(response.body);
    expect(results.map((item: { id: string }) => item.id)).toEqual(["a", "b"]);
    expect(results[1].result.name).toBe("tako");
  });

  it("JSON 以外の Content-Type を拒否する", async () => {
    const response = await rpc(HEALTH, { "content-type": "text/plain" });
    expect(response.status).toBe(415);
  });

  it("予期しない失敗の詳細を、応答に含めず記録する", async () => {
    await app.close();
    const error = new Error("internal detail");
    await start({ execute: () => Promise.reject(error) });
    const response = await rpc(HEALTH);
    expect(JSON.parse(response.body).error.code).toBe(-32603);
    expect(response.body).not.toContain("internal detail");
    expect(logError).toHaveBeenCalledWith(error);
  });
});

describe("セッションの操作とイベント", () => {
  it("RPC で始めた会話の変化を、WebSocket のイベントで受け取る", async () => {
    const endpoint = `http://127.0.0.1:${port}/rpc`;
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const received: unknown[] = [];
    socket.on("message", (data) => received.push(JSON.parse(String(data))));
    await once(socket, "open");

    const created = sdk.nextQuery();
    const { sessionId } = await rpcCall(
      "session.start",
      { cwd: directory, prompt: "hello" },
      { endpoint },
    );
    const query = await created;
    query.emit(success);
    await vi.waitFor(() =>
      expect(received).toContainEqual(
        expect.objectContaining({
          type: "session",
          sessionId,
          state: expect.objectContaining({ status: "idle" }),
        }),
      ),
    );
    expect(received).toContainEqual({ type: "sessions" });
    const snapshot = await rpcCall("session.get", { sessionId }, { endpoint });
    expect(snapshot.entries).toMatchObject([{ kind: "user", text: "hello" }]);
    socket.close();
  });

  it.each([
    ["相対パス", "relative/dir"],
    ["存在しないディレクトリー", "/definitely/missing/dir"],
  ])("%s の cwd では始めない", async (_name, cwd) => {
    const endpoint = `http://127.0.0.1:${port}/rpc`;
    await expect(
      rpcCall("session.start", { cwd, prompt: "x" }, { endpoint }),
    ).rejects.toMatchObject({ code: -32602 });
    expect(sdk.queries).toEqual([]);
  });

  it("SDK に危険な許可を求めるモードでは始めない", async () => {
    const endpoint = `http://127.0.0.1:${port}/rpc`;
    await expect(
      rpcCall(
        "session.start",
        // @ts-expect-error 共有契約にないモードを送る
        { cwd: directory, prompt: "x", permissionMode: "bypassPermissions" },
        { endpoint },
      ),
    ).rejects.toMatchObject({ code: -32602 });
    expect(sdk.queries).toEqual([]);
  });

  it("モデルの一覧を返し、選んだモデルで始め、途中で変える", async () => {
    const endpoint = `http://127.0.0.1:${port}/rpc`;
    await expect(rpcCall("agent.models", {}, { endpoint })).resolves.toEqual({
      models: sdk.models,
    });
    await expect(
      rpcCall(
        "session.start",
        { cwd: directory, model: "--dangerous" },
        { endpoint },
      ),
    ).rejects.toMatchObject({ code: -32602 });
    const created = sdk.nextQuery();
    const { sessionId } = await rpcCall(
      "session.start",
      { cwd: directory, model: "sonnet" },
      { endpoint },
    );
    const query = await created;
    expect(query.options.model).toBe("sonnet");
    await rpcCall("session.setModel", { sessionId, model: null }, { endpoint });
    expect(query.models).toEqual([null]);
  });

  it("最初の発言なしで始め、cwd の概要を付けて会話を返す", async () => {
    const endpoint = `http://127.0.0.1:${port}/rpc`;
    const created = sdk.nextQuery();
    const { sessionId } = await rpcCall(
      "session.start",
      { cwd: directory },
      { endpoint },
    );
    const query = await created;
    expect(query.options.permissionMode).toBeNull();
    const snapshot = await rpcCall("session.get", { sessionId }, { endpoint });
    expect(snapshot.entries).toEqual([]);
    expect(snapshot.workspace).toMatchObject({ readable: true });
  });

  it("上限まで画像を添えた発言を受け付け、文も画像もない発言は受け付けない", async () => {
    const endpoint = `http://127.0.0.1:${port}/rpc`;
    const created = sdk.nextQuery();
    const { sessionId } = await rpcCall(
      "session.start",
      { cwd: directory, prompt: "hello" },
      { endpoint },
    );
    const query = await created;
    await query.nextInput();
    const data = "A".repeat(5 * 1024 * 1024);
    const images = Array.from({ length: 5 }, () => ({
      mediaType: "image/png" as const,
      data,
    }));
    await rpcCall(
      "session.send",
      { sessionId, text: "", images },
      { endpoint },
    );
    await query.nextInput();
    expect(query.receivedContent.at(-1)).toHaveLength(5);
    await expect(
      rpcCall("session.send", { sessionId, text: "  " }, { endpoint }),
    ).rejects.toMatchObject({ code: -32602 });
    await expect(
      rpcCall(
        "session.send",
        {
          sessionId,
          text: "x",
          images: Array.from({ length: 6 }, () => ({
            mediaType: "image/png" as const,
            data: "AAAA",
          })),
        },
        { endpoint },
      ),
    ).rejects.toMatchObject({ code: -32602 });
  });

  it("名前の変更、状態、コマンドの一覧を RPC で扱い、空の名前を断る", async () => {
    const endpoint = `http://127.0.0.1:${port}/rpc`;
    const created = sdk.nextQuery();
    const { sessionId } = await rpcCall(
      "session.start",
      { cwd: directory, prompt: "hi" },
      { endpoint },
    );
    await (await created).nextInput();
    sdk.recorded.add(sessionId);
    await rpcCall(
      "session.rename",
      { sessionId, title: " Notes " },
      { endpoint },
    );
    expect(sdk.renamed.get(sessionId)).toBe("Notes");
    await expect(
      rpcCall("session.rename", { sessionId, title: "  " }, { endpoint }),
    ).rejects.toMatchObject({ code: -32602 });
    expect(
      (await rpcCall("session.status", { sessionId }, { endpoint })).account
        ?.subscriptionType,
    ).toBe("max");
    expect(
      (await rpcCall("session.commands", { sessionId }, { endpoint })).commands,
    ).toHaveLength(1);
    expect(await rpcCall("session.place", { sessionId }, { endpoint })).toEqual(
      { cwd: directory },
    );
    await rpcCall("session.star", { sessionId, starred: true }, { endpoint });
    expect((await rpcCall("session.list", {}, { endpoint })).starred).toEqual([
      sessionId,
    ]);
    await expect(
      rpcCall(
        "session.star",
        { sessionId: "nope", starred: true },
        { endpoint },
      ),
    ).rejects.toMatchObject({ code: -32002 });
  });

  it("ないセッションへの操作を notFound で返す", async () => {
    const endpoint = `http://127.0.0.1:${port}/rpc`;
    await expect(
      rpcCall("session.send", { sessionId: "nope", text: "x" }, { endpoint }),
    ).rejects.toMatchObject({ code: -32002 });
  });
});

describe("! とターミナルのトークン", () => {
  it.each([
    ["shell.run", { sessionId: "s", command: "ls" }],
    ["shell.stop", { sessionId: "s", runId: "r" }],
    [
      "terminal.open",
      { sessionId: "s", connectionId: "c", cols: 80, rows: 24 },
    ],
    ["terminal.write", { terminalId: "t", data: "x" }],
    ["terminal.resize", { terminalId: "t", cols: 80, rows: 24 }],
    ["terminal.close", { terminalId: "t" }],
  ])("%s は、トークンが違えば何もせずに拒否する", async (method, params) => {
    for (const token of ["wrong", ""]) {
      const response = await rpc({
        jsonrpc: "2.0",
        id: 1,
        method,
        params: { ...params, token },
      });
      expect(JSON.parse(response.body).error.code).toBe(-32004);
    }
    const missing = await rpc({ jsonrpc: "2.0", id: 1, method, params });
    expect(JSON.parse(missing.body).error.code).toBe(-32602);
  });

  it("ターミナルは、開いている画面の接続にだけ結び付けて開く", async () => {
    const response = await rpc({
      jsonrpc: "2.0",
      id: 1,
      method: "terminal.open",
      params: {
        sessionId: "s",
        connectionId: "closed-connection",
        cols: 80,
        rows: 24,
        token: PAGE_TOKEN,
      },
    });
    expect(JSON.parse(response.body).error.code).toBe(-32002);
  });

  it("PTY を読み込めない環境では、ターミナルを開けないと示す", async () => {
    const endpoint = `http://127.0.0.1:${port}/rpc`;
    const status = await rpcCall("agent.status", {}, { endpoint });
    expect(status.terminal).toBe(false);
  });
});

describe("定期実行", () => {
  const endpoint = () => `http://127.0.0.1:${port}/rpc`;
  const fields = {
    name: "Daily check",
    prompt: "Check the build",
    tools: null,
    frequency: { kind: "daily" as const, time: "09:00" },
    enabled: true,
  };

  it("登録、一覧、書き換え、削除ができ、変化をイベントで知らせる", async () => {
    const { scheduleId } = await rpcCall(
      "schedule.create",
      { ...fields, cwd: directory },
      { endpoint: endpoint() },
    );
    const listed = await rpcCall("schedule.list", {}, { endpoint: endpoint() });
    expect(listed.schedules).toMatchObject([
      { id: scheduleId, name: "Daily check", cwd: directory, plugin: null },
    ]);
    await rpcCall(
      "schedule.update",
      { scheduleId, enabled: false },
      { endpoint: endpoint() },
    );
    expect(schedules.list()[0]?.nextRunAt).toBeNull();
    await rpcCall("schedule.delete", { scheduleId }, { endpoint: endpoint() });
    expect(schedules.list()).toEqual([]);
  });

  it.each([
    ["相対パスの cwd", { cwd: "relative" }],
    ["5 分より短い間隔", { frequency: { kind: "interval", minutes: 1 } }],
    ["時刻の形が違う", { frequency: { kind: "daily", time: "9:00" } }],
    ["空の名前", { name: "  " }],
  ])("%s を拒否する", async (_label, override) => {
    await expect(
      rpcCall(
        "schedule.create",
        { ...fields, cwd: directory, ...override } as never,
        { endpoint: endpoint() },
      ),
    ).rejects.toMatchObject({ code: -32602 });
  });

  it("知らない予定の操作は、見つからないと返す", async () => {
    await expect(
      rpcCall(
        "schedule.run",
        { scheduleId: "missing" },
        { endpoint: endpoint() },
      ),
    ).rejects.toMatchObject({ code: -32002 });
  });
});

describe("プラグインの操作", () => {
  const endpoint = () => `http://127.0.0.1:${port}/rpc`;
  const fixture = fileURLToPath(
    new URL("fixtures/minimal-plugin", import.meta.url),
  );

  it("追加の前に行うことを示し、確認した内容で追加して、外せる", async () => {
    const disclosure = await rpcCall(
      "plugin.inspect",
      { path: fixture },
      { endpoint: endpoint() },
    );
    expect(disclosure).toEqual({
      name: "minimal",
      path: fixture,
      command: ["node", "server.mjs"],
      access: "read",
      events: [],
      mcp: [["node", ["$", "{CLAUDE_PLUGIN_ROOT}/mcp.mjs"].join("")]],
      automatic: [],
      renderers: [{ tool: "Bash", command: "echo", path: "/render" }],
      schedules: [],
      enabledSchedules: [],
    });
    await rpcCall(
      "plugin.link",
      {
        path: fixture,
        approved: {
          name: "minimal",
          command: ["node", "server.mjs"],
          access: "read",
          events: [],
          mcp: [["node", ["$", "{CLAUDE_PLUGIN_ROOT}/mcp.mjs"].join("")]],
          automatic: [],
          renderers: [{ tool: "Bash", command: "echo", path: "/render" }],
          schedules: [],
        },
      },
      { endpoint: endpoint() },
    );
    const { plugins: listed } = await rpcCall(
      "plugin.list",
      {},
      { endpoint: endpoint() },
    );
    expect(listed).toMatchObject([{ name: "minimal", path: fixture }]);
    // 画面を持つツール、画面のリソース、画面から呼べるツールを、RPC で扱える
    expect(
      await rpcCall(
        "plugin.appTool",
        { plugin: "minimal", tool: "show_note" },
        { endpoint: endpoint() },
      ),
    ).toEqual({
      tool: {
        resourceUri: "ui://minimal/note.html",
        app: true,
        confirm: false,
      },
    });
    expect(
      (
        await rpcCall(
          "plugin.readAppResource",
          { plugin: "minimal", uri: "ui://minimal/note.html" },
          { endpoint: endpoint() },
        )
      ).html,
    ).toContain("ui/initialize");
    expect(
      await rpcCall(
        "plugin.callAppTool",
        {
          plugin: "minimal",
          tool: "echo",
          arguments: { text: "hi" },
          confirmed: false,
        },
        { endpoint: endpoint() },
      ),
    ).toMatchObject({
      result: { content: [{ type: "text", text: "echo: hi" }] },
    });
    await expect(
      rpcCall(
        "plugin.readAppResource",
        { plugin: "minimal", uri: "https://example.invalid/" },
        { endpoint: endpoint() },
      ),
    ).rejects.toMatchObject({ code: RPC_ERROR.invalidParams });
    expect(
      await rpcCall("plugin.sandbox", {}, { endpoint: endpoint() }),
    ).toEqual({ url: "http://127.0.0.1:4200/sandbox.html" });
    const removed = await rpcCall(
      "plugin.remove",
      { name: "minimal" },
      { endpoint: endpoint() },
    );
    expect(removed.dataDirectory).toBe(path.join(directory, "data", "minimal"));
  });

  it("plugin.pointed で、画面が指し示しの依頼に答える", async () => {
    vi.spyOn(plugins, "pointing").mockReturnValue({
      problem: null,
      navigate: null,
      highlight: { method: "minimal.highlight", styles: ["pulse"] },
      views: ["/view"],
      origin: "http://127.0.0.1:6200",
    });
    const published: string[] = [];
    let connectionId = "";
    const off = events.add({
      readyState: 1,
      send: (data) => {
        const event = JSON.parse(data) as {
          type: string;
          requestId?: string;
          connectionId?: string;
        };
        if (event.type === "connection" && event.connectionId)
          connectionId = event.connectionId;
        if (event.type === "point" && event.requestId)
          published.push(event.requestId);
      },
    });
    const outcome = pointing.point("s1", {
      plugin: "minimal",
      target: "intro",
    });
    off();
    const [requestId] = published;
    if (!requestId) throw new Error("依頼が届いていない");
    expect(
      await rpcCall(
        "plugin.pointed",
        { requestId, connectionId, result: "not-found", reason: "no section" },
        { endpoint: endpoint() },
      ),
    ).toEqual({ ok: true });
    await expect(outcome).resolves.toEqual({
      result: "not-found",
      reason: "no section",
    });
    // 待っていない依頼への答えも受け付けて捨てる
    expect(
      await rpcCall(
        "plugin.pointed",
        { requestId, connectionId, result: "shown", reason: null },
        { endpoint: endpoint() },
      ),
    ).toEqual({ ok: true });
  });

  it("入っているプラグインだけが鍵ごとの会話に送れて、始めるときだけ場所と名前を確かめる", async () => {
    const converse = (cwd: string, title: string) =>
      rpcCall(
        "session.converse",
        { plugin: "minimal", key: "a.md", cwd, title, text: "hi" },
        { endpoint: endpoint() },
      );
    await expect(converse(directory, "A")).rejects.toMatchObject({
      code: RPC_ERROR.notFound,
    });
    const {
      path: source,
      enabledSchedules,
      ...approved
    } = await rpcCall(
      "plugin.inspect",
      { path: fixture },
      { endpoint: endpoint() },
    );
    expect(enabledSchedules).toEqual([]);
    await rpcCall(
      "plugin.link",
      { path: source, approved },
      { endpoint: endpoint() },
    );
    for (const [cwd, title] of [
      ["relative", "A"],
      [path.join(directory, "absent"), "A"],
      [directory, " "],
    ] as const)
      await expect(converse(cwd, title)).rejects.toMatchObject({
        code: RPC_ERROR.invalidParams,
      });
    const { sessionId } = await converse(directory, "あ".repeat(300));
    expect((await sessions.get(sessionId)).summary.title).toBe(
      "あ".repeat(200),
    );
    expect(await converse("gone", "")).toEqual({ sessionId });
  });

  it("宣言と違う確認、ないプラグイン、相対パスを断る", async () => {
    await expect(
      rpcCall(
        "plugin.link",
        {
          path: fixture,
          approved: {
            name: "minimal",
            command: ["node", "server.mjs"],
            access: "write",
            events: [],
            mcp: [["node", ["$", "{CLAUDE_PLUGIN_ROOT}/mcp.mjs"].join("")]],
            automatic: [],
            renderers: [{ tool: "Bash", command: "echo", path: "/render" }],
            schedules: [],
          },
        },
        { endpoint: endpoint() },
      ),
    ).rejects.toMatchObject({ code: RPC_ERROR.conflict });
    await expect(
      rpcCall("plugin.remove", { name: "absent" }, { endpoint: endpoint() }),
    ).rejects.toMatchObject({ code: RPC_ERROR.notFound });
    await expect(
      rpcCall("plugin.inspect", { path: "relative" }, { endpoint: endpoint() }),
    ).rejects.toMatchObject({ code: RPC_ERROR.invalidParams });
  });
});
