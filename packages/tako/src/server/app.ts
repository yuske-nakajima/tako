import websocket from "@fastify/websocket";
import Fastify, { type FastifyInstance } from "fastify";
import { registerAccessGuard } from "./access-guard.js";
import type { Commands } from "./commands.js";
import { registerRpcRoute } from "./rpc-route.js";
import { registerStaticRoutes } from "./static-routes.js";

export interface AppOptions {
  commands: Commands;
  /** ビルドした画面のディレクトリー。 */
  webRoot: string;
  logError?: (error: unknown) => void;
}

/** HTTP と WebSocket の入口を組み立てる。待ち受けは始めない。 */
export async function createApp(options: AppOptions): Promise<FastifyInstance> {
  const logError = options.logError ?? ((error) => console.error(error));
  // 停止のときに、開いたままの接続を待たない
  const app = Fastify({ forceCloseConnections: true });
  registerAccessGuard(app);
  app.addHook("onResponse", async (request) => {
    // Upgrade を求めた接続は Node の HTTP サーバーの管理から外れる。
    // 拒否したあとに自分で閉じないと残り続け、サーバーの停止が終わらない
    if (request.raw.headers.upgrade !== undefined)
      request.raw.socket.destroySoon();
  });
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
  });
  // 画面は、この接続が切れたことでサーバーの停止を知る
  app.get("/ws", { websocket: true }, (socket) => {
    socket.on("error", () => socket.terminate());
  });
  registerRpcRoute(app, options.commands, logError);
  registerStaticRoutes(app, options.webRoot);
  return app;
}
