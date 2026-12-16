import { z } from "zod";

/** CLI とサーバーの通信の版。互換性のない変更で上げる。 */
export const PROTOCOL_VERSION = 1;

/** 操作の名前、引数、結果。Web UI、CLI、サーバーが共有する唯一の定義。 */
export const rpcMethods = {
  "server.health": {
    params: z.strictObject({}),
    result: z.object({
      name: z.literal("tako"),
      version: z.string(),
      instanceId: z.string(),
      protocolVersion: z.int(),
    }),
  },
  "server.shutdown": {
    params: z.strictObject({ instanceId: z.string() }),
    result: z.object({ ok: z.literal(true) }),
  },
} as const;

export type RpcMethod = keyof typeof rpcMethods;
export type RpcParams<M extends RpcMethod> = z.infer<
  (typeof rpcMethods)[M]["params"]
>;
export type RpcResult<M extends RpcMethod> = z.infer<
  (typeof rpcMethods)[M]["result"]
>;

export const RPC_ERROR = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
  /** 要求が示したサーバーの識別子が、応答したサーバーと違う。 */
  instanceMismatch: -32001,
} as const;

export type RpcId = string | number | null;
export type RpcResponse =
  | { jsonrpc: "2.0"; id: RpcId; result: unknown }
  | { jsonrpc: "2.0"; id: RpcId; error: { code: number; message: string } };
