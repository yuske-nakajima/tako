import { spawn } from "node:child_process";
import os from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { APP_VERSION } from "../meta.js";
import type { StartupMessage } from "../server/main.js";
import {
  callServer,
  isAlive,
  isDisconnected,
  isRefused,
  probeServer,
  unresponsiveMessage,
} from "../server/probe.js";
import {
  type RuntimeRecord,
  readRuntimeRecord,
  runtimeFilePath,
} from "../server/runtime-record.js";
import { PROTOCOL_VERSION, type RpcResult } from "../shared/rpc-contract.js";
import { DEFAULT_PORT } from "./args.js";

const START_TIMEOUT_MS = 20_000;
const STOP_TIMEOUT_MS = 10_000;
const POLL_INTERVAL_MS = 50;

/** 動いているサーバーの記録を返す。いなければ null。 */
async function findRunning(): Promise<{
  record: RuntimeRecord;
  health: RpcResult<"server.health">;
} | null> {
  const file = runtimeFilePath();
  const record = await readRuntimeRecord(file);
  if (!record) return null;
  const probe = await probeServer(record);
  if (probe.state === "unresponsive")
    throw new Error(unresponsiveMessage(record, file));
  return probe.state === "running" ? { record, health: probe.health } : null;
}

/** サーバーを端末から切り離して起動し、待ち受けを始めるまで待つ。 */
function spawnServer(
  port: number | null,
  environment: NodeJS.ProcessEnv,
): Promise<RuntimeRecord> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        fileURLToPath(new URL("../server/main.js", import.meta.url)),
        String(port ?? DEFAULT_PORT),
        port === null ? "fallback" : "exact",
      ],
      {
        detached: true,
        stdio: ["ignore", "ignore", "ignore", "ipc"],
        // 起動元のディレクトリーを使い続けると、その場所の削除やディスクの取り出しを妨げる
        cwd: os.homedir(),
        // 相対パスの指定を、起動元の場所を基準に決めてから渡す
        env: { ...environment, TAKO_RUNTIME_FILE: runtimeFilePath() },
      },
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
    // 終了の直前に送られたメッセージは、exit より後に届きうる。disconnect は必ずその後に届く
    child.once("disconnect", () => fail("tako サーバーが起動中に終了しました"));
  });
}

/**
 * 動いているサーバーを返し、なければ起動する。
 * @param port - 待ち受けるポート。null のときは既定のポートか、空いているポート
 * @param environment - 起動するサーバーに渡す環境変数
 * @throws 起動できないときと、動いているサーバーの通信の版が違うとき
 */
export async function connectOrStart(
  port: number | null,
  environment: NodeJS.ProcessEnv = process.env,
): Promise<{ record: RuntimeRecord; version: string }> {
  const running = await findRunning();
  if (!running)
    return {
      record: await spawnServer(port, environment),
      version: APP_VERSION,
    };
  if (running.health.protocolVersion !== PROTOCOL_VERSION)
    throw new Error(
      "別の版の tako サーバーが動いています。`tako --stop` で止めてからやり直してください",
    );
  return { record: running.record, version: running.health.version };
}

/**
 * 終わったプロセスを引き取る親がいない環境では、終了後もプロセス番号が残る。
 * そのため、記録が消えて接続できなくなったことでも停止とみなす。
 */
async function hasStopped(record: RuntimeRecord): Promise<boolean> {
  if (!isAlive(record.pid)) return true;
  const current = await readRuntimeRecord(runtimeFilePath());
  return (
    current?.instanceId !== record.instanceId &&
    (await probeServer(record)).state === "absent"
  );
}

/** @returns 止めたサーバーの記録。動いていなかったときは null */
export async function stopServer(): Promise<RuntimeRecord | null> {
  const running = await findRunning();
  // 落ちたサーバーの記録は残す。次に起動するサーバーが、ロックの中で確かめて置き換える
  if (!running) return null;
  const { record } = running;
  try {
    await callServer(
      record.port,
      "server.shutdown",
      { instanceId: record.instanceId },
      STOP_TIMEOUT_MS,
    );
  } catch (error) {
    // 同時に受けた別の停止の要求で、応答の前に閉じることがある
    if (!isRefused(error) && !isDisconnected(error)) throw error;
  }
  const deadline = Date.now() + STOP_TIMEOUT_MS;
  while (!(await hasStopped(record))) {
    if (Date.now() > deadline)
      throw new Error(
        `tako サーバーが時間内に止まりませんでした (プロセス ${record.pid})`,
      );
    await delay(POLL_INTERVAL_MS);
  }
  return record;
}
