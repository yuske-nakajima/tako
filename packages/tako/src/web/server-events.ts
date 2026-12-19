import { type ServerEvent, serverEventSchema } from "../shared/rpc-contract.js";

type Listener = (event: ServerEvent) => void;

const listeners = new Set<Listener>();
let connectionId: string | null = null;
const connectionListeners = new Set<(id: string | null) => void>();

function setConnectionId(next: string | null): void {
  if (next === connectionId) return;
  connectionId = next;
  for (const listener of connectionListeners) listener(next);
}

/** 今の /ws の接続の識別子。つながっていない間は null。 */
export function currentConnectionId(): string | null {
  return connectionId;
}

/** 接続の識別子が変わったときに呼ぶ。返した関数で受け取りをやめる。 */
export function onConnectionChange(
  listener: (id: string | null) => void,
): () => void {
  connectionListeners.add(listener);
  return () => connectionListeners.delete(listener);
}

/** /ws が切れた。サーバーは、その接続に結び付けたターミナルを閉じている。 */
export function connectionLost(): void {
  setConnectionId(null);
}

/** サーバーのイベントを受け取る。返した関数で受け取りをやめる。 */
export function onServerEvent(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** WebSocket で届いた文を、形を確かめてから配る。形の違うものは捨てる。 */
export function dispatchServerEvent(data: unknown): void {
  if (typeof data !== "string") return;
  let value: unknown;
  try {
    value = JSON.parse(data);
  } catch {
    return;
  }
  const parsed = serverEventSchema.safeParse(value);
  if (!parsed.success) return;
  if (parsed.data.type === "connection")
    setConnectionId(parsed.data.connectionId);
  for (const listener of listeners) listener(parsed.data);
}
