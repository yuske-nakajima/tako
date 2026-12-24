import { afterEach, describe, expect, it, vi } from "vitest";

const sdkQuery = vi.hoisted(() =>
  vi.fn((_params: { options: Record<string, unknown> }) => ({
    async *[Symbol.asyncIterator]() {},
    interrupt: async () => {},
  })),
);
interface FakeTool {
  name: string;
  handler: (args: Record<string, unknown>) => Promise<unknown>;
  extras: { annotations?: { readOnlyHint?: boolean } } | undefined;
}
vi.mock("@anthropic-ai/claude-agent-sdk", () => ({
  query: sdkQuery,
  createSdkMcpServer: (options: { name: string; tools: FakeTool[] }) => ({
    type: "sdk",
    ...options,
  }),
  tool: (
    name: string,
    _description: string,
    _schema: unknown,
    handler: FakeTool["handler"],
    extras: FakeTool["extras"],
  ): FakeTool => ({ name, handler, extras }),
}));

const { createAgentSdk, POINT_TOOL, TAKO_SYSTEM_PROMPT_APPEND } = await import(
  "../src/server/agent.js"
);

const point = vi.fn(async () => "pointed");

afterEach(() => {
  sdkQuery.mockClear();
  point.mockClear();
});

async function optionsFor(
  permissionMode: "auto" | null,
): Promise<Record<string, unknown>> {
  const query = createAgentSdk().query((async function* () {})(), {
    cwd: "/srv/projects/example",
    permissionMode,
    settingSources: ["user"],
    tools: null,
    plugins: ["/srv/plugins/sample"],
    takoSessionId: "session-1",
    executable: "/usr/local/bin/claude",
    canUseTool: async () => ({ behavior: "allow" }),
    onToolStart: () => {},
    point,
  });
  for await (const _ of query) {
  }
  const params = sdkQuery.mock.calls[0]?.[0];
  if (!params) throw new Error("SDK を呼んでいない");
  return params.options;
}

describe("createAgentSdk", () => {
  it("モードを選ばなければ、permissionMode を渡さない", async () => {
    const options = await optionsFor(null);
    expect(Object.hasOwn(options, "permissionMode")).toBe(false);
  });

  it("選んだモードは渡す", async () => {
    expect((await optionsFor("auto")).permissionMode).toBe("auto");
  });

  it("Claude Code の既定の指示に、tako の画面で動いていることを足す", async () => {
    const options = await optionsFor(null);
    expect(options.systemPrompt).toEqual({
      type: "preset",
      preset: "claude_code",
      append: TAKO_SYSTEM_PROMPT_APPEND,
    });
    expect(TAKO_SYSTEM_PROMPT_APPEND).toContain("browser");
    expect(TAKO_SYSTEM_PROMPT_APPEND).toContain("Mode selector");
  });

  it("プラグインを local の形で渡し、claude にセッションの識別子を環境変数で渡す", async () => {
    const options = await optionsFor(null);
    expect(options.plugins).toEqual([
      { type: "local", path: "/srv/plugins/sample" },
    ]);
    expect(options.env).toMatchObject({ TAKO_SESSION_ID: "session-1" });
    expect((options.env as Record<string, unknown>).PATH).toBe(
      process.env.PATH,
    );
  });

  it("指し示しのツールを tako の MCP のサーバーで渡し、確認なしで使えるようにする", async () => {
    const options = await optionsFor(null);
    const server = (
      options.mcpServers as Record<string, { name: string; tools: FakeTool[] }>
    ).tako;
    expect(server?.name).toBe("tako");
    const tool = server?.tools.find((item) => item.name === "point");
    expect(tool?.extras?.annotations?.readOnlyHint).toBe(true);
    expect(options.allowedTools).toEqual([POINT_TOOL]);
    expect(POINT_TOOL).toBe("mcp__tako__point");
    const request = { plugin: "notes", target: "intro", style: "trace" };
    await expect(tool?.handler(request)).resolves.toEqual({
      content: [{ type: "text", text: "pointed" }],
    });
    expect(point).toHaveBeenCalledWith(request);
  });
});
