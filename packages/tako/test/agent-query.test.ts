import { afterEach, describe, expect, it, vi } from "vitest";

const { sdkClose, sdkSetModel, resolveSettings } = vi.hoisted(() => ({
  sdkClose: vi.fn(),
  sdkSetModel: vi.fn(async (_model?: string) => {}),
  resolveSettings: vi.fn(
    async (_options: {
      cwd: string;
      settingSources: string[];
    }): Promise<{
      effective: {
        model?: string;
        agent?: string;
        env?: Record<string, string>;
      };
    }> => ({ effective: {} }),
  ),
}));
const sdkQuery = vi.hoisted(() =>
  vi.fn((_params: { options: Record<string, unknown> }) => ({
    async *[Symbol.asyncIterator]() {},
    interrupt: async () => {},
    close: sdkClose,
    setModel: sdkSetModel,
    supportedAgents: async () => [
      { name: "reviewer", description: "", model: "haiku" },
      { name: "writer", description: "" },
    ],
    supportedModels: async () => [
      { value: "default", displayName: "Default", description: "" },
      { value: "sonnet", displayName: "Sonnet", description: "Efficient" },
      { value: "--flag", displayName: "Odd", description: "" },
    ],
  })),
);
interface FakeTool {
  name: string;
  handler: (args: Record<string, unknown>) => Promise<unknown>;
  extras: { annotations?: { readOnlyHint?: boolean } } | undefined;
}
vi.mock("@anthropic-ai/claude-agent-sdk", () => ({
  query: sdkQuery,
  resolveSettings,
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

const { SHOW_TOOL } = await import("../src/shared/show-view.js");
const { createAgentSdk, POINT_TOOL, TAKO_SYSTEM_PROMPT_APPEND } = await import(
  "../src/server/agent.js"
);

const point = vi.fn(async () => "pointed");

afterEach(() => {
  vi.unstubAllEnvs();
  sdkClose.mockClear();
  sdkSetModel.mockClear();
  sdkQuery.mockClear();
  point.mockClear();
});

function open(
  permissionMode: "auto" | null,
  model: string | null = null,
  resume?: string,
) {
  return createAgentSdk().query((async function* () {})(), {
    cwd: "/srv/projects/example",
    permissionMode,
    model,
    settingSources: ["user"],
    tools: null,
    plugins: ["/srv/plugins/sample"],
    takoSessionId: "session-1",
    scheduled: false,
    executable: "/usr/local/bin/claude",
    ...(resume ? { resume } : {}),
    canUseTool: async () => ({ behavior: "allow" }),
    onToolStart: () => {},
    point,
  });
}

async function optionsFor(
  permissionMode: "auto" | null,
  model: string | null = null,
  resume?: string,
): Promise<Record<string, unknown>> {
  const query = open(permissionMode, model, resume);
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

  it("モデルは、選んだときだけ渡す", async () => {
    expect(Object.hasOwn(await optionsFor(null), "model")).toBe(false);
    sdkQuery.mockClear();
    expect((await optionsFor(null, "sonnet")).model).toBe("sonnet");
  });

  it("設定に従う会話の再開では、設定にモデルがなければ claude の既定を渡す", async () => {
    vi.stubEnv("ANTHROPIC_MODEL", "");
    resolveSettings.mockResolvedValueOnce({ effective: {} });
    expect((await optionsFor(null, null, "s1")).model).toBe("default");
    sdkQuery.mockClear();
    resolveSettings.mockResolvedValueOnce({ effective: { model: "haiku" } });
    expect(Object.hasOwn(await optionsFor(null, null, "s1"), "model")).toBe(
      false,
    );
    sdkQuery.mockClear();
    resolveSettings.mockRejectedValueOnce(new Error("broken settings"));
    expect(Object.hasOwn(await optionsFor(null, null, "s1"), "model")).toBe(
      false,
    );
    sdkQuery.mockClear();
    expect((await optionsFor(null, "sonnet", "s1")).model).toBe("sonnet");
  });

  it("モデルの一覧を、会話を記録せず、フックも MCP のサーバーも動かさずに読む", async () => {
    await expect(
      createAgentSdk().listModels(
        "/usr/local/bin/claude",
        new AbortController().signal,
      ),
    ).resolves.toEqual([
      { value: "sonnet", displayName: "Sonnet", description: "Efficient" },
    ]);
    expect(sdkQuery.mock.calls[0]?.[0].options).toMatchObject({
      pathToClaudeCodeExecutable: "/usr/local/bin/claude",
      persistSession: false,
      settings: { disableAllHooks: true },
      strictMcpConfig: true,
      tools: [],
    });
  });

  it("モデルの一覧が返らなければ、取り消したときに claude を止める", async () => {
    const stop = new AbortController();
    sdkQuery.mockImplementationOnce((params) => ({
      ...(sdkQuery.getMockImplementation()?.(params) as ReturnType<
        typeof sdkQuery
      >),
      supportedModels: () => new Promise<never>(() => {}),
    }));
    const asked = createAgentSdk().listModels(
      "/usr/local/bin/claude",
      stop.signal,
    );
    const refused = expect(asked).rejects.toThrow("stopped");
    await vi.waitFor(() => expect(sdkQuery).toHaveBeenCalled());
    stop.abort(new Error("stopped"));
    await refused;
    expect(sdkClose).toHaveBeenCalled();
  });

  it("途中で設定に従うへ戻すと、設定が決めるモデルを渡す", async () => {
    vi.stubEnv("ANTHROPIC_MODEL", "");
    const query = open(null, "sonnet");
    await query.setModel("opus");
    expect(sdkSetModel).toHaveBeenLastCalledWith("opus");
    await query.setModel(null);
    expect(sdkSetModel).toHaveBeenLastCalledWith(undefined);
    resolveSettings.mockResolvedValue({ effective: { model: "haiku" } });
    await query.setModel(null);
    expect(resolveSettings).toHaveBeenLastCalledWith({
      cwd: "/srv/projects/example",
      settingSources: ["user"],
    });
    expect(sdkSetModel).toHaveBeenLastCalledWith("haiku");
    vi.stubEnv("ANTHROPIC_MODEL", "sonnet");
    await query.setModel(null);
    expect(sdkSetModel).toHaveBeenLastCalledWith("sonnet");
    resolveSettings.mockResolvedValue({
      effective: { model: "haiku", env: { ANTHROPIC_MODEL: "opus" } },
    });
    await query.setModel(null);
    expect(sdkSetModel).toHaveBeenLastCalledWith("opus");
  });

  it("設定のエージェントがモデルを持てば、設定のモデルや環境変数より優先する", async () => {
    vi.stubEnv("ANTHROPIC_MODEL", "sonnet");
    resolveSettings.mockResolvedValue({
      effective: { agent: "reviewer", model: "opus" },
    });
    const query = open(null, "sonnet");
    await query.setModel(null);
    expect(sdkSetModel).toHaveBeenLastCalledWith("haiku");
    resolveSettings.mockResolvedValue({ effective: { agent: "writer" } });
    await query.setModel(null);
    expect(sdkSetModel).toHaveBeenLastCalledWith("sonnet");
    vi.stubEnv("ANTHROPIC_MODEL", "");
    sdkQuery.mockClear();
    // 再開では claude がエージェントのモデルを選ぶ
    expect(Object.hasOwn(await optionsFor(null, null, "s1"), "model")).toBe(
      false,
    );
  });

  it("質問の選択肢に見本を付けてもらう", async () => {
    expect((await optionsFor(null)).toolConfig).toEqual({
      askUserQuestion: { previewFormat: "markdown" },
    });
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
    expect(TAKO_SYSTEM_PROMPT_APPEND).toContain("Model selector");
  });

  it("プラグインを local の形で渡し、claude にセッションの識別子を環境変数で渡す", async () => {
    const options = await optionsFor(null);
    expect(options.plugins).toEqual([
      { type: "local", path: "/srv/plugins/sample" },
    ]);
    expect(options.env).toMatchObject({
      TAKO_SESSION_ID: "session-1",
      TAKO_SCHEDULED: "0",
    });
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
    expect(options.allowedTools).toEqual([POINT_TOOL, SHOW_TOOL]);
    const show = server?.tools.find((item) => item.name === "show");
    expect(show?.extras?.annotations?.readOnlyHint).toBe(true);
    expect(POINT_TOOL).toBe("mcp__tako__point");
    const request = { plugin: "notes", target: "intro", style: "trace" };
    await expect(tool?.handler(request)).resolves.toEqual({
      content: [{ type: "text", text: "pointed" }],
    });
    expect(point).toHaveBeenCalledWith(request);
  });
});
