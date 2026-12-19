import type { ServerEvent } from "../shared/rpc-contract.js";
import { defineCatalog } from "./catalog/defineCatalog.js";
import { dispatchServerEvent } from "./server-events.js";
import { TerminalPanel } from "./TerminalPanel.js";

const TERMINAL_ID = "t1";

export default defineCatalog<{ prompt: string }>({
  title: "Terminal",
  description:
    "A shell in the session's folder, for commands that need input, such as vim or ssh. The sample echoes what you type.",
  render: () => <TerminalPanel sessionId="s1" onClose={() => {}} />,
  server: ({ prompt }) => {
    // 部品だけを描く見本には /ws の接続がないので、イベントを画面に直に渡す
    const emit = (event: ServerEvent) =>
      dispatchServerEvent(JSON.stringify(event));
    emit({ type: "connection", connectionId: "catalog" });
    const output = (data: string) =>
      emit({ type: "terminal", terminalId: TERMINAL_ID, data, exitCode: null });
    return {
      "terminal.open": () => {
        setTimeout(() => output(prompt), 0);
        return { terminalId: TERMINAL_ID };
      },
      "terminal.write": ({ data }) => {
        output(data === "\r" ? `\r\n${prompt}` : data);
        return { ok: true };
      },
      "terminal.resize": () => ({ ok: true }),
      "terminal.close": () => ({ ok: true }),
    };
  },
  stories: [
    {
      name: "Open",
      args: { prompt: "example ~/srv/projects/example $ " },
    },
  ],
});
