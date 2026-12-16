import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import type { StartupMessage } from "../server/main.js";
import {
  probeServer,
  rpcEndpoint,
  unresponsiveMessage,
} from "../server/probe.js";
import {
  type RuntimeRecord,
  readRuntimeRecord,
  removeRuntimeRecord,
  runtimeFilePath,
} from "../server/runtime-record.js";
import { rpcCall } from "../shared/rpc-client.js";
import { PROTOCOL_VERSION } from "../shared/rpc-contract.js";
import { DEFAULT_PORT } from "./args.js";

const START_TIMEOUT_MS = 20_000;
const STOP_TIMEOUT_MS = 10_000;
const POLL_INTERVAL_MS = 50;

/** 動いているサーバーの記録を返す。いなければ null。 */
async function findRunning(): Promise<{
  record: RuntimeRecord;
  protocolVersion: number;
} | null> {
  const record = await readRuntimeRecord(runtimeFilePath());
  if (!record) return null;
  const probe = await probeServer(record);
  if (probe.state === "unresponsive")
    throw new Error(unresponsiveMessage(record));
  return probe.state === "running"
    ? { record, protocolVersion: probe.health.protocolVersion }
    : null;
}

/** サーバーを端末から切り離して起動し、待ち受けを始めるまで待つ。 */
function spawnServer(port: number | null): Promise<RuntimeRecord> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        fileURLToPath(new URL("../server/main.js", import.meta.url)),
        String(port ?? DEFAULT_PORT),
        port === null ? "fallback" : "exact",
      ],
      { detached: true, stdio: ["ignore", "ignore", "ignore", "ipc"] },
    );
    const timer = setTimeout(() => {
      child.kill();
      fail("tako サーバーの起動が時間内に終わりませんでした");
    }, START_TIMEOUT_MS);

    function settle() {
      clearTimeout(timer);
      child.removeAllListeners();
      if (child.connected) child.disconnect();
      child.unref();
    }
    function fail(message: string) {
      settle();
      reject(new Error(message));
    }
    child.once("message", (message: StartupMessage) => {
      if (!message.ok) return fail(message.message);
      settle();
      resolve(message.record);
    });
    child.once("error", (error) => fail(error.message));
    child.once("exit", (code) =>
      fail(`tako サーバーが起動中に終了しました (終了コード ${code})`),
    );
  });
}

/**
 * 動いているサーバーを返し、なければ起動する。
 * @param port - 待ち受けるポート。null のときは既定のポートか、空いているポート
 * @throws 起動できないときと、動いているサーバーの通信の版が違うとき
 */
export async function connectOrStart(
  port: number | null,
): Promise<RuntimeRecord> {
  const running = await findRunning();
  if (!running) return spawnServer(port);
  if (running.protocolVersion !== PROTOCOL_VERSION)
    throw new Error(
      "別の版の tako サーバーが動いています。`tako --stop` で止めてからやり直してください",
    );
  return running.record;
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** @returns 止めたサーバーの記録。動いていなかったときは null */
export async function stopServer(): Promise<RuntimeRecord | null> {
  const running = await findRunning();
  if (!running) {
    const stale = await readRuntimeRecord(runtimeFilePath());
    if (stale) await removeRuntimeRecord(runtimeFilePath(), stale.instanceId);
    return null;
  }
  const { record } = running;
  await rpcCall(
    "server.shutdown",
    { instanceId: record.instanceId },
    {
      endpoint: rpcEndpoint(record.port),
      signal: AbortSignal.timeout(STOP_TIMEOUT_MS),
    },
  );
  const deadline = Date.now() + STOP_TIMEOUT_MS;
  while (isAlive(record.pid)) {
    if (Date.now() > deadline)
      throw new Error(
        `tako サーバーが時間内に止まりませんでした (プロセス ${record.pid})`,
      );
    await delay(POLL_INTERVAL_MS);
  }
  return record;
}
