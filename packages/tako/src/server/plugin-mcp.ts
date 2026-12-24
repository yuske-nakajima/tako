import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { RPC_ERROR } from "../shared/rpc-contract.js";
import { CommandError } from "./command-error.js";
import { commandDirectory } from "./plugin-source.js";

/** MCP Apps の画面の HTML の MIME。 */
export const APP_MIME_TYPE = "text/html;profile=mcp-app";

/** tools/list と resources/read の応答を待つ時間。 */
const REQUEST_TIMEOUT_MS = 30_000;

/** 画面を持つツールの、MCP Apps の宣言。 */
export interface AppTool {
  /** 画面の `ui://`。持たないツールは null。 */
  resourceUri: string | null;
  /** 画面から呼べる。 */
  app: boolean;
  /** 読むだけのツールと宣言している。 */
  readOnly: boolean;
}

export interface AppResource {
  html: string;
  csp: unknown;
  permissions: unknown;
}

interface StdioConfig {
  command: string;
  args: string[];
  env: Record<string, string>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function unavailable(message: string): CommandError {
  return new CommandError(RPC_ERROR.conflict, message);
}

/** Claude Code と同じく `${VAR}` と `${VAR:-default}` を展開する。値のない変数は書いたまま残す。 */
const VARIABLE = /\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g;

function expand(value: string, variables: Record<string, string | undefined>) {
  return value.replace(
    VARIABLE,
    (written, name: string, fallback: string | undefined) =>
      variables[name] ?? fallback ?? written,
  );
}

/** プラグインの MCP のサーバーに渡す環境変数。Claude Code と同じく tako の環境を引き継ぐ。 */
function baseEnvironment(directory: string): Record<string, string> {
  const environment: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env))
    if (value !== undefined) environment[key] = value;
  environment.CLAUDE_PLUGIN_ROOT = directory;
  return environment;
}

/** `.mcp.json` の `tako-<name>` を読む。stdio のサーバーだけを使う。 */
export async function readMcpConfig(
  directory: string,
  name: string,
): Promise<StdioConfig | null> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(
      await readFile(path.join(directory, ".mcp.json"), "utf8"),
    );
  } catch {
    return null;
  }
  const servers = isRecord(parsed) ? parsed.mcpServers : null;
  const server = isRecord(servers) ? servers[`tako-${name}`] : null;
  if (!isRecord(server) || typeof server.command !== "string") return null;
  if (server.type !== undefined && server.type !== "stdio") return null;
  const args = Array.isArray(server.args)
    ? server.args.filter((arg): arg is string => typeof arg === "string")
    : [];
  const variables = baseEnvironment(directory);
  const env: Record<string, string> = {};
  if (isRecord(server.env))
    for (const [key, value] of Object.entries(server.env))
      if (typeof value === "string") env[key] = expand(value, variables);
  return {
    command: expand(server.command, variables),
    args: args.map((arg) => expand(arg, variables)),
    env,
  };
}

/**
 * プラグインが宣言する、すべての stdio の MCP のサーバーのコマンド。claude はどれも起動する。
 * 宣言は `.mcp.json` と、`.claude-plugin/plugin.json` の mcpServers に書ける。変数は展開せず、書いたまま返す。
 */
export async function readMcpCommands(
  directory: string,
  claudeManifest: unknown,
): Promise<string[][]> {
  const inline = isRecord(claudeManifest) ? claudeManifest.mcpServers : null;
  const commands = new Map<string, string[]>();
  for (const source of [
    ".mcp.json",
    ...(Array.isArray(inline) ? inline : [inline]),
  ]) {
    let declared: unknown = source;
    if (typeof source === "string")
      try {
        declared = JSON.parse(
          await readFile(path.join(directory, source), "utf8"),
        );
      } catch {
        continue;
      }
    if (!isRecord(declared)) continue;
    const servers = isRecord(declared.mcpServers)
      ? declared.mcpServers
      : declared;
    for (const server of Object.values(servers)) {
      if (!isRecord(server) || typeof server.command !== "string") continue;
      const env = isRecord(server.env) ? Object.entries(server.env) : [];
      const args = Array.isArray(server.args) ? server.args : [];
      const command = [
        ...env.map(([name, value]) => `${name}=${String(value)}`),
        server.command,
        ...args.map(String),
      ];
      commands.set(JSON.stringify(command), command);
    }
  }
  return [...commands.values()];
}

/** Claude Code が MCP のツールの名前を作るときと同じく、使えない文字を `_` にする。 */
export function normalizeToolName(name: string): string {
  return name.replace(/[^a-zA-Z0-9_-]/g, "_");
}

function appToolOf(tool: Record<string, unknown>): AppTool {
  const meta = isRecord(tool._meta) ? tool._meta : {};
  const ui = isRecord(meta.ui) ? meta.ui : {};
  const legacy = meta["ui/resourceUri"];
  const uri =
    typeof ui.resourceUri === "string"
      ? ui.resourceUri
      : typeof legacy === "string"
        ? legacy
        : null;
  // visibility を省いたツールは、モデルと画面の両方から呼べる
  const visibility = Array.isArray(ui.visibility)
    ? ui.visibility
    : ["model", "app"];
  const annotations = isRecord(tool.annotations) ? tool.annotations : {};
  return {
    resourceUri: uri?.startsWith("ui://") ? uri : null,
    app: visibility.includes("app"),
    readOnly: annotations.readOnlyHint === true,
  };
}

/**
 * tako が自分でつなぐ、プラグインの MCP のクライアント。
 * セッションの claude とは別のプロセスを起動し、画面の取得と、画面からのツールの呼び出しに使う。
 */
export class PluginMcp {
  readonly #name: string;
  readonly #directory: string;
  readonly #npxDirectory: string;
  readonly #logError: (error: unknown) => void;
  #client: Promise<Client> | null = null;
  #tools: Promise<Map<string, AppTool>> | null = null;
  #closed = false;

  constructor(options: {
    name: string;
    directory: string;
    /** npx を動かす場所。 */
    npxDirectory: string;
    logError: (error: unknown) => void;
  }) {
    this.#name = options.name;
    this.#directory = options.directory;
    this.#npxDirectory = options.npxDirectory;
    this.#logError = options.logError;
  }

  #connect(): Promise<Client> {
    if (this.#closed) throw unavailable("The plugin was removed");
    if (this.#client) return this.#client;
    const connecting = (async () => {
      const config = await readMcpConfig(this.#directory, this.#name);
      if (!config)
        throw unavailable(
          `.mcp.json に stdio の tako-${this.#name} がありません`,
        );
      const cwd = commandDirectory(
        config.command,
        this.#directory,
        this.#npxDirectory,
      );
      await mkdir(cwd, { recursive: true });
      const client = new Client({ name: "tako", version: "1" });
      const transport = new StdioClientTransport({
        command: config.command,
        args: config.args,
        cwd,
        env: {
          ...baseEnvironment(this.#directory),
          ...config.env,
          CLAUDE_PLUGIN_ROOT: this.#directory,
        },
        stderr: "ignore",
      });
      // 落ちたら、次の呼び出しでつなぎ直す
      transport.onclose = () => {
        if (this.#client !== connecting) return;
        this.#client = null;
        this.#tools = null;
      };
      try {
        await client.connect(transport, { timeout: REQUEST_TIMEOUT_MS });
      } catch (error) {
        await transport.close().catch(() => {});
        throw unavailable(
          `プラグインの MCP につなげません: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      if (this.#closed) {
        await client.close();
        throw unavailable("The plugin was removed");
      }
      return client;
    })();
    // 失敗を覚えず、.mcp.json を直したあとの呼び出しでつなぎ直す
    connecting.catch(() => {
      if (this.#client === connecting) this.#client = null;
    });
    this.#client = connecting;
    return connecting;
  }

  /** ツールの MCP Apps の宣言。tools/list を 1 度だけ読み、つなぎ直したら読み直す。 */
  async tool(name: string): Promise<AppTool | null> {
    this.#tools ??= this.#connect().then(async (client) => {
      const tools = new Map<string, AppTool>();
      let cursor: string | undefined;
      do {
        const page = await client.listTools(cursor ? { cursor } : undefined, {
          timeout: REQUEST_TIMEOUT_MS,
        });
        for (const tool of page.tools) {
          const declared = appToolOf(
            tool as unknown as Record<string, unknown>,
          );
          tools.set(tool.name, declared);
          // Claude Code の名前で引けるようにする。実の名前と重なるときは実の名前を優先する
          const normalized = normalizeToolName(tool.name);
          if (!tools.has(normalized)) tools.set(normalized, declared);
        }
        cursor = page.nextCursor;
      } while (cursor);
      return tools;
    });
    try {
      return (await this.#tools).get(name) ?? null;
    } catch (error) {
      this.#tools = null;
      throw error;
    }
  }

  /** 画面の HTML と、リソースが宣言した CSP と権限。 */
  async readResource(uri: string): Promise<AppResource> {
    if (!uri.startsWith("ui://"))
      throw new CommandError(RPC_ERROR.invalidParams, "ui:// ではありません");
    const client = await this.#connect();
    const result = await client.readResource(
      { uri },
      { timeout: REQUEST_TIMEOUT_MS },
    );
    const content = result.contents.find((item) => item.uri === uri);
    if (!content || content.mimeType !== APP_MIME_TYPE)
      throw unavailable(`${uri} は MCP Apps の画面ではありません`);
    const html =
      "text" in content && typeof content.text === "string"
        ? content.text
        : "blob" in content && typeof content.blob === "string"
          ? Buffer.from(content.blob, "base64").toString("utf8")
          : null;
    if (html === null) throw unavailable(`${uri} に HTML がありません`);
    const meta = isRecord(content._meta) ? content._meta : {};
    const ui = isRecord(meta.ui) ? meta.ui : {};
    return { html, csp: ui.csp ?? null, permissions: ui.permissions ?? null };
  }

  async callTool(name: string, input: Record<string, unknown>) {
    const client = await this.#connect();
    return client.callTool({ name, arguments: input });
  }

  async close(): Promise<void> {
    this.#closed = true;
    const client = this.#client;
    this.#client = null;
    this.#tools = null;
    if (!client) return;
    try {
      await (await client).close();
    } catch (error) {
      // つながる前に失敗したクライアントは、閉じるものがない
      if (!(error instanceof CommandError)) this.#logError(error);
    }
  }
}
