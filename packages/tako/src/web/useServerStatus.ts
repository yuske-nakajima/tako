import { useEffect, useState } from "react";
import { rpcCall } from "../shared/rpc-client.js";
import { connectionLost, dispatchServerEvent } from "./server-events.js";

const RECONNECT_INTERVAL_MS = 2_000;

export type ServerStatus =
  | { state: "connecting" }
  /** connection は、つなぎ直すたびに増える。画面は、増えたら状態を読み直す。 */
  | { state: "connected"; version: string; connection: number }
  | { state: "disconnected" };

/** WebSocket の接続でサーバーの生死を追い、切れたら間隔を空けてつなぎ直す。 */
export function useServerStatus(): ServerStatus {
  const [status, setStatus] = useState<ServerStatus>({ state: "connecting" });

  useEffect(() => {
    let disposed = false;
    let socket: WebSocket | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let connections = 0;

    function connect() {
      const current = new WebSocket(`ws://${window.location.host}/ws`);
      socket = current;
      current.addEventListener("message", (event) =>
        dispatchServerEvent(event.data),
      );
      current.addEventListener("open", async () => {
        try {
          const { version } = await rpcCall("server.health", {});
          // 応答を待つ間に切れた接続の結果で、切断の表示を上書きしない
          if (!disposed && current.readyState === WebSocket.OPEN) {
            connections += 1;
            setStatus({ state: "connected", version, connection: connections });
          }
        } catch {
          current.close();
        }
      });
      current.addEventListener("close", () => {
        if (socket === current) connectionLost();
        if (disposed) return;
        setStatus({ state: "disconnected" });
        timer = setTimeout(connect, RECONNECT_INTERVAL_MS);
      });
    }

    connect();
    return () => {
      disposed = true;
      clearTimeout(timer);
      socket?.close();
    };
  }, []);

  return status;
}
