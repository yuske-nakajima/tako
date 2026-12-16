import { APP_VERSION } from "../meta.js";
import {
  PROTOCOL_VERSION,
  RPC_ERROR,
  type RpcMethod,
  type RpcParams,
  type RpcResult,
  rpcMethods,
} from "../shared/rpc-contract.js";

/** 呼び出し元に理由を返してよい、操作の失敗。 */
export class CommandError extends Error {
  readonly code: number;

  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

/** 応答を送り終えてから動かす処理。サーバーの停止で応答が途切れるのを防ぐ。 */
export type CommandEffects = Array<() => Promise<void> | void>;

export interface CommandContext {
  instanceId: string;
  shutdown: () => Promise<void> | void;
}

export interface Commands {
  execute(
    method: string,
    params: unknown,
    effects: CommandEffects,
  ): Promise<unknown>;
}

type Handlers = {
  [M in RpcMethod]: (
    params: RpcParams<M>,
    effects: CommandEffects,
  ) => RpcResult<M> | Promise<RpcResult<M>>;
};

function isRpcMethod(method: string): method is RpcMethod {
  return Object.hasOwn(rpcMethods, method);
}

/** すべての操作を、入力の検証を含めて受け持つ。通信の方式には依存しない。 */
export function createCommands(context: CommandContext): Commands {
  const handlers: Handlers = {
    "server.health": () => ({
      name: "tako",
      version: APP_VERSION,
      instanceId: context.instanceId,
      protocolVersion: PROTOCOL_VERSION,
    }),
    "server.shutdown": ({ instanceId }, effects) => {
      if (instanceId !== context.instanceId)
        throw new CommandError(
          RPC_ERROR.instanceMismatch,
          "Server instance mismatch",
        );
      effects.push(context.shutdown);
      return { ok: true };
    },
  };

  return {
    async execute(method, params, effects) {
      if (!isRpcMethod(method))
        throw new CommandError(RPC_ERROR.methodNotFound, "Method not found");
      const parsed = rpcMethods[method].params.safeParse(params);
      if (!parsed.success)
        throw new CommandError(RPC_ERROR.invalidParams, "Invalid params");
      // method と引数の対応は rpcMethods の検証で保証されるが、型の上では合併型になる
      const handler = handlers[method] as (
        params: unknown,
        effects: CommandEffects,
      ) => unknown;
      return handler(parsed.data, effects);
    },
  };
}
