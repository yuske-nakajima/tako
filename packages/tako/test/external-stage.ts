import { once } from "node:events";
import { cp, mkdtemp, realpath, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";
import { callServer } from "../src/server/probe.js";
import type {
  RpcMethod,
  RpcParams,
  ServerEvent,
} from "../src/shared/rpc-contract.js";

const FIXTURE = fileURLToPath(
  new URL("fixtures/minimal-plugin", import.meta.url),
);

export const TIMINGS = {
  readyTimeoutMs: 5_000,
  stableMs: 60_000,
  retryDelaysMs: [10, 10],
  killAfterMs: 1_000,
  watchMs: 1_000,
};

export async function temporary(): Promise<string> {
  return realpath(await mkdtemp(path.join(os.tmpdir(), "tako-external-")));
}

/** MCP だけを持つプラグイン。名前を変えて、いくつも作れる。 */
export async function copyPlugin(name: string): Promise<string> {
  const directory = path.join(await temporary(), name);
  await cp(FIXTURE, directory, { recursive: true });
  await writeFile(
    path.join(directory, ".claude-plugin", "plugin.json"),
    JSON.stringify({ name }),
  );
  await writeFile(
    path.join(directory, ".tako-plugin", "plugin.json"),
    JSON.stringify({ contract: 1, access: "read" }),
  );
  await writeFile(
    path.join(directory, ".mcp.json"),
    JSON.stringify({
      mcpServers: {
        [`tako-${name}`]: {
          command: process.execPath,
          args: [["$", "{CLAUDE_PLUGIN_ROOT}/mcp.mjs"].join("")],
        },
      },
    }),
  );
  return directory;
}

export function caller(port: number) {
  return <M extends RpcMethod>(method: M, params: RpcParams<M>) =>
    callServer(port, method, params, 15_000);
}

export async function link(port: number, directory: string): Promise<void> {
  const call = caller(port);
  const {
    path: _,
    enabledSchedules: __,
    ...approved
  } = await call("plugin.inspect", { path: directory });
  await call("plugin.link", { path: directory, approved });
}

export interface Connection {
  id: string;
  events: ServerEvent[];
  close: () => Promise<void>;
}

/** /ws につなぐ。client を付けると、画面ではない接続になる。 */
export async function connect(port: number, query = ""): Promise<Connection> {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws${query}`);
  const events: ServerEvent[] = [];
  const first = new Promise<string>((resolve, reject) => {
    socket.on("error", reject);
    socket.on("message", (data) => {
      const event = JSON.parse(String(data)) as ServerEvent;
      events.push(event);
      if (event.type === "connection") resolve(event.connectionId);
    });
  });
  return {
    id: await first,
    events,
    close: async () => {
      const closed = once(socket, "close");
      socket.close();
      await closed;
    },
  };
}
