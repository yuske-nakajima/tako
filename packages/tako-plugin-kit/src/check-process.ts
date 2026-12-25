import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const STDERR_LINES = 20;
const POLL_MS = 50;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 検査で起動したプロセス。 */
export interface CheckedProcess {
  readonly child: ChildProcess;
  /** 終わったか、起動できなかったら、その理由。動いていれば null。 */
  exit(): string | null;
  /** 標準エラーの最後の行。 */
  stderr(): string[];
  /**
   * SIGTERM を送り、包んだ sh や npm の下のプロセスも含めて終わるのを待つ。
   * @returns 時間内に終わったか。終わらなければ SIGKILL を送る
   */
  stop(timeoutMs: number): Promise<boolean>;
}

/** プロセスグループに合図を送る。グループを分けない Windows では、子から下の木を止める。 */
function signalGroup(child: ChildProcess, signal: NodeJS.Signals | 0): boolean {
  if (child.pid === undefined) return false;
  if (process.platform === "win32") {
    if (signal === 0) return child.exitCode === null;
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
      stdio: "ignore",
      windowsHide: true,
    });
    return true;
  }
  try {
    process.kill(-child.pid, signal);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * `/proc/<pid>/stat` の中身から、グループに動いているプロセスがあるかを読む。
 * 終わって刈り取りを待つゾンビは数えない。
 */
export function hasLiveMember(
  stats: readonly string[],
  group: number,
): boolean {
  return stats.some((stat) => {
    // 名前には空白と括弧も入るので、最後の括弧のあとから読む
    const [state, , member] = stat
      .slice(stat.lastIndexOf(")") + 1)
      .trim()
      .split(" ");
    return Number(member) === group && state !== "Z" && state !== "X";
  });
}

/** グループにプロセスが残っているか。init のないコンテナーでは、ゾンビが残り続ける。 */
function groupAlive(child: ChildProcess): boolean {
  if (!signalGroup(child, 0)) return false;
  if (process.platform !== "linux" || child.pid === undefined) return true;
  let names: string[];
  try {
    names = readdirSync("/proc").filter((name) => /^\d+$/.test(name));
  } catch {
    return true;
  }
  const stats = names.flatMap((name) => {
    try {
      return [readFileSync(`/proc/${name}/stat`, "utf8")];
    } catch {
      // 一覧を読んだあとに終わったプロセス
      return [];
    }
  });
  return hasLiveMember(stats, child.pid);
}

/**
 * Windows の .cmd と .bat を、cmd.exe で動かす形にする。
 * tako の MCP のクライアントが使う cross-spawn と同じく、PATH から探し、引数を引用する。
 * @returns 実行ファイルか、見つからないときは null
 */
export function windowsScript(
  command: string,
  args: readonly string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
): { command: string; args: string[] } | null {
  const value = (name: string) =>
    Object.entries(env).find(([key]) => key.toUpperCase() === name)?.[1];
  const extensions = (value("PATHEXT") ?? ".COM;.EXE;.BAT;.CMD").split(";");
  const folders = /[\\/]/.test(command)
    ? [cwd]
    : [cwd, ...(value("PATH") ?? "").split(path.delimiter).filter(Boolean)];
  const names = path.extname(command)
    ? [command, ...extensions.map((item) => command + item.toLowerCase())]
    : extensions.map((item) => command + item.toLowerCase());
  const file = folders
    .flatMap((folder) => names.map((name) => path.resolve(folder, name)))
    .find((candidate) => existsSync(candidate));
  if (!file || !/\.(?:cmd|bat)$/i.test(file)) return null;
  const escapeMeta = (text: string) =>
    text.replace(/([()\][%!^"`<>&|;, *?])/g, "^$1");
  const quote = (text: string) =>
    escapeMeta(
      `"${text.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, "$1$1")}"`,
    );
  // node_modules/.bin の .cmd は、引数をもう一度 cmd.exe に読ませる
  const shim = /node_modules[\\/]\.bin[\\/][^\\/]+\.cmd$/i.test(file);
  const line = [
    escapeMeta(file),
    ...args.map((arg) => (shim ? escapeMeta(quote(arg)) : quote(arg))),
  ].join(" ");
  return {
    command: value("COMSPEC") ?? "cmd.exe",
    args: ["/d", "/s", "/c", `"${line}"`],
  };
}

/** 止めていないプロセス。検査が途中で終わっても残さない。 */
const running = new Set<ChildProcess>();
let cleaning = false;

export function startProcess(options: {
  command: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  /** 標準入出力で話す。 */
  talk: boolean;
  /** Windows で .cmd も動かす。tako は、サーバーの起動では動かさず、MCP と取得では動かす。 */
  script: boolean;
}): CheckedProcess {
  if (!cleaning) {
    cleaning = true;
    process.once("exit", () => {
      for (const child of running) signalGroup(child, "SIGKILL");
    });
  }
  const io = options.talk ? "pipe" : "ignore";
  const script =
    process.platform === "win32" && options.script
      ? windowsScript(options.command, options.args, options.cwd, options.env)
      : null;
  const { command, args } = script ?? options;
  const child = spawn(command, args, {
    windowsVerbatimArguments: script !== null,
    windowsHide: true,
    cwd: options.cwd,
    env: options.env,
    stdio: [io, io, "pipe"],
    // sh や npm で包んだものは孫のプロセスになるので、グループごと止められるようにする
    detached: process.platform !== "win32",
  });
  running.add(child);
  let exit: string | null = null;
  let tail = "";
  child.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
    tail = (tail + chunk).slice(-8192);
  });
  child.once("error", (error) => {
    exit ??= `起動できません: ${error.message}`;
  });
  child.once("exit", (code, signal) => {
    exit ??= signal
      ? `${signal} で終わりました`
      : `終了コード ${code} で終わりました`;
  });
  const alive = () =>
    process.platform === "win32" ? exit === null : groupAlive(child);
  return {
    child,
    exit: () => exit,
    stderr: () => tail.split("\n").filter(Boolean).slice(-STDERR_LINES),
    async stop(timeoutMs) {
      // 止めたあとの番号は、別のプロセスが使っていることがある
      if (!running.has(child)) return true;
      signalGroup(child, "SIGTERM");
      const deadline = Date.now() + timeoutMs;
      while (alive() && Date.now() < deadline) await delay(POLL_MS);
      const stopped = !alive();
      if (!stopped) {
        signalGroup(child, "SIGKILL");
        // 合図を受けても終われない状態のプロセスを、待ち続けない
        const last = Date.now() + 1_000;
        while (alive() && Date.now() < last) await delay(POLL_MS);
      }
      running.delete(child);
      // グループの外に出た子孫がパイプを持ち続けても、検査を終えられるようにする
      child.stdin?.destroy();
      child.stdout?.destroy();
      child.stderr?.destroy();
      return stopped;
    },
  };
}

interface NpxCall {
  specs: string[];
  /** 動かすコマンドの名前。省くと、最初のパッケージの bin を動かす。 */
  bin: string | null;
  /** `--call` の、shell に渡すコマンド。 */
  call: string | null;
  rest: string[];
}

/** npx の引数を読む。パッケージを読めない形は null。 */
function parseNpx(args: readonly string[]): NpxCall | null {
  const specs: string[] = [];
  let call: string | null = null;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? "";
    const inline = /^(?:--package|-p)=(.+)$/.exec(arg)?.[1];
    if (inline) specs.push(inline);
    else if (arg === "--package" || arg === "-p") {
      const next = args[index + 1];
      if (next === undefined) return null;
      specs.push(next);
      index += 1;
    } else if (arg === "--call" || arg === "-c") {
      call = args[index + 1] ?? null;
      index += 1;
    } else if (/^(?:--call|-c)=/.test(arg))
      call = arg.slice(arg.indexOf("=") + 1);
    else if (arg === "--" || !arg.startsWith("-")) {
      if (call !== null) break;
      const at = arg === "--" ? index + 1 : index;
      const first = args[at];
      if (first === undefined) return null;
      const rest = args.slice(at + 1);
      return specs.length === 0
        ? { specs: [first], bin: null, call: null, rest }
        : { specs, bin: first, call: null, rest };
    }
  }
  return call !== null && specs.length > 0
    ? { specs, bin: null, call, rest: [] }
    : null;
}

/** package.json の bin を、名前とファイルの組にする。 */
function binsOf(own: Record<string, unknown>, short: string) {
  if (typeof own.bin === "string") return new Map([[short, own.bin]]);
  return new Map(
    Object.entries(isRecord(own.bin) ? own.bin : {}).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
}

/** npm が入れた bin と同じく、1 行目の `#!` のプログラムで動かす形にする。 */
async function interpreterOf(file: string): Promise<string[]> {
  const [first = ""] = (await readFile(file, "utf8")).split(/\r?\n/, 1);
  const [, program, argument = ""] = /^#!\s*(\S+)\s*(.*)$/.exec(first) ?? [];
  if (!program)
    throw new Error(
      `${path.basename(file)} の 1 行目に #!/usr/bin/env node がありません。npx で動かせません`,
    );
  if (process.platform !== "win32")
    return [program, ...(argument ? [argument.trim()] : [])];
  // Windows には /usr/bin/env がないので、npm の .cmd と同じく、名前だけで動かす
  const words = `${path.posix.basename(program)} ${argument}`
    .trim()
    .split(/\s+/);
  return words[0] === "env"
    ? words.slice(1).filter((word) => word !== "-S")
    : words;
}

export interface PlacedCommand {
  command: string;
  args: string[];
  cwd: string;
  /** 起動の前に取得しておく、npm の公開版のパッケージ。 */
  downloads: string[];
  /** npx の代わりに PATH の先頭に足す、手元の bin のディレクトリー。 */
  folders: string[];
}

/**
 * 宣言のコマンドを、検査で動かす形にする。
 * プラグイン自身のパッケージを npx で動かす宣言は、公開版ではなく、手元の bin を動かす。
 * 動かす場所は tako と同じく、プラグインのディレクトリーの外にする。
 * @throws 手元の bin がないとき
 */
export async function placeCommand(
  command: string,
  args: readonly string[],
  directory: string,
  outside: string,
): Promise<PlacedCommand> {
  const declared: PlacedCommand = {
    command,
    args: [...args],
    cwd: directory,
    downloads: [],
    folders: [],
  };
  const npx = command === "npx" ? parseNpx(args) : null;
  if (!npx) return declared;
  const own: unknown = await readFile(
    path.join(directory, "package.json"),
    "utf8",
  )
    .then((text) => JSON.parse(text))
    .catch(() => null);
  const ownName =
    isRecord(own) && typeof own.name === "string" ? own.name : null;
  const isOwn = (spec: string) =>
    ownName !== null && (spec === ownName || spec.startsWith(`${ownName}@`));
  if (!isRecord(own) || ownName === null || !npx.specs.some(isOwn)) {
    // tako は、版を決めたパッケージで、手元のファイルを渡さないものを、追加のときに取得しておく
    const published =
      npx.specs.every((spec) => /^(?:@[^@/]+\/)?[^@/]+@.+$/.test(spec)) &&
      !args.some(
        (arg) =>
          arg.includes(directory) ||
          (arg !== "" && existsSync(path.resolve(directory, arg))),
      );
    return { ...declared, downloads: published ? npx.specs : [] };
  }
  const local = (arg: string) => {
    const absolute = path.resolve(directory, arg);
    return /^\.{1,2}[\\/]/.test(arg) && existsSync(absolute) ? absolute : arg;
  };
  const others = npx.specs.filter((spec) => !isOwn(spec));
  const short = ownName.replace(/^@[^/]+\//, "");
  const bins = binsOf(own, short);
  // npm と同じく、どの名前も同じファイルを指すなら、最初のものを選ぶ
  const [only] = new Set(bins.values()).size === 1 ? bins.keys() : [short];
  const name = npx.bin ?? only ?? short;
  const runBin = async (target: string) => {
    const file = path.resolve(directory, target);
    if (!existsSync(file))
      throw new Error(`${target} がありません。ビルドしてから検査してください`);
    return [...(await interpreterOf(file)), file];
  };
  const target = bins.get(name);
  // npx は、入れたパッケージの bin と、それが依存するものの bin を、名前で呼べるようにする
  const folders = [path.join(directory, "node_modules", ".bin")];
  if (process.platform !== "win32") {
    const folder = path.join(outside, "bin");
    await mkdir(folder, { recursive: true });
    const quote = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;
    for (const [key, value] of bins)
      try {
        const line = (await runBin(value)).map(quote).join(" ");
        await writeFile(
          path.join(folder, key),
          `#!/bin/sh\nexec ${line} "$@"\n`,
          { mode: 0o755 },
        );
      } catch (error) {
        // --call のコマンドがどの bin を使うかは、読み取れない
        if (npx.call !== null) throw error;
      }
    folders.unshift(folder);
  } else if (npx.call !== null)
    throw new Error(
      "Windows では、自分のパッケージを npx の --call で動かす宣言を確かめられません",
    );
  let run: string[];
  if (npx.call !== null) run = others.length > 0 ? [] : ["sh", "-c", npx.call];
  else if (target !== undefined) run = await runBin(target);
  else if (npx.bin === null)
    throw new Error(`package.json の bin に ${name} がありません`);
  else run = [npx.bin];
  run.push(...npx.rest.map(local));
  // 並べて書いたほかのパッケージの bin は、npx を通して使えるようにする
  if (others.length > 0)
    run = [
      "npx",
      "-y",
      ...others.map((spec) => `--package=${spec}`),
      ...(npx.call === null ? ["--", ...run] : ["-c", npx.call]),
    ];
  const [program = "", ...rest] = run;
  return {
    command: program,
    args: rest,
    cwd: outside,
    downloads: others,
    folders,
  };
}

/** npm と npx が、動かすコマンドに足す環境変数。取得元などの利用者の設定は含めない。 */
const NPM_VARIABLES =
  /^(?:npm_config_(?:package|call|yes|local_prefix|workspaces?|include_workspace_root)|npm_(?:command|execpath|node_execpath)|npm_(?:lifecycle|package)_.*|INIT_CWD)$/i;

/**
 * プラグインのコマンドに渡す環境変数。
 * npx と npm run は、プラグインの node_modules/.bin を PATH に足し、自分への指定を環境変数で子に渡す。
 * tako から起動したときにはなく、宣言の npx の動きも変えるので外す。
 * @param folders PATH の先頭に足すディレクトリー
 */
export function pluginEnvironment(
  directory: string,
  extra: Record<string, string> = {},
  folders: readonly string[] = [],
): NodeJS.ProcessEnv {
  const local = new Set<string>();
  for (const start of [directory, process.cwd()])
    for (let at = start; ; at = path.dirname(at)) {
      local.add(path.join(at, "node_modules", ".bin"));
      if (at === path.dirname(at)) break;
    }
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env))
    if (key.toUpperCase() === "PATH")
      env[key] = [
        ...folders,
        ...(env[key] ?? "")
          .split(path.delimiter)
          .filter((item) => !local.has(path.resolve(item))),
      ].join(path.delimiter);
    else if (NPM_VARIABLES.test(key)) delete env[key];
  return { ...env, ...extra, CLAUDE_PLUGIN_ROOT: directory };
}

/** 最初の起動がダウンロードを待たないよう、npm の公開版を先に取得する。 */
export async function download(
  specs: readonly string[],
  directory: string,
  outside: string,
  timeoutMs: number,
): Promise<void> {
  if (specs.length === 0) return;
  const label = specs.join(" ");
  const fetching = startProcess({
    command: "npx",
    args: ["-y", ...specs.map((spec) => `--package=${spec}`), "-c", "exit"],
    cwd: outside,
    env: pluginEnvironment(directory),
    talk: false,
    script: true,
  });
  const deadline = Date.now() + timeoutMs;
  while (fetching.exit() === null && Date.now() < deadline)
    await delay(POLL_MS);
  const exit = fetching.exit();
  await fetching.stop(0);
  if (exit === null)
    throw new Error(`${label} を ${timeoutMs / 1000} 秒以内に取得できません`);
  if (fetching.child.exitCode !== 0)
    throw new Error(
      [`${label} を取得できません: ${exit}`, ...fetching.stderr()].join("\n"),
    );
}
