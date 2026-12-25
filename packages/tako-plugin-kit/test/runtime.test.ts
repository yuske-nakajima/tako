import { mkdtemp, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createPluginRuntime,
  EVENTS_PATH,
  HEALTH_PATH,
  type PluginRuntime,
  parseRuntimeArgs,
  readRuntimeInfo,
  removeRuntimeInfo,
  writeRuntimeInfo,
} from "../src/runtime.js";

async function runtimeFile(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), "tako-kit-"));
  return path.join(directory, "run", "sample.json");
}

describe("parseRuntimeArgs", () => {
  it("tako が渡す 3 つの引数を読む", () => {
    expect(
      parseRuntimeArgs([
        "--port",
        "0",
        "--runtime-file",
        "/run/sample.json",
        "--instance-id",
        "abc",
      ]),
    ).toEqual({ port: 0, runtimeFile: "/run/sample.json", instanceId: "abc" });
  });

  it("足りない引数と相対パスを断る", () => {
    expect(() => parseRuntimeArgs(["--port", "0"])).toThrow("--runtime-file");
    expect(() =>
      parseRuntimeArgs([
        "--port",
        "x",
        "--runtime-file",
        "/a",
        "--instance-id",
        "i",
      ]),
    ).toThrow("--port");
    expect(() =>
      parseRuntimeArgs([
        "--port",
        "0",
        "--runtime-file",
        "run.json",
        "--instance-id",
        "i",
      ]),
    ).toThrow("絶対パス");
  });
});

describe("起動情報ファイル", () => {
  it("本人だけが読める権限で書き、自分の識別子のときだけ消す", async () => {
    const file = await runtimeFile();
    const info = {
      version: "1.0.0",
      instanceId: "a",
      pid: 1,
      port: 2,
      token: "t",
    };
    await writeRuntimeInfo(file, info);
    if (process.platform !== "win32")
      expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect(await readRuntimeInfo(file)).toEqual(info);
    await removeRuntimeInfo(file, "b");
    expect(await readRuntimeInfo(file)).toEqual(info);
    await removeRuntimeInfo(file, "a");
    expect(await readRuntimeInfo(file)).toBeNull();
  });
});

describe("セッションのイベント", () => {
  const EVENT = {
    kind: "turn",
    event: "started",
    takoInstanceId: "tako-1",
    takoUrl: "http://127.0.0.1:1",
    sessionId: "s1",
    seq: 1,
    at: 1,
  };

  async function listen(onEvent: (event: unknown) => void | Promise<void>) {
    const file = await runtimeFile();
    const runtime = createPluginRuntime({
      version: "1.0.0",
      argv: ["--port", "0", "--runtime-file", file, "--instance-id", "id-1"],
    });
    const info = await runtime.listen(
      createServer((request, response) => {
        if (!runtime.handleEvents(request, response, onEvent))
          response.writeHead(404).end();
      }),
    );
    const post = (body: string, token = info.token) =>
      fetch(`http://127.0.0.1:${info.port}${EVENTS_PATH}`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
        body,
      });
    return { runtime, info, post };
  }
  const notification = (params: unknown) =>
    JSON.stringify({ jsonrpc: "2.0", method: "tako/event", params });

  it("トークンのない要求と形の違う本文を断り、処理の失敗では落ちない", async () => {
    const received: unknown[] = [];
    const failure = vi.spyOn(console, "error").mockImplementation(() => {});
    const { runtime, info, post } = await listen((event) => {
      received.push(event);
      throw new Error("handler failed");
    });
    try {
      expect((await post(notification(EVENT), "wrong")).status).toBe(401);
      expect((await post("{")).status).toBe(400);
      expect((await post(notification({ seq: 1 }))).status).toBe(400);
      expect(received).toEqual([]);
      expect((await post(notification(EVENT))).status).toBe(204);
      expect((await post(notification({ ...EVENT, seq: 2 }))).status).toBe(204);
      expect(received).toEqual([EVENT, { ...EVENT, seq: 2 }]);
      expect(failure).toHaveBeenCalledTimes(2);
      expect((await fetch(`http://127.0.0.1:${info.port}/`)).status).toBe(404);
    } finally {
      failure.mockRestore();
      await runtime.close();
    }
  });

  it("非同期の処理の失敗では落ちず、閉じるときに進んでいる処理を待つ", async () => {
    const failure = vi.spyOn(console, "error").mockImplementation(() => {});
    const finished: unknown[] = [];
    const { runtime, post } = await listen(async (event) => {
      await new Promise((resolve) => setTimeout(resolve, 100));
      if ((event as { seq: number }).seq === 1) throw new Error("late");
      finished.push(event);
    });
    try {
      await post(notification(EVENT));
      await post(notification({ ...EVENT, seq: 2 }));
      expect(finished).toEqual([]);
      await runtime.close();
      expect(finished).toEqual([{ ...EVENT, seq: 2 }]);
      expect(failure).toHaveBeenCalledOnce();
    } finally {
      failure.mockRestore();
      await runtime.close();
    }
  });

  it("自分のトークンで tako から読み直し、断られたら投げる", async () => {
    const { runtime } = await listen(() => {});
    const asked: unknown[] = [];
    let reply: unknown = { result: { events: [EVENT], missed: true } };
    const tako = createServer(async (request, response) => {
      let text = "";
      for await (const chunk of request) text += chunk;
      asked.push([request.url, JSON.parse(text)]);
      response.end(JSON.stringify(reply));
    });
    await new Promise<void>((resolve) =>
      tako.listen(0, "127.0.0.1", () => resolve()),
    );
    try {
      const { port } = tako.address() as { port: number };
      const from = {
        takoUrl: `http://127.0.0.1:${port}`,
        takoInstanceId: "tako-1",
        sessionId: "s1",
      };
      expect(await runtime.readEvents(from, 3)).toEqual({
        events: [EVENT],
        missed: true,
      });
      expect(asked).toEqual([
        [
          "/rpc",
          {
            jsonrpc: "2.0",
            id: 1,
            method: "plugin.events",
            params: {
              token: runtime.token,
              takoInstanceId: "tako-1",
              sessionId: "s1",
              after: 3,
            },
          },
        ],
      ]);
      reply = { error: { code: -32004, message: "Invalid plugin token" } };
      await expect(runtime.readEvents(from, 3)).rejects.toThrow(
        "Invalid plugin token",
      );
    } finally {
      tako.closeAllConnections();
      tako.close();
      await runtime.close();
    }
  });
});

describe("createPluginRuntime", () => {
  let runtime: PluginRuntime | null = null;
  afterEach(async () => {
    await runtime?.close();
    runtime = null;
  });

  it("待ち受けて起動情報を書き、トークン付きの health に識別子を返す", async () => {
    const file = await runtimeFile();
    runtime = createPluginRuntime({
      version: "1.2.3",
      argv: ["--port", "0", "--runtime-file", file, "--instance-id", "id-1"],
    });
    const current = runtime;
    const server = createServer((request, response) => {
      if (!current.handleHealth(request, response))
        response.writeHead(404).end();
    });
    const info = await runtime.listen(server);
    expect(await readRuntimeInfo(file)).toEqual(info);
    expect(info).toMatchObject({ version: "1.2.3", instanceId: "id-1" });

    const url = `http://127.0.0.1:${info.port}${HEALTH_PATH}`;
    expect((await fetch(url)).status).toBe(401);
    const wrong = await fetch(url, {
      headers: { authorization: "Bearer wrong" },
    });
    expect(wrong.status).toBe(401);
    const ok = await fetch(url, {
      headers: { authorization: `Bearer ${info.token}` },
    });
    expect(await ok.json()).toEqual({ instanceId: "id-1" });

    // URL として読めない要求先でも、サーバーは落ちない
    const raw = await new Promise<string>((resolve, reject) => {
      const socket = connect(info.port, "127.0.0.1", () =>
        socket.end("GET //[ HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n"),
      );
      let text = "";
      socket.setEncoding("utf8").on("data", (chunk) => {
        text += chunk;
      });
      socket.on("end", () => resolve(text));
      socket.on("error", reject);
    });
    expect(raw).toContain("404");
    expect(server.listening).toBe(true);

    // WebSocket に切り替わった接続が残っていても、閉じ終わる
    server.on("upgrade", (_request, socket) =>
      socket.write("HTTP/1.1 101 Switching Protocols\r\n\r\n"),
    );
    const upgraded = connect(info.port, "127.0.0.1", () =>
      upgraded.write(
        "GET / HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n",
      ),
    );
    upgraded.on("error", () => {});
    await new Promise((resolve) => upgraded.once("data", resolve));

    await runtime.close();
    expect(await readRuntimeInfo(file)).toBeNull();
    expect(server.listening).toBe(false);
  });
});
