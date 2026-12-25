import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  type CheckedProcess,
  download,
  isRecord,
  placeCommand,
  pluginEnvironment,
  startProcess,
} from "./check-process.js";
import {
  BLOB_CONTENT,
  INITIALIZE_RESULT,
  READ_RESULT,
  shapeProblem,
  TEXT_CONTENT,
  TOOL,
  TOOLS_PAGE,
} from "./check-shape.js";

/** ツールの一覧を読み続ける、ページの数の上限。 */
const MAX_PAGES = 1_000;
/** tako の MCP のクライアントが、改行を待ってためる大きさの上限。超えると接続を閉じる。 */
const MAX_BUFFER_BYTES = 10 * 1024 * 1024;
const APP_MIME_TYPE = "text/html;profile=mcp-app";
/** tako の MCP のクライアントが対応する版。新しい順。 */
const PROTOCOL_VERSIONS = [
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
  "2024-10-07",
];

/** 検査が読む、stdio の MCP のクライアント。 */
class McpClient {
  readonly #process: CheckedProcess;
  readonly #timeoutMs: number;
  readonly #pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >();
  #next = 1;
  /** 読むのをやめた理由。 */
  #broken: string | null = null;
  /** 標準出力に混ざった、JSON-RPC でない行。 */
  noise: string | null = null;

  constructor(checked: CheckedProcess, timeoutMs: number) {
    this.#process = checked;
    this.#timeoutMs = timeoutMs;
    const { stdin, stdout } = checked.child;
    // 終わったサーバーに書くと EPIPE になる。理由は終わったことの側で示す
    stdin?.on("error", () => {});
    // 文字列の中の U+2028 などで分けないよう、readline を使わず、改行だけで分ける
    let parts: Buffer[] = [];
    let size = 0;
    stdout?.on("data", (chunk: Buffer) => {
      if (size + chunk.length > MAX_BUFFER_BYTES) {
        this.#broken = `答えが ${MAX_BUFFER_BYTES / 1024 / 1024} MiB を超えるので、tako では読めません`;
        stdout.destroy();
        fail();
        return;
      }
      let start = 0;
      for (
        let end = chunk.indexOf(10);
        end >= 0;
        end = chunk.indexOf(10, start)
      ) {
        parts.push(chunk.subarray(start, end));
        this.#receive(Buffer.concat(parts).toString("utf8"));
        parts = [];
        size = 0;
        start = end + 1;
      }
      parts.push(chunk.subarray(start));
      size += chunk.length - start;
    });
    const fail = () => {
      for (const { reject } of this.#pending.values())
        reject(
          new Error(this.#broken ?? checked.exit() ?? "サーバーが終わりました"),
        );
      this.#pending.clear();
    };
    checked.child.once("error", fail);
    checked.child.once("exit", fail);
  }

  #send(message: Record<string, unknown>) {
    this.#process.child.stdin?.write(
      `${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`,
    );
  }

  #receive(line: string) {
    if (line.trim() === "") return;
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      message = null;
    }
    if (!isRecord(message) || message.jsonrpc !== "2.0") {
      this.noise ??= line.slice(0, 80);
      return;
    }
    if (typeof message.method === "string") {
      // サーバーからの要求。ping のほかは、対応していないと答える
      if (message.id !== undefined)
        this.#send(
          message.method === "ping"
            ? { id: message.id, result: {} }
            : {
                id: message.id,
                error: { code: -32601, message: "Method not found" },
              },
        );
      return;
    }
    const waiting = this.#pending.get(message.id as number);
    if (!waiting) return;
    this.#pending.delete(message.id as number);
    if (isRecord(message.error))
      waiting.reject(new Error(String(message.error.message)));
    else waiting.resolve(message.result);
  }

  request(method: string, params?: Record<string, unknown>): Promise<unknown> {
    const exit = this.#broken ?? this.#process.exit();
    if (exit) return Promise.reject(new Error(exit));
    const id = this.#next++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error(`${this.#timeoutMs / 1000} 秒以内に答えません`));
      }, this.#timeoutMs);
      this.#pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      this.#send({ id, method, params });
    });
  }

  notify(method: string) {
    this.#send({ method });
  }
}

/** `.mcp.json` の stdio のサーバー。 */
export interface McpServer {
  command: string;
  args: string[];
  env: Record<string, string>;
}

/** Claude Code と同じく `${VAR}` と `${VAR:-default}` を展開する。値のない変数は書いたまま残す。 */
function expand(value: string, variables: NodeJS.ProcessEnv): string {
  return value.replace(
    /\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g,
    (written, name: string, fallback: string | undefined) =>
      variables[name] ?? fallback ?? written,
  );
}

/**
 * `.mcp.json` から、tako が使う `tako-<name>` のサーバーを読む。
 * @returns MCP のサーバーを 1 つも持たないプラグインでは null
 * @throws 読めないか、`tako-<name>` の stdio のサーバーがないとき
 */
export async function readMcpServer(
  directory: string,
  name: string,
): Promise<McpServer | null> {
  let text: string;
  try {
    text = await readFile(path.join(directory, ".mcp.json"), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(".mcp.json を JSON として読めません");
  }
  const servers = isRecord(parsed) ? parsed.mcpServers : undefined;
  if (!isRecord(servers))
    throw new Error(".mcp.json に mcpServers を書いてください");
  if (Object.keys(servers).length === 0) return null;
  const server = servers[`tako-${name}`];
  if (
    !isRecord(server) ||
    typeof server.command !== "string" ||
    (server.type !== undefined && server.type !== "stdio")
  )
    throw new Error(
      `.mcp.json に stdio の tako-${name} がありません。tako はこの名前のサーバーを使います`,
    );
  const variables = { ...process.env, CLAUDE_PLUGIN_ROOT: directory };
  const strings: unknown[] = Array.isArray(server.args) ? server.args : [];
  const env = Object.entries(isRecord(server.env) ? server.env : {});
  if (
    [...strings, ...env.map(([, value]) => value)].some(
      (value) => typeof value !== "string",
    )
  )
    throw new Error(
      `.mcp.json の tako-${name} の args と env の値は、文字列にしてください`,
    );
  return {
    command: expand(server.command, variables),
    args: strings.map((arg) => expand(String(arg), variables)),
    env: Object.fromEntries(
      env.map(([key, value]) => [key, expand(String(value), variables)]),
    ),
  };
}

/** ツールの画面の URI。持たないツールは undefined。 */
function resourceUriOf(tool: Record<string, unknown>): unknown {
  const meta = isRecord(tool._meta) ? tool._meta : {};
  const ui = isRecord(meta.ui) ? meta.ui : {};
  return ui.resourceUri ?? meta["ui/resourceUri"];
}

async function checkResource(client: McpClient, uri: string): Promise<void> {
  const result = await client.request("resources/read", { uri });
  const wrong = shapeProblem(result, READ_RESULT, "");
  if (wrong) throw new Error(wrong);
  const { contents } = result as { contents: Record<string, unknown>[] };
  for (const [index, item] of contents.entries()) {
    const at = `contents[${index}]`;
    const problem = shapeProblem(item, TEXT_CONTENT, at);
    if (problem && shapeProblem(item, BLOB_CONTENT, at))
      throw new Error(problem);
  }
  const content = contents.find((item) => item.uri === uri);
  if (!content) throw new Error("リソースの中身がありません");
  if (content.mimeType !== APP_MIME_TYPE)
    throw new Error(`mimeType を ${APP_MIME_TYPE} にしてください`);
}

/**
 * MCP のサーバーを起動し、ツールの一覧と、ツールの画面を読む。ツールは呼ばない。
 * @returns 見つけた問題
 */
export async function checkMcp(
  server: McpServer,
  directory: string,
  outside: string,
  timings: { mcpMs: number; stopMs: number; downloadMs: number },
): Promise<string[]> {
  const placed = await placeCommand(
    server.command,
    server.args,
    directory,
    outside,
  );
  await download(placed.downloads, directory, outside, timings.downloadMs);
  const checked = startProcess({
    command: placed.command,
    args: placed.args,
    cwd: placed.cwd,
    env: pluginEnvironment(directory, server.env, placed.folders),
    talk: true,
    script: true,
  });
  const client = new McpClient(checked, timings.mcpMs);
  const problems: string[] = [];
  try {
    const started = await client.request("initialize", {
      protocolVersion: PROTOCOL_VERSIONS[0],
      capabilities: {},
      clientInfo: { name: "tako-plugin-check", version: "1" },
    });
    const mistake = shapeProblem(started, INITIALIZE_RESULT, "");
    if (mistake) throw new Error(`initialize の答えの ${mistake}`);
    const { protocolVersion: version } = started as { protocolVersion: string };
    if (!PROTOCOL_VERSIONS.includes(version))
      throw new Error(
        `protocolVersion ${JSON.stringify(version)} に対応していません`,
      );
    client.notify("notifications/initialized");
    const tools: Record<string, unknown>[] = [];
    const cursors = new Set<string>();
    let cursor: unknown;
    do {
      const page = await client.request(
        "tools/list",
        // tako と同じく、最初のページでは params を省く
        typeof cursor === "string" ? { cursor } : undefined,
      );
      const wrong = shapeProblem(page, TOOLS_PAGE, "");
      if (wrong) throw new Error(`tools/list の答えの ${wrong}`);
      const { tools: found, nextCursor } = page as {
        tools: Record<string, unknown>[];
        nextCursor?: string;
      };
      for (const tool of found) {
        const problem = shapeProblem(tool, TOOL, "");
        if (problem)
          problems.push(
            typeof tool.name === "string"
              ? `${tool.name} の ${problem}`
              : `${tools.length + 1} 番目のツールの ${problem}`,
          );
        tools.push(tool);
      }
      cursor = nextCursor;
      if (typeof cursor === "string") {
        if (cursors.has(cursor) || cursors.size >= MAX_PAGES)
          throw new Error("tools/list の nextCursor が終わりません");
        cursors.add(cursor);
      }
    } while (typeof cursor === "string" && cursor !== "");
    if (tools.length === 0) problems.push("ツールが 1 つもありません");
    for (const tool of tools) {
      const uri = resourceUriOf(tool);
      if (uri === undefined) continue;
      if (typeof uri !== "string" || !uri.startsWith("ui://")) {
        problems.push(
          `${String(tool.name)} の resourceUri は ui:// で始めてください`,
        );
        continue;
      }
      await checkResource(client, uri).catch((error: Error) =>
        problems.push(
          `${String(tool.name)} の画面 ${uri} を読めません: ${error.message}`,
        ),
      );
    }
  } catch (error) {
    problems.push(
      `MCP のサーバーと話せません: ${(error as Error).message}`,
      ...checked.stderr(),
    );
  }
  if (client.noise !== null)
    problems.push(
      `標準出力に MCP のメッセージでない行があります: ${client.noise}`,
    );
  // stdio のサーバーは、標準入力を閉じると終わる。残ったものは合図で止める
  checked.child.stdin?.end();
  await checked.stop(timings.stopMs);
  return problems;
}
