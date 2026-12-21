import { mkdtemp, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createPluginRuntime,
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

    await runtime.close();
    expect(await readRuntimeInfo(file)).toBeNull();
    expect(server.listening).toBe(false);
  });
});
