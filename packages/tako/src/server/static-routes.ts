import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { FastifyInstance } from "fastify";

const CONTENT_TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json",
};

/**
 * ビルドした画面を配信する。
 * 起動時の内容を持ち続けるため、動いている間に tako を更新しても、画面とアセットの組がずれない。
 * @throws ビルドした画面がないとき
 */
export function registerStaticRoutes(
  app: FastifyInstance,
  webRoot: string,
): void {
  const files = readdirSync(webRoot, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));
  const index = path.join(webRoot, "index.html");
  if (!files.includes(index)) throw new Error("index.html がありません");

  for (const file of files) {
    const url =
      file === index
        ? "/"
        : `/${path.relative(webRoot, file).split(path.sep).join("/")}`;
    const type =
      CONTENT_TYPES[path.extname(file)] ?? "application/octet-stream";
    const body = readFileSync(file);
    app.get(url, async (_request, reply) =>
      reply.type(type).header("x-content-type-options", "nosniff").send(body),
    );
  }
}
