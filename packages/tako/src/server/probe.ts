import { rpcCall } from "../shared/rpc-client.js";
import type { RpcResult } from "../shared/rpc-contract.js";
import type { RuntimeRecord } from "./runtime-record.js";

const TIMEOUT_MS = 2_000;

export type ProbeResult =
  | { state: "running"; health: RpcResult<"server.health"> }
  /** 記録したサーバーはもういない。ポートを別のプロセスが使っている場合を含む。 */
  | { state: "absent" }
  /** 接続はできるが、時間内に応答しない。 */
  | { state: "unresponsive" };

export function rpcEndpoint(port: number): string {
  return `http://127.0.0.1:${port}/rpc`;
}

/** 記録したサーバーが動いているかを、識別子の一致で確かめる。 */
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
    return error instanceof DOMException && error.name === "TimeoutError"
      ? { state: "unresponsive" }
      : { state: "absent" };
  }
}

export function unresponsiveMessage(record: RuntimeRecord): string {
  return `tako サーバーが応答しません (ポート ${record.port}、プロセス ${record.pid})。プロセスを終了してからやり直してください`;
}
