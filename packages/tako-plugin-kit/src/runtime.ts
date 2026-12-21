import { randomBytes, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import path from "node:path";
import { parseArgs } from "node:util";

/** tako がプラグインのサーバーの準備完了を確かめるパス。 */
export const HEALTH_PATH = "/.tako/health";

/** プラグインのサーバーが待ち受けるホスト。外の端末からは受け付けない。 */
export const PLUGIN_HOST = "127.0.0.1";

/** 宣言の data が true のプラグインに、データを置くディレクトリーを渡す環境変数。 */
export const DATA_DIRECTORY_ENV = "TAKO_PLUGIN_DATA";

/** tako がプラグインのサーバーを起動するときの引数。 */
export interface RuntimeArgs {
  /** 0 のときは、空いているポートを OS が選ぶ。 */
  port: number;
  runtimeFile: string;
  instanceId: string;
}

/** プラグインが起動情報ファイルに書く内容。 */
export interface RuntimeInfo {
  /** プラグインの版。 */
  version: string;
  instanceId: string;
  pid: number;
  port: number;
  /** 起動ごとに作るトークン。health と tako からの要求に求める。 */
  token: string;
}

/** health の応答。 */
export interface HealthResponse {
  instanceId: string;
}

/** @throws 引数が足りないか、形が違うとき */
export function parseRuntimeArgs(argv: string[]): RuntimeArgs {
  const { values } = parseArgs({
    args: argv,
    options: {
      port: { type: "string" },
      "runtime-file": { type: "string" },
      "instance-id": { type: "string" },
    },
    strict: false,
  });
  const port = Number(values.port);
  const runtimeFile = values["runtime-file"];
  const instanceId = values["instance-id"];
  if (typeof values.port !== "string" || !/^\d+$/.test(values.port))
    throw new Error("--port には 0 以上の整数を指定してください");
  if (port > 65_535) throw new Error("--port は 65535 以下にしてください");
  if (typeof runtimeFile !== "string" || !path.isAbsolute(runtimeFile))
    throw new Error("--runtime-file には絶対パスを指定してください");
  if (typeof instanceId !== "string" || instanceId === "")
    throw new Error("--instance-id を指定してください");
  return { port, runtimeFile, instanceId };
}

export function createRuntimeToken(): string {
  return randomBytes(32).toString("base64url");
}

function isRuntimeInfo(value: unknown): value is RuntimeInfo {
  if (typeof value !== "object" || value === null) return false;
  const info = value as Record<string, unknown>;
  return (
    typeof info.version === "string" &&
    typeof info.instanceId === "string" &&
    Number.isInteger(info.pid) &&
    Number.isInteger(info.port) &&
    typeof info.token === "string"
  );
}

/** @returns ファイルがないか、形が読めないときは null */
export async function readRuntimeInfo(
  file: string,
): Promise<RuntimeInfo | null> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  try {
    const value: unknown = JSON.parse(text);
    return isRuntimeInfo(value) ? value : null;
  } catch {
    return null;
  }
}

/** 書きかけを読ませないよう別名で書いてから置き換える。トークンを含むので本人だけが読める。 */
export async function writeRuntimeInfo(
  file: string,
  info: RuntimeInfo,
): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(info)}\n`, { mode: 0o600 });
  await rename(temporary, file);
}

/** 自分の識別子が書かれているときだけ消す。後から起動した別のサーバーの記録を消さない。 */
export async function removeRuntimeInfo(
  file: string,
  instanceId: string,
): Promise<void> {
  const info = await readRuntimeInfo(file).catch(() => null);
  if (info?.instanceId === instanceId) await rm(file, { force: true });
}

/** `Authorization: Bearer <token>` が一致するかを、時間の一定な比較で確かめる。 */
export function hasRuntimeToken(
  request: IncomingMessage,
  token: string,
): boolean {
  const header = request.headers.authorization ?? "";
  const given = Buffer.from(header.replace(/^Bearer /, ""));
  const expected = Buffer.from(token);
  return (
    header.startsWith("Bearer ") &&
    given.length === expected.length &&
    timingSafeEqual(given, expected)
  );
}

export interface PluginRuntime {
  readonly args: RuntimeArgs;
  readonly token: string;
  /**
   * health の要求に答える。
   * @returns 要求が health だったか。false のときは、呼び出し側が応答する
   */
  handleHealth(request: IncomingMessage, response: ServerResponse): boolean;
  /** server を待ち受け、起動情報を書く。tako はこのファイルの出現を待つ。 */
  listen(server: Server): Promise<RuntimeInfo>;
  /** 起動情報を消し、server を閉じる。SIGTERM と SIGINT でも呼ぶ。 */
  close(): Promise<void>;
}

/**
 * tako の起動の約束事に沿って、プラグインのサーバーを動かす。
 * @param argv tako が渡した引数。省くと process.argv の 3 つめから
 */
export function createPluginRuntime(options: {
  version: string;
  argv?: string[];
}): PluginRuntime {
  const args = parseRuntimeArgs(options.argv ?? process.argv.slice(2));
  const token = createRuntimeToken();
  let listening: Server | null = null;
  let closing: Promise<void> | null = null;

  const runtime: PluginRuntime = {
    args,
    token,
    handleHealth(request, response) {
      // URL として読めない要求先でも落ちないよう、? の前を文字のまま比べる
      if ((request.url ?? "").split("?")[0] !== HEALTH_PATH) return false;
      if (!hasRuntimeToken(request, token)) {
        response.writeHead(401).end();
        return true;
      }
      const body: HealthResponse = { instanceId: args.instanceId };
      response
        .writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify(body));
      return true;
    },
    async listen(server) {
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(args.port, PLUGIN_HOST, () => {
          server.off("error", reject);
          resolve();
        });
      });
      listening = server;
      const address = server.address();
      if (address === null || typeof address === "string")
        throw new Error("待ち受けたポートを取得できません");
      const info: RuntimeInfo = {
        version: options.version,
        instanceId: args.instanceId,
        pid: process.pid,
        port: address.port,
        token,
      };
      await writeRuntimeInfo(args.runtimeFile, info);
      return info;
    },
    close() {
      closing ??= (async () => {
        await removeRuntimeInfo(args.runtimeFile, args.instanceId);
        const server = listening;
        if (server) {
          const closed = new Promise<void>((resolve) =>
            server.close(() => resolve()),
          );
          // 開いたままの接続があると close が終わらない
          server.closeAllConnections();
          await closed;
        }
      })();
      return closing;
    },
  };
  for (const signal of ["SIGTERM", "SIGINT"] as const)
    process.once(signal, () => {
      void runtime.close().finally(() => process.exit(0));
    });
  return runtime;
}
