import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, realpath, rm, stat } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  type PluginManifest,
  type PluginPointing,
  type PluginSchedule,
  validateManifest,
} from "@yuske-nakajima/tako-plugin-kit";
import {
  hasHiddenDeclaration,
  readClaudeDeclarations,
} from "@yuske-nakajima/tako-plugin-kit/declarations";
import { PLUGIN_HOST } from "@yuske-nakajima/tako-plugin-kit/runtime";
import {
  type AppTool,
  type PluginDisclosure,
  type PluginEventBody,
  type PluginGitSource,
  type PluginRenderer,
  type PluginSource,
  type PluginSummary,
  RPC_ERROR,
  type StagedPlugin,
} from "../shared/rpc-contract.js";
import type { PluginMcpCaller } from "./caller-env.js";
import { CommandError } from "./command-error.js";
import {
  type ConfiguredPlugin,
  hasBrokenConfig,
  type PluginApproval,
  readPluginConfig,
  writePluginConfig,
} from "./plugin-config.js";
import { type AppResource, PluginMcp } from "./plugin-mcp.js";
import { PluginProcess, type PluginProcessTimings } from "./plugin-process.js";
import {
  type GitSource,
  installCommands,
  MARKETPLACE_URL,
  PLUGIN_NAME_PATTERN,
  parseGitSource,
  placeCommand,
  readMarketplaceSource,
} from "./plugin-source.js";
import { PluginStore } from "./plugin-store.js";

/** 入れ替えたサーバーが動くのを待つ上限。起動し直しの間隔も含めて収まる長さにする。 */
const START_TIMEOUT_MS = 90_000;
/** 確認を待つ取得を残す時間。 */
const STAGE_LIFETIME_MS = 30 * 60_000;

export interface PluginManagerOptions {
  /** `config.json`。 */
  configFile: string;
  /** プラグインの起動情報を置くディレクトリー。 */
  runDirectory: string;
  /** プラグインのデータを置くディレクトリー。`<name>/` を足して使う。 */
  dataDirectory: string;
  /** git から取得したプラグインを置くディレクトリー。 */
  pluginDirectory: string;
  /** `add <name>` が選ぶ一覧の URL。省略時は tako のリポジトリのもの。 */
  marketplaceUrl?: string;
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

/** 宣言の定期実行を持つプラグイン。 */
export interface PluginSchedules {
  name: string;
  /** 取得元。版が変わっても同じ。 */
  source: string;
  /** 読み込めず、宣言がわからないときは null。 */
  schedules: PluginSchedule[] | null;
}

/** セッションのイベントを受け取るプラグイン。 */
export interface PluginEventReceiver {
  name: string;
  /** 追加し直すと変わる。前の宣言で渡したイベントを、新しいプラグインに見せないために使う。 */
  key: object;
  kinds: readonly PluginEventBody["kind"][];
  /** 動いているサーバー。動いていなければ null。 */
  server: { port: number; token: string } | null;
  /** 読み直しを求めてよいサーバーのトークンと、その鍵。入れ替えの途中では、送る相手と違う。 */
  reader: { token: string; key: object } | null;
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
  /** 渡したイベントの記録を引き継ぐ間は、同じものを使う。 */
  eventKey: object;
}

type ConfiguredSource = ConfiguredPlugin["source"];

/** 取得を終え、入れるのを待っているプラグイン。 */
interface Stage {
  id: string;
  at: number;
  source: Extract<ConfiguredSource, { kind: "git" }>;
  disclosure: PluginDisclosure;
  confirm: boolean;
  /** 取得したときに入っていた、同じ名前のプラグイン。確認に示す。 */
  replaces: LoadedPlugin | null;
}

function publicSource(source: Stage["source"]): PluginGitSource;
function publicSource(source: ConfiguredSource): PluginSource;
function publicSource(source: ConfiguredSource): PluginSource {
  if (source.kind === "link") return { kind: "link" };
  const { kind, url, ref, version, commit } = source;
  return { kind, url, ref, version, commit };
}

/** 同じリポジトリを指す書き方の違いをそろえる。確かに同じと言えないものは、違うまま残す。 */
function repositoryKey(text: string): string {
  let url: URL;
  try {
    url = new URL(text.replace(/^git@([^/:]+):(?!\/)/, "ssh://git@$1/"));
  } catch {
    return text;
  }
  const { protocol, username, host, pathname, search } = url;
  // file では、末尾の .git の有無で別のディレクトリーになる
  if (protocol === "file:") return text;
  const shared =
    protocol === "https:" || (protocol === "ssh:" && username === "git");
  const prefix = shared ? "" : `${protocol}//${username && `${username}@`}`;
  const repository = pathname.replace(/\/+$/, "").replace(/\.git$/, "");
  return `${prefix}${host.toLowerCase()}${repository}${search}`;
}

/** 取得元を見分ける文字列。違えば、名前が同じでも別の作者のプラグインかもしれない。 */
export function originKey(
  source: { kind: "git"; url: string } | { kind: "link"; path: string },
): string {
  return source.kind === "git"
    ? `git:${repositoryKey(source.url)}`
    : `link:${source.path}`;
}

/** 取得を終えたもの。予定の様子は、予定を持つ側が足す。 */
type FetchedPlugin = Omit<StagedPlugin, "enabledSchedules">;

/** 入れ直しに使うコマンド。 */
function addCommand(source: ConfiguredSource): string {
  return source.kind === "link" ? "tako plugin link" : "tako plugin add";
}

/** 動かすコマンドが、すべて前に確認したものか。 */
function commandsWithin(
  commands: readonly string[][],
  approved: readonly string[][],
): boolean {
  const known = new Set(approved.map((command) => JSON.stringify(command)));
  return commands.every((command) => known.has(JSON.stringify(command)));
}

/** 示した内容をそのまま確認したものとして残す。 */
function approvalOf(disclosure: PluginDisclosure): PluginApproval {
  const { command, mcp, automatic, access, events, renderers, schedules } =
    disclosure;
  return { command, mcp, automatic, access, events, renderers, schedules };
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

/**
 * プラグインのディレクトリーから、2 つの宣言を読んで確かめる。
 * requireDeclarations が false なら、claude が動かすものの宣言を読めなくても断らず、ないものとして返す。
 */
export async function inspectPlugin(
  directory: string,
  { requireDeclarations = true } = {},
): Promise<{
  disclosure: PluginDisclosure;
  manifest: PluginManifest;
  /** 起動の前にインストールかビルドが要るかを決める、起動するもの。 */
  runs: {
    commands: Array<{ command: string; args: string[] }>;
    usesFiles: boolean;
  };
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
  if (typeof name !== "string" || !PLUGIN_NAME_PATTERN.test(name))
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
  const declared = await readClaudeDeclarations(root, claude).catch((error) => {
    if (requireDeclarations) throw invalid((error as Error).message);
    return { mcp: [], automatic: [] };
  });
  const mcp = declared.mcp.map(({ line }) => line);
  const { automatic } = declared;
  if (hasHiddenDeclaration(declared))
    throw invalid(
      "MCP のサーバーか hooks などのコマンドに、制御文字か、見えない文字があります",
    );
  return {
    manifest,
    runs: {
      commands: [
        ...(manifest.server
          ? [
              {
                command: manifest.server.command,
                args: manifest.server.args ?? [],
              },
            ]
          : []),
        ...declared.mcp.flatMap(({ command, args }) =>
          command === null ? [] : [{ command, args }],
        ),
      ],
      usesFiles: automatic
        .flat()
        .some((part) => part.includes("CLAUDE_PLUGIN_ROOT")),
    },
    disclosure: {
      name,
      path: root,
      command: manifest.server
        ? [manifest.server.command, ...(manifest.server.args ?? [])]
        : null,
      mcp,
      automatic,
      access: manifest.access,
      events: manifest.events ?? [],
      renderers: (manifest.renderers ?? []).map(({ tool, command, path }) => ({
        tool,
        command: command ?? null,
        path,
      })),
      schedules: (manifest.schedules ?? []).map(({ name, prompt, tools }) => ({
        name,
        prompt,
        tools,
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

/** a の schedules が、内容も含めて、すべて b にあるか。 */
function schedulesWithin(
  a: readonly PluginSchedule[],
  b: readonly PluginSchedule[],
): boolean {
  const key = ({ name, prompt, tools }: PluginSchedule) =>
    JSON.stringify([name, prompt, tools]);
  const known = new Set(b.map(key));
  return a.every((schedule) => known.has(key(schedule)));
}

/** 確認した内容が、宣言の内容を覆っているか。コマンドは同じでなければならない。 */
function covers(
  approved: PluginApproval,
  disclosure: PluginDisclosure,
): boolean {
  if (!sameCommand(approved.command, disclosure.command)) return false;
  if (approved.mcp && !commandsWithin(disclosure.mcp, approved.mcp))
    return false;
  if (
    approved.automatic &&
    !commandsWithin(disclosure.automatic, approved.automatic)
  )
    return false;
  if (disclosure.access === "write" && approved.access !== "write")
    return false;
  return (
    disclosure.events.every((kind) => approved.events.includes(kind)) &&
    rendersWithin(disclosure.renderers, approved.renderers) &&
    schedulesWithin(disclosure.schedules, approved.schedules)
  );
}

/** `~/.tako/config.json` のプラグインを読み、サーバーを起動し、セッションに渡すパスを持つ。 */
export class PluginManager {
  readonly #options: PluginManagerOptions;
  readonly #plugins = new Map<string, LoadedPlugin>();
  /** 変更を 1 つずつ流す。同時の link と remove で設定を書き負けない。 */
  #queue: Promise<unknown> = Promise.resolve();
  readonly #addListeners = new Set<(plugin: SessionPlugin) => void>();
  readonly #schedulesListeners = new Set<(dropped: string[]) => void>();
  readonly #store: PluginStore;
  /** 入れるのを待っている、取得したプラグイン。 */
  readonly #stages = new Map<string, Stage>();
  /** この起動でセッションに渡したかもしれないディレクトリー。 */
  readonly #mayBeUsed = new Set<string>();
  /** 入れ替えたサーバーが動くかを確かめている間の、前のプラグイン。イベントはこちらの分として残す。 */
  #verifying: LoadedPlugin | null = null;
  #started = false;

  private constructor(options: PluginManagerOptions) {
    this.#options = options;
    this.#store = new PluginStore(options.pluginDirectory);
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
        {
          // 照合する記録のない設定では、読めない宣言でプラグインを止めない
          requireDeclarations:
            configured.approved.mcp !== undefined ||
            configured.approved.automatic !== undefined,
        },
      );
      if (disclosure.name !== configured.name)
        return {
          configured,
          disclosure,
          manifest: null,
          process: null,
          mcp: null,
          problem: `名前が ${disclosure.name} に変わりました。${addCommand(configured.source)} で追加し直してください`,
          eventKey: {},
        };
      if (!covers(configured.approved, disclosure))
        return {
          configured,
          disclosure,
          manifest: null,
          process: null,
          mcp: null,
          problem: `宣言の起動するコマンド、MCP のサーバー、hooks など自動で動くもの、書き込み、イベントの種類、描く出力、定期実行のどれかが、確認した内容から変わりました。${addCommand(configured.source)} で確認し直してください`,
          eventKey: {},
        };
      return {
        configured,
        disclosure,
        manifest,
        process: this.#process(configured.name, disclosure, manifest),
        mcp: this.#mcp(configured.name, disclosure),
        problem: null,
        eventKey: {},
      };
    } catch (error) {
      return {
        configured,
        disclosure: null,
        manifest: null,
        process: null,
        mcp: null,
        problem: error instanceof Error ? error.message : String(error),
        eventKey: {},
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
    const { cwd, args } = placeCommand(
      manifest.server.command,
      manifest.server.args ?? [],
      disclosure.path,
      this.#options.runDirectory,
    );
    return new PluginProcess({
      name,
      directory: cwd,
      pluginRoot: disclosure.path,
      command: manifest.server.command,
      args,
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
  #mcp(
    name: string,
    disclosure: PluginDisclosure,
    caller?: PluginMcpCaller,
  ): PluginMcp {
    return new PluginMcp({
      ...(caller ? { caller } : {}),
      name,
      directory: disclosure.path,
      npxDirectory: this.#options.runDirectory,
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
    void this.#store.sweep(
      [...this.#plugins.values()].map(
        ({ configured }) => configured.source.path,
      ),
      hasBrokenConfig(this.#options.configFile),
      this.#options.logError,
    );
    for (const plugin of this.#plugins.values())
      void plugin.process?.start().catch(this.#options.logError);
  }

  async stop(): Promise<void> {
    this.#started = false;
    this.#store.close();
    const stopAll = () =>
      Promise.all(
        [...this.#plugins.values()].flatMap((plugin) => [
          plugin.process?.stop(),
          plugin.mcp?.close(),
        ]),
      );
    await stopAll();
    // 進んでいる入れ替えが前の版に戻し終わるのを待ち、その間に変わったものも止める
    await this.#queue.catch(() => {});
    await stopAll();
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

  /** 読み込めたプラグインの MCP。入れ替えると別のものになる。 */
  mcps(): Map<string, PluginMcp> {
    return new Map(
      [...this.#plugins].flatMap(([name, { mcp }]) =>
        mcp ? [[name, mcp] as const] : [],
      ),
    );
  }

  /** 呼び出し元ごとのプロセスを起動する MCP。使い終えたら、呼んだ側が閉じる。 */
  mcpFor(name: string, caller: PluginMcpCaller): PluginMcp {
    this.#usable(name);
    const disclosure = this.#plugins.get(name)?.disclosure;
    if (!disclosure)
      throw new CommandError(RPC_ERROR.conflict, "The plugin is not loaded");
    return this.#mcp(name, disclosure, caller);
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
      source: publicSource(plugin.configured.source),
      command: plugin.disclosure?.command ?? null,
      mcp: plugin.disclosure?.mcp ?? plugin.configured.approved.mcp ?? [],
      automatic:
        plugin.disclosure?.automatic ??
        plugin.configured.approved.automatic ??
        [],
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
      schedules:
        plugin.disclosure?.schedules ?? plugin.configured.approved.schedules,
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
    const receives = (plugin: LoadedPlugin) =>
      plugin.problem === null &&
      plugin.process !== null &&
      (plugin.manifest?.events ?? []).length > 0;
    return [...this.#plugins.values()].flatMap((current) => {
      const verifying = this.#verifying;
      const plugin =
        verifying?.configured.name === current.configured.name &&
        receives(verifying)
          ? verifying
          : current;
      if (!receives(plugin)) return [];
      const kinds = plugin.manifest?.events ?? [];
      const info = plugin.process?.info;
      const token = current.process?.info?.token;
      return [
        {
          name: plugin.configured.name,
          key: plugin.eventKey,
          kinds,
          server: info ? { port: info.port, token: info.token } : null,
          reader: token ? { token, key: current.eventKey } : null,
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

  /**
   * 入っているプラグインの取得元。別の作者の同じ名前のプラグインを見分けるのに使う。
   * 新しい版を確かめている間は、schedules() と同じく前の版のもの。
   */
  origin(name: string): string | null {
    return this.schedules().find((item) => item.name === name)?.source ?? null;
  }

  /** 入っているプラグインの、宣言の定期実行。新しい版を確かめている間は、前の版のもの。 */
  schedules(): PluginSchedules[] {
    return [...this.#plugins.values()].map((current) => {
      const verifying = this.#verifying;
      const plugin =
        verifying?.configured.name === current.configured.name
          ? verifying
          : current;
      const { name, source } = plugin.configured;
      return {
        name,
        source: originKey(source),
        schedules:
          // ディレクトリーがなくなったプラグインは、セッションに渡せない
          plugin.problem === null && existsSync(source.path)
            ? (plugin.manifest?.schedules ?? [])
            : null,
      };
    });
  }

  /**
   * プラグインの追加、更新、削除で、schedules() が変わったかもしれないことを知らせる。
   * dropped は、外したプラグインの名前。
   */
  onSchedulesChange(listener: (dropped: string[]) => void): () => void {
    this.#schedulesListeners.add(listener);
    return () => this.#schedulesListeners.delete(listener);
  }

  /** 追加したプラグインを知らせる。動いているセッションに足すのに使う。 */
  onAdd(listener: (plugin: SessionPlugin) => void): () => void {
    this.#addListeners.add(listener);
    return () => this.#addListeners.delete(listener);
  }

  async inspect(directory: string): Promise<PluginDisclosure> {
    return (await inspectPlugin(directory)).disclosure;
  }

  /** 確認した内容の renderers、schedules、mcp、automatic を省くと、ないと確認したものとして扱う。 */
  link(
    directory: string,
    confirmed: Omit<PluginApproval, "renderers" | "schedules"> & {
      name: string;
      renderers?: PluginRenderer[];
      schedules?: PluginSchedule[];
    },
  ): Promise<string> {
    const approved = {
      ...confirmed,
      renderers: confirmed.renderers ?? [],
      schedules: confirmed.schedules ?? [],
    };
    return this.#enqueue(async () => {
      const { disclosure, manifest } = await inspectPlugin(directory);
      const sameEvents =
        approved.events.length === disclosure.events.length &&
        disclosure.events.every((kind) => approved.events.includes(kind));
      const sameRenderers =
        approved.renderers.length === disclosure.renderers.length &&
        rendersWithin(disclosure.renderers, approved.renderers) &&
        rendersWithin(approved.renderers, disclosure.renderers);
      const sameSchedules =
        approved.schedules.length === disclosure.schedules.length &&
        schedulesWithin(disclosure.schedules, approved.schedules);
      if (
        !sameCommand(approved.command, disclosure.command) ||
        JSON.stringify(approved.mcp ?? []) !== JSON.stringify(disclosure.mcp) ||
        JSON.stringify(approved.automatic ?? []) !==
          JSON.stringify(disclosure.automatic) ||
        approved.access !== disclosure.access ||
        !sameEvents ||
        !sameRenderers ||
        !sameSchedules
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
      await this.#replace(
        {
          name: disclosure.name,
          source: { kind: "link", path: disclosure.path },
          approved: approvalOf(disclosure),
        },
        disclosure,
        manifest,
      );
      return disclosure.name;
    });
  }

  /**
   * 設定に書き、同じ名前のプラグインと入れ替える。
   * restore なら、入れ替えたサーバーが動いてから設定に書き、動かなければ前のものへ戻して例外にする。
   * keepEvents なら、受け取るイベントの種類が同じとき、渡したイベントの記録を引き継ぐ。
   */
  async #replace(
    configured: ConfiguredPlugin,
    disclosure: PluginDisclosure,
    manifest: PluginManifest,
    { restore = false, keepEvents = false } = {},
  ): Promise<void> {
    const { name } = configured;
    const before = new Map(this.#plugins);
    const previous = before.get(name);
    // 名前を変えて入れ直したディレクトリーは、前の名前の項目を外す。同じものを 2 つ渡さない
    const renamed = [...before].filter(
      ([other, plugin]) =>
        other !== name && plugin.disclosure?.path === disclosure.path,
    );
    const eventKey =
      keepEvents &&
      previous &&
      JSON.stringify(previous.manifest?.events ?? []) ===
        JSON.stringify(manifest.events ?? [])
        ? previous.eventKey
        : {};
    const verify = restore && manifest.server ? previous : undefined;
    const next = new Map(before);
    for (const [other] of renamed) next.delete(other);
    next.set(name, {
      configured,
      disclosure,
      manifest,
      process: null,
      mcp: null,
      problem: null,
      eventKey,
    });
    // 書けなかったときに、動いているものと設定が食い違わないよう、先に書く。
    // 動くかを確かめるときは、途中で tako が落ちても前の版で始まるよう、確かめてから書く
    if (!verify) await this.#save(next);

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
      process: this.#process(name, disclosure, manifest, {
        reuseRunning: previous === undefined,
      }),
      mcp: this.#mcp(name, disclosure),
      problem: null,
      eventKey,
    };
    next.set(name, loaded);
    if (verify && loaded.process) {
      this.#verifying = verify;
      let installed = false;
      try {
        this.#assign(next);
        let problem = await this.#startProblem(loaded.process);
        if (problem === null)
          problem = await this.#save(next).then(
            () => null,
            (error: unknown) => `設定を書けません: ${String(error)}`,
          );
        if (problem !== null) {
          await this.#restore(before, verify, loaded);
          throw new CommandError(
            RPC_ERROR.conflict,
            `${name} の新しい版を使えないので、前の版に戻しました: ${problem}`,
          );
        }
        installed = true;
      } finally {
        this.#verifying = null;
        this.#options.onChange();
        // 前の版は読み込み直しているので、宣言がわかるようになっていることがある
        if (!installed) this.#schedulesChanged([]);
      }
    } else {
      this.#assign(next);
      if (this.#started)
        void loaded.process?.start().catch(this.#options.logError);
      this.#options.onChange();
    }
    for (const listener of this.#addListeners) {
      try {
        listener({ name, path: disclosure.path });
      } catch (error) {
        this.#options.logError(error);
      }
    }
    this.#schedulesChanged(renamed.map(([other]) => other));
  }

  #schedulesChanged(dropped: string[]): void {
    for (const listener of this.#schedulesListeners) {
      try {
        listener(dropped);
      } catch (error) {
        this.#options.logError(error);
      }
    }
  }

  #assign(plugins: Map<string, LoadedPlugin>) {
    this.#plugins.clear();
    for (const [name, plugin] of plugins) {
      this.#plugins.set(name, plugin);
      this.#mayBeUsed.add(plugin.configured.source.path);
    }
  }

  /** サーバーを起動し、起動し直しも含めて、動くか止まるまで待つ。動かなければ理由を返す。 */
  async #startProblem(server: PluginProcess): Promise<string | null> {
    if (!this.#started) return "tako が止まりました";
    await server.start();
    const deadline = Date.now() + START_TIMEOUT_MS;
    while (server.state === "starting") {
      if (Date.now() > deadline) return "起動が終わりませんでした";
      await delay(50);
    }
    if (server.state === "running" || server.state === "external") return null;
    return server.state === "failed"
      ? (server.problem ?? "サーバーが続けて落ちました")
      : "tako が止まりました";
  }

  async #restore(
    before: Map<string, LoadedPlugin>,
    previous: LoadedPlugin,
    replaced: LoadedPlugin,
  ): Promise<void> {
    await replaced.process?.stop();
    await replaced.mcp?.close();
    const restored = {
      ...(await this.#load(previous.configured)),
      eventKey: previous.eventKey,
    };
    const next = new Map(before);
    next.set(previous.configured.name, restored);
    this.#assign(next);
    if (this.#started)
      void restored.process?.start().catch(this.#options.logError);
  }

  /** 一覧の名前か git の URL から取得し、入れるのを待たせる。 */
  async fetch(text: string): Promise<FetchedPlugin> {
    const source = PLUGIN_NAME_PATTERN.test(text)
      ? await this.#marketplaceSource(text)
      : parseGitSource(text);
    const stage = await this.#stage(source, null);
    if (source.marketplace && stage.disclosure.name !== text) {
      await this.discard(stage.id);
      throw new CommandError(
        RPC_ERROR.conflict,
        `一覧の ${text} から取得したプラグインの名前が ${stage.disclosure.name} です`,
      );
    }
    return this.#describeStage(stage);
  }

  /** git から入れたプラグインの新しい版を取得する。いまの版が新しければ null。 */
  async fetchUpdate(name: string): Promise<FetchedPlugin | null> {
    const base = this.#plugins.get(name);
    if (!base) throw new CommandError(RPC_ERROR.notFound, "Plugin not found");
    const { source } = base.configured;
    if (source.kind !== "git")
      throw new CommandError(
        RPC_ERROR.conflict,
        `${name} は手元のディレクトリーのプラグインなので、更新しません`,
      );
    const stage = await this.#stage(
      source.marketplace
        ? await this.#marketplaceSource(name)
        : { url: source.url, ref: source.ref, marketplace: false },
      base,
    );
    if (stage.disclosure.name !== name) {
      await this.discard(stage.id);
      throw new CommandError(
        RPC_ERROR.conflict,
        `新しい版の名前が ${stage.disclosure.name} に変わりました。tako plugin add で入れ直してください`,
      );
    }
    if (
      stage.source.commit === source.commit &&
      stage.source.url === source.url &&
      base.problem === null
    ) {
      await this.discard(stage.id);
      return null;
    }
    return this.#describeStage(stage);
  }

  #marketplaceSource(name: string): Promise<GitSource> {
    return readMarketplaceSource(
      name,
      this.#options.marketplaceUrl ?? MARKETPLACE_URL,
      this.#store.signal,
    );
  }

  async #stage(source: GitSource, base: LoadedPlugin | null): Promise<Stage> {
    for (const [id, stage] of this.#stages)
      if (Date.now() - stage.at > STAGE_LIFETIME_MS)
        await this.discard(id).catch(this.#options.logError);
    const { directory, checkout } = await this.#store.fetch(source);
    try {
      const { disclosure, runs } = await inspectPlugin(directory);
      const install = await installCommands(
        directory,
        runs.commands,
        runs.usesFiles,
      );
      const stage: Stage = {
        id: randomUUID(),
        at: Date.now(),
        source: {
          kind: "git",
          url: source.url,
          ref: source.ref,
          version: checkout.version,
          commit: checkout.commit,
          marketplace: source.marketplace,
          install,
          path: directory,
        },
        disclosure,
        replaces: base ?? this.#plugins.get(disclosure.name) ?? null,
        confirm:
          base === null ||
          base.configured.source.kind !== "git" ||
          base.configured.source.url !== source.url ||
          !covers(base.configured.approved, disclosure) ||
          !commandsWithin(install, base.configured.source.install),
      };
      this.#stages.set(stage.id, stage);
      return stage;
    } catch (error) {
      await this.#store.discard(directory);
      throw error;
    }
  }

  #describeStage(stage: Stage): FetchedPlugin {
    const current = stage.replaces;
    return {
      stageId: stage.id,
      source: publicSource(stage.source),
      disclosure: stage.disclosure,
      install: stage.source.install,
      replaces: current
        ? {
            source: publicSource(current.configured.source),
            path: current.configured.source.path,
          }
        : null,
      confirm: stage.confirm,
    };
  }

  /** 取得したものをインストールとビルドして入れる。いまの版は、入れ替えるまで動かしておく。 */
  async install(stageId: string, confirmed: boolean): Promise<string> {
    const stage = this.#stages.get(stageId);
    if (!stage)
      throw new CommandError(
        RPC_ERROR.notFound,
        "取得したプラグインがありません。もう一度取得してください",
      );
    if (stage.confirm && !confirmed)
      throw new CommandError(
        RPC_ERROR.conflict,
        "このプラグインを入れるには、利用者の確認が要ります",
      );
    this.#stages.delete(stageId);
    const { name } = stage.disclosure;
    const directory = await this.#store.install(
      stage.source.path,
      name,
      stage.source.commit,
      stage.source.install,
    );
    return this.#enqueue(async () => {
      try {
        const { disclosure, manifest } = await inspectPlugin(directory);
        if (
          disclosure.name !== name ||
          !covers(approvalOf(stage.disclosure), disclosure)
        )
          throw new CommandError(
            RPC_ERROR.conflict,
            "ビルドで宣言が変わり、確認した内容と違います",
          );
        // 確認に示していないプラグインを置き換えず、外したプラグインを元に戻さない
        const base = stage.replaces?.configured;
        if (this.#plugins.get(name)?.configured !== base)
          throw new CommandError(
            RPC_ERROR.conflict,
            `取得のあとで ${name} が変わりました。もう一度やり直してください`,
          );
        await this.#replace(
          {
            name,
            source: { ...stage.source, path: disclosure.path },
            approved: approvalOf(disclosure),
          },
          disclosure,
          manifest,
          {
            restore: true,
            keepEvents:
              base?.source.kind === "git" &&
              base.source.url === stage.source.url,
          },
        );
        return name;
      } catch (error) {
        // 入れ替えたあとに戻したものは、その間に始まったセッションが使うので、次の起動で消す
        if (!this.#mayBeUsed.has(directory))
          await this.#store.discard(directory);
        throw error;
      }
    });
  }

  async discard(stageId: string): Promise<void> {
    const stage = this.#stages.get(stageId);
    if (!stage) return;
    this.#stages.delete(stageId);
    await this.#store.discard(stage.source.path);
  }

  remove(name: string): Promise<{ dataDirectory: string; hasData: boolean }> {
    return this.#enqueue(async () => {
      const plugin = this.#plugins.get(name);
      if (!plugin)
        throw new CommandError(RPC_ERROR.notFound, "Plugin not found");
      const next = new Map(this.#plugins);
      next.delete(name);
      await this.#save(next);
      this.#plugins.delete(name);
      this.#schedulesChanged([name]);
      await plugin.process?.stop();
      await plugin.mcp?.close();
      this.#options.onChange();
      const dataDirectory = path.join(this.#options.dataDirectory, name);
      const hasData = await stat(dataDirectory).then(
        () => true,
        () => false,
      );
      return { dataDirectory, hasData };
    });
  }

  /** 外したプラグインのデータを消す。 */
  removeData(name: string): Promise<void> {
    return this.#enqueue(async () => {
      // 名前をパスにつなぐので、使える形だけを受ける
      if (!PLUGIN_NAME_PATTERN.test(name))
        throw invalid("プラグインの名前が正しくありません");
      if (this.#plugins.has(name))
        throw new CommandError(
          RPC_ERROR.conflict,
          `${name} は入っています。外してからデータを消してください`,
        );
      await rm(path.join(this.#options.dataDirectory, name), {
        recursive: true,
        force: true,
        maxRetries: 3,
      });
    });
  }
}
