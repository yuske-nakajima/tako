import { z } from "zod";
import {
  RPC_ERROR,
  type RpcId,
  type RpcResponse,
} from "../shared/rpc-contract.js";
import {
  type CommandEffects,
  CommandError,
  type Commands,
} from "./commands.js";

const requestSchema = z.object({
  jsonrpc: z.literal("2.0"),
  method: z.string(),
  id: z.union([z.string(), z.number(), z.null()]).optional(),
  params: z.unknown().optional(),
});

export interface RpcOutcome {
  /** 応答を返さない notification だけのときは undefined。 */
  response: RpcResponse | RpcResponse[] | undefined;
  effects: CommandEffects;
}

export function failure(id: RpcId, code: number, message: string): RpcResponse {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

/**
 * JSON-RPC 2.0 のメッセージを処理し、操作を Commands へ渡す。
 * batch は入力の順に 1 件ずつ実行し、失敗しても残りを続ける。
 * @param logError - 応答に含めない失敗の詳細を受け取る
 */
export async function dispatchRpc(
  input: unknown,
  commands: Commands,
  logError: (error: unknown) => void,
): Promise<RpcOutcome> {
  const effects: CommandEffects = [];

  async function execute(value: unknown): Promise<RpcResponse | undefined> {
    const request = requestSchema.safeParse(value);
    if (!request.success)
      return failure(null, RPC_ERROR.invalidRequest, "Invalid Request");
    const { id, method, params = {} } = request.data;
    try {
      const result = await commands.execute(method, params, effects);
      return id === undefined ? undefined : { jsonrpc: "2.0", id, result };
    } catch (error) {
      const expected = error instanceof CommandError;
      if (!expected || id === undefined) logError(error);
      if (id === undefined) return undefined;
      return expected
        ? failure(id, error.code, error.message)
        : failure(id, RPC_ERROR.internal, "Internal error");
    }
  }

  if (!Array.isArray(input)) return { response: await execute(input), effects };
  if (input.length === 0)
    return {
      response: failure(null, RPC_ERROR.invalidRequest, "Invalid Request"),
      effects,
    };
  const responses: RpcResponse[] = [];
  for (const value of input) {
    const response = await execute(value);
    if (response) responses.push(response);
  }
  return { response: responses.length > 0 ? responses : undefined, effects };
}
