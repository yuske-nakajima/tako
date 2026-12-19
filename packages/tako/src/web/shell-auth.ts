import { RpcClientError, rpcCall } from "../shared/rpc-client.js";
import {
  RPC_ERROR,
  type RpcMethod,
  type RpcParams,
  type RpcResult,
} from "../shared/rpc-contract.js";

const META = 'meta[name="tako-page-token"]';

function tokenIn(root: ParentNode): string {
  return root.querySelector(META)?.getAttribute("content") ?? "";
}

let cached: string | null = null;

/** サーバーが画面に埋め込んだ、起動ごとのトークン。 */
export function pageToken(): string {
  cached ??= tokenIn(document);
  return cached;
}

/** tako を起動し直すとトークンが変わるので、画面を読み直さずに今のトークンを取り直す。 */
async function refreshPageToken(): Promise<string> {
  const response = await fetch("/", { cache: "no-store" });
  const html = await response.text();
  cached = tokenIn(new DOMParser().parseFromString(html, "text/html"));
  return cached;
}

type TokenMethod = {
  [M in RpcMethod]: RpcParams<M> extends { token: string } ? M : never;
}[RpcMethod];

/**
 * `!` とターミナルの操作に、トークンを添えて送る。
 * トークンが違うと返ったときは、取り直して 1 度だけ送り直す。
 */
export async function callWithPageToken<M extends TokenMethod>(
  method: M,
  params: Omit<RpcParams<M>, "token">,
): Promise<RpcResult<M>> {
  const send = (token: string) =>
    rpcCall(method, { ...params, token } as RpcParams<M>);
  try {
    return await send(pageToken());
  } catch (error) {
    if (
      !(error instanceof RpcClientError) ||
      error.code !== RPC_ERROR.unauthorized
    )
      throw error;
    return send(await refreshPageToken());
  }
}

/** テストで、読み込んだトークンを捨てる。 */
export function forgetPageToken(): void {
  cached = null;
}
