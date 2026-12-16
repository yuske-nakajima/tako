import type { FastifyInstance } from "fastify";
import { RPC_ERROR } from "../shared/rpc-contract.js";
import type { Commands } from "./commands.js";
import { dispatchRpc, failure } from "./rpc-dispatcher.js";

const JSON_CONTENT_TYPE = /^application\/json(?:\s*;|$)/i;

/** HTTP の本文を JSON-RPC の処理へ渡し、応答を送ったあとの処理を動かす。 */
export function registerRpcRoute(
  app: FastifyInstance,
  commands: Commands,
  logError: (error: unknown) => void,
): void {
  // JSON の誤りを JSON-RPC の Parse error で返すため、本文は文字列のまま受け取る
  app.removeContentTypeParser("application/json");
  app.addContentTypeParser(
    "application/json",
    { parseAs: "string" },
    (_request, body, done) => done(null, body),
  );
  app.post(
    "/rpc",
    {
      // この Content-Type を必須にすると、別のサイトの画面からの送信には preflight が要る
      onRequest: async (request, reply) => {
        if (!JSON_CONTENT_TYPE.test(request.headers["content-type"] ?? ""))
          return reply
            .code(415)
            .send(
              failure(
                null,
                RPC_ERROR.invalidRequest,
                "Content-Type must be application/json",
              ),
            );
      },
    },
    async (request, reply) => {
      let input: unknown;
      try {
        input = JSON.parse(String(request.body ?? ""));
      } catch {
        return reply.send(failure(null, RPC_ERROR.parse, "Parse error"));
      }
      const { response, effects } = await dispatchRpc(
        input,
        commands,
        logError,
      );
      // close は、送信の完了後と、途中で切断されたときの両方で届く
      reply.raw.once("close", async () => {
        for (const effect of effects) {
          try {
            await effect();
          } catch (error) {
            logError(error);
          }
        }
      });
      if (response === undefined) return reply.code(204).send();
      return reply.send(response);
    },
  );
}
