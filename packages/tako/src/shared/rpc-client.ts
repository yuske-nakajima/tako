import { z } from "zod";
import {
  type RpcMethod,
  type RpcParams,
  type RpcResult,
  rpcMethods,
} from "./rpc-contract.js";

const responseSchema = z.union([
  z.object({
    jsonrpc: z.literal("2.0"),
    id: z.number(),
    error: z.object({ code: z.int(), message: z.string() }),
  }),
  z.object({ jsonrpc: z.literal("2.0"), id: z.number(), result: z.unknown() }),
]);

/** サーバーが返した操作の失敗。 */
export class RpcClientError extends Error {
  readonly code: number;

  constructor(error: { code: number; message: string }) {
    super(error.message);
    this.name = "RpcClientError";
    this.code = error.code;
  }
}

/** RPC の送受信に使う、fetch の一部。 */
export type RpcFetch = (
  url: string,
  init: {
    method: "POST";
    headers: Record<string, string>;
    body: string;
    signal?: AbortSignal;
  },
) => Promise<Pick<Response, "ok" | "status" | "json">>;

let nextId = 0;

/**
 * 操作を 1 つ呼び、応答の形と結果を契約と照合して返す。
 * @param options.endpoint - 省略時は、表示中の画面と同じサーバーを呼ぶ
 * @param options.fetch - 送信の方法。省略時は標準の fetch
 * @throws 操作が失敗したときは RpcClientError。通信の失敗と契約に合わない応答はそれ以外の Error
 */
export async function rpcCall<M extends RpcMethod>(
  method: M,
  params: RpcParams<M>,
  options: { endpoint?: string; signal?: AbortSignal; fetch?: RpcFetch } = {},
): Promise<RpcResult<M>> {
  nextId += 1;
  const id = nextId;
  const send = options.fetch ?? fetch;
  const response = await send(options.endpoint ?? "/rpc", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
    ...(options.signal ? { signal: options.signal } : {}),
  });
  if (!response.ok) throw new Error(`JSON-RPC HTTP ${response.status}`);
  const envelope = responseSchema.parse(await response.json());
  if (envelope.id !== id) throw new Error("JSON-RPC response id mismatch");
  if ("error" in envelope) throw new RpcClientError(envelope.error);
  return rpcMethods[method].result.parse(envelope.result) as RpcResult<M>;
}
