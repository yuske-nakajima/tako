import { useEffect, useState } from "react";
import { rpcCall } from "../shared/rpc-client.js";

const RECONNECT_INTERVAL_MS = 2_000;

export type ServerStatus =
  | { state: "connecting" }
  | { state: "connected"; version: string }
  | { state: "disconnected" };

/** WebSocket の接続でサーバーの生死を追い、切れたら間隔を空けてつなぎ直す。 */
export function useServerStatus(): ServerStatus {
  const [status, setStatus] = useState<ServerStatus>({ state: "connecting" });

  useEffect(() => {
    let disposed = false;
    let socket: WebSocket | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;

    function connect() {
      const current = new WebSocket(`ws://${window.location.host}/ws`);
      socket = current;
      current.addEventListener("open", async () => {
        try {
          const { version } = await rpcCall("server.health", {});
          // 応答を待つ間に切れた接続の結果で、切断の表示を上書きしない
          if (!disposed && current.readyState === WebSocket.OPEN)
            setStatus({ state: "connected", version });
        } catch {
          current.close();
        }
      });
      current.addEventListener("close", () => {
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
