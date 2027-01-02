import WebSocket from "ws";
import { callServer, isRefused } from "../../server/probe.js";
import { EXTERNAL_CLIENT } from "../../shared/external.js";
import { RpcClientError } from "../../shared/rpc-client.js";
import {
  RPC_ERROR,
  type RpcParams,
  type RpcResult,
  type ServerEvent,
  serverEventSchema,
} from "../../shared/rpc-contract.js";

const OPEN_TIMEOUT_MS = 10_000;
/** サーバーがプラグインの起動と実行を待つ時間より長くする。 */
const CALL_TIMEOUT_MS = 35 * 60_000;

/** 名乗ったあとの接続で呼ぶ操作。 */
type ConnectedMethod =
  | "external.tools"
  | "external.callTool"
  | "external.show"
  | "external.ask"
  | "external.cancel"
  | "external.point";

export interface ServerLinkOptions {
  /** サーバーを探し、なければ起動する。 */
  connect: () => Promise<{ port: number }>;
  /** つなぐときに名乗る内容。 */
  identity: () => Omit<RpcParams<"external.open">, "connectionId">;
  onEvent: (event: ServerEvent) => void;
  /** つながっていた接続が切れた。 */
  onLost: (connectionId: string) => void;
}

interface Opened {
  port: number;
  connectionId: string;
  socket: WebSocket;
}

/** tako のサーバーとの接続。呼び出すときにつなぎ、切れたら次の呼び出しでつなぎ直す。 */
export class ServerLink {
  readonly #options: ServerLinkOptions;
  #opened: Promise<Opened> | null = null;
  /** つながっている接続。 */
  #current: Opened | null = null;
  readonly #closing = new AbortController();

  constructor(options: ServerLinkOptions) {
    this.#options = options;
  }

  async #open(): Promise<Opened> {
    this.#closing.signal.throwIfAborted();
    const { port } = await this.#options.connect();
    const socket = new WebSocket(
      `ws://127.0.0.1:${port}/ws?client=${EXTERNAL_CLIENT}`,
    );
    try {
      const connectionId = await this.#greet(socket);
      await callServer(
        port,
        "external.open",
        { connectionId, ...this.#options.identity() },
        OPEN_TIMEOUT_MS,
        this.#closing.signal,
      );
      this.#closing.signal.throwIfAborted();
      return { port, connectionId, socket };
    } catch (error) {
      socket.terminate();
      if (
        error instanceof RpcClientError &&
        error.code === RPC_ERROR.methodNotFound
      )
        throw new Error(
          "The running tako server is too old for this command. Ask the user to run `tako --stop`, then try again.",
        );
      throw error;
    }
  }

  /** 最初のイベントで、接続の識別子を受け取る。 */
  #greet(socket: WebSocket): Promise<string> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("tako did not respond in time.")),
        OPEN_TIMEOUT_MS,
      );
      socket.on("error", reject);
      socket.on("close", () => {
        clearTimeout(timer);
        reject(new Error("tako closed the connection."));
      });
      socket.on("message", (data) => {
        const parsed = serverEventSchema.safeParse(JSON.parse(String(data)));
        // 版の違うサーバーの、知らないイベントは捨てる
        if (!parsed.success) return;
        if (parsed.data.type === "connection") {
          clearTimeout(timer);
          resolve(parsed.data.connectionId);
        } else this.#options.onEvent(parsed.data);
      });
    });
  }

  #ensure(): Promise<Opened> {
    if (this.#opened) return this.#opened;
    const opening = this.#open();
    this.#opened = opening;
    opening.then(
      (opened) => {
        if (this.#opened !== opening) return;
        this.#current = opened;
        const { socket } = opened;
        const lost = () => this.#lose(opened);
        if (socket.readyState === WebSocket.OPEN) socket.once("close", lost);
        else lost();
      },
      () => {
        if (this.#opened === opening) this.#opened = null;
      },
    );
    return opening;
  }

  /** 切れた接続を忘れる。ほかの呼び出しがつなぎ直した接続には触れない。 */
  #lose(opened: Opened): void {
    opened.socket.terminate();
    if (this.#current !== opened) return;
    this.#current = null;
    this.#opened = null;
    this.#options.onLost(opened.connectionId);
  }

  /** つながっている接続。切れている間は null。 */
  get current(): { port: number; connectionId: string } | null {
    return this.#current;
  }

  async #request<M extends ConnectedMethod>(
    { port, connectionId }: Opened,
    method: M,
    params: Omit<RpcParams<M>, "connectionId">,
  ): Promise<{ result: RpcResult<M>; port: number; connectionId: string }> {
    const result = await callServer(
      port,
      method,
      { ...params, connectionId } as RpcParams<M>,
      CALL_TIMEOUT_MS,
      this.#closing.signal,
    );
    return { result, port, connectionId };
  }

  /**
   * つながっていなければつなぐ。
   * @param signal 呼ぶ側がやめた合図。つなぐ間に届いたら、送らない
   */
  async call<M extends ConnectedMethod>(
    method: M,
    params: Omit<RpcParams<M>, "connectionId">,
    signal?: AbortSignal,
  ) {
    for (let attempt = 1; ; attempt += 1) {
      const opened = await this.#ensure();
      signal?.throwIfAborted();
      try {
        return await this.#request(opened, method, params);
      } catch (error) {
        // 止まったサーバーは要求を受けていないので、つなぎ直して 1 度だけやり直せる
        if (!isRefused(error) || attempt > 1) throw error;
        this.#lose(opened);
      }
    }
  }

  /** つながっているときだけ呼ぶ。利用者が止めたサーバーを、裏の処理で起動し直さない。 */
  async callIfOpen<M extends ConnectedMethod>(
    method: M,
    params: Omit<RpcParams<M>, "connectionId">,
  ) {
    const opened = this.#current;
    if (!opened) throw new Error("tako is not connected.");
    return this.#request(opened, method, params);
  }

  /** 接続を切り、待っている呼び出しをやめる。 */
  close(): void {
    this.#closing.abort(new Error("The connection to tako is closed."));
    const opened = this.#opened;
    this.#opened = null;
    this.#current = null;
    opened?.then(
      ({ socket }) => socket.terminate(),
      () => {},
    );
  }
}
