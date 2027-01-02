import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { connectOrStart } from "../server-control.js";
import { withoutClaudeSession } from "../server-env.js";
import { createRelay } from "./relay.js";

/** 標準入出力の MCP サーバーとして、つないだ側が閉じるまで動く。標準出力には MCP のメッセージだけを書く。 */
export async function runMcp(): Promise<void> {
  const relay = createRelay({
    connect: async () => {
      const environment = withoutClaudeSession(process.env);
      const { record } = await connectOrStart(null, environment);
      return { port: record.port };
    },
    cwd: process.env.CLAUDE_PROJECT_DIR ?? process.cwd(),
    sessionId: process.env.TAKO_SESSION_ID || null,
    logError: (error) =>
      console.error(error instanceof Error ? error.message : String(error)),
  });
  const closed = new Promise<void>((resolve) => {
    relay.onclose = resolve;
  });
  await relay.connect(new StdioServerTransport());
  await closed;
  await relay.close();
}
