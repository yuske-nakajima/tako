import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import type { ExternalTool } from "../shared/external.js";
import { RPC_ERROR } from "../shared/rpc-contract.js";
import { type PluginMcpCaller, pluginEnvironment } from "./caller-env.js";
import { CommandError } from "./command-error.js";
import { placeCommand } from "./plugin-source.js";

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

/** tools/list が返したツール。 */
export type ToolDefinition = ExternalTool["definition"];

interface DeclaredTool {
  definition: ToolDefinition;
  app: AppTool;
  /** モデルから呼べる。 */
  model: boolean;
}

/** `.mcp.json` の `tako-<name>` を読む。stdio のサーバーだけを使う。 */
async function readMcpConfig(
  directory: string,
  name: string,
  variables: Record<string, string>,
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

/** Claude Code が MCP のツールの名前を作るときと同じく、使えない文字を `_` にする。 */
export function normalizeToolName(name: string): string {
  return name.replace(/[^a-zA-Z0-9_-]/g, "_");
}

function declaredTool(tool: ToolDefinition): DeclaredTool {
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
    definition: tool,
    app: {
      resourceUri: uri?.startsWith("ui://") ? uri : null,
      app: visibility.includes("app"),
      readOnly: annotations.readOnlyHint === true,
    },
    model: visibility.includes("model"),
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
  readonly #caller: PluginMcpCaller | null;
  #client: Promise<Client> | null = null;
  /** つないでいる途中の、起動したプロセス。 */
  #starting: StdioClientTransport | null = null;
  #tools: Promise<DeclaredTool[]> | null = null;
  #closed = false;

  constructor(options: {
    name: string;
    directory: string;
    /** npx を動かす場所。 */
    npxDirectory: string;
    logError: (error: unknown) => void;
    /** 省くと、特定の呼び出し元を持たない。 */
    caller?: PluginMcpCaller;
  }) {
    this.#name = options.name;
    this.#directory = options.directory;
    this.#npxDirectory = options.npxDirectory;
    this.#logError = options.logError;
    this.#caller = options.caller ?? null;
  }

  #connect(): Promise<Client> {
    if (this.#closed) throw unavailable("The plugin was removed");
    if (this.#client) return this.#client;
    const connecting = (async () => {
      const environment = pluginEnvironment(this.#directory, this.#caller);
      const config = await readMcpConfig(
        this.#directory,
        this.#name,
        environment,
      );
      if (!config)
        throw unavailable(
          `.mcp.json に stdio の tako-${this.#name} がありません`,
        );
      const { cwd, args } = placeCommand(
        config.command,
        config.args,
        this.#directory,
        this.#npxDirectory,
      );
      await mkdir(cwd, { recursive: true });
      if (this.#closed) throw unavailable("The plugin was removed");
      const client = new Client({ name: "tako", version: "1" });
      const transport = new StdioClientTransport({
        command: config.command,
        args,
        cwd,
        env: {
          ...environment,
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
      this.#starting = transport;
      try {
        await client.connect(transport, { timeout: REQUEST_TIMEOUT_MS });
      } catch (error) {
        await transport.close().catch(() => {});
        throw unavailable(
          `プラグインの MCP につなげません: ${error instanceof Error ? error.message : String(error)}`,
        );
      } finally {
        this.#starting = null;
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

  /** tools/list を 1 度だけ読み、つなぎ直したら読み直す。 */
  async #declared(): Promise<DeclaredTool[]> {
    this.#tools ??= this.#connect().then(async (client) => {
      const tools: DeclaredTool[] = [];
      let cursor: string | undefined;
      do {
        const page = await client.listTools(cursor ? { cursor } : undefined, {
          timeout: REQUEST_TIMEOUT_MS,
        });
        for (const tool of page.tools)
          tools.push(declaredTool(tool as unknown as ToolDefinition));
        cursor = page.nextCursor;
      } while (cursor);
      return tools;
    });
    try {
      return await this.#tools;
    } catch (error) {
      this.#tools = null;
      throw error;
    }
  }

  /** ツールの MCP Apps の宣言。Claude Code の名前でも引き、実の名前と重なるときは実の名前を優先する。 */
  async tool(name: string): Promise<AppTool | null> {
    const tools = await this.#declared();
    const found =
      tools.find(({ definition }) => definition.name === name) ??
      tools.find(
        ({ definition }) => normalizeToolName(definition.name) === name,
      );
    return found?.app ?? null;
  }

  /** モデルから呼べるツール。 */
  async modelTools(): Promise<ToolDefinition[]> {
    return (await this.#declared()).flatMap(({ definition, model }) =>
      model ? [definition] : [],
    );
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

  /** @param options 省くと、MCP のクライアントの既定の時間まで待つ */
  async callTool(
    name: string,
    input: Record<string, unknown>,
    options?: { timeout: number; signal: AbortSignal },
  ) {
    const client = await this.#connect();
    return client.callTool({ name, arguments: input }, options);
  }

  async close(): Promise<void> {
    this.#closed = true;
    const client = this.#client;
    this.#client = null;
    this.#tools = null;
    if (!client) return;
    // 起動に答えないプロセスを、つなぐ時間の上限まで待たない
    await this.#starting?.close().catch(this.#logError);
    try {
      await (await client).close();
    } catch (error) {
      // つながる前に失敗したクライアントは、閉じるものがない
      if (!(error instanceof CommandError)) this.#logError(error);
    }
  }
}
