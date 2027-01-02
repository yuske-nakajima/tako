import { setTimeout as delay } from "node:timers/promises";
import { rpcCall } from "../shared/rpc-client.js";
import type {
  RpcMethod,
  RpcParams,
  RpcResult,
} from "../shared/rpc-contract.js";
import { loopbackFetch } from "./loopback-fetch.js";
import type { RuntimeRecord } from "./runtime-record.js";

const TIMEOUT_MS = 2_000;
const RESET_ATTEMPTS = 20;
const RESET_RETRY_MS = 50;

export type ProbeResult =
  | { state: "running"; health: RpcResult<"server.health"> }
  /** 記録したサーバーはもういない。 */
  | { state: "absent" }
  /** プロセスは残っているが、動いていることを確かめられない。 */
  | { state: "unresponsive" };

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // 別の利用者のプロセスには信号を送れないが、存在はしている
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

export function isRefused(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === "ECONNREFUSED";
}

/** 応答の前に、相手が接続を切ったか。送信の途中で切られると EPIPE になる。 */
export function isDisconnected(error: unknown): boolean {
  const { code } = error as NodeJS.ErrnoException;
  return code === "ECONNRESET" || code === "EPIPE";
}

/**
 * 記録したサーバーの操作を呼ぶ。
 * @param signal 時間が来る前に、待つのをやめる合図
 */
export function callServer<M extends RpcMethod>(
  port: number,
  method: M,
  params: RpcParams<M>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<RpcResult<M>> {
  const timeout = AbortSignal.timeout(timeoutMs);
  return rpcCall(method, params, {
    endpoint: `http://127.0.0.1:${port}/rpc`,
    signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
    fetch: loopbackFetch,
  });
}

/**
 * 記録したサーバーが動いているかを、識別子の一致で確かめる。
 * 動いているサーバーの記録を捨てないよう、いないと言い切れないときは unresponsive にする。
 */
export async function probeServer(record: RuntimeRecord): Promise<ProbeResult> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const health = await callServer(
        record.port,
        "server.health",
        {},
        TIMEOUT_MS,
      );
      return health.instanceId === record.instanceId
        ? { state: "running", health }
        : { state: "absent" };
    } catch (error) {
      if (isRefused(error) || !isAlive(record.pid)) return { state: "absent" };
      // 閉じる途中のサーバーは接続を切り、閉じ終わると拒否する
      if (!isDisconnected(error) || attempt === RESET_ATTEMPTS)
        return { state: "unresponsive" };
      await delay(RESET_RETRY_MS);
    }
  }
}

export function unresponsiveMessage(
  record: RuntimeRecord,
  file: string,
): string {
  return `tako サーバーの応答を確かめられません (ポート ${record.port}、プロセス ${record.pid})。このプロセスが tako なら終了し、tako でなければ ${file} を消してから、やり直してください`;
}
