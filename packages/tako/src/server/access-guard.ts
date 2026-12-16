import type { FastifyInstance } from "fastify";

const HOSTNAMES = ["127.0.0.1", "localhost"];
const HTTP_DEFAULT_PORT = 80;

function allowedHosts(port: number | undefined): string[] {
  return HOSTNAMES.flatMap((name) => [
    `${name}:${port}`,
    // 既定のポートでは、ブラウザーが Host からポートを省く
    ...(port === HTTP_DEFAULT_PORT ? [name] : []),
  ]);
}

/**
 * すべての HTTP 要求と WebSocket の接続で、Host と Origin を検証する。
 *
 * DNS rebinding されたページは、ブラウザーの上では同じオリジンになるため、Host で見分ける。
 * WebSocket は同一オリジンポリシーの対象外のため、Origin も照合する。
 * プラグインの画面は同じホスト名の別のポートで動くため、ポートまで一致を求める。
 * Origin を付けない Node の接続は受け付ける。
 */
export function registerAccessGuard(app: FastifyInstance): void {
  app.addHook("onRequest", async (request, reply) => {
    const host = request.headers.host?.toLowerCase();
    if (!host || !allowedHosts(request.raw.socket.localPort).includes(host))
      return reply.code(403).send({ message: "Host not allowed" });
    const { origin } = request.headers;
    if (origin !== undefined && origin !== `http://${host}`)
      return reply.code(403).send({ message: "Origin not allowed" });
  });
}
