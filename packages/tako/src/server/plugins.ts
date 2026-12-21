import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import {
  type PluginManifest,
  validateManifest,
} from "@yuske-nakajima/tako-plugin-kit";
import { PLUGIN_HOST } from "@yuske-nakajima/tako-plugin-kit/runtime";
import {
  type PluginDisclosure,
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

interface LoadedPlugin {
  configured: ConfiguredPlugin;
  /** 宣言を読めたときだけ持つ。 */
  disclosure: PluginDisclosure | null;
  manifest: PluginManifest | null;
  process: PluginProcess | null;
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
    },
  };
}

function sameCommand(a: string[] | null, b: string[] | null): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** 確認した内容が、宣言の内容を覆っているか。コマンドは同じでなければならない。 */
function covers(
  approved: PluginApproval,
  disclosure: PluginDisclosure,
): boolean {
  if (!sameCommand(approved.command, disclosure.command)) return false;
  if (disclosure.access === "write" && approved.access !== "write")
    return false;
  return disclosure.events.every((kind) => approved.events.includes(kind));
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
          problem: `名前が ${disclosure.name} に変わりました。tako plugin link で追加し直してください`,
        };
      if (!covers(configured.approved, disclosure))
        return {
          configured,
          disclosure,
          manifest: null,
          process: null,
          problem:
            "宣言の起動するコマンド、書き込み、イベントの種類のどれかが、確認した内容から変わりました。tako plugin link で確認し直してください",
        };
      return {
        configured,
        disclosure,
        manifest,
        process: this.#process(configured.name, disclosure, manifest),
        problem: null,
      };
    } catch (error) {
      return {
        configured,
        disclosure: null,
        manifest: null,
        process: null,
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
      dataDirectory: manifest.data
        ? path.join(this.#options.dataDirectory, name)
        : null,
      timings: this.#options.timings,
      reuseRunning,
      log: this.#options.log,
      onChange: this.#options.onChange,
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
      [...this.#plugins.values()].map((plugin) => plugin.process?.stop()),
    );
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
    }));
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

  link(
    directory: string,
    approved: PluginApproval & { name: string },
  ): Promise<string> {
    return this.#enqueue(async () => {
      const { disclosure, manifest } = await inspectPlugin(directory);
      const sameEvents =
        approved.events.length === disclosure.events.length &&
        disclosure.events.every((kind) => approved.events.includes(kind));
      if (
        !sameCommand(approved.command, disclosure.command) ||
        approved.access !== disclosure.access ||
        !sameEvents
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
        problem: null,
      });
      await this.#save(next);

      await previous?.process?.stop();
      for (const [, other] of renamed) await other.process?.stop();
      const loaded: LoadedPlugin = {
        configured,
        disclosure,
        manifest,
        // 置き換えるときは、前のプラグインのために動いていたサーバーを新しいもののとして使わない
        process: this.#process(disclosure.name, disclosure, manifest, {
          reuseRunning: previous === undefined,
        }),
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
      this.#options.onChange();
      return path.join(this.#options.dataDirectory, name);
    });
  }
}
