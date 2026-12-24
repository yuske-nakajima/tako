import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { RPC_ERROR } from "../shared/rpc-contract.js";
import { CommandError } from "./command-error.js";

/** ファイル名とディレクトリー名に使うので、英小文字、数字、ハイフンに限る。 */
export const PLUGIN_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** `add <name>` が選ぶ、プラグインの一覧。 */
export const MARKETPLACE_URL =
  "https://raw.githubusercontent.com/yuske-nakajima/tako/main/.claude-plugin/marketplace.json";

const MARKETPLACE_TIMEOUT_MS = 15_000;
const GIT_TIMEOUT_MS = 120_000;
const INSTALL_TIMEOUT_MS = 600_000;
/** コマンドが終わってから、残りの出力を待つ時間。 */
const OUTPUT_GRACE_MS = 1_000;
const STDOUT_LIMIT = 4 * 1024 * 1024;
/** 失敗の理由に添える出力の行数。 */
const ERROR_LINES = 10;

/** 取得元。 */
export interface GitSource {
  url: string;
  /** 利用者か一覧が決めたタグ、ブランチ、コミット。null なら、新しい版のタグ、なければ既定のブランチ。 */
  ref: string | null;
  /** 一覧から名前で選んだ。更新のたびに一覧を読み直す。 */
  marketplace: boolean;
}

/** npx の引数から、動かすパッケージの指定を読む。最初の位置引数からあとは、動かすものへの引数。 */
function npxPackages(args: readonly string[]): string[] {
  const packages: string[] = [];
  let first: string | undefined;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? "";
    const next = args[index + 1];
    const inline = /^(?:--package|-p)=(.+)$/.exec(arg)?.[1];
    if (inline) packages.push(inline);
    else if (arg === "--package" || arg === "-p") {
      if (next) packages.push(next);
      index += 1;
    } else if (arg === "--call" || arg === "-c") index += 1;
    else if (arg === "--" || !arg.startsWith("-")) {
      first = arg === "--" ? next : arg;
      break;
    }
  }
  return packages.length > 0 ? packages : first ? [first] : [];
}

/** packages に、プラグイン自身のパッケージがあるか。 */
function includesOwnPackage(
  directory: string,
  packages: readonly string[],
): boolean {
  let own: unknown;
  try {
    own = JSON.parse(
      readFileSync(path.join(directory, "package.json"), "utf8"),
    )?.name;
  } catch {
    return false;
  }
  return (
    typeof own === "string" &&
    packages.some((spec) => spec === own || spec.startsWith(`${own}@`))
  );
}

/**
 * コマンドが npx で npm の公開版を動かすなら、そのパッケージを返す。
 * プラグイン自身のパッケージか、版を決めたパッケージで、手元のファイルを渡さないものを、公開版とみなす。
 */
export function publishedPackages(
  directory: string,
  command: string,
  args: readonly string[],
): string[] | null {
  if (command !== "npx") return null;
  const packages = npxPackages(args);
  if (packages.length === 0) return null;
  if (includesOwnPackage(directory, packages)) return packages;
  const local = args.some(
    (arg) =>
      arg.includes("CLAUDE_PLUGIN_ROOT") ||
      (arg !== "" && existsSync(path.resolve(directory, arg))),
  );
  return !local &&
    packages.every((spec) => /^(?:@[^@/]+\/)?[^@/]+@.+$/.test(spec))
    ? packages
    : null;
}

/**
 * プラグインのコマンドを動かす場所と引数。
 * npx は、動かす場所の package.json が同じ名前と版だと、公開版でなく手元のパッケージを使って失敗する。
 * そのため、プラグイン自身のパッケージは外で動かし、プラグインのファイルを指す `./` の引数を絶対パスにする。
 */
export function placeCommand(
  command: string,
  args: readonly string[],
  directory: string,
  npxDirectory: string,
): { cwd: string; args: string[] } {
  if (command !== "npx" || !includesOwnPackage(directory, npxPackages(args)))
    return { cwd: directory, args: [...args] };
  return {
    cwd: npxDirectory,
    args: args.map((arg) => {
      const file = path.resolve(directory, arg);
      return /^\.{1,2}[\\/]/.test(arg) && existsSync(file) ? file : arg;
    }),
  };
}

export interface GitCheckout {
  commit: string;
  /** コミットに付いた版のタグ。なければ null。 */
  version: string | null;
}

function invalid(message: string): CommandError {
  return new CommandError(RPC_ERROR.invalidParams, message);
}

function failed(message: string): CommandError {
  return new CommandError(RPC_ERROR.conflict, message);
}

/** よそのプログラムの出力から、端末を操作する文字と向きを変える文字を除く。 */
function plain(text: string): string {
  return text.replace(/[^\P{C}\n\t]/gu, "");
}

const REF_PATTERN = /^[A-Za-z0-9][\w./+@-]*$/;
/** `user@host:path` の形。1 文字の host は Windows のドライブ名とみなす。 */
const SCP_PATTERN =
  /^(?:[A-Za-z0-9_][\w.-]*@)?[A-Za-z0-9][\w.-]+:(?!\/\/)[^:]+$/;
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

function checkUrl(url: string): void {
  // 確認の画面に示すものと実際の取得元を食い違わせない
  if (!/^[\x21-\x7e]+$/.test(url))
    throw invalid("git の URL に使えない文字があります");
  if (SCP_PATTERN.test(url)) return;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw invalid(
      "プラグインの名前か、https://、ssh://、file:// か user@host:path の形の git の URL を指定してください。手元のディレクトリーは tako plugin link で追加します",
    );
  }
  const { protocol } = parsed;
  // 途中で書き換えられる http は、手元のサーバーだけに許す
  if (
    !["https:", "ssh:", "file:"].includes(protocol) &&
    !(protocol === "http:" && LOOPBACK.has(parsed.hostname))
  )
    throw invalid("git の URL は https、ssh、file のどれかにしてください");
  // 設定と一覧に残るので、認証情報を受け取らない
  if (parsed.password || (protocol.startsWith("http") && parsed.username))
    throw invalid(
      "git の URL に認証情報を入れないでください。取得には git の認証の設定を使います",
    );
}

/** `<URL>` か `<URL>#<タグ、ブランチ、コミット>` を読む。 */
export function parseGitSource(text: string): GitSource {
  const mark = text.lastIndexOf("#");
  const url = mark < 0 ? text : text.slice(0, mark);
  const ref = mark < 0 ? null : text.slice(mark + 1);
  checkUrl(url);
  if (ref !== null && (!REF_PATTERN.test(ref) || ref.includes("..")))
    throw invalid("# のあとには、タグ、ブランチ、コミットを指定してください");
  return { url, ref, marketplace: false };
}

const FULL_COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

const remoteSchema = {
  ref: z.string().optional(),
  sha: z.string().regex(FULL_COMMIT).optional(),
};
const marketplaceSourceSchema = z.discriminatedUnion("source", [
  z.object({
    source: z.literal("github"),
    repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/),
    ...remoteSchema,
  }),
  z.object({ source: z.literal("url"), url: z.string(), ...remoteSchema }),
]);
const marketplaceSchema = z.object({
  plugins: z.array(z.looseObject({ name: z.string(), source: z.unknown() })),
});

/** 一覧から名前で取得元を引く。 */
export async function readMarketplaceSource(
  name: string,
  marketplaceUrl: string,
  signal: AbortSignal,
): Promise<GitSource> {
  let value: unknown;
  try {
    const response = await fetch(marketplaceUrl, {
      signal: AbortSignal.any([
        signal,
        AbortSignal.timeout(MARKETPLACE_TIMEOUT_MS),
      ]),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    value = await response.json();
  } catch (error) {
    throw failed(
      `プラグインの一覧を読めません: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const marketplace = marketplaceSchema.safeParse(value);
  if (!marketplace.success) throw failed("プラグインの一覧の形が違います");
  const entry = marketplace.data.plugins.find((item) => item.name === name);
  if (!entry)
    throw new CommandError(
      RPC_ERROR.notFound,
      `${name} は tako のプラグインの一覧にありません`,
    );
  const source = marketplaceSourceSchema.safeParse(entry.source);
  if (!source.success) throw failed(`${name} の取得元の形には対応していません`);
  const url =
    source.data.source === "github"
      ? `https://github.com/${source.data.repo}.git`
      : source.data.url;
  const ref = source.data.sha ?? source.data.ref;
  return {
    ...parseGitSource(ref === undefined ? url : `${url}#${ref}`),
    marketplace: true,
  };
}

/** 取得、インストール、ビルドに渡す環境変数。 */
function commandEnvironment(): NodeJS.ProcessEnv {
  const env: Record<string, string | undefined> = {
    ...process.env,
    GIT_TERMINAL_PROMPT: "0",
  };
  // git のフックの中から起動した tako が、呼び出し元のリポジトリを触らないようにする
  for (const name of [
    "GIT_DIR",
    "GIT_WORK_TREE",
    "GIT_INDEX_FILE",
    "GIT_COMMON_DIR",
    "GIT_OBJECT_DIRECTORY",
    "GIT_NAMESPACE",
    "GIT_PREFIX",
    // production だと、ビルドに要る devDependencies が入らない
    "NODE_ENV",
  ])
    delete env[name];
  return env;
}

/** コマンドを動かし、標準出力を返す。中断と時間切れでは、孫のプロセスまで止める。 */
function run(
  command: string,
  args: string[],
  options: {
    cwd: string;
    label: string;
    timeoutMs: number;
    signal: AbortSignal;
    /** Windows の npm と pnpm は .cmd なので、shell を通す。引数は決まった語だけにする。 */
    script?: boolean;
  },
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (options.signal.aborted) {
      reject(failed(`${options.label}をやめました`));
      return;
    }
    const windows = process.platform === "win32";
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: commandEnvironment(),
      stdio: ["ignore", "pipe", "pipe"],
      detached: !windows,
      windowsHide: true,
      shell: windows && options.script === true,
    });
    let stdout = "";
    let tail = "";
    let stopped: string | null = null;
    const killTree = () => {
      if (child.pid === undefined) return;
      if (windows)
        // shell を通すと cmd.exe の下で動くので、木ごと止める
        spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
          stdio: "ignore",
          windowsHide: true,
        }).once("error", () => child.kill("SIGKILL"));
      else
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {
          // グループが空になっていれば送る相手がない
        }
    };
    const stop = (reason: string) => {
      stopped ??= reason;
      killTree();
    };
    const onAbort = () => stop("をやめました");
    options.signal.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(
      () => stop(`が ${options.timeoutMs / 1000} 秒で終わりませんでした`),
      options.timeoutMs,
    );
    const remember = (chunk: string) => {
      tail = (tail + chunk).slice(-8192);
    };
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      if (stdout.length < STDOUT_LIMIT) stdout += chunk;
      remember(chunk);
    });
    child.stderr.setEncoding("utf8").on("data", remember);
    let grace: NodeJS.Timeout | undefined;
    const finish = () => {
      clearTimeout(timer);
      clearTimeout(grace);
      options.signal.removeEventListener("abort", onAbort);
    };
    child.once("error", (error) => {
      finish();
      reject(failed(`${command} を起動できません: ${error.message}`));
    });
    let settled = false;
    const settle = (code: number | null) => {
      if (settled) return;
      settled = true;
      finish();
      if (stopped !== null) reject(failed(`${options.label}${stopped}`));
      else if (code === 0) resolve(stdout);
      else {
        const lines = plain(tail).trim().split("\n").slice(-ERROR_LINES);
        reject(failed(`${options.label}に失敗しました\n${lines.join("\n")}`));
      }
    };
    child.once("close", settle);
    // 裏に残ったプロセスが出力を開いたままだと close が来ないので、残りを止めて終える
    child.once("exit", (code) => {
      grace = setTimeout(() => {
        killTree();
        child.stdout.destroy();
        child.stderr.destroy();
        settle(code);
      }, OUTPUT_GRACE_MS);
    });
  });
}

/** `1.2.3` か `v1.2.3` の形のタグから、いちばん新しいものを選ぶ。プレリリースは選ばない。 */
export function latestVersionTag(tags: readonly string[]): string | null {
  let latest: { tag: string; parts: number[] } | null = null;
  for (const tag of tags) {
    const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(tag);
    if (!match) continue;
    const parts = match.slice(1).map(Number);
    const difference = latest
      ? (parts
          .map((part, index) => part - (latest?.parts[index] ?? 0))
          .find((value) => value !== 0) ?? 0)
      : 1;
    if (difference > 0) latest = { tag, parts };
  }
  return latest?.tag ?? null;
}

/** 取得元を directory に clone し、選んだコミットを書き出す。 */
export async function cloneSource(
  source: GitSource,
  directory: string,
  signal: AbortSignal,
): Promise<GitCheckout> {
  const git = (args: string[], cwd = directory) =>
    run("git", ["-c", "core.hooksPath=/dev/null", ...args], {
      cwd,
      label: `${source.url} の取得`,
      timeoutMs: GIT_TIMEOUT_MS,
      signal,
    });
  await git(
    // 利用者の設定で remote の名前が変わると、ブランチを引けない
    [
      "clone",
      "--quiet",
      "--no-checkout",
      "--origin",
      "origin",
      "--",
      source.url,
      directory,
    ],
    path.dirname(directory),
  );
  const lines = async (args: string[]) =>
    (await git(args)).split("\n").filter(Boolean);
  const refs = new Set(await lines(["for-each-ref", "--format=%(refname)"]));
  const { ref } = source;
  let target: string;
  if (ref === null) {
    const tag = latestVersionTag(
      [...refs]
        .filter((name) => name.startsWith("refs/tags/"))
        .map((name) => name.slice("refs/tags/".length)),
    );
    target = tag === null ? "HEAD" : `refs/tags/${tag}`;
  } else if (FULL_COMMIT.test(ref)) {
    // 同じ名前のタグやブランチがあっても、コミットを選ぶ
    target = ref;
  } else if (refs.has(`refs/tags/${ref}`)) target = `refs/tags/${ref}`;
  else if (refs.has(`refs/remotes/origin/${ref}`))
    target = `refs/remotes/origin/${ref}`;
  else if (/^[0-9a-f]{7,64}$/.test(ref)) target = ref;
  else throw invalid(`${source.url} に ${ref} がありません`);
  const [commit] = await lines(["rev-parse", "--verify", `${target}^{commit}`]);
  if (!commit || (ref !== null && FULL_COMMIT.test(ref) && commit !== ref))
    throw failed(`${source.url} のコミットを読めません`);
  await git(["checkout", "--quiet", "--detach", commit]);
  return {
    commit,
    version: latestVersionTag(await lines(["tag", "--points-at", commit])),
  };
}

async function exists(file: string): Promise<boolean> {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

/** Windows では shell に渡すので、取得しておくパッケージの指定を、記号のないものに限る。 */
const PACKAGE_PATTERN = /^(?:@[\w.-]+\/)?[\w.-]+(?:@[\w.-]+)?$/;

/**
 * clone したものを動かす前に要る、取得、インストール、ビルドのコマンド。
 * npm の公開版は、最初の起動がダウンロードを待って時間切れにならないよう、動かさずに取得だけしておく。
 * @param commands - プラグインのサーバーと MCP のサーバーのコマンド
 * @param usesFiles - ほかに、clone したファイルを使うものがあるか
 */
export async function installCommands(
  directory: string,
  commands: ReadonlyArray<{ command: string; args: readonly string[] }>,
  usesFiles: boolean,
): Promise<string[][]> {
  const published = commands.map(({ command, args }) =>
    publishedPackages(directory, command, args),
  );
  const downloads = new Map<string, string[]>();
  for (const packages of published)
    if (packages) {
      if (
        process.platform === "win32" &&
        !packages.every((spec) => PACKAGE_PATTERN.test(spec))
      )
        throw invalid(
          `npx のパッケージの版を 1 つに決めてください: ${packages.join(" ")}`,
        );
      downloads.set(packages.join(" "), [
        "npx",
        "-y",
        ...packages.map((spec) => `--package=${spec}`),
        "-c",
        "exit",
      ]);
    }
  return [
    ...downloads.values(),
    ...(usesFiles || published.includes(null)
      ? await buildCommands(directory)
      : []),
  ];
}

async function buildCommands(directory: string): Promise<string[][]> {
  let manifest: { scripts?: { build?: unknown } } | null;
  try {
    manifest = JSON.parse(
      await readFile(path.join(directory, "package.json"), "utf8"),
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw invalid("package.json を JSON として読めません");
  }
  const has = (file: string) => exists(path.join(directory, file));
  const [tool, install] = (await has("pnpm-lock.yaml"))
    ? ["pnpm", ["install", "--frozen-lockfile"]]
    : (await has("package-lock.json")) || (await has("npm-shrinkwrap.json"))
      ? ["npm", ["ci"]]
      : ["npm", ["install"]];
  return [
    [tool, ...install],
    ...(typeof manifest?.scripts?.build === "string"
      ? [[tool, "run", "build"]]
      : []),
  ];
}

/** installCommands のコマンドを順に動かす。 */
export async function runInstall(
  directory: string,
  commands: readonly string[][],
  signal: AbortSignal,
): Promise<void> {
  for (const [command, ...args] of commands) {
    if (command === undefined) continue;
    await run(command, args, {
      // 取得は、同じ名前の package.json のない場所で行う
      cwd: command === "npx" ? path.dirname(directory) : directory,
      label: `${[command, ...args].join(" ")} `,
      timeoutMs: INSTALL_TIMEOUT_MS,
      signal,
      script: true,
    });
  }
}
