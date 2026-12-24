import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { Agent, request } from "node:http";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  DATA_DIRECTORY_ENV,
  HEALTH_PATH,
  PLUGIN_HOST,
  type RuntimeInfo,
  readRuntimeInfo,
  removeRuntimeInfo,
} from "@yuske-nakajima/tako-plugin-kit/runtime";

export type PluginServerState =
  "starting" | "running" | "external" | "failed" | "stopped";

export interface PluginProcessTimings {
  /** 起動情報と health を待つ時間。 */
  readyTimeoutMs: number;
  /** 準備完了からこれより早く落ちたら、失敗と数える。 */
  stableMs: number;
  /** 続けて失敗したときの、再起動までの間隔。数が尽きたら止める。 */
  retryDelaysMs: number[];
  /** SIGTERM から SIGKILL までの時間。 */
  killAfterMs: number;
  /** 使っている外のサーバーが動いているかを確かめる間隔。 */
  watchMs: number;
}

export const DEFAULT_TIMINGS: PluginProcessTimings = {
  readyTimeoutMs: 10_000,
  stableMs: 30_000,
  retryDelaysMs: [1_000, 2_000, 4_000],
  killAfterMs: 5_000,
  watchMs: 10_000,
};

/** 止めたときにログへ残す stderr の行数。 */
const STDERR_LINES = 50;
const POLL_MS = 50;

export interface PluginProcessOptions {
  name: string;
  /** プラグインのディレクトリー。コマンドはここで動かす。 */
  directory: string;
  /** プラグインを読んだディレクトリー。directory と違うことがある。 */
  pluginRoot: string;
  command: string;
  args: string[];
  runtimeFile: string;
  /** プラグインのデータを置くディレクトリー。宣言の data が true のときだけ。 */
  dataDirectory: string | null;
  timings?: PluginProcessTimings;
  /** 起動の前に動いているサーバーがあれば使う。置き換えたプラグインでは false。 */
  reuseRunning?: boolean;
  log: (message: string) => void;
  onChange: () => void;
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // 別の利用者のプロセスは EPERM で、生きている
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** プロセスグループに合図を送る。グループを分けない Windows では子にだけ送る。 */
function signalGroup(child: ChildProcess, signal: NodeJS.Signals) {
  if (process.platform === "win32" || child.pid === undefined) {
    child.kill(signal);
    return;
  }
  try {
    process.kill(-child.pid, signal);
  } catch {
    // グループが空になっていれば送る相手がない
  }
}

/** プロセスグループにまだプロセスが残っているか。グループを分けない Windows では false。 */
function groupAlive(group: number | undefined): boolean {
  if (group === undefined) return false;
  try {
    process.kill(-group, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** 起動した子が終わったあとのプロセスグループに合図を送る。 */
function signalLeftGroup(group: number | undefined, signal: NodeJS.Signals) {
  if (group === undefined) return;
  try {
    process.kill(-group, signal);
  } catch {
    // グループが空になっていれば送る相手がない
  }
}

/** プロキシーを通さずに、トークン付きの health が識別子を返すかを確かめる。 */
export function checkHealth(info: RuntimeInfo): Promise<boolean> {
  return new Promise((resolve) => {
    const outgoing = request(
      {
        host: PLUGIN_HOST,
        port: info.port,
        path: HEALTH_PATH,
        headers: { authorization: `Bearer ${info.token}` },
        agent: new Agent(),
        timeout: 2_000,
      },
      async (response) => {
        try {
          let body = "";
          for await (const chunk of response.setEncoding("utf8")) body += chunk;
          resolve(
            response.statusCode === 200 &&
              JSON.parse(body).instanceId === info.instanceId,
          );
        } catch {
          resolve(false);
        }
      },
    );
    outgoing.once("timeout", () => outgoing.destroy());
    outgoing.once("error", () => resolve(false));
    outgoing.end();
  });
}

/**
 * プラグインのサーバーを 1 つ起動し、落ちたら起動し直す。
 * 起動の前に動いているサーバーがあれば、それを使い、止めない。
 */
export class PluginProcess {
  readonly #options: PluginProcessOptions;
  readonly #timings: PluginProcessTimings;
  #state: PluginServerState = "stopped";
  #problem: string | null = null;
  #info: RuntimeInfo | null = null;
  #child: ChildProcess | null = null;
  #instanceId: string | null = null;
  #stderr: string[] = [];
  #failures = 0;
  #stopping = false;
  #retry: NodeJS.Timeout | null = null;
  #watcher: NodeJS.Timeout | null = null;
  /** 起動の途中の処理。止めるときに終わりを待つ。 */
  #launching: Promise<void> | null = null;
  /** 進んでいる stop()。重ねて呼ばれたら、同じ停止の終わりを待たせる。 */
  #pendingStop: Promise<void> | null = null;
  /** 起動した子のプロセスグループ。子が終わっても、グループの中のサーバーを止めるために残す。Windows では持たない。 */
  #group: number | undefined;

  constructor(options: PluginProcessOptions) {
    this.#options = options;
    this.#timings = options.timings ?? DEFAULT_TIMINGS;
  }

  get state(): PluginServerState {
    return this.#state;
  }

  get problem(): string | null {
    return this.#problem;
  }

  /** 動いているサーバーの起動情報。準備ができていないときは null。 */
  get info(): RuntimeInfo | null {
    return this.#state === "running" || this.#state === "external"
      ? this.#info
      : null;
  }

  #set(state: PluginServerState, problem: string | null = null) {
    this.#state = state;
    this.#problem = problem;
    this.#options.onChange();
  }

  /** tako が起動したサーバーの識別子を置くファイル。落ちた tako が残したサーバーを見分ける。 */
  get #ownerFile(): string {
    return `${this.#options.runtimeFile}.owner`;
  }

  async start(): Promise<void> {
    // 進んでいる停止が、これから起動するサーバーを止めずに終わらないよう、先に終わらせる
    await this.#pendingStop;
    this.#stopping = false;
    const existing = await readRuntimeInfo(this.#options.runtimeFile).catch(
      () => null,
    );
    if (existing && isAlive(existing.pid) && (await checkHealth(existing))) {
      const owner = await readFile(this.#ownerFile, "utf8").catch(() => null);
      if (owner?.trim() === existing.instanceId) {
        // 前の tako が起動して残したサーバーは、引き継がずに止めて起動し直す
        await this.#terminate(existing.pid);
      } else if (this.#options.reuseRunning ?? true) {
        this.#info = existing;
        this.#set("external");
        this.#watch(existing);
        return;
      }
    }
    await this.#launch();
  }

  /** 使っている外のサーバーが止まったら、自分で起動する。 */
  #watch(info: RuntimeInfo) {
    this.#watcher = setInterval(async () => {
      if (isAlive(info.pid) && (await checkHealth(info))) return;
      if (this.#state !== "external" || this.#stopping) return;
      this.#unwatch();
      this.#info = null;
      void this.#launch();
    }, this.#timings.watchMs);
    this.#watcher.unref();
  }

  #unwatch() {
    if (this.#watcher) clearInterval(this.#watcher);
    this.#watcher = null;
  }

  /** プロセス番号だけがわかるサーバーを止める。SIGTERM で終わらなければ SIGKILL を送る。 */
  async #terminate(pid: number) {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      return;
    }
    const deadline = Date.now() + this.#timings.killAfterMs;
    while (isAlive(pid) && Date.now() < deadline) await delay(POLL_MS);
    if (isAlive(pid))
      try {
        process.kill(pid, "SIGKILL");
      } catch {}
  }

  /** 起動できなかった理由は、例外にせず止めた状態として示す。 */
  #launch(): Promise<void> {
    const launching = this.#spawn()
      .catch((error: unknown) => {
        if (this.#stopping) return;
        this.#options.log(
          `プラグイン ${this.#options.name} のサーバーを起動できません: ${String(error)}`,
        );
        this.#set(
          "failed",
          error instanceof Error ? error.message : String(error),
        );
      })
      .finally(() => {
        if (this.#launching === launching) this.#launching = null;
      });
    this.#launching = launching;
    return launching;
  }

  async #spawn(): Promise<void> {
    if (this.#stopping) return;
    const instanceId = randomUUID();
    this.#instanceId = instanceId;
    const { directory, pluginRoot, command, args, runtimeFile, dataDirectory } =
      this.#options;
    if (dataDirectory) await mkdir(dataDirectory, { recursive: true });
    await mkdir(path.dirname(runtimeFile), { recursive: true });
    await writeFile(this.#ownerFile, instanceId, { mode: 0o600 });
    this.#info = null;
    this.#stderr = [];
    this.#set("starting");
    const child = spawn(
      command,
      [
        ...args,
        "--port",
        "0",
        "--runtime-file",
        runtimeFile,
        "--instance-id",
        instanceId,
      ],
      {
        cwd: directory,
        env: {
          ...process.env,
          CLAUDE_PLUGIN_ROOT: pluginRoot,
          ...(dataDirectory ? { [DATA_DIRECTORY_ENV]: dataDirectory } : {}),
        },
        // shell は引数を引用せずにつなぐので使わない。確認したコマンドと引数をそのまま渡す
        stdio: ["ignore", "ignore", "pipe"],
        // sh や npm で包んだサーバーは孫のプロセスになるので、グループごと止められるようにする
        detached: process.platform !== "win32",
      },
    );
    this.#child = child;
    this.#group = process.platform === "win32" ? undefined : child.pid;
    child.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
      this.#stderr.push(...chunk.split("\n").filter(Boolean));
      this.#stderr = this.#stderr.slice(-STDERR_LINES);
    });
    let readyAt: number | null = null;
    const exited = new Promise<void>((resolve) => {
      child.once("error", (error) => {
        this.#stderr.push(error.message);
        resolve();
      });
      child.once("exit", () => resolve());
    });
    void exited.then(() => {
      if (this.#child !== child) return;
      this.#child = null;
      void removeRuntimeInfo(runtimeFile, instanceId).catch(() => {});
      if (this.#stopping) return;
      // 包んだ sh や npm だけが終わっても、グループに残ったサーバーを起動し直す前に止める
      signalLeftGroup(this.#group, "SIGKILL");
      this.#crashed(readyAt);
    });

    const deadline = Date.now() + this.#timings.readyTimeoutMs;
    let settled = false;
    void exited.then(() => {
      settled = true;
    });
    while (!settled && !this.#stopping && Date.now() < deadline) {
      const info = await readRuntimeInfo(runtimeFile).catch(() => null);
      if (info?.instanceId === instanceId && (await checkHealth(info))) {
        if (this.#child !== child || this.#stopping) return;
        this.#info = info;
        readyAt = Date.now();
        this.#set("running");
        return;
      }
      await delay(POLL_MS);
    }
    if (settled || this.#stopping || this.#child !== child) return;
    this.#stderr.push(
      `${this.#timings.readyTimeoutMs / 1000} 秒以内に準備ができませんでした`,
    );
    // 落ちたときの処理で、失敗として数えて起動し直す
    signalGroup(child, "SIGKILL");
  }

  #crashed(readyAt: number | null) {
    if (readyAt !== null && Date.now() - readyAt >= this.#timings.stableMs)
      this.#failures = 0;
    this.#failures += 1;
    const wait = this.#timings.retryDelaysMs[this.#failures - 1];
    if (wait === undefined) {
      const tail = this.#stderr.join("\n");
      this.#options.log(
        `プラグイン ${this.#options.name} のサーバーが続けて落ちたので止めました${tail ? `\n${tail}` : ""}`,
      );
      this.#set("failed", this.#stderr.at(-1) ?? "サーバーが続けて落ちました");
      return;
    }
    this.#set("starting");
    this.#retry = setTimeout(() => {
      this.#retry = null;
      void this.#launch();
    }, wait);
  }

  /** 起動したサーバーを止める。tako が起動していないサーバーは止めない。 */
  stop(): Promise<void> {
    this.#pendingStop ??= this.#stop().finally(() => {
      this.#pendingStop = null;
    });
    return this.#pendingStop;
  }

  async #stop(): Promise<void> {
    this.#stopping = true;
    this.#unwatch();
    if (this.#retry) clearTimeout(this.#retry);
    this.#retry = null;
    await this.#launching;
    const child = this.#child;
    const group = this.#group;
    const running =
      child !== null && child.exitCode === null && child.signalCode === null;
    // 起動した子が先に終わっていても、グループの中のサーバーが残っていれば止める
    if (running || groupAlive(group)) {
      const send = (signal: NodeJS.Signals) =>
        running && child
          ? signalGroup(child, signal)
          : signalLeftGroup(group, signal);
      const exited =
        running && child
          ? new Promise<void>((resolve) => child.once("exit", () => resolve()))
          : Promise.resolve();
      send("SIGTERM");
      const timer = setTimeout(
        () => send("SIGKILL"),
        this.#timings.killAfterMs,
      );
      const deadline = Date.now() + this.#timings.killAfterMs + 1000;
      await exited;
      // sh などで包んだサーバーは、起動した子が終わっても、グループの中のサーバーが残っていることがある。
      // 刈り取られないゾンビもグループに数えられるので、SIGKILL のあとまでで待つのをやめる
      while (groupAlive(group) && Date.now() < deadline)
        await new Promise((resolve) => setTimeout(resolve, 20));
      clearTimeout(timer);
    }
    // SIGKILL で止めたサーバーは、起動情報を消せない
    if ((child || group !== undefined) && this.#instanceId)
      await removeRuntimeInfo(this.#options.runtimeFile, this.#instanceId);
    this.#group = undefined;
    this.#child = null;
    this.#info = null;
    this.#failures = 0;
    this.#set("stopped");
  }
}
