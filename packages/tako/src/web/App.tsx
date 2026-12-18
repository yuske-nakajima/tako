import { TakoMark } from "./TakoMark.js";
import { type ServerStatus, useServerStatus } from "./useServerStatus.js";

function statusText(status: ServerStatus): string {
  switch (status.state) {
    case "connecting":
      return "Connecting…";
    case "connected":
      return `Connected to tako v${status.version}`;
    case "disconnected":
      return "Disconnected. Run tako to start the server again.";
  }
}

export function App() {
  const status = useServerStatus();
  const connected = status.state === "connected";
  return (
    <main>
      <TakoMark waiting={!connected} highlight={connected} />
      <h1>tako</h1>
      <p role="status">{statusText(status)}</p>
    </main>
  );
}
