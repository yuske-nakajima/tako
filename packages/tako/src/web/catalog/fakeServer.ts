import {
  RPC_ERROR,
  type RpcMethod,
  type RpcParams,
  type RpcResult,
  type ServerEvent,
} from "../../shared/rpc-contract.js";
import type { CallRecord } from "./messages.js";

/**
 * RPC の操作ごとの答え方。投げた Error は、サーバーが返した失敗として部品に届く。
 * Error に数の code を付けると、その番号の失敗になる。付けなければ conflict になる。
 */
export type Handlers = {
  [M in RpcMethod]?: (params: RpcParams<M>) => RpcResult<M>;
};

const READ_METHOD = /\.(?:health|status|list|get|place|branches)$/;

/** 画面がつなぐ WebSocket の代わり。つないだ直後に開き、偽のサーバーのイベントを受け取る。 */
class FakeSocket extends EventTarget {
  static readonly OPEN = 1;
  static readonly open = new Set<FakeSocket>();
  readyState = FakeSocket.OPEN;

  constructor() {
    super();
    FakeSocket.open.add(this);
    queueMicrotask(() => {
      this.dispatchEvent(new Event("open"));
      this.dispatchEvent(
        new MessageEvent("message", {
          data: JSON.stringify({ type: "connection", connectionId: "catalog" }),
        }),
      );
    });
  }

  close() {
    this.readyState = 3;
    FakeSocket.open.delete(this);
  }
}

function requestUrl(input: RequestInfo | URL): string {
  return input instanceof Request ? input.url : String(input);
}

/**
 * 画面の通信（fetch の /rpc と WebSocket の /ws）を、このページの中の handlers で答える。
 * ほかの通信はそのまま通すので、Vite の更新の通知は動く。
 * @returns handlers を入れ替える use、イベントを送る emit、元の通信に戻す uninstall
 */
export function installFakeServer(
  onCall: (call: CallRecord) => void = () => {},
) {
  let handlers: Handlers = {};
  const realFetch = globalThis.fetch;
  const RealSocket = globalThis.WebSocket;

  function emit(event: ServerEvent) {
    for (const socket of FakeSocket.open)
      socket.dispatchEvent(
        new MessageEvent("message", { data: JSON.stringify(event) }),
      );
  }

  function answer(method: RpcMethod, params: unknown) {
    const handler = handlers[method] as
      | ((params: unknown) => unknown)
      | undefined;
    if (!handler) throw new Error(`The sample has no answer for ${method}`);
    return handler(params);
  }

  globalThis.fetch = async (input, init) => {
    if (new URL(requestUrl(input), location.href).pathname !== "/rpc")
      return realFetch(input, init);
    const { id, method, params } = JSON.parse(String(init?.body));
    let body: object;
    try {
      body = { result: answer(method, params) };
      onCall({ method, params, error: null });
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      const code =
        reason instanceof Error &&
        "code" in reason &&
        typeof reason.code === "number"
          ? reason.code
          : RPC_ERROR.conflict;
      body = { error: { code, message } };
      onCall({ method, params, error: message });
    }
    if (!READ_METHOD.test(method)) emit({ type: "sessions" });
    return new Response(JSON.stringify({ jsonrpc: "2.0", id, ...body }), {
      headers: { "content-type": "application/json" },
    });
  };
  globalThis.WebSocket = new Proxy(RealSocket, {
    construct(target, args) {
      return new URL(String(args[0]), location.href).pathname === "/ws"
        ? new FakeSocket()
        : Reflect.construct(target, args);
    },
    get(target, key, receiver) {
      return key === "OPEN"
        ? FakeSocket.OPEN
        : Reflect.get(target, key, receiver);
    },
  });

  return {
    use(next: Handlers) {
      handlers = next;
    },
    emit,
    uninstall() {
      globalThis.fetch = realFetch;
      globalThis.WebSocket = RealSocket;
      FakeSocket.open.clear();
    },
  };
}
