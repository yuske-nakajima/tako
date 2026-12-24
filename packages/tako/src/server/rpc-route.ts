import type { OutgoingHttpHeaders } from "node:http";
import type { FastifyInstance } from "fastify";
import { RPC_ERROR } from "../shared/rpc-contract.js";
import type { Commands } from "./commands.js";
import { dispatchRpc, failure } from "./rpc-dispatcher.js";

/** 応答がないとブラウザーは 5 分ほどで接続を切るので、終わらない操作の間に空白を送る間隔。 */
const KEEP_ALIVE_MS = 30_000;

const JSON_CONTENT_TYPE = /^application\/json(?:\s*;|$)/i;

/** HTTP の本文を JSON-RPC の処理へ渡し、応答を送ったあとの処理を動かす。 */
export function registerRpcRoute(
  app: FastifyInstance,
  commands: Commands,
  logError: (error: unknown) => void,
  keepAliveMs = KEEP_ALIVE_MS,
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
      // JSON の前の空白は、本文の意味を変えない
      const keepAlive = setInterval(() => {
        if (!reply.sent) {
          reply.hijack();
          reply.raw.writeHead(200, {
            ...(reply.getHeaders() as OutgoingHttpHeaders),
            "content-type": "application/json; charset=utf-8",
          });
        }
        reply.raw.write(" ");
      }, keepAliveMs);
      const { response, effects } = await dispatchRpc(
        input,
        commands,
        logError,
      ).finally(() => clearInterval(keepAlive));
      // close は、送信の完了後と、途中で切断されたときの両方で届く
      const finish = async () => {
        for (const effect of effects) {
          try {
            await effect();
          } catch (error) {
            logError(error);
          }
        }
      };
      if (reply.sent && reply.raw.closed) void finish();
      else reply.raw.once("close", finish);
      if (reply.sent) {
        reply.raw.end(response === undefined ? "" : JSON.stringify(response));
        return reply;
      }
      if (response === undefined) return reply.code(204).send();
      return reply.send(response);
    },
  );
}
