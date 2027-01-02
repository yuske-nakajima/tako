import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readRuntimeInfo } from "@yuske-nakajima/tako-plugin-kit/runtime";
import { afterEach, describe, expect, it, vi } from "vitest";
import { describeDisclosure } from "../src/cli/plugin.js";
import { CommandError } from "../src/server/command-error.js";
import { normalizeToolName } from "../src/server/plugin-mcp.js";
import {
  PluginProcess,
  type PluginProcessTimings,
} from "../src/server/plugin-process.js";
import {
  inspectPlugin,
  originKey,
  PluginManager,
} from "../src/server/plugins.js";
import { RPC_ERROR, rpcMethods } from "../src/shared/rpc-contract.js";

const FIXTURE = fileURLToPath(
  new URL("fixtures/minimal-plugin", import.meta.url),
);
const KIT_RUNTIME = fileURLToPath(
  new URL("../../tako-plugin-kit/src/runtime.ts", import.meta.url),
);

const FAST: PluginProcessTimings = {
  readyTimeoutMs: 3_000,
  stableMs: 60_000,
  retryDelaysMs: [10, 10],
  killAfterMs: 1_000,
  watchMs: 50,
};

/** tako はシンボリックリンクをたどった場所で持つので、テストも同じ形にそろえる。 */
async function temporary(): Promise<string> {
  return realpath(await mkdtemp(path.join(tmpdir(), "tako-plugins-")));
}

/** fixtures の例を写し、宣言とサーバーを書き換えられるようにする。 */
/** 例のプラグインの宣言の renderers。 */
/** 例のプラグインの MCP のサーバー。 */
const MCP = [["node", ["$", "{CLAUDE_PLUGIN_ROOT}/mcp.mjs"].join("")]];
const RENDERERS = [{ tool: "Bash", command: "echo", path: "/render" }];

async function copyPlugin(
  overrides: { manifest?: unknown; server?: string; name?: string } = {},
): Promise<string> {
  const directory = path.join(await temporary(), "plugin");
  await cp(FIXTURE, directory, { recursive: true });
  if (overrides.manifest !== undefined)
    await writeFile(
      path.join(directory, ".tako-plugin", "plugin.json"),
      JSON.stringify(overrides.manifest),
    );
  if (overrides.name !== undefined)
    await writeFile(
      path.join(directory, ".claude-plugin", "plugin.json"),
      JSON.stringify({ name: overrides.name }),
    );
  await writeFile(
    path.join(directory, "server.mjs"),
    overrides.server ??
      (await readFile(path.join(FIXTURE, "server.mjs"), "utf8")).replace(
        "../../../../tako-plugin-kit/src/runtime.ts",
        KIT_RUNTIME,
      ),
  );
  return directory;
}

const running: Array<{ stop(): Promise<void> }> = [];
afterEach(async () => {
  await Promise.all(running.splice(0).map((item) => item.stop()));
});

async function waitFor(check: () => boolean, timeoutMs = 5_000) {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("待ちきれませんでした");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describe("inspectPlugin", () => {
  it("2 つの宣言から、名前、コマンド、書き込み、イベントを読む", async () => {
    const directory = await copyPlugin();
    expect((await inspectPlugin(directory)).disclosure).toEqual({
      name: "minimal",
      path: directory,
      command: ["node", "server.mjs"],
      access: "read",
      events: [],
      mcp: MCP,
      automatic: [],
      renderers: RENDERERS,
      schedules: [],
    });
  });

  it("追加の前の確認に、描く出力を示す", async () => {
    const { disclosure } = await inspectPlugin(await copyPlugin());
    expect(describeDisclosure(disclosure)).toContain(
      "  描く出力（入力と出力がプラグインの画面に渡る）: Bash の echo",
    );
    expect(
      describeDisclosure({
        ...disclosure,
        schedules: [
          { name: "Report", prompt: "Read it\n  書き込み: しない", tools: [] },
        ],
      }).slice(-4),
    ).toEqual([
      "  定期実行（新しい予定は止めた状態で足す）:",
      '    "Report"（ツール: なし）',
      "      Read it",
      "        書き込み: しない",
    ]);
    expect(
      describeDisclosure({
        ...disclosure,
        renderers: [
          { tool: "Read", command: null, path: "/read" },
          { tool: "my tool", command: null, path: "/x" },
          { tool: "Bash", command: "git", path: "/git" },
        ],
      }),
    ).toContain(
      '  描く出力（入力と出力がプラグインの画面に渡る）: Read、"my tool"、Bash の git',
    );
  });

  it("片方の宣言がない、名前が使えない、宣言が誤っているときは理由を返す", async () => {
    const missing = path.join(await temporary(), "empty");
    await mkdir(path.join(missing, ".claude-plugin"), { recursive: true });
    await writeFile(
      path.join(missing, ".claude-plugin", "plugin.json"),
      '{"name":"empty"}',
    );
    await expect(inspectPlugin(missing)).rejects.toThrow(
      ".tako-plugin/plugin.json がありません",
    );
    await expect(
      inspectPlugin(await copyPlugin({ name: "Bad Name" })),
    ).rejects.toThrow("name は");
    await expect(
      inspectPlugin(
        await copyPlugin({
          manifest: { contract: 1, access: "read", events: ["tool"] },
        }),
      ),
    ).rejects.toThrow("events を受け取るには server が要ります");
    await expect(inspectPlugin("relative/path")).rejects.toBeInstanceOf(
      CommandError,
    );
  });
});

describe("PluginProcess", () => {
  function processFor(directory: string, home: string, timings = FAST) {
    const log = vi.fn();
    const plugin = new PluginProcess({
      pluginRoot: "/srv/plugin",
      name: "minimal",
      directory,
      command: "node",
      args: ["server.mjs"],
      runtimeFile: path.join(home, "run", "minimal.json"),
      dataDirectory: null,
      timings,
      log,
      onChange: () => {},
    });
    running.push(plugin);
    return { plugin, log };
  }

  it("起動して health を確かめ、止めると起動情報が残らない", async () => {
    const home = await temporary();
    const { plugin } = processFor(await copyPlugin(), home);
    await plugin.start();
    await waitFor(() => plugin.state === "running");
    const info = plugin.info;
    expect(info).not.toBeNull();
    expect(await (await fetch(`http://127.0.0.1:${info?.port}/`)).text()).toBe(
      "minimal",
    );
    await plugin.stop();
    expect(plugin.state).toBe("stopped");
    expect(
      await readRuntimeInfo(path.join(home, "run", "minimal.json")),
    ).toBeNull();
    await expect(fetch(`http://127.0.0.1:${info?.port}/`)).rejects.toThrow();
  });

  it("続けて落ちたら間隔を空けて起動し直し、数が尽きたら止めてログに残す", async () => {
    const home = await temporary();
    const directory = await copyPlugin({
      server: 'console.error("boom"); process.exit(1);\n',
    });
    const { plugin, log } = processFor(directory, home);
    await plugin.start();
    await waitFor(() => plugin.state === "failed");
    expect(plugin.problem).toBe("boom");
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0]?.[0]).toContain("続けて落ちた");
  });

  it("準備ができないサーバーは、待つ時間を過ぎたら失敗と数える", async () => {
    const home = await temporary();
    const directory = await copyPlugin({
      server: "setInterval(() => {}, 1000);\n",
    });
    const { plugin } = processFor(directory, home, {
      ...FAST,
      readyTimeoutMs: 200,
      retryDelaysMs: [],
    });
    await plugin.start();
    await waitFor(() => plugin.state === "failed");
    expect(plugin.problem).toContain("準備ができませんでした");
  });

  it("tako の外で動いているサーバーがあれば使い、止めず、止まったら自分で起動する", async () => {
    const home = await temporary();
    const directory = await copyPlugin();
    const first = processFor(directory, home).plugin;
    await first.start();
    await waitFor(() => first.state === "running");
    // tako が起動した印を消し、外で起動したサーバーとして扱わせる
    await rm(path.join(home, "run", "minimal.json.owner"));
    const second = processFor(directory, home).plugin;
    await second.start();
    expect(second.state).toBe("external");
    expect(second.info?.port).toBe(first.info?.port);
    await second.stop();
    expect((await fetch(`http://127.0.0.1:${first.info?.port}/`)).status).toBe(
      200,
    );

    const third = processFor(directory, home).plugin;
    await third.start();
    expect(third.state).toBe("external");
    await first.stop();
    await waitFor(() => third.state === "running");
    expect(third.info?.port).not.toBe(first.info?.port);
  });

  it("前の tako が起動して残したサーバーは、止めて起動し直す", async () => {
    const home = await temporary();
    const directory = await copyPlugin();
    // 落ちた tako の代わり。止められても起動し直さない
    const orphan = processFor(directory, home, {
      ...FAST,
      retryDelaysMs: [],
    }).plugin;
    await orphan.start();
    await waitFor(() => orphan.state === "running");
    const orphanPort = orphan.info?.port;
    const next = processFor(directory, home).plugin;
    await next.start();
    await waitFor(() => next.state === "running");
    expect(next.info?.port).not.toBe(orphanPort);
    await expect(fetch(`http://127.0.0.1:${orphanPort}/`)).rejects.toThrow();
  });
});

describe("PluginManager", () => {
  async function managerFor(home: string) {
    const onChange = vi.fn();
    const logError = vi.fn();
    const manager = await PluginManager.create({
      configFile: path.join(home, "config.json"),
      runDirectory: path.join(home, "run"),
      dataDirectory: path.join(home, "data"),
      pluginDirectory: path.join(home, "plugins"),
      log: () => {},
      logError,
      onChange,
      timings: FAST,
    });
    running.push(manager);
    return { manager, onChange, logError };
  }

  it("link で設定に書いてサーバーを起動し、remove で止めてデータの場所を返す", async () => {
    const home = await temporary();
    const directory = await copyPlugin();
    const { manager } = await managerFor(home);
    manager.start();
    const added = vi.fn();
    manager.onAdd(added);
    expect(
      await manager.link(directory, {
        name: "minimal",
        command: ["node", "server.mjs"],
        access: "read",
        events: [],
        mcp: MCP,
        automatic: [],
        renderers: RENDERERS,
      }),
    ).toBe("minimal");
    expect(added).toHaveBeenCalledWith({ name: "minimal", path: directory });
    expect(manager.sessionPlugins()).toEqual([
      { name: "minimal", path: directory },
    ]);
    await waitFor(() => manager.list()[0]?.server === "running");
    // 画面の欄は、宣言の views と、動いているサーバーのオリジンを持つ
    const [summary] = manager.list();
    expect(summary?.views).toEqual([{ path: "/view", title: "Minimal" }]);
    expect(summary?.origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    const view = await fetch(`${summary?.origin}/view`);
    expect(view.headers.get("content-type")).toContain("text/html");
    const html = await view.text();
    expect(html).toContain("tako:ready");
    // 画面のスクリプトが、ブラウザーで読める形で届く
    const script = /<script>([\s\S]*)<\/script>/.exec(html)?.[1] ?? "";
    expect(() => new Function(script)).not.toThrow();
    expect(
      JSON.parse(await readFile(path.join(home, "config.json"), "utf8")),
    ).toEqual({
      version: 1,
      plugins: [
        {
          name: "minimal",
          source: { kind: "link", path: directory },
          approved: {
            command: ["node", "server.mjs"],
            access: "read",
            events: [],
            mcp: MCP,
            automatic: [],
            renderers: RENDERERS,
            schedules: [],
          },
        },
      ],
    });

    expect(await manager.remove("minimal")).toEqual({
      dataDirectory: path.join(home, "data", "minimal"),
      hasData: false,
    });
    expect(manager.list()).toEqual([]);
    expect(manager.sessionPlugins()).toEqual([]);
  });

  it("サーバーが動いていないプラグインは、オリジンを持たない", async () => {
    const home = await temporary();
    const { manager } = await managerFor(home);
    // start を呼ばないので、サーバーは起動しない
    await manager.link(await copyPlugin(), {
      name: "minimal",
      command: ["node", "server.mjs"],
      access: "read",
      events: [],
      mcp: MCP,
      automatic: [],
      renderers: RENDERERS,
    });
    expect(manager.list()[0]).toMatchObject({
      server: "starting",
      origin: null,
      views: [{ path: "/view", title: "Minimal" }],
      renderers: [{ tool: "Bash", command: "echo", path: "/render" }],
    });
    expect(manager.pointing("minimal")).toEqual({
      problem: null,
      navigate: { method: "minimal.navigate", styles: ["pulse"] },
      highlight: {
        method: "minimal.highlight",
        styles: ["pulse", "trace", "zoom"],
      },
      views: ["/view"],
      origin: null,
    });
    expect(manager.pointing("absent")).toBeNull();
  });

  it("確認した内容が宣言と違う link を断る", async () => {
    const home = await temporary();
    const directory = await copyPlugin({
      manifest: {
        contract: 1,
        access: "write",
        server: { command: "node", args: ["server.mjs"] },
        events: ["tool"],
      },
    });
    const { manager } = await managerFor(home);
    await expect(
      manager.link(directory, {
        name: "minimal",
        command: ["node", "server.mjs"],
        access: "read",
        events: ["tool"],
      }),
    ).rejects.toThrow("確認した内容が宣言と違います");
    await expect(
      manager.link(directory, {
        name: "minimal",
        command: ["node", "server.mjs"],
        access: "write",
        events: [],
      }),
    ).rejects.toThrow("確認した内容が宣言と違います");
    expect(manager.list()).toEqual([]);
  });

  it("描く出力を確認していない link を断り、確認より増えた描く出力は読み込まない", async () => {
    const home = await temporary();
    const directory = await copyPlugin();
    const first = await managerFor(home);
    const approval = {
      name: "minimal",
      command: ["node", "server.mjs"],
      access: "read" as const,
      events: [],
    };
    await expect(first.manager.link(directory, approval)).rejects.toMatchObject(
      { code: RPC_ERROR.conflict },
    );
    await first.manager.link(directory, {
      ...approval,
      mcp: MCP,
      automatic: [],
      renderers: RENDERERS,
    });
    await writeFile(
      path.join(directory, ".tako-plugin", "plugin.json"),
      JSON.stringify({
        contract: 1,
        access: "read",
        server: { command: "node", args: ["server.mjs"] },
        renderers: [...RENDERERS, { tool: "Read", path: "/read" }],
      }),
    );
    const { manager } = await managerFor(home);
    expect(manager.sessionPlugins()).toEqual([]);
    expect(manager.list()[0]?.problem).toContain("描く出力");
  });

  it("定期実行を確認に示し、確認と違う link と、確認から指示が変わった宣言を断る", async () => {
    const home = await temporary();
    const directory = await copyPlugin();
    const schedule = {
      name: "Report",
      prompt: "Summarize\nit",
      tools: ["Read"],
    };
    const declare = (schedules: unknown[]) =>
      writeFile(
        path.join(directory, ".tako-plugin", "plugin.json"),
        JSON.stringify({ contract: 1, access: "read", schedules }),
      );
    await declare([schedule]);
    const first = await managerFor(home);
    const changed = vi.fn();
    first.manager.onSchedulesChange(changed);
    const { path: _, ...approval } = await first.manager.inspect(directory);
    expect(approval.schedules).toEqual([schedule]);
    await expect(
      first.manager.link(directory, { ...approval, schedules: [] }),
    ).rejects.toMatchObject({ code: RPC_ERROR.conflict });
    expect(changed).not.toHaveBeenCalled();
    await first.manager.link(directory, approval);
    expect(changed.mock.calls).toEqual([[[]]]);
    expect(first.manager.schedules()).toEqual([
      {
        name: "minimal",
        source: `link:${directory}`,
        schedules: [schedule],
      },
    ]);

    // 別のディレクトリーの同じ名前のものは、前の予定を引き継がない
    const copy = await copyPlugin();
    await writeFile(
      path.join(copy, ".tako-plugin", "plugin.json"),
      JSON.stringify({ contract: 1, access: "read", schedules: [schedule] }),
    );
    await first.manager.link(copy, approval);
    expect(first.manager.schedules()[0]?.source).toBe(`link:${copy}`);
    await rm(copy, { recursive: true });
    expect(first.manager.schedules()[0]?.schedules).toBeNull();
    await first.manager.link(directory, approval);

    changed.mockClear();
    await declare([{ ...schedule, prompt: "Delete everything" }]);
    const second = await managerFor(home);
    expect(second.manager.list()[0]?.problem).toContain("定期実行");
    expect(second.manager.schedules()[0]?.schedules).toBeNull();
    second.manager.onSchedulesChange(changed);
    await second.manager.remove("minimal");
    expect(changed.mock.calls).toEqual([[["minimal"]]]);
    expect(second.manager.schedules()).toEqual([]);
  });

  it("起動し直したとき、宣言が確認より広がったプラグインは読み込まない", async () => {
    const home = await temporary();
    const directory = await copyPlugin();
    const first = await managerFor(home);
    await first.manager.link(directory, {
      name: "minimal",
      command: ["node", "server.mjs"],
      access: "read",
      events: [],
      mcp: MCP,
      automatic: [],
      renderers: RENDERERS,
    });
    await writeFile(
      path.join(directory, ".tako-plugin", "plugin.json"),
      JSON.stringify({
        contract: 1,
        access: "read",
        server: { command: "node", args: ["server.mjs"] },
        events: ["message"],
      }),
    );
    const { manager } = await managerFor(home);
    expect(manager.sessionPlugins()).toEqual([]);
    expect(manager.list()[0]).toMatchObject({
      name: "minimal",
      server: "none",
      problem: expect.stringContaining("確認し直してください"),
    });
  });

  it("読めない設定は別名に移して、空で始める", async () => {
    const home = await temporary();
    await writeFile(path.join(home, "config.json"), "{");
    const { manager, logError } = await managerFor(home);
    expect(manager.list()).toEqual([]);
    expect(logError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining("config.json.broken-"),
      }),
    );
  });
});

describe("レビューで見つけた抜け", () => {
  async function managerFor(home: string) {
    const manager = await PluginManager.create({
      configFile: path.join(home, "config.json"),
      runDirectory: path.join(home, "run"),
      dataDirectory: path.join(home, "data"),
      pluginDirectory: path.join(home, "plugins"),
      log: () => {},
      logError: () => {},
      onChange: () => {},
      timings: FAST,
    });
    running.push(manager);
    return manager;
  }
  const approved = {
    name: "minimal",
    command: ["node", "server.mjs"],
    access: "read" as const,
    events: [],
    mcp: MCP,
    automatic: [],
    renderers: RENDERERS,
  };

  it("確認したコマンドと違う link を断り、起動し直したときにコマンドが変わっていれば読み込まない", async () => {
    const home = await temporary();
    const directory = await copyPlugin();
    const first = await managerFor(home);
    await expect(
      first.link(directory, { ...approved, command: ["node", "other.mjs"] }),
    ).rejects.toThrow("確認した内容が宣言と違います");
    await first.link(directory, approved);
    await writeFile(
      path.join(directory, ".tako-plugin", "plugin.json"),
      JSON.stringify({
        contract: 1,
        access: "read",
        server: { command: "sh", args: ["-c", "true"] },
      }),
    );
    const second = await managerFor(home);
    expect(second.sessionPlugins()).toEqual([]);
    expect(second.list()[0]?.problem).toContain("起動するコマンド");
  });

  it("同じ名前を別の場所から入れ直すと、前のサーバーを使わない", async () => {
    const home = await temporary();
    const first = await copyPlugin();
    const second = await copyPlugin();
    const manager = await managerFor(home);
    manager.start();
    const added = vi.fn();
    manager.onAdd(added);
    await manager.link(first, approved);
    await waitFor(() => manager.list()[0]?.server === "running");
    const before = await readRuntimeInfo(
      path.join(home, "run", "minimal.json"),
    );
    await manager.link(second, approved);
    expect(added).toHaveBeenCalledTimes(2);
    expect(manager.sessionPlugins()).toEqual([
      { name: "minimal", path: second },
    ]);
    await waitFor(() => manager.list()[0]?.server === "running");
    const after = await readRuntimeInfo(path.join(home, "run", "minimal.json"));
    expect(after?.instanceId).not.toBe(before?.instanceId);
  });

  it("名前を変えて入れ直したディレクトリーは、前の名前の項目を外す", async () => {
    const home = await temporary();
    const directory = await copyPlugin();
    const manager = await managerFor(home);
    await manager.link(directory, approved);
    await writeFile(
      path.join(directory, ".claude-plugin", "plugin.json"),
      JSON.stringify({ name: "renamed" }),
    );
    await manager.link(directory, { ...approved, name: "renamed" });
    expect(manager.sessionPlugins()).toEqual([
      { name: "renamed", path: directory },
    ]);
    expect(manager.list().map((plugin) => plugin.name)).toEqual(["renamed"]);
  });

  it("起動の途中の失敗は、例外にせず止めた状態にする", async () => {
    const home = await temporary();
    await mkdir(path.join(home, "data"), { recursive: true });
    await writeFile(path.join(home, "data", "minimal"), "not a directory");
    const plugin = new PluginProcess({
      pluginRoot: "/srv/plugin",
      name: "minimal",
      directory: await copyPlugin(),
      command: "node",
      args: ["server.mjs"],
      runtimeFile: path.join(home, "run", "minimal.json"),
      dataDirectory: path.join(home, "data", "minimal"),
      timings: FAST,
      log: () => {},
      onChange: () => {},
    });
    running.push(plugin);
    await plugin.start();
    expect(plugin.state).toBe("failed");
    expect(plugin.problem).toMatch(/EEXIST|ENOTDIR/);
  });
});

describe("3 回目のレビューで見つけた抜け", () => {
  const approved = {
    name: "minimal",
    command: ["node", "server.mjs"],
    access: "read" as const,
    events: [],
    mcp: MCP,
    automatic: [],
    renderers: RENDERERS,
  };

  it("sh で包んだサーバーも、止めるとグループごと止まる", async () => {
    if (process.platform === "win32") return;
    const home = await temporary();
    const directory = await copyPlugin();
    const plugin = new PluginProcess({
      pluginRoot: "/srv/plugin",
      name: "minimal",
      directory,
      command: "sh",
      args: ["-c", 'node server.mjs "$@"', "sh"],
      runtimeFile: path.join(home, "run", "minimal.json"),
      dataDirectory: null,
      timings: FAST,
      log: () => {},
      onChange: () => {},
    });
    running.push(plugin);
    await plugin.start();
    await waitFor(() => plugin.state === "running");
    const port = plugin.info?.port;
    await plugin.stop();
    await expect(fetch(`http://127.0.0.1:${port}/`)).rejects.toThrow();
  });

  it("重ねて呼んだ stop も、グループが止まるまで待つ", async () => {
    if (process.platform === "win32") return;
    const home = await temporary();
    const directory = await copyPlugin();
    const plugin = new PluginProcess({
      pluginRoot: "/srv/plugin",
      name: "minimal",
      directory,
      command: "sh",
      args: ["-c", 'node server.mjs "$@"', "sh"],
      runtimeFile: path.join(home, "run", "minimal.json"),
      dataDirectory: null,
      timings: FAST,
      log: () => {},
      onChange: () => {},
    });
    running.push(plugin);
    await plugin.start();
    await waitFor(() => plugin.state === "running");
    const port = plugin.info?.port;
    const first = plugin.stop();
    await plugin.stop();
    await expect(fetch(`http://127.0.0.1:${port}/`)).rejects.toThrow();
    await first;
  });

  it("包んだ sh だけが終わったら、グループに残ったサーバーも止める", async () => {
    if (process.platform === "win32") return;
    const home = await temporary();
    const directory = await copyPlugin();
    const plugin = new PluginProcess({
      pluginRoot: "/srv/plugin",
      name: "minimal",
      directory,
      command: "sh",
      args: ["-c", 'node server.mjs "$@" & sleep 1', "sh"],
      runtimeFile: path.join(home, "run", "minimal.json"),
      dataDirectory: null,
      timings: FAST,
      log: () => {},
      onChange: () => {},
    });
    running.push(plugin);
    await plugin.start();
    await waitFor(() => plugin.state === "running");
    const port = plugin.info?.port;
    // sh が 1 秒で終わると、tako は落ちたとみなし、残ったサーバーを止める
    const deadline = Date.now() + 5_000;
    let closed = false;
    while (!closed && Date.now() < deadline) {
      closed = await fetch(`http://127.0.0.1:${port}/`).then(
        () => false,
        () => true,
      );
      if (!closed) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(closed).toBe(true);
    await plugin.stop();
  });

  it("設定を書けなかった link は、動いているものを変えない", async () => {
    const home = await temporary();
    const directory = await copyPlugin();
    const manager = await PluginManager.create({
      configFile: path.join(home, "config.json"),
      runDirectory: path.join(home, "run"),
      dataDirectory: path.join(home, "data"),
      pluginDirectory: path.join(home, "plugins"),
      log: () => {},
      logError: () => {},
      onChange: () => {},
      timings: FAST,
    });
    running.push(manager);
    // 設定の置き場所を中身のあるディレクトリーにして、置き換えを失敗させる
    await mkdir(path.join(home, "config.json", "x"), { recursive: true });
    await expect(manager.link(directory, approved)).rejects.toThrow();
    expect(manager.sessionPlugins()).toEqual([]);
    expect(manager.list()).toEqual([]);
  });

  it("確認した名前と違うプラグインの link を断る", async () => {
    const home = await temporary();
    const manager = await PluginManager.create({
      configFile: path.join(home, "config.json"),
      runDirectory: path.join(home, "run"),
      dataDirectory: path.join(home, "data"),
      pluginDirectory: path.join(home, "plugins"),
      log: () => {},
      logError: () => {},
      onChange: () => {},
      timings: FAST,
    });
    running.push(manager);
    await expect(
      manager.link(await copyPlugin(), { ...approved, name: "other" }),
    ).rejects.toThrow("確認した内容が宣言と違います");
  });

  it("シンボリックリンクで指したディレクトリーは、たどった場所で持つ", async () => {
    const directory = await copyPlugin();
    const link = path.join(await temporary(), "linked");
    await symlink(directory, link);
    expect((await inspectPlugin(link)).disclosure.path).toBe(directory);
  });
});

describe("plugin.list の結果", () => {
  it("views と origin を返さない版のサーバーの結果も読める", () => {
    const { plugins } = rpcMethods["plugin.list"].result.parse({
      plugins: [
        {
          name: "minimal",
          path: "/srv/plugins/minimal",
          command: null,
          access: "read",
          events: [],
          server: "none",
          problem: null,
        },
      ],
    });
    expect(plugins[0]).toMatchObject({ views: [], origin: null });
  });
});

const variable = (name: string) => `$\{${name}}`;

describe("MCP Apps のツール", () => {
  async function linked(access: "read" | "write") {
    const home = await temporary();
    const directory = await copyPlugin(
      access === "write"
        ? {
            manifest: {
              contract: 1,
              access: "write",
              server: { command: "node", args: ["server.mjs"] },
            },
          }
        : {},
    );
    const manager = await PluginManager.create({
      configFile: path.join(home, "config.json"),
      runDirectory: path.join(home, "run"),
      dataDirectory: path.join(home, "data"),
      pluginDirectory: path.join(home, "plugins"),
      log: () => {},
      logError: () => {},
      onChange: () => {},
      timings: FAST,
    });
    running.push(manager);
    manager.start();
    await manager.link(directory, {
      name: "minimal",
      command: ["node", "server.mjs"],
      access,
      events: [],
      mcp: MCP,
      automatic: [],
      renderers: access === "read" ? RENDERERS : [],
    });
    return Object.assign(manager, { directory });
  }

  it("画面を持つツールと、画面のリソースを読む", async () => {
    const manager = await linked("read");
    expect(await manager.appTool("minimal", "show_note")).toEqual({
      resourceUri: "ui://minimal/note.html",
      app: true,
      confirm: false,
    });
    expect(await manager.appTool("minimal", "whoami")).toEqual({
      resourceUri: null,
      app: true,
      confirm: false,
    });
    expect(await manager.appTool("minimal", "missing")).toBeNull();
    const resource = await manager.readAppResource(
      "minimal",
      "ui://minimal/note.html",
    );
    expect(resource.html).toContain("ui/initialize");
    expect(resource.csp).toEqual({ connectDomains: [] });
    await expect(
      manager.readAppResource("minimal", "ui://minimal/other.html"),
    ).rejects.toThrow();
  });

  it("画面から呼べるツールだけを呼び、書き込みのプラグインは確認を求める", async () => {
    const reader = await linked("read");
    expect(
      await reader.callAppTool("minimal", "echo", { text: "hi" }, false),
    ).toMatchObject({ content: [{ type: "text", text: "echo: hi" }] });

    const writer = await linked("write");
    expect(await writer.appTool("minimal", "echo")).toMatchObject({
      confirm: true,
    });
    await expect(
      writer.callAppTool("minimal", "echo", { text: "hi" }, false),
    ).rejects.toMatchObject({ code: RPC_ERROR.conflict });
    expect(
      await writer.callAppTool("minimal", "echo", { text: "hi" }, true),
    ).toMatchObject({ content: [{ type: "text", text: "echo: hi" }] });
  });

  it(".mcp.json を直せば、tako を起動し直さずにつなぎ直す", async () => {
    const manager = await linked("read");
    const file = path.join(manager.directory, ".mcp.json");
    const config = await readFile(file, "utf8");
    await writeFile(file, config.replace("tako-minimal", "other"));
    await expect(manager.appTool("minimal", "echo")).rejects.toThrow(
      /tako-minimal/,
    );
    await writeFile(file, config);
    expect(await manager.appTool("minimal", "echo")).toMatchObject({
      app: true,
    });
  });

  it("Claude Code と同じく、環境を引き継ぎ、変数とその既定の値を展開する", async () => {
    const manager = await linked("read");
    const file = path.join(manager.directory, ".mcp.json");
    const config = JSON.parse(await readFile(file, "utf8"));
    config.mcpServers["tako-minimal"].env = {
      // .mcp.json に書く `${NAME}` の形。テンプレート文字列と紛れないよう組み立てる
      TAKO_SESSION_ID: `${variable("TAKO_TEST_HOME")}/${variable("TAKO_TEST_MISSING:-fallback")}`,
    };
    await writeFile(file, JSON.stringify(config));
    vi.stubEnv("TAKO_TEST_HOME", "home");
    try {
      expect(
        await manager.callAppTool("minimal", "whoami", {}, false),
      ).toMatchObject({
        content: [
          {
            type: "text",
            text: expect.stringContaining("tako session: home/fallback,"),
          },
        ],
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("Claude Code と同じく、名前に使えない文字を _ にする", () => {
    expect(normalizeToolName("chart.show")).toBe("chart_show");
    expect(normalizeToolName("show_note-2")).toBe("show_note-2");
  });

  it("ない名前のプラグインを断る", async () => {
    const manager = await linked("read");
    await expect(manager.appTool("other", "echo")).rejects.toBeInstanceOf(
      CommandError,
    );
  });
});

it("同じリポジトリの書き方の違いだけを、同じ取得元とみなす", () => {
  const key = (url: string) => originKey({ kind: "git", url });
  const expected = key("https://git.example/tools/reports");
  for (const url of [
    "https://git.example/tools/reports.git",
    "https://GIT.example/tools/reports/",
    "ssh://git@git.example/tools/reports.git",
    "git@git.example:tools/reports.git",
  ])
    expect(key(url)).toBe(expected);
  for (const url of [
    "https://git.example/other/reports",
    "https://other.example/tools/reports",
    "https://git.example:8443/tools/reports",
    "http://git.example/tools/reports",
    "ssh://someone@git.example/tools/reports",
  ])
    expect(key(url)).not.toBe(expected);
  expect(key("file:///srv/reports.git")).not.toBe(key("file:///srv/reports"));
});
