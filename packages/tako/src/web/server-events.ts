import { type ServerEvent, serverEventSchema } from "../shared/rpc-contract.js";

type Listener = (event: ServerEvent) => void;

const listeners = new Set<Listener>();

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
  for (const listener of listeners) listener(parsed.data);
}
