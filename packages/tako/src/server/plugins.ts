import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import {
  type PluginManifest,
  type PluginPointing,
  validateManifest,
} from "@yuske-nakajima/tako-plugin-kit";
import { PLUGIN_HOST } from "@yuske-nakajima/tako-plugin-kit/runtime";
import {
  type AppTool,
  type PluginDisclosure,
  type PluginEventBody,
  type PluginRenderer,
  type PluginSummary,
  RPC_ERROR,
} from "../shared/rpc-contract.js";
import { CommandError } from "./command-error.js";
import {
  type ConfiguredPlugin,
  type PluginApproval,
  readPluginConfig,
  writePluginConfig,
} from "./plugin-config.js";
import { type AppResource, PluginMcp } from "./plugin-mcp.js";
import { PluginProcess, type PluginProcessTimings } from "./plugin-process.js";

/** ファイル名とディレクトリー名に使うので、英小文字、数字、ハイフンに限る。 */
const NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

export interface PluginManagerOptions {
  /** `config.json`。 */
  configFile: string;
  /** プラグインの起動情報を置くディレクトリー。 */
  runDirectory: string;
  /** プラグインのデータを置くディレクトリー。`<name>/` を足して使う。 */
  dataDirectory: string;
  log: (message: string) => void;
  logError: (error: unknown) => void;
  /** プラグインの一覧か、サーバーの様子が変わった。 */
  onChange: () => void;
  timings?: PluginProcessTimings;
}

/** セッションに渡すプラグイン。 */
export interface SessionPlugin {
  name: string;
  /** 絶対パス。 */
  path: string;
}

/** 指し示しに使う、プラグインの宣言と様子。 */
export interface PluginPointingTarget {
  /** 読み込めないか、サーバーを止めた理由。 */
  problem: string | null;
  navigate: PluginPointing | null;
  highlight: PluginPointing | null;
  /** 宣言の views のパス。 */
  views: string[];
  /** 動いているサーバーのオリジン。動いていなければ null。 */
  origin: string | null;
}

/** セッションのイベントを受け取るプラグイン。 */
export interface PluginEventReceiver {
  name: string;
  /** 追加し直すと変わる。前の宣言で渡したイベントを、新しいプラグインに見せないために使う。 */
  key: object;
  kinds: readonly PluginEventBody["kind"][];
  /** 動いているサーバー。動いていなければ null。 */
  server: { port: number; token: string } | null;
}

interface LoadedPlugin {
  configured: ConfiguredPlugin;
  /** 宣言を読めたときだけ持つ。 */
  disclosure: PluginDisclosure | null;
  manifest: PluginManifest | null;
  process: PluginProcess | null;
  /** 画面の取得と、画面からのツールの呼び出しに使う。読み込めたプラグインだけが持つ。 */
  mcp: PluginMcp | null;
  /** 読み込めない理由。あればセッションに渡さず、サーバーも起動しない。 */
  problem: string | null;
}

/** プラグインのサーバーは 127.0.0.1 だけで待ち受ける。 */
function originOf(info: { port: number } | null): string | null {
  return info ? `http://${PLUGIN_HOST}:${info.port}` : null;
}

function invalid(message: string): CommandError {
  return new CommandError(RPC_ERROR.invalidParams, message);
}

async function readJson(file: string, label: string): Promise<unknown> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      throw invalid(`${label} がありません`);
    throw error;
  }
  try {
    return JSON.parse(text);
  } catch {
    throw invalid(`${label} を JSON として読めません`);
  }
}

/** プラグインのディレクトリーから、2 つの宣言を読んで確かめる。 */
export async function inspectPlugin(directory: string): Promise<{
  disclosure: PluginDisclosure;
  manifest: PluginManifest;
}> {
  if (!path.isAbsolute(directory))
    throw invalid("プラグインのパスは絶対パスにしてください");
  let root: string;
  try {
    // シンボリックリンクをたどった場所にそろえ、claude が知らせるパスと照合できるようにする
    root = await realpath(directory);
  } catch {
    throw invalid(`${path.resolve(directory)} がありません`);
  }
  if (!(await stat(root)).isDirectory())
    throw invalid(`${root} はディレクトリーではありません`);
  const claude = await readJson(
    path.join(root, ".claude-plugin", "plugin.json"),
    ".claude-plugin/plugin.json",
  );
  const name = (claude as { name?: unknown } | null)?.name;
  if (typeof name !== "string" || !NAME_PATTERN.test(name))
    throw invalid(
      ".claude-plugin/plugin.json の name は、英小文字、数字、ハイフンにしてください",
    );
  const validation = validateManifest(
    await readJson(
      path.join(root, ".tako-plugin", "plugin.json"),
      ".tako-plugin/plugin.json",
    ),
  );
  if (!validation.ok)
    throw invalid(
      `.tako-plugin/plugin.json が正しくありません: ${validation.errors.join("、")}`,
    );
  const { manifest } = validation;
  return {
    manifest,
    disclosure: {
      name,
      path: root,
      command: manifest.server
        ? [manifest.server.command, ...(manifest.server.args ?? [])]
        : null,
      access: manifest.access,
      events: manifest.events ?? [],
      renderers: (manifest.renderers ?? []).map(({ tool, command, path }) => ({
        tool,
        command: command ?? null,
        path,
      })),
    },
  };
}

function sameCommand(a: string[] | null, b: string[] | null): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function rendererKey(renderer: PluginRenderer): string {
  return JSON.stringify([renderer.tool, renderer.command, renderer.path]);
}

/** a の renderers が、すべて b にあるか。 */
function rendersWithin(
  a: readonly PluginRenderer[],
  b: readonly PluginRenderer[],
): boolean {
  const known = new Set(b.map(rendererKey));
  return a.every((renderer) => known.has(rendererKey(renderer)));
}

/** 確認した内容が、宣言の内容を覆っているか。コマンドは同じでなければならない。 */
function covers(
  approved: PluginApproval,
  disclosure: PluginDisclosure,
): boolean {
  if (!sameCommand(approved.command, disclosure.command)) return false;
  if (disclosure.access === "write" && approved.access !== "write")
    return false;
  return (
    disclosure.events.every((kind) => approved.events.includes(kind)) &&
    rendersWithin(disclosure.renderers, approved.renderers)
  );
}

/** `~/.tako/config.json` のプラグインを読み、サーバーを起動し、セッションに渡すパスを持つ。 */
export class PluginManager {
  readonly #options: PluginManagerOptions;
  readonly #plugins = new Map<string, LoadedPlugin>();
  /** 変更を 1 つずつ流す。同時の link と remove で設定を書き負けない。 */
  #queue: Promise<unknown> = Promise.resolve();
  readonly #addListeners = new Set<(plugin: SessionPlugin) => void>();
  #started = false;

  private constructor(options: PluginManagerOptions) {
    this.#options = options;
  }

  static async create(options: PluginManagerOptions): Promise<PluginManager> {
    const manager = new PluginManager(options);
    const config = await readPluginConfig(options.configFile, options.logError);
    for (const configured of config.plugins)
      manager.#plugins.set(configured.name, await manager.#load(configured));
    return manager;
  }

  async #load(configured: ConfiguredPlugin): Promise<LoadedPlugin> {
    try {
      const { disclosure, manifest } = await inspectPlugin(
        configured.source.path,
      );
      if (disclosure.name !== configured.name)
        return {
          configured,
          disclosure,
          manifest: null,
          process: null,
          mcp: null,
          problem: `名前が ${disclosure.name} に変わりました。tako plugin link で追加し直してください`,
        };
      if (!covers(configured.approved, disclosure))
        return {
          configured,
          disclosure,
          manifest: null,
          process: null,
          mcp: null,
          problem:
            "宣言の起動するコマンド、書き込み、イベントの種類、描く出力のどれかが、確認した内容から変わりました。tako plugin link で確認し直してください",
        };
      return {
        configured,
        disclosure,
        manifest,
        process: this.#process(configured.name, disclosure, manifest),
        mcp: this.#mcp(configured.name, disclosure),
        problem: null,
      };
    } catch (error) {
      return {
        configured,
        disclosure: null,
        manifest: null,
        process: null,
        mcp: null,
        problem: error instanceof Error ? error.message : String(error),
      };
    }
  }

  #process(
    name: string,
    disclosure: PluginDisclosure,
    manifest: PluginManifest,
    { reuseRunning = true } = {},
  ): PluginProcess | null {
    if (!manifest.server) return null;
    return new PluginProcess({
      name,
      directory: disclosure.path,
      command: manifest.server.command,
      args: manifest.server.args ?? [],
      runtimeFile: path.join(this.#options.runDirectory, `${name}.json`),
      dataDirectory: this.#dataDirectory(name, manifest),
      timings: this.#options.timings,
      reuseRunning,
      log: this.#options.log,
      onChange: this.#options.onChange,
    });
  }

  #dataDirectory(name: string, manifest: PluginManifest): string | null {
    return manifest.data ? path.join(this.#options.dataDirectory, name) : null;
  }

  /** Claude Code が起動するものとそろえるため、データの場所は渡さない。 */
  #mcp(name: string, disclosure: PluginDisclosure): PluginMcp {
    return new PluginMcp({
      name,
      directory: disclosure.path,
      logError: this.#options.logError,
    });
  }

  #enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.#queue.catch(() => {}).then(task);
    this.#queue = next;
    return next;
  }

  #save(plugins: Map<string, LoadedPlugin>): Promise<void> {
    return writePluginConfig(this.#options.configFile, {
      plugins: [...plugins.values()].map(({ configured }) => configured),
    });
  }

  /** 読み込めたプラグインのサーバーを起動する。待たずに返る。 */
  start(): void {
    this.#started = true;
    for (const plugin of this.#plugins.values())
      void plugin.process?.start().catch(this.#options.logError);
  }

  async stop(): Promise<void> {
    this.#started = false;
    await Promise.all(
      [...this.#plugins.values()].flatMap((plugin) => [
        plugin.process?.stop(),
        plugin.mcp?.close(),
      ]),
    );
  }

  #usable(name: string): PluginMcp {
    const plugin = this.#plugins.get(name);
    if (!plugin) throw new CommandError(RPC_ERROR.notFound, "Plugin not found");
    if (!plugin.mcp)
      throw new CommandError(
        RPC_ERROR.conflict,
        plugin.problem ?? "The plugin is not loaded",
      );
    return plugin.mcp;
  }

  /** ツールの MCP Apps の宣言。確認が要るかは、プラグインが書き込みを持つかで決める。 */
  async appTool(name: string, tool: string): Promise<AppTool | null> {
    const mcp = this.#usable(name);
    const declared = await mcp.tool(tool);
    if (!declared) return null;
    const write = this.#plugins.get(name)?.disclosure?.access === "write";
    return {
      resourceUri: declared.resourceUri,
      app: declared.app,
      confirm: write && !declared.readOnly,
    };
  }

  readAppResource(name: string, uri: string): Promise<AppResource> {
    return this.#usable(name).readResource(uri);
  }

  /** 画面からツールを呼ぶ。画面に出していないツールと、確認のない書き込みは断る。 */
  async callAppTool(
    name: string,
    tool: string,
    input: Record<string, unknown>,
    confirmed: boolean,
  ): Promise<unknown> {
    const declared = await this.appTool(name, tool);
    if (!declared?.app)
      throw new CommandError(
        RPC_ERROR.invalidParams,
        `${tool} は画面から呼べるツールではありません`,
      );
    if (declared.confirm && !confirmed)
      throw new CommandError(
        RPC_ERROR.conflict,
        `${tool} は書き込みのツールなので、利用者の確認が要ります`,
      );
    return this.#usable(name).callTool(tool, input);
  }

  list(): PluginSummary[] {
    return [...this.#plugins.values()].map((plugin) => ({
      name: plugin.configured.name,
      path: plugin.disclosure?.path ?? plugin.configured.source.path,
      command: plugin.disclosure?.command ?? null,
      access: plugin.disclosure?.access ?? plugin.configured.approved.access,
      events: plugin.disclosure?.events ?? plugin.configured.approved.events,
      server:
        plugin.process === null
          ? "none"
          : plugin.process.state === "stopped"
            ? "starting"
            : plugin.process.state,
      problem: plugin.problem ?? plugin.process?.problem ?? null,
      views: (plugin.manifest?.views ?? []).map(({ path, title }) => ({
        path,
        title,
      })),
      origin: originOf(plugin.process?.info ?? null),
      renderers:
        plugin.disclosure?.renderers ?? plugin.configured.approved.renderers,
    }));
  }

  /** 指し示しに使う宣言と、画面を出せるか。プラグインがなければ null。 */
  pointing(name: string): PluginPointingTarget | null {
    const plugin = this.#plugins.get(name);
    if (!plugin) return null;
    const manifest = plugin.manifest;
    return {
      problem: plugin.problem ?? plugin.process?.problem ?? null,
      navigate: manifest?.navigate ?? null,
      highlight: manifest?.highlight ?? null,
      views: (manifest?.views ?? []).map((view) => view.path),
      origin: originOf(plugin.process?.info ?? null),
    };
  }

  /** 宣言して利用者が確認したイベントの種類を持つ、読み込めたプラグイン。 */
  eventReceivers(): PluginEventReceiver[] {
    return [...this.#plugins.values()].flatMap((plugin) => {
      const kinds = plugin.manifest?.events ?? [];
      if (plugin.problem !== null || !plugin.process || kinds.length === 0)
        return [];
      const info = plugin.process.info;
      return [
        {
          name: plugin.configured.name,
          key: plugin,
          kinds,
          server: info ? { port: info.port, token: info.token } : null,
        },
      ];
    });
  }

  /** セッションに渡す、読み込めたプラグイン。 */
  sessionPlugins(): SessionPlugin[] {
    return [...this.#plugins.values()].flatMap((plugin) =>
      plugin.problem === null && plugin.disclosure
        ? [{ name: plugin.configured.name, path: plugin.disclosure.path }]
        : [],
    );
  }

  /** 追加したプラグインを知らせる。動いているセッションに足すのに使う。 */
  onAdd(listener: (plugin: SessionPlugin) => void): () => void {
    this.#addListeners.add(listener);
    return () => this.#addListeners.delete(listener);
  }

  async inspect(directory: string): Promise<PluginDisclosure> {
    return (await inspectPlugin(directory)).disclosure;
  }

  /** approved.renderers を省くと、何も描かないと確認したものとして扱う。 */
  link(
    directory: string,
    confirmed: Omit<PluginApproval, "renderers"> & {
      name: string;
      renderers?: PluginRenderer[];
    },
  ): Promise<string> {
    const approved = { ...confirmed, renderers: confirmed.renderers ?? [] };
    return this.#enqueue(async () => {
      const { disclosure, manifest } = await inspectPlugin(directory);
      const sameEvents =
        approved.events.length === disclosure.events.length &&
        disclosure.events.every((kind) => approved.events.includes(kind));
      const sameRenderers =
        approved.renderers.length === disclosure.renderers.length &&
        rendersWithin(disclosure.renderers, approved.renderers) &&
        rendersWithin(approved.renderers, disclosure.renderers);
      if (
        !sameCommand(approved.command, disclosure.command) ||
        approved.access !== disclosure.access ||
        !sameEvents ||
        !sameRenderers
      )
        throw new CommandError(
          RPC_ERROR.conflict,
          "確認した内容が宣言と違います。もう一度確認してください",
        );
      if (approved.name !== disclosure.name)
        throw new CommandError(
          RPC_ERROR.conflict,
          "確認した内容が宣言と違います。もう一度確認してください",
        );
      const previous = this.#plugins.get(disclosure.name);
      // 名前を変えて入れ直したディレクトリーは、前の名前の項目を外す。同じものを 2 つ渡さない
      const renamed = [...this.#plugins].filter(
        ([name, other]) =>
          name !== disclosure.name &&
          other.disclosure?.path === disclosure.path,
      );
      const configured: ConfiguredPlugin = {
        name: disclosure.name,
        source: { kind: "link", path: disclosure.path },
        approved: {
          command: approved.command,
          access: approved.access,
          events: approved.events,
          renderers: approved.renderers,
        },
      };
      // 書けなかったときに、動いているものと設定が食い違わないよう、先に書く
      const next = new Map(this.#plugins);
      for (const [name] of renamed) next.delete(name);
      next.set(disclosure.name, {
        configured,
        disclosure,
        manifest,
        process: null,
        mcp: null,
        problem: null,
      });
      await this.#save(next);

      await previous?.process?.stop();
      await previous?.mcp?.close();
      for (const [, other] of renamed) {
        await other.process?.stop();
        await other.mcp?.close();
      }
      const loaded: LoadedPlugin = {
        configured,
        disclosure,
        manifest,
        // 置き換えるときは、前のプラグインのために動いていたサーバーを新しいもののとして使わない
        process: this.#process(disclosure.name, disclosure, manifest, {
          reuseRunning: previous === undefined,
        }),
        mcp: this.#mcp(disclosure.name, disclosure),
        problem: null,
      };
      next.set(disclosure.name, loaded);
      this.#plugins.clear();
      for (const [name, plugin] of next) this.#plugins.set(name, plugin);
      if (this.#started)
        void loaded.process?.start().catch(this.#options.logError);
      this.#options.onChange();
      for (const listener of this.#addListeners) {
        try {
          listener({ name: disclosure.name, path: disclosure.path });
        } catch (error) {
          this.#options.logError(error);
        }
      }
      return disclosure.name;
    });
  }

  remove(name: string): Promise<string> {
    return this.#enqueue(async () => {
      const plugin = this.#plugins.get(name);
      if (!plugin)
        throw new CommandError(RPC_ERROR.notFound, "Plugin not found");
      const next = new Map(this.#plugins);
      next.delete(name);
      await this.#save(next);
      this.#plugins.delete(name);
      await plugin.process?.stop();
      await plugin.mcp?.close();
      this.#options.onChange();
      return path.join(this.#options.dataDirectory, name);
    });
  }
}
