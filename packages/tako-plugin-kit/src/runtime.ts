import { randomBytes, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import {
  Agent,
  request as httpRequest,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { Socket } from "node:net";
import path from "node:path";
import { parseArgs } from "node:util";
import type { PluginEvent, PluginEventBacklog } from "./events.js";

/** tako がプラグインのサーバーの準備完了を確かめるパス。 */
export const HEALTH_PATH = "/.tako/health";

/** tako がプラグインのサーバーへ、セッションのイベントを送るパス。 */
export const EVENTS_PATH = "/.tako/events";

/** セッションのイベントの notification の method。 */
export const EVENT_METHOD = "tako/event";

/** 止めるときに、進んでいるイベントの処理を待つ時間。tako が SIGKILL を送るまでの 5 秒より短くする。 */
const EVENT_DRAIN_MS = 3_000;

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

/** 要求先のパス。URL として読めない要求先でも落ちないよう、? の前を文字のまま取り出す。 */
function pathOf(request: IncomingMessage): string | undefined {
  return (request.url ?? "").split("?")[0];
}

async function readText(message: IncomingMessage): Promise<string> {
  let text = "";
  for await (const chunk of message.setEncoding("utf8")) text += chunk;
  return text;
}

/** notification からイベントを取り出す。形が違えば null。 */
function eventOf(text: string): PluginEvent | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const { method, params } = value as { method?: unknown; params?: unknown };
  if (method !== EVENT_METHOD || typeof params !== "object" || params === null)
    return null;
  const event = params as Record<string, unknown>;
  return typeof event.kind === "string" &&
    typeof event.sessionId === "string" &&
    typeof event.takoInstanceId === "string" &&
    typeof event.takoUrl === "string" &&
    Number.isInteger(event.seq)
    ? (params as PluginEvent)
    : null;
}

/** 環境変数のプロキシーの設定を通さずに、tako の操作を呼ぶ。 */
function callTako(
  url: string,
  method: string,
  params: unknown,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const outgoing = httpRequest(
      new URL("/rpc", url),
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        agent: new Agent(),
        timeout: 10_000,
      },
      async (response) => {
        try {
          const text = await readText(response);
          if (response.statusCode !== 200)
            throw new Error(`tako が ${response.statusCode} を返しました`);
          const body = JSON.parse(text) as {
            result?: unknown;
            error?: { message?: unknown };
          };
          if (body.error) throw new Error(String(body.error.message));
          resolve(body.result);
        } catch (error) {
          reject(error);
        }
      },
    );
    outgoing.once("timeout", () =>
      outgoing.destroy(new Error("tako が時間内に答えませんでした")),
    );
    outgoing.once("error", reject);
    outgoing.end(JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }));
  });
}

export interface PluginRuntime {
  readonly args: RuntimeArgs;
  readonly token: string;
  /**
   * health の要求に答える。
   * @returns 要求が health だったか。false のときは、呼び出し側が応答する
   */
  handleHealth(request: IncomingMessage, response: ServerResponse): boolean;
  /**
   * 宣言の events の種類のイベントを受け取る。答えを返してから onEvent を呼ぶので、
   * 時間のかかる処理をしても tako を待たせない。onEvent は届いた順に呼び、前の処理の終わりは待たない。
   * onEvent が Promise を返すと、close() は 3 秒までその終わりを待つ。失敗は標準エラーに出す。
   * @returns 要求がイベントだったか。false のときは、呼び出し側が応答する
   */
  handleEvents(
    request: IncomingMessage,
    response: ServerResponse,
    onEvent: (event: PluginEvent) => void | Promise<void>,
  ): boolean;
  /**
   * 番号が飛んだときに、同じセッションの after より後のイベントを tako から読み直す。
   * @param event 届いたイベント。どの tako のどのセッションかを読む
   * @param after 受け取った最後の番号。何も受け取っていなければ 0
   * @throws tako につながらないか、断られたとき
   */
  readEvents(
    event: Pick<PluginEvent, "takoUrl" | "takoInstanceId" | "sessionId">,
    after: number,
  ): Promise<PluginEventBacklog>;
  /** server を待ち受け、起動情報を書く。tako はこのファイルの出現を待つ。 */
  listen(server: Server): Promise<RuntimeInfo>;
  /** 起動情報を消し、server を閉じ、進んでいるイベントの処理を待つ。SIGTERM と SIGINT でも呼ぶ。 */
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
  /** 開いている接続。WebSocket に切り替わったものは、server からは閉じられない。 */
  const sockets = new Set<Socket>();
  let closing: Promise<void> | null = null;
  /** 終わっていないイベントの処理。 */
  const handling = new Set<Promise<void>>();

  const runtime: PluginRuntime = {
    args,
    token,
    handleHealth(request, response) {
      if (pathOf(request) !== HEALTH_PATH) return false;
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
    handleEvents(request, response, onEvent) {
      if (pathOf(request) !== EVENTS_PATH) return false;
      if (!hasRuntimeToken(request, token)) {
        response.writeHead(401).end();
        return true;
      }
      void readText(request).then(
        (text) => {
          const event = eventOf(text);
          response.writeHead(event ? 204 : 400).end();
          if (!event) return;
          // 1 つのイベントの処理の失敗で、サーバーを落とさない
          const handled = (async () => onEvent(event))()
            .catch((error: unknown) => console.error(error))
            .finally(() => handling.delete(handled));
          handling.add(handled);
        },
        // 送り終える前に切れた要求には、答える相手がいない
        () => response.destroy(),
      );
      return true;
    },
    async readEvents({ takoUrl, takoInstanceId, sessionId }, after) {
      return (await callTako(takoUrl, "plugin.events", {
        token,
        takoInstanceId,
        sessionId,
        after,
      })) as PluginEventBacklog;
    },
    async listen(server) {
      server.on("connection", (socket) => {
        sockets.add(socket);
        socket.once("close", () => sockets.delete(socket));
      });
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
          for (const socket of sockets) socket.destroy();
          await closed;
        }
        if (handling.size === 0) return;
        let timer: NodeJS.Timeout | undefined;
        await Promise.race([
          Promise.all(handling),
          new Promise((resolve) => {
            timer = setTimeout(resolve, EVENT_DRAIN_MS);
          }),
        ]);
        clearTimeout(timer);
      })();
      return closing;
    },
  };
  // npx は受けた合図を子にも送るので、グループへの合図と合わせて 2 回届く。片付けの途中で落ちないよう受け続ける
  for (const signal of ["SIGTERM", "SIGINT"] as const)
    process.on(signal, () => {
      void runtime.close().finally(() => process.exit(0));
    });
  return runtime;
}
