import { rpcCall } from "../shared/rpc-client.js";
import type { RpcResult } from "../shared/rpc-contract.js";
import type { RuntimeRecord } from "./runtime-record.js";

const TIMEOUT_MS = 2_000;

export type ProbeResult =
  | { state: "running"; health: RpcResult<"server.health"> }
  /** 記録したサーバーはもういない。 */
  | { state: "absent" }
  /** プロセスは残っているが、動いていることを確かめられない。 */
  | { state: "unresponsive" };

export function rpcEndpoint(port: number): string {
  return `http://127.0.0.1:${port}/rpc`;
}

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // 別の利用者のプロセスには信号を送れないが、存在はしている
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function isRefused(error: unknown, port: number): boolean {
  if (!(error instanceof Error)) return false;
  const cause = error.cause as { code?: string; port?: number } | undefined;
  // プロキシーの設定があるときの、プロキシーへの接続の拒否と区別する
  return cause?.code === "ECONNREFUSED" && cause.port === port;
}

/**
 * 記録したサーバーが動いているかを、識別子の一致で確かめる。
 * 動いているサーバーの記録を捨てないよう、いないと言い切れないときは unresponsive にする。
 */
export async function probeServer(record: RuntimeRecord): Promise<ProbeResult> {
  try {
    const health = await rpcCall(
      "server.health",
      {},
      {
        endpoint: rpcEndpoint(record.port),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    );
    return health.instanceId === record.instanceId
      ? { state: "running", health }
      : { state: "absent" };
  } catch (error) {
    return isRefused(error, record.port) || !isAlive(record.pid)
      ? { state: "absent" }
      : { state: "unresponsive" };
  }
}

export function unresponsiveMessage(
  record: RuntimeRecord,
  file: string,
): string {
  return `tako サーバーの応答を確かめられません (ポート ${record.port}、プロセス ${record.pid})。このプロセスが tako なら終了し、tako でなければ ${file} を消してから、やり直してください`;
}
