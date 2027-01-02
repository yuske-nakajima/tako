// 依存を持たない、stdio の MCP のサーバー。
// whoami は呼ばれたセッションの識別子を返す。show_note は MCP Apps の画面を持ち、
// echo は画面からだけ呼べる。
import { createInterface } from "node:readline";

const VIEW_URI = "ui://minimal/note.html";
const VIEW_MIME = "text/html;profile=mcp-app";

const TOOLS = [
  {
    name: "whoami",
    description: "Returns the tako session that called this tool.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "show_note",
    description: "Shows a note in a view.",
    inputSchema: {
      type: "object",
      properties: { text: { type: "string" } },
      required: ["text"],
    },
    _meta: { ui: { resourceUri: VIEW_URI, visibility: ["model", "app"] } },
  },
  {
    name: "echo",
    description: "Returns the text. Only the view calls this tool.",
    inputSchema: {
      type: "object",
      properties: { text: { type: "string" } },
    },
    _meta: { ui: { visibility: ["app"] } },
  },
];

// 画面は、ホストとの JSON-RPC を自分で書く。ext-apps の App と同じ手順で ui/initialize を送る
const VIEW_HTML = `<!doctype html>
<meta charset="utf-8">
<title>Note</title>
<body style="font-family: var(--font-sans, sans-serif); margin: 0; padding: 12px">
<p>note: <output id="note">none</output></p>
<p>echo: <output id="echo">none</output></p>
<button id="ask" type="button">Ask Claude</button>
<button id="call" type="button">Echo</button>
<script>
  let next = 1;
  const pending = new Map();
  function request(method, params) {
    const id = next++;
    parent.postMessage({ jsonrpc: "2.0", id, method, params }, "*");
    return new Promise((resolve) => pending.set(id, resolve));
  }
  function notify(method, params) {
    parent.postMessage({ jsonrpc: "2.0", method, params }, "*");
  }
  addEventListener("message", (event) => {
    if (event.source !== parent) return;
    const message = event.data;
    if (message?.id !== undefined && pending.has(message.id)) {
      pending.get(message.id)(message.result ?? message.error);
      pending.delete(message.id);
      return;
    }
    if (message?.method === "ui/notifications/tool-result") {
      const note = message.params?.structuredContent?.note;
      document.getElementById("note").textContent = note ?? "none";
    }
  });
  document.getElementById("ask").addEventListener("click", () => {
    request("ui/message", {
      role: "user",
      content: [{ type: "text", text: "The note view asks: what is the note?" }],
    });
  });
  document.getElementById("call").addEventListener("click", async () => {
    const result = await request("tools/call", {
      name: "echo",
      arguments: { text: "from the view" },
    });
    document.getElementById("echo").textContent = result?.content?.[0]?.text ?? "error";
  });
  request("ui/initialize", {
    protocolVersion: "2026-01-26",
    appInfo: { name: "minimal-note", version: "0.0.0" },
    appCapabilities: {},
  }).then(() => notify("ui/notifications/initialized", {}));
</script>
</body>`;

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
        capabilities: { tools: {}, resources: {} },
        serverInfo: { name: "tako-minimal", version: "0.0.0" },
      });
      break;
    case "tools/list":
      reply(message.id, { tools: TOOLS });
      break;
    case "resources/list":
      reply(message.id, {
        resources: [{ uri: VIEW_URI, name: "note", mimeType: VIEW_MIME }],
      });
      break;
    case "resources/read":
      if (message.params?.uri !== VIEW_URI) {
        process.stdout.write(
          `${JSON.stringify({
            jsonrpc: "2.0",
            id: message.id,
            error: { code: -32002, message: "Resource not found" },
          })}\n`,
        );
        break;
      }
      reply(message.id, {
        contents: [
          {
            uri: VIEW_URI,
            mimeType: VIEW_MIME,
            text: VIEW_HTML,
            _meta: { ui: { csp: { connectDomains: [] } } },
          },
        ],
      });
      break;
    case "tools/call": {
      const { name, arguments: input } = message.params;
      if (name === "show_note") {
        reply(message.id, {
          content: [{ type: "text", text: `note: ${input.text}` }],
          structuredContent: { note: input.text },
        });
      } else if (name === "echo") {
        reply(message.id, {
          content: [{ type: "text", text: `echo: ${input.text ?? ""}` }],
        });
      } else {
        reply(message.id, {
          content: [
            {
              type: "text",
              text: `tako session: ${process.env.TAKO_SESSION_ID ?? "none"}, scheduled: ${process.env.TAKO_SCHEDULED ?? "none"}, project: ${process.env.CLAUDE_PROJECT_DIR ?? "none"}`,
            },
          ],
        });
      }
      break;
    }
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
