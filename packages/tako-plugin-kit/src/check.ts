import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, stat } from "node:fs/promises";
import { Agent, request as httpRequest } from "node:http";
import { connect } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";
import { checkMcp, readMcpServer } from "./check-mcp.js";
import {
  type CheckedProcess,
  download,
  isRecord,
  placeCommand,
  pluginEnvironment,
  startProcess,
} from "./check-process.js";
import {
  type ClaudeDeclarations,
  hasHiddenDeclaration,
  readClaudeDeclarations,
} from "./declarations.js";
import type { PluginEvent, PluginEventBody } from "./events.js";
import {
  type PluginEventKind,
  type PluginManifest,
  validateManifest,
} from "./manifest.js";
import {
  DATA_DIRECTORY_ENV,
  EVENT_METHOD,
  EVENTS_PATH,
  HEALTH_PATH,
  PLUGIN_HOST,
  type RuntimeInfo,
  readRuntimeInfo,
} from "./runtime.js";

/** tako がプラグインの名前として受け付ける形。 */
const NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
const POLL_MS = 50;

export interface PluginCheck {
  name: string;
  /** skip は、プラグインが宣言していないか、前の検査に通らず、確かめなかったもの。 */
  status: "pass" | "fail" | "skip";
  /** 失敗した理由か、確かめなかった理由。 */
  details: string[];
}

export interface PluginCheckResult {
  ok: boolean;
  checks: PluginCheck[];
}

export interface PluginCheckTimings {
  /** サーバーの準備を待つ時間。 */
  readyMs: number;
  /** HTTP の答えを待つ時間。 */
  requestMs: number;
  /** MCP の答えを待つ時間。 */
  mcpMs: number;
  /** npm の公開版の取得を待つ時間。 */
  downloadMs: number;
  /** SIGTERM から終わるまでに待つ時間。 */
  stopMs: number;
}

/** tako が待つ時間と同じ。 */
const DEFAULT_TIMINGS: PluginCheckTimings = {
  readyMs: 10_000,
  requestMs: 10_000,
  mcpMs: 30_000,
  downloadMs: 600_000,
  stopMs: 5_000,
};

interface Reply {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

/** 環境変数のプロキシーの設定を通さずに、プラグインのサーバーを呼ぶ。 */
function call(
  port: number,
  target: string,
  timeoutMs: number,
  options: {
    token?: string;
    body?: string;
    headers?: Record<string, string>;
  } = {},
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const outgoing = httpRequest(
      {
        host: PLUGIN_HOST,
        port,
        path: target,
        method: options.body === undefined ? "GET" : "POST",
        headers: {
          ...options.headers,
          ...(options.token
            ? { authorization: `Bearer ${options.token}` }
            : {}),
          ...(options.body === undefined
            ? {}
            : {
                "content-type": "application/json",
                "content-length": Buffer.byteLength(options.body),
              }),
        },
        agent: new Agent(),
      },
      async (response) => {
        try {
          let body = "";
          for await (const chunk of response.setEncoding("utf8")) body += chunk;
          resolve({
            status: response.statusCode ?? 0,
            headers: response.headers,
            body,
          });
        } catch (error) {
          reject(error);
        } finally {
          clearTimeout(timer);
        }
      },
    );
    const timer = setTimeout(
      () =>
        outgoing.destroy(new Error(`${timeoutMs / 1000} 秒以内に答えません`)),
      timeoutMs,
    );
    outgoing.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    outgoing.end(options.body);
  });
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function readJson(directory: string, file: string): Promise<unknown> {
  let text: string;
  try {
    text = await readFile(path.join(directory, file), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      throw new Error(`${file} がありません`);
    throw error;
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${file} を JSON として読めません`);
  }
}

/** 断られるはずのトークン。 */
const BAD_TOKENS = [
  ["トークンのない", undefined],
  ["トークンの違う", "wrong"],
] as const;

/** 認証のない要求を断ったか。 */
function refused({ status }: Reply): boolean {
  return status === 401 || status === 403;
}

async function healthy(info: RuntimeInfo, timeoutMs: number): Promise<boolean> {
  try {
    const reply = await call(info.port, HEALTH_PATH, timeoutMs, {
      token: info.token,
    });
    const body: unknown = JSON.parse(reply.body);
    return (
      reply.status === 200 &&
      isRecord(body) &&
      body.instanceId === info.instanceId
    );
  } catch {
    return false;
  }
}

/** 外の端末から届くアドレスで待ち受けていれば、そのアドレスを返す。 */
async function openAddress(port: number): Promise<string | null> {
  const addresses = Object.values(networkInterfaces())
    .flatMap((items) => items ?? [])
    .filter((item) => !item.internal && item.family === "IPv4")
    .map((item) => item.address);
  const opened = await Promise.all(
    addresses.map(
      (host) =>
        new Promise<string | null>((resolve) => {
          const socket = connect({ host, port, timeout: 1_000 });
          const finish = (value: string | null) => {
            socket.destroy();
            resolve(value);
          };
          socket.once("connect", () => finish(host));
          socket.once("timeout", () => finish(null));
          socket.once("error", () => finish(null));
        }),
    ),
  );
  return opened.find((address) => address !== null) ?? null;
}

/**
 * frame-ancestors の値が、http で開いた tako の画面を、どのポートでも許すか。
 * スキームを省いた値は、ページと同じ http とみなされる。
 */
function allowsHost(source: string, host: string): boolean {
  return (
    source === "*" ||
    source === "http:" ||
    [`${host}:*`, "*:*"].includes(source.replace(/^http:\/\//, ""))
  );
}

/** tako の画面の iframe に入れるのを、応答のヘッダーが止めていれば、その理由を返す。 */
function frameProblem(headers: Reply["headers"]): string | null {
  const text = (name: string) => String(headers[name] ?? "");
  const policies = text("content-security-policy")
    .split(",")
    .map((policy) =>
      policy
        .split(";")
        .map((directive) => directive.trim().toLowerCase().split(/\s+/))
        .find(([name]) => name === "frame-ancestors"),
    )
    .filter((directive) => directive !== undefined);
  for (const [, ...allowed] of policies)
    if (
      !["127.0.0.1", "localhost"].every((host) =>
        allowed.some((source) => allowsHost(source, host)),
      )
    )
      return "CSP の frame-ancestors に http://127.0.0.1:* と http://localhost:* を入れてください";
  // frame-ancestors があるとき、ブラウザーは X-Frame-Options を見ない
  return policies.length === 0 && text("x-frame-options") !== ""
    ? "X-Frame-Options があると、tako の iframe に入れられません"
    : null;
}

/** 同じサーバーの中の転送をたどって、ページを読む。 */
async function checkPage(
  port: number,
  target: string,
  timeoutMs: number,
): Promise<string | null> {
  const origin = `http://${PLUGIN_HOST}:${port}`;
  let url = new URL(target, origin);
  const cookies = new Map<string, string>();
  for (let count = 0; count < 5; count += 1) {
    const reply = await call(port, `${url.pathname}${url.search}`, timeoutMs, {
      headers: {
        accept: "text/html,application/xhtml+xml,*/*;q=0.8",
        ...(cookies.size > 0
          ? {
              cookie: [...cookies]
                .map(([name, value]) => `${name}=${value}`)
                .join("; "),
            }
          : {}),
      },
    });
    for (const line of [reply.headers["set-cookie"] ?? []].flat()) {
      const [, name, value] = /^\s*([^=;]+)=([^;]*)/.exec(line) ?? [];
      if (name !== undefined) cookies.set(name.trim(), value ?? "");
    }
    const { location } = reply.headers;
    if (
      reply.status >= 300 &&
      reply.status < 400 &&
      typeof location === "string"
    ) {
      url = new URL(location, url);
      if (url.origin !== origin) return "プラグインのサーバーの外へ転送します";
      continue;
    }
    if (reply.status < 200 || reply.status >= 300)
      return `${reply.status} を返します`;
    if (!/^text\/html\b/i.test(String(reply.headers["content-type"] ?? "")))
      return "content-type が text/html ではありません";
    return frameProblem(reply.headers);
  }
  return "転送が続きます";
}

/** 種類ごとの、見本のイベント。 */
const SAMPLE_EVENTS: Record<PluginEventKind, PluginEventBody> = {
  session: {
    kind: "session",
    event: "started",
    cwd: "/",
    forkOf: null,
    scheduled: false,
  },
  turn: { kind: "turn", event: "started" },
  tool: { kind: "tool", event: "started", toolUseId: "check", name: "Read" },
  "tool-input": { kind: "tool-input", toolUseId: "check", input: {} },
  message: { kind: "message", role: "user", text: "check", images: 0 },
};

async function checkEvents(
  info: RuntimeInfo,
  kinds: readonly PluginEventKind[],
  timeoutMs: number,
): Promise<string[]> {
  const problems: string[] = [];
  const takoInstanceId = randomUUID();
  const sessionId = randomUUID();
  const bodyOf = (kind: PluginEventKind, seq: number) => {
    const params: PluginEvent = {
      ...SAMPLE_EVENTS[kind],
      takoInstanceId,
      // 番号は 1 から続けて送るので、読み直しは起きない
      takoUrl: `http://${PLUGIN_HOST}:9`,
      sessionId,
      seq,
      at: Date.now(),
    };
    return JSON.stringify({ jsonrpc: "2.0", method: EVENT_METHOD, params });
  };
  const first = kinds[0];
  if (first !== undefined)
    for (const [label, token] of BAD_TOKENS)
      try {
        const reply = await call(info.port, EVENTS_PATH, timeoutMs, {
          token,
          body: bodyOf(first, 1),
        });
        if (!refused(reply))
          problems.push(
            `${label}イベントに ${reply.status} を返します。401 で断ってください`,
          );
      } catch (error) {
        problems.push(`${label}イベントに答えません: ${reasonOf(error)}`);
      }
  for (const [index, kind] of kinds.entries())
    try {
      const { status } = await call(info.port, EVENTS_PATH, timeoutMs, {
        token: info.token,
        body: bodyOf(kind, index + 1),
      });
      if (status < 200 || status >= 300)
        problems.push(`${kind} のイベントに ${status} を返します`);
    } catch (error) {
      problems.push(`${kind} のイベントに答えません: ${reasonOf(error)}`);
    }
  return problems;
}

/** 起動情報と health がそろうのを待つ。 */
async function waitReady(
  server: CheckedProcess,
  runtimeFile: string,
  instanceId: string,
  timings: PluginCheckTimings,
): Promise<RuntimeInfo> {
  const deadline = Date.now() + timings.readyMs;
  let written = false;
  while (Date.now() < deadline) {
    const exit = server.exit();
    if (exit) throw new Error(`準備ができる前に、${exit}`);
    const info = await readRuntimeInfo(runtimeFile).catch(() => null);
    if (info?.instanceId === instanceId) {
      written = true;
      const left = Math.max(1, deadline - Date.now());
      if (await healthy(info, Math.min(left, 2_000))) return info;
    }
    await delay(POLL_MS);
  }
  throw new Error(
    written
      ? `${HEALTH_PATH} が、${timings.readyMs / 1000} 秒以内に識別子を返しません`
      : `${timings.readyMs / 1000} 秒以内に、--runtime-file のファイルに正しい起動情報を書きません`,
  );
}

type RecordCheck = (
  name: string,
  check: () => Promise<string[]>,
) => Promise<boolean>;

async function checkServer(
  command: NonNullable<PluginManifest["server"]>,
  manifest: PluginManifest,
  directory: string,
  work: string,
  timings: PluginCheckTimings,
  record: RecordCheck,
  skip: (name: string, reason: string) => void,
): Promise<void> {
  const runtimeFile = path.join(work, "run", "plugin.json");
  const data = path.join(work, "data");
  const instanceId = randomUUID();
  let server: CheckedProcess | null = null;
  let info: RuntimeInfo | null = null;
  try {
    await record("サーバーの起動", async () => {
      // 手元の bin に置き換えると動いてしまうので、置き換える前に示す
      if (process.platform === "win32" && command.command === "npx")
        return [
          "Windows の npx は .cmd なので、tako は server として起動できません。node などの実行ファイルを書いてください",
        ];
      const placed = await placeCommand(
        command.command,
        command.args ?? [],
        directory,
        work,
      );
      await download(placed.downloads, directory, work, timings.downloadMs);
      await mkdir(path.dirname(runtimeFile), { recursive: true });
      if (manifest.data) await mkdir(data, { recursive: true });
      const env = pluginEnvironment(directory, {}, placed.folders);
      delete env[DATA_DIRECTORY_ENV];
      if (manifest.data) env[DATA_DIRECTORY_ENV] = data;
      server = startProcess({
        command: placed.command,
        args: [
          ...placed.args,
          "--port",
          "0",
          "--runtime-file",
          runtimeFile,
          "--instance-id",
          instanceId,
        ],
        cwd: placed.cwd,
        env,
        talk: false,
        script: false,
      });
      try {
        info = await waitReady(server, runtimeFile, instanceId, timings);
      } catch (error) {
        return [reasonOf(error), ...server.stderr()];
      }
      return process.platform !== "win32" &&
        ((await stat(runtimeFile)).mode & 0o077) !== 0
        ? ["起動情報のファイルを、本人だけが読める権限（600）にしてください"]
        : [];
    });
    // 代入は record に渡した関数の中なので、型の絞り込みに現れない
    const ready = info as RuntimeInfo | null;
    if (!ready) {
      for (const name of ["要求の検証", "画面", "イベント", "サーバーの停止"])
        skip(name, "サーバーが起動しなかったので、確かめていません");
      return;
    }

    await record("要求の検証", async () => {
      const problems: string[] = [];
      for (const [label, token] of BAD_TOKENS)
        try {
          const reply = await call(ready.port, HEALTH_PATH, timings.requestMs, {
            token,
          });
          if (!refused(reply))
            problems.push(
              `${label} ${HEALTH_PATH} に ${reply.status} を返します。401 で断ってください`,
            );
        } catch (error) {
          problems.push(
            `${label} ${HEALTH_PATH} に答えません: ${reasonOf(error)}`,
          );
        }
      if ((await openAddress(ready.port)) !== null)
        problems.push(
          `外の端末から届くアドレスで待ち受けています。${PLUGIN_HOST} だけで待ち受けてください`,
        );
      return problems;
    });

    const pages = [
      ...(manifest.views ?? []).map((item) => ({ key: "views", ...item })),
      ...(manifest.renderers ?? []).map((item) => ({
        key: "renderers",
        ...item,
      })),
    ];
    if (pages.length === 0)
      skip("画面", "views と renderers を宣言していません");
    else
      await record("画面", async () => {
        const problems: string[] = [];
        for (const page of pages) {
          const problem = await checkPage(
            ready.port,
            page.path,
            timings.requestMs,
          ).catch(reasonOf);
          if (problem) problems.push(`${page.key} の ${page.path}: ${problem}`);
        }
        return problems;
      });

    const events = manifest.events ?? [];
    if (events.length === 0) skip("イベント", "events を宣言していません");
    else
      await record("イベント", () =>
        checkEvents(ready, events, timings.requestMs),
      );

    const current = server as CheckedProcess | null;
    if (!current) return;
    if (process.platform === "win32") {
      skip("サーバーの停止", "Windows には SIGTERM がありません");
      return;
    }
    await record("サーバーの停止", async () => {
      const early = current.exit();
      if (early)
        return [`検査の途中で、サーバーが${early}`, ...current.stderr()];
      if (!(await current.stop(timings.stopMs)))
        return [
          `SIGTERM のあと ${timings.stopMs / 1000} 秒以内に、すべてのプロセスが終わりません`,
        ];
      return (await stat(runtimeFile).catch(() => null))
        ? ["終わったあとに、起動情報のファイルが残っています"]
        : [];
    });
  } finally {
    await (server as CheckedProcess | null)?.stop(0);
  }
}

/**
 * プラグインを tako と同じように起動し、約束事に沿っているかを確かめる。
 * 宣言のコマンドを動かすので、信用できるプラグインにだけ使う。
 * データの場所には一時的なディレクトリーを渡し、終わったら消す。
 * @param directory プラグインのディレクトリー。ビルドは済ませておく
 */
export async function checkPlugin(
  directory: string,
  options: { timings?: Partial<PluginCheckTimings> } = {},
): Promise<PluginCheckResult> {
  const timings = { ...DEFAULT_TIMINGS, ...options.timings };
  const checks: PluginCheck[] = [];
  const skip = (name: string, reason: string) => {
    checks.push({ name, status: "skip", details: [reason] });
  };
  const record: RecordCheck = async (name, check) => {
    let details: string[];
    try {
      details = await check();
    } catch (error) {
      details = [reasonOf(error)];
    }
    const ok = details.length === 0;
    checks.push({ name, status: ok ? "pass" : "fail", details });
    return ok;
  };

  let root = path.resolve(directory);
  let name: string | null = null;
  let declarations: ClaudeDeclarations | null = null;
  await record("Claude Code の宣言", async () => {
    root = await realpath(root).catch(() => root);
    const claude = await readJson(root, ".claude-plugin/plugin.json");
    const given = isRecord(claude) ? claude.name : undefined;
    if (typeof given !== "string" || !NAME_PATTERN.test(given))
      return ["name は、英小文字、数字、ハイフンの 64 文字までにしてください"];
    name = given;
    declarations = await readClaudeDeclarations(root, claude);
    return hasHiddenDeclaration(declarations)
      ? [
          "MCP のサーバーか hooks などのコマンドに、制御文字か、見えない文字があります",
        ]
      : [];
  });
  let manifest: PluginManifest | null = null;
  await record("tako の宣言", async () => {
    const result = validateManifest(
      await readJson(root, ".tako-plugin/plugin.json"),
    );
    if (!result.ok) return result.errors;
    manifest = result.manifest;
    // サーバーを持たないプラグインの画面は、開く先がない
    const { server, views = [], renderers = [] } = result.manifest;
    if (!server && views.length + renderers.length > 0)
      return ["views と renderers には server が要ります"];
    return [];
  });

  const work = await mkdtemp(path.join(tmpdir(), "tako-plugin-check-"));
  try {
    // 代入は record に渡した関数の中なので、型の絞り込みに現れない
    const declared = manifest as PluginManifest | null;
    if (!declared) skip("サーバーの起動", "tako の宣言を読めません");
    else if (!declared.server)
      skip("サーバーの起動", "server を宣言していません");
    else
      await checkServer(
        declared.server,
        declared,
        root,
        work,
        timings,
        record,
        skip,
      );

    const pluginName = name as string | null;
    if (pluginName === null) skip("MCP", "Claude Code の宣言を読めません");
    else {
      let present = true;
      const found = await record("MCP", async () => {
        const server = await readMcpServer(root, pluginName);
        if (!server) {
          // .mcp.json にサーバーがなければ、ここに残るのは plugin.json のもの
          if ((declarations as ClaudeDeclarations | null)?.mcp.length)
            return [
              `MCP のサーバーは、plugin.json ではなく、.mcp.json の mcpServers に tako-${pluginName} の名前で書いてください`,
            ];
          present = false;
          return [];
        }
        return checkMcp(server, root, work, timings);
      });
      if (found && !present) {
        checks.pop();
        skip("MCP", ".mcp.json に MCP のサーバーがありません");
      }
    }
  } finally {
    await rm(work, { recursive: true, force: true, maxRetries: 3 }).catch(
      // 片付けの失敗で、集めた結果を失わない
      (error) => console.error(`${work} を消せません: ${reasonOf(error)}`),
    );
  }
  return { ok: checks.every(({ status }) => status !== "fail"), checks };
}

const USAGE = `Usage: tako-plugin-check [directory]

プラグインを tako と同じように起動し、約束事に沿っているかを確かめます。
directory を省くと、今のディレクトリーを調べます。
宣言のコマンドを動かすので、先にビルドを済ませ、信用できるプラグインにだけ使ってください。

  --help  この説明を出す`;

const MARKS = { pass: "✓", fail: "✗", skip: "-" } as const;

/** `tako-plugin-check` の処理。 @returns 終了コード */
export async function main(argv: string[]): Promise<number> {
  let directory: string;
  try {
    const { values, positionals } = parseArgs({
      args: argv,
      options: { help: { type: "boolean" } },
      allowPositionals: true,
    });
    if (values.help) {
      console.log(USAGE);
      return 0;
    }
    if (positionals.length > 1)
      throw new Error("ディレクトリーは 1 つだけ指定してください");
    directory = positionals[0] ?? ".";
  } catch (error) {
    console.error(`${reasonOf(error)}\n\n${USAGE}`);
    return 2;
  }
  // 途中でやめても、起動したプロセスを残さない。止める処理は exit のときに動く
  process.once("SIGINT", () => process.exit(130));
  process.once("SIGTERM", () => process.exit(143));
  process.once("SIGHUP", () => process.exit(129));
  const { ok, checks } = await checkPlugin(directory);
  for (const { name, status, details } of checks) {
    console.log(`${MARKS[status]} ${name}`);
    for (const detail of details) console.log(`    ${detail}`);
  }
  console.log(
    ok
      ? "約束事に沿っています"
      : `約束事に沿っていないものが ${checks.filter(({ status }) => status === "fail").length} 件あります`,
  );
  return ok ? 0 : 1;
}
