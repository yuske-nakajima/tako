import path from "node:path";
import type { ExternalTool } from "../shared/external.js";
import { RPC_ERROR, type RpcParams } from "../shared/rpc-contract.js";
import { CommandError } from "./command-error.js";
import type { ExternalSource } from "./external-board.js";
import type { PluginMcp } from "./plugin-mcp.js";
import type { PluginManager } from "./plugins.js";
import { toolsInTime } from "./tools-in-time.js";

/** ツールの実行を待つ時間。呼ぶ側の Claude が先に待つのをやめることもある。 */
const CALL_TIMEOUT_MS = 30 * 60_000;

interface ExternalClient extends ExternalSource {
  sessionId: string | null;
  /** プラグインごとの、この呼び出し元のプロセス。shared が入れ替わったら作り直す。 */
  mcps: Map<string, { shared: PluginMcp; own: PluginMcp }>;
  /** 実行中のツール。callId で引く。 */
  calls: Map<string, AbortController>;
}

export interface ExternalClientsOptions {
  plugins: Pick<PluginManager, "mcps" | "mcpFor">;
  /** 外の Claude につないだ MCP の接続が開いているか。 */
  isConnected: (connectionId: string) => boolean;
  /** tako のセッションが定期実行の回か。知らないセッションは null。 */
  isScheduled: (sessionId: string) => boolean | null;
  /** ツールの一覧が変わったことを知らせる。 */
  notify: (connectionId: string) => void;
  logError: (error: unknown) => void;
  listWaitMs?: number;
}

function unknownConnection(): CommandError {
  return new CommandError(RPC_ERROR.notFound, "Connection not found");
}

/**
 * 外の Claude につないだ tako の MCP ごとに、プラグインのツールを取り次ぐ。
 * プラグインは起動したときの環境変数で呼び出し元を見分けるので、プロセスを接続ごとに分ける。
 */
export class ExternalClients {
  readonly #options: ExternalClientsOptions;
  readonly #clients = new Map<string, ExternalClient>();

  constructor(options: ExternalClientsOptions) {
    this.#options = options;
  }

  open(
    connectionId: string,
    client: ExternalSource & { sessionId: string | null },
  ): void {
    if (!this.#options.isConnected(connectionId)) throw unknownConnection();
    if (client.cwd !== null && !path.isAbsolute(client.cwd))
      throw new CommandError(RPC_ERROR.invalidParams, "cwd must be absolute");
    if (this.#clients.has(connectionId))
      throw new CommandError(RPC_ERROR.conflict, "Already open");
    this.#clients.set(connectionId, {
      ...client,
      mcps: new Map(),
      calls: new Map(),
    });
  }

  get(connectionId: string): ExternalClient {
    const client = this.#clients.get(connectionId);
    if (!client) throw unknownConnection();
    return client;
  }

  /** 一覧は接続によらないので、共有のプロセスから読む。読めないプラグインは飛ばす。 */
  async tools(connectionId: string): Promise<ExternalTool[]> {
    const { sessionId } = this.get(connectionId);
    // 開いている tako のセッションは、同じプラグインを直接読み込んでいる
    if (sessionId && this.#options.isScheduled(sessionId) !== null) return [];
    const { notify, logError, listWaitMs } = this.#options;
    const lists = await Promise.all(
      [...this.#options.plugins.mcps()].map(async ([plugin, mcp]) => {
        const definitions = await toolsInTime(mcp, {
          waitMs: listWaitMs,
          late: () => {
            if (this.#clients.has(connectionId)) notify(connectionId);
          },
          logError,
        });
        return definitions.map((definition) => ({ plugin, definition }));
      }),
    );
    return lists.flat();
  }

  async callTool(
    connectionId: string,
    request: Omit<RpcParams<"external.callTool">, "connectionId">,
  ): Promise<unknown> {
    const client = this.get(connectionId);
    const { callId } = request;
    const stop = new AbortController();
    client.calls.set(callId, stop);
    try {
      return await this.#call(connectionId, client, request, stop.signal);
    } finally {
      client.calls.delete(callId);
    }
  }

  /** 実行中のツールをやめ、プラグインにも伝える。 */
  cancel(connectionId: string, callId: string): void {
    this.get(connectionId).calls.get(callId)?.abort();
  }

  async #call(
    connectionId: string,
    client: ExternalClient,
    {
      plugin,
      tool,
      arguments: input,
    }: Omit<RpcParams<"external.callTool">, "connectionId">,
    signal: AbortSignal,
  ): Promise<unknown> {
    const shared = this.#options.plugins.mcps().get(plugin);
    if (!shared) throw new CommandError(RPC_ERROR.notFound, "Plugin not found");
    const definitions = await shared.modelTools();
    if (!definitions.some(({ name }) => name === tool))
      throw new CommandError(
        RPC_ERROR.invalidParams,
        `The ${plugin} plugin has no tool named "${tool}"`,
      );
    // 待っている間に切れた接続に、閉じる契機のないプロセスを作らない
    if (this.#clients.get(connectionId) !== client) throw unknownConnection();
    const own = this.#own(client, plugin, shared);
    try {
      signal.throwIfAborted();
      return await own.callTool(tool, input, {
        timeout: CALL_TIMEOUT_MS,
        signal,
      });
    } catch (error) {
      if (error instanceof CommandError) throw error;
      throw new CommandError(
        RPC_ERROR.conflict,
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  #own(client: ExternalClient, plugin: string, shared: PluginMcp): PluginMcp {
    if (this.#options.plugins.mcps().get(plugin) !== shared)
      throw new CommandError(
        RPC_ERROR.conflict,
        "The plugin was replaced. Call the tool again.",
      );
    const known = client.mcps.get(plugin);
    if (known?.shared === shared) return known.own;
    if (known) this.#close(known.own);
    const { sessionId, cwd } = client;
    const own = this.#options.plugins.mcpFor(plugin, {
      cwd,
      session: sessionId
        ? {
            id: sessionId,
            // 確かめられないセッションに、利用者だけが決める操作をさせない
            scheduled: this.#options.isScheduled(sessionId) ?? true,
          }
        : null,
    });
    client.mcps.set(plugin, { shared, own });
    return own;
  }

  #close(mcp: PluginMcp): void {
    void mcp.close().catch(this.#options.logError);
  }

  /** 入れ替えたか外したプラグインの、古いプロセスを止める。 */
  sweep(): void {
    const current = this.#options.plugins.mcps();
    for (const client of this.#clients.values())
      for (const [plugin, { shared, own }] of client.mcps)
        if (current.get(plugin) !== shared) {
          client.mcps.delete(plugin);
          this.#close(own);
        }
  }

  async disconnect(connectionId: string): Promise<void> {
    const client = this.#clients.get(connectionId);
    if (!client) return;
    this.#clients.delete(connectionId);
    await Promise.all([...client.mcps.values()].map(({ own }) => own.close()));
  }

  async closeAll(): Promise<void> {
    await Promise.all(
      [...this.#clients.keys()].map((id) => this.disconnect(id)),
    );
  }
}
