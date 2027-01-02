import type { IncomingMessage } from "node:http";
import websocket from "@fastify/websocket";
import Fastify, { type FastifyInstance } from "fastify";
import { EXTERNAL_CLIENT } from "../shared/external.js";
import { RPC_BODY_LIMIT } from "../shared/rpc-contract.js";
import { denialReason } from "./access-guard.js";
import type { Commands } from "./commands.js";
import type { EventHub } from "./event-hub.js";
import { registerRpcRoute } from "./rpc-route.js";
import { registerStaticRoutes } from "./static-routes.js";

export interface AppOptions {
  commands: Commands;
  events: EventHub;
  /** 外の Claude につないだ tako の MCP の接続。画面として数えないよう、events と分ける。 */
  externals: EventHub;
  /** ビルドした画面のディレクトリー。 */
  webRoot: string;
  /** 画面に埋め込む、起動ごとのトークン。 */
  pageToken: string;
  logError?: (error: unknown) => void;
}

/**
 * Upgrade を求めた接続は Node の HTTP サーバーの管理から外れる。
 * WebSocket にしなかったときに自分で閉じないと残り続け、サーバーの停止が終わらない。
 */
function closeUnusedUpgrade(request: IncomingMessage): void {
  if (request.headers.upgrade !== undefined) request.socket.destroySoon();
}

/** HTTP と WebSocket の入口を組み立てる。待ち受けは始めない。 */
export async function createApp(options: AppOptions): Promise<FastifyInstance> {
  const logError = options.logError ?? ((error) => console.error(error));
  const app = Fastify({
    bodyLimit: RPC_BODY_LIMIT,
    // 停止のときに、開いたままの接続を待たない
    forceCloseConnections: true,
    // 経路を決められない不正な URL はフックを通らないため、同じ検証をここで行う
    frameworkErrors: (error, request, reply) => {
      reply.raw.once("finish", () => closeUnusedUpgrade(request.raw));
      const reason = denialReason(request.raw);
      const status = reason === null ? (error.statusCode ?? 500) : 403;
      reply.raw
        .writeHead(status, { "content-type": "application/json" })
        .end(JSON.stringify({ message: reason ?? "Bad Request" }));
    },
  });
  app.addHook("onRequest", async (request, reply) => {
    const reason = denialReason(request.raw);
    if (reason !== null) return reply.code(403).send({ message: reason });
  });
  app.addHook("onResponse", async (request) => closeUnusedUpgrade(request.raw));
  app.setErrorHandler<Error & { statusCode?: number }>(
    (error, _request, reply) => {
      const status = error.statusCode ?? 500;
      if (status < 500)
        return reply.code(status).send({ message: error.message });
      logError(error);
      return reply.code(500).send({ message: "Internal error" });
    },
  );
  await app.register(websocket, {
    // ブラウザーからのメッセージは受け取らない
    options: { maxPayload: 1024 },
    // 応答しない相手の close を待つと、停止が終わらない
    preClose(done) {
      for (const client of app.websocketServer.clients) client.terminate();
      app.websocketServer.close();
      done();
    },
  });
  // 画面は、この接続でイベントを受け取り、切れたことでサーバーの停止を知る
  app.get("/ws", { websocket: true }, (socket, request) => {
    const { client } = request.query as { client?: unknown };
    const hub = client === EXTERNAL_CLIENT ? options.externals : options.events;
    const remove = hub.add(socket);
    socket.on("close", remove);
    socket.on("error", () => socket.terminate());
  });
  registerRpcRoute(app, options.commands, logError);
  registerStaticRoutes(app, options.webRoot, options.pageToken);
  return app;
}
