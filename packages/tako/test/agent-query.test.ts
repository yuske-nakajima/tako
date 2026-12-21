import { afterEach, describe, expect, it, vi } from "vitest";

const sdkQuery = vi.hoisted(() =>
  vi.fn((_params: { options: Record<string, unknown> }) => ({
    async *[Symbol.asyncIterator]() {},
    interrupt: async () => {},
  })),
);
vi.mock("@anthropic-ai/claude-agent-sdk", () => ({ query: sdkQuery }));

const { createAgentSdk, TAKO_SYSTEM_PROMPT_APPEND } = await import(
  "../src/server/agent.js"
);

afterEach(() => {
  sdkQuery.mockClear();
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
});
