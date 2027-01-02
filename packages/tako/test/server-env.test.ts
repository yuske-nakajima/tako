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
      CLAUDE_CODE_OAUTH_TOKEN: "token",
      MCP_TIMEOUT: "1000",
      MCP_TOOL_TIMEOUT: "2000",
      CLAUDE_CODE_SUBAGENT_MODEL: "model",
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
      CLAUDE_CODE_DISABLE_CRON: "1",
      CLAUDE_PLUGIN_ROOT: "/srv/plugin",
      CLAUDE_CODE_ENTRYPOINT: "cli",
      CLAUDE_CODE_LAUNCHED_BY_SESSION_IDS: "s0",
      CLAUDECODE: "1",
      AI_AGENT: "agent",
      CLAUDE_PROJECT_DIR: "/srv/app",
      CLAUDE_CODE_SESSION_ID: "session",
      CLAUDE_CODE_MESSAGING_SOCKET: "/srv/socket",
      TAKO_SESSION_ID: "tako",
      TAKO_SCHEDULED: "1",
    }),
  ).toEqual({
    PATH: "/bin",
    ANTHROPIC_API_KEY: "key",
    CLAUDE_CONFIG_DIR: "/srv/claude",
    CLAUDE_CODE_USE_BEDROCK: "1",
    CLAUDE_CODE_SKIP_BEDROCK_AUTH: "1",
    CLAUDE_CODE_OAUTH_TOKEN: "token",
    MCP_TIMEOUT: "1000",
    MCP_TOOL_TIMEOUT: "2000",
    CLAUDE_CODE_SUBAGENT_MODEL: "model",
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    CLAUDE_CODE_DISABLE_CRON: "1",
  });
});

it("Claude を組み込んだアプリが付けた、認証と動き方を引き継がない", () => {
  expect(
    withoutClaudeSession({
      CLAUDE_CODE_DISABLE_CRON: "1",
      MCP_CONNECTION_NONBLOCKING: "1",
      CLAUDE_CODE_OAUTH_TOKEN: "token",
      CLAUDE_CODE_SDK_HAS_HOST_AUTH_REFRESH: "1",
    }),
  ).toEqual({});
});
