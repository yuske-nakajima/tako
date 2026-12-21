// 依存を持たない、stdio の MCP のサーバー。ツールは呼ばれたセッションの識別子を返す 1 つだけ。
import { createInterface } from "node:readline";

const TOOL = {
  name: "whoami",
  description: "Returns the tako session that called this tool.",
  inputSchema: { type: "object", properties: {} },
};

function reply(id, result) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, result })}\n`);
}

for await (const line of createInterface({ input: process.stdin })) {
  if (!line.trim()) continue;
  const message = JSON.parse(line);
  if (message.id === undefined) continue;
  switch (message.method) {
    case "initialize":
      reply(message.id, {
        protocolVersion: message.params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: "tako-minimal", version: "0.0.0" },
      });
      break;
    case "tools/list":
      reply(message.id, { tools: [TOOL] });
      break;
    case "tools/call":
      reply(message.id, {
        content: [
          {
            type: "text",
            text: `tako session: ${process.env.TAKO_SESSION_ID ?? "none"}`,
          },
        ],
      });
      break;
    default:
      process.stdout.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: message.id,
          error: { code: -32601, message: "Method not found" },
        })}\n`,
      );
  }
}
