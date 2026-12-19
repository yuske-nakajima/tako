import type { ServerEvent } from "../shared/rpc-contract.js";

/** WebSocket の接続のうち、イベントの送信に使う部分。 */
export interface EventSocket {
  readonly readyState: number;
  send(data: string): void;
}

const OPEN = 1;

/** 開いている画面のすべてに、サーバーのイベントを送る。 */
export class EventHub {
  readonly #sockets = new Set<EventSocket>();

  add(socket: EventSocket): () => void {
    this.#sockets.add(socket);
    return () => this.#sockets.delete(socket);
  }

  publish(event: ServerEvent): void {
    const data = JSON.stringify(event);
    for (const socket of this.#sockets)
      if (socket.readyState === OPEN) socket.send(data);
  }
}
