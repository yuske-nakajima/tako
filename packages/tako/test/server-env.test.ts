import { expect, it } from "vitest";
import { withoutClaudeSession } from "../src/cli/server-env.js";

it("起動元の Claude のセッションを示す値だけを除く", () => {
  expect(
    withoutClaudeSession({
      PATH: "/bin",
      ANTHROPIC_API_KEY: "key",
      CLAUDE_CONFIG_DIR: "/srv/claude",
      CLAUDE_CODE_USE_BEDROCK: "1",
      CLAUDE_CODE_SKIP_BEDROCK_AUTH: "1",
      CLAUDECODE: "1",
      AI_AGENT: "agent",
      CLAUDE_PROJECT_DIR: "/srv/app",
      CLAUDE_CODE_SESSION_ID: "session",
      CLAUDE_CODE_MESSAGING_SOCKET: "/srv/socket",
      MCP_CONNECTION_NONBLOCKING: "1",
      TAKO_SESSION_ID: "tako",
      TAKO_SCHEDULED: "1",
    }),
  ).toEqual({
    PATH: "/bin",
    ANTHROPIC_API_KEY: "key",
    CLAUDE_CONFIG_DIR: "/srv/claude",
    CLAUDE_CODE_USE_BEDROCK: "1",
    CLAUDE_CODE_SKIP_BEDROCK_AUTH: "1",
  });
});
