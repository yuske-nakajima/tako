import { randomUUID } from "node:crypto";
import type { ServerEvent } from "../shared/rpc-contract.js";

/** WebSocket の接続のうち、イベントの送信に使う部分。 */
export interface EventSocket {
  readonly readyState: number;
  send(data: string): void;
}

const OPEN = 1;

/** 開いている画面のすべてに、サーバーのイベントを送る。 */
export class EventHub {
  readonly #sockets = new Map<EventSocket, string>();
  readonly #disconnectListeners = new Set<(connectionId: string) => void>();

  /** 接続を加え、その接続の識別子を送る。返した関数で外す。 */
  add(socket: EventSocket): () => void {
    const connectionId = randomUUID();
    this.#sockets.set(socket, connectionId);
    if (socket.readyState === OPEN)
      socket.send(JSON.stringify({ type: "connection", connectionId }));
    return () => {
      if (!this.#sockets.delete(socket)) return;
      for (const listener of this.#disconnectListeners) listener(connectionId);
    };
  }

  /** 画面が 1 つでもつながっているか。 */
  get connected(): boolean {
    return this.#sockets.size > 0;
  }

  has(connectionId: string): boolean {
    for (const id of this.#sockets.values())
      if (id === connectionId) return true;
    return false;
  }

  /** 接続が切れたときに呼ぶ。 */
  onDisconnect(listener: (connectionId: string) => void): void {
    this.#disconnectListeners.add(listener);
  }

  /** 1 つの接続にだけ送る。 */
  sendTo(connectionId: string, event: ServerEvent): void {
    for (const [socket, id] of this.#sockets)
      if (id === connectionId && socket.readyState === OPEN)
        socket.send(JSON.stringify(event));
  }

  /** 開いている接続のすべてに送り、送った接続の識別子を返す。 */
  publish(event: ServerEvent): string[] {
    const data = JSON.stringify(event);
    const sent: string[] = [];
    for (const [socket, id] of this.#sockets)
      if (socket.readyState === OPEN) {
        socket.send(data);
        sent.push(id);
      }
    return sent;
  }
}
