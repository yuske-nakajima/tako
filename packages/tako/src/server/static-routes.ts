import { readdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";

const CONTENT_TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
};

/**
 * ビルドした画面を配信する。
 * 起動時にあったファイルだけを対象にし、要求のパスからファイルの場所を組み立てない。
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
    app.get(url, async (_request, reply) =>
      reply
        .type(type)
        .header("x-content-type-options", "nosniff")
        .send(await readFile(file)),
    );
  }
}
