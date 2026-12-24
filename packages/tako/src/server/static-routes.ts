import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { FastifyInstance, FastifyReply } from "fastify";

/** 画面の場所を表すパス。どれにも同じ画面を返し、画面が URL から開く場所を決める。 */
const PAGE_PATHS = ["/", "/schedules", "/plugins", "/sessions/:sessionId"];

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
  pageToken: string,
): void {
  const files = readdirSync(webRoot, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));
  const index = path.join(webRoot, "index.html");
  if (!files.includes(index)) throw new Error("index.html がありません");

  for (const file of files) {
    const urls =
      file === index
        ? PAGE_PATHS
        : [`/${path.relative(webRoot, file).split(path.sep).join("/")}`];
    const type =
      CONTENT_TYPES[path.extname(file)] ?? "application/octet-stream";
    const body =
      file === index
        ? withPageToken(readFileSync(file, "utf8"), pageToken)
        : readFileSync(file);
    const send = async (_request: unknown, reply: FastifyReply) => {
      reply
        .type(type)
        .header("x-content-type-options", "nosniff")
        // 許可や `!` のボタンを、ほかのページの枠の中で押させない。
        // 枠に入れるのは手元のプラグインの画面と MCP Apps の枠のページだけで、ほかのサイトへ移らせない
        .header(
          "content-security-policy",
          "frame-ancestors 'none'; frame-src http://127.0.0.1:* http://localhost:*",
        )
        .header("x-frame-options", "DENY");
      // 起動ごとのトークンを含むので、ほかの起動の画面を残さない
      if (file === index) reply.header("cache-control", "no-store");
      return reply.send(body);
    };
    for (const url of urls) app.get(url, send);
  }
}

/**
 * `!` とターミナルの操作に要るトークンを、画面に埋め込む。
 * 別のオリジンのページは、Origin の検証で /rpc に送れず、この HTML も読めない。
 */
function withPageToken(html: string, pageToken: string): string {
  if (!/^[\w-]+$/.test(pageToken))
    throw new Error("トークンに使えない文字があります");
  const meta = `<meta name="tako-page-token" content="${pageToken}" />`;
  if (!html.includes("</head>"))
    throw new Error("index.html に head がありません");
  return html.replace("</head>", `    ${meta}\n  </head>`);
}
