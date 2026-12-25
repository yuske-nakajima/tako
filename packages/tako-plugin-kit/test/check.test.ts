import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkPlugin, main, type PluginCheckResult } from "../src/check.js";
import {
  hasLiveMember,
  pluginEnvironment,
  windowsScript,
} from "../src/check-process.js";

const MINIMAL = fileURLToPath(
  new URL("../../tako/test/fixtures/minimal-plugin", import.meta.url),
);
const RUNTIME = new URL("../src/runtime.ts", import.meta.url).href;
const timings = { readyMs: 5_000, requestMs: 2_000, stopMs: 1_500 };

const created: string[] = [];
afterEach(async () => {
  for (const directory of created.splice(0))
    await rm(directory, { recursive: true, force: true });
});

async function plugin(files: Record<string, unknown>): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), "tako-check-test-"));
  created.push(directory);
  for (const [file, content] of Object.entries({
    ".claude-plugin/plugin.json": { name: "sample" },
    ...files,
  })) {
    const target = path.join(directory, file);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(
      target,
      typeof content === "string" ? content : JSON.stringify(content),
    );
  }
  return directory;
}

const manifest = (extra: Record<string, unknown> = {}) => ({
  contract: 1,
  access: "read",
  server: { command: "node", args: ["server.mjs"] },
  ...extra,
});

/** kit の runtime を使うサーバー。respond は、health でない要求への処理。 */
const serverWith = (respond: string, before = "") => `
import { createServer } from "node:http";
import { createPluginRuntime } from ${JSON.stringify(RUNTIME)};
const runtime = createPluginRuntime({ version: "1.0.0" });
${before}
await runtime.listen(createServer((request, response) => {
  if (runtime.handleHealth(request, response)) return;
  ${respond}
}));
`;

/** kit を使わず、起動情報だけを書くサーバー。 */
const rawServer = (options: { host: string; health: string; mode: string }) => `
import { createServer } from "node:http";
import { writeFileSync } from "node:fs";
const value = (name) => process.argv[process.argv.indexOf(name) + 1];
const file = value("--runtime-file");
const instanceId = value("--instance-id");
process.on("SIGTERM", () => {});
const server = createServer((request, response) => { ${options.health} });
server.listen(0, ${JSON.stringify(options.host)}, () => {
  writeFileSync(file, JSON.stringify({
    version: "1.0.0", instanceId, pid: process.pid, port: server.address().port, token: "t",
  }), { mode: ${options.mode} });
});
`;

const mcpServer = (
  tools: unknown,
  before = "",
  { capabilities = "{ tools: {} }", page = "{}" } = {},
) => `
import { createInterface } from "node:readline";
${before}
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) continue;
  const result0 = ${JSON.stringify(tools)}[0];
  const result = {
    initialize: { protocolVersion: params?.protocolVersion, capabilities: ${capabilities}, serverInfo: { name: "s", version: "1" } },
    "tools/list": { tools: ${JSON.stringify(tools)}, ...${page} },
    "resources/read": { contents: [{ uri: params?.uri, mimeType: "text/html", text: "<p>\u2028" }] },
  }[method];
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\\n");
}
`;

function statuses({ checks }: PluginCheckResult): Record<string, string> {
  return Object.fromEntries(checks.map(({ name, status }) => [name, status]));
}

function detailsOf({ checks }: PluginCheckResult, name: string): string {
  return checks.find((check) => check.name === name)?.details.join("\n") ?? "";
}

describe("checkPlugin", () => {
  it("例のプラグインが、宣言していないイベントのほかのすべてに通る", async () => {
    const result = await checkPlugin(MINIMAL);
    expect(result.checks.filter(({ status }) => status === "fail")).toEqual([]);
    expect(result.ok).toBe(true);
    expect(statuses(result)).toMatchObject({
      "Claude Code の宣言": "pass",
      "tako の宣言": "pass",
      サーバーの起動: "pass",
      要求の検証: "pass",
      画面: "pass",
      イベント: "skip",
      MCP: "pass",
    });
  });

  it("宣言した種類のイベントを、データの場所を渡したサーバーに送る", async () => {
    const directory = await plugin({
      ".tako-plugin/plugin.json": manifest({
        data: true,
        events: ["session", "message"],
      }),
      "server.mjs": serverWith(
        `if (!runtime.handleEvents(request, response, (event) => {
          appendFileSync(new URL("received", import.meta.url), event.kind + " " + event.seq + "\\n");
        })) response.writeHead(404).end();`,
        `const { appendFileSync, writeFileSync } = await import("node:fs");
        writeFileSync(process.env.TAKO_PLUGIN_DATA + "/file", "");`,
      ),
    });
    const result = await checkPlugin(directory, { timings });
    expect(statuses(result)).toMatchObject({
      サーバーの起動: "pass",
      イベント: "pass",
      MCP: "skip",
    });
    const { readFile } = await import("node:fs/promises");
    expect(await readFile(path.join(directory, "received"), "utf8")).toBe(
      "session 1\nmessage 2\n",
    );
  });

  it("宣言の誤りを示し、サーバーを起動しない", async () => {
    const directory = await plugin({
      ".claude-plugin/plugin.json": { name: "Bad Name" },
      ".tako-plugin/plugin.json": manifest({ access: "all" }),
      "server.mjs": "",
    });
    const result = await checkPlugin(directory, { timings });
    expect(result.ok).toBe(false);
    expect(statuses(result)).toEqual({
      "Claude Code の宣言": "fail",
      "tako の宣言": "fail",
      サーバーの起動: "skip",
      MCP: "skip",
    });
    expect(detailsOf(result, "tako の宣言")).toContain("access");
  });

  it("起動の途中で落ちたサーバーの、標準エラーを示す", async () => {
    const directory = await plugin({
      ".tako-plugin/plugin.json": manifest(),
      "server.mjs": `console.error("cannot open the store"); process.exit(3);`,
    });
    const result = await checkPlugin(directory, { timings });
    expect(statuses(result)).toMatchObject({
      サーバーの起動: "fail",
      要求の検証: "skip",
    });
    expect(detailsOf(result, "サーバーの起動")).toContain("終了コード 3");
    expect(detailsOf(result, "サーバーの起動")).toContain(
      "cannot open the store",
    );
  });

  it.skipIf(process.platform === "win32")(
    "トークンを確かめず、SIGTERM で終わらず、起動情報を隠さないサーバーを見つける",
    async () => {
      const directory = await plugin({
        ".tako-plugin/plugin.json": manifest(),
        "server.mjs": rawServer({
          host: "0.0.0.0",
          health: "response.end(JSON.stringify({ instanceId }));",
          mode: "0o644",
        }),
      });
      const result = await checkPlugin(directory, { timings });
      expect(detailsOf(result, "サーバーの起動")).toContain("600");
      expect(detailsOf(result, "要求の検証")).toContain("トークンのない");
      expect(detailsOf(result, "要求の検証")).toContain("トークンの違う");
      expect(detailsOf(result, "サーバーの停止")).toContain("SIGTERM");
    },
  );

  it("開けない画面と、iframe に入れられない画面を見つける", async () => {
    const directory = await plugin({
      ".tako-plugin/plugin.json": manifest({
        views: [
          { path: "/ok", title: "OK" },
          { path: "/moved", title: "Moved" },
          { path: "/missing", title: "Missing" },
          { path: "/denied", title: "Denied" },
          { path: "/policy", title: "Policy" },
          { path: "/one-host", title: "One host" },
          { path: "/fallback", title: "Fallback" },
          { path: "/cookie", title: "Cookie" },
        ],
      }),
      "server.mjs": serverWith(`
        const headers = {
          "/ok": { "content-security-policy": "default-src 'self'; frame-ancestors 127.0.0.1:* http://localhost:*", "x-frame-options": "DENY" },
          "/denied": { "x-frame-options": "DENY" },
          "/policy": { "content-security-policy": "frame-ancestors 'none'" },
          "/one-host": { "content-security-policy": "frame-ancestors http://127.0.0.1:*" },
          "/fallback": request.headers.accept?.includes("text/html") ? {} : undefined,
          "/cookie": {},
        }[request.url];
        if (request.url === "/moved") response.writeHead(302, { location: "/ok" }).end();
        else if (request.url === "/cookie" && request.headers.cookie !== "sid=1")
          response.writeHead(302, { location: "/cookie", "set-cookie": "sid=1; Path=/" }).end();
        else response.writeHead(headers ? 200 : 404, { "content-type": "text/html", ...headers }).end("<p>");
      `),
    });
    const details = detailsOf(
      await checkPlugin(directory, { timings }),
      "画面",
    ).split("\n");
    expect(details).toHaveLength(4);
    expect(details[0]).toContain("/missing: 404");
    expect(details[1]).toContain("/denied: X-Frame-Options");
    expect(details[2]).toContain("/policy: CSP");
    expect(details[3]).toContain("/one-host: CSP");
  });

  it("MCP のサーバーの名前と、読めない画面と、標準出力に混ざった行を示す", async () => {
    const base = {
      ".tako-plugin/plugin.json": { contract: 1, access: "read" },
    };
    // biome-ignore lint/suspicious/noTemplateCurlyInString: .mcp.json に書く変数の形
    const args = ["${CLAUDE_PLUGIN_ROOT}/mcp.mjs"];
    const misnamed = await plugin({
      ...base,
      ".mcp.json": { mcpServers: { sample: { command: "node", args } } },
    });
    expect(
      detailsOf(await checkPlugin(misnamed, { timings }), "MCP"),
    ).toContain("tako-sample");

    const broken = await plugin({
      ...base,
      ".mcp.json": { mcpServers: { "tako-sample": { command: "node", args } } },
      "mcp.mjs": mcpServer(
        [
          { name: "a", _meta: { ui: { resourceUri: "https://a.example" } } },
          { name: "b", _meta: { ui: { resourceUri: "ui://b" } } },
          { name: "c" },
        ],
        `console.log("started");`,
      ),
    });
    const details = detailsOf(await checkPlugin(broken, { timings }), "MCP");
    expect(details).toContain("a の resourceUri");
    expect(details).toContain("b の画面 ui://b を読めません");
    expect(details).toContain("c の inputSchema");
    expect(details).toContain("標準出力");

    const tool = { name: "a", inputSchema: { type: "object" } };
    for (const [options, reason] of [
      [{ capabilities: "{}" }, "capabilities"],
      [{ page: '{ nextCursor: "1" }' }, "nextCursor"],
      [{ page: "{ nextCursor: null }" }, "nextCursor を、文字列"],
      // tako は、最初の一覧の要求に params を付けない
      [
        { page: "(method === 'tools/list' ? params.cursor : {})" },
        "終了コード",
      ],
      [
        { page: "{ tools: [{ ...result0, description: null }] }" },
        "a の description",
      ],
    ] as const) {
      const directory = await plugin({
        ...base,
        ".mcp.json": {
          mcpServers: { "tako-sample": { command: "node", args } },
        },
        "mcp.mjs": mcpServer([tool], "", options),
      });
      expect(
        detailsOf(await checkPlugin(directory, { timings }), "MCP"),
      ).toContain(reason);
    }
  });

  it("tako が使わない形の MCP の宣言を見つける", async () => {
    const base = {
      ".tako-plugin/plugin.json": { contract: 1, access: "read" },
    };
    const inline = await plugin({
      ...base,
      ".claude-plugin/plugin.json": {
        name: "sample",
        mcpServers: { "tako-sample": { command: "node", args: ["mcp.mjs"] } },
      },
    });
    expect(detailsOf(await checkPlugin(inline, { timings }), "MCP")).toContain(
      "plugin.json ではなく",
    );
    for (const extra of [{ args: ["mcp.mjs", 100] }, { env: { DEBUG: 1 } }]) {
      const directory = await plugin({
        ...base,
        ".mcp.json": {
          mcpServers: { "tako-sample": { command: "node", ...extra } },
        },
      });
      expect(
        detailsOf(await checkPlugin(directory, { timings }), "MCP"),
      ).toContain("文字列");
    }
  });

  it("画面の中身に U+2028 があっても、1 つの答えとして読む", async () => {
    const directory = await plugin({
      ".tako-plugin/plugin.json": { contract: 1, access: "read" },
      ".mcp.json": {
        mcpServers: {
          "tako-sample": {
            command: "node",
            // biome-ignore lint/suspicious/noTemplateCurlyInString: .mcp.json に書く変数の形
            args: ["${CLAUDE_PLUGIN_ROOT}/mcp.mjs"],
          },
        },
      },
      "mcp.mjs": mcpServer([
        {
          name: "a",
          inputSchema: { type: "object" },
          _meta: { ui: { resourceUri: "ui://a" } },
        },
      ]).replace('"text/html"', '"text/html;profile=mcp-app"'),
    });
    expect(detailsOf(await checkPlugin(directory, { timings }), "MCP")).toBe(
      "",
    );
  });

  it("tako のクライアントが読めない大きさの画面を見つける", async () => {
    const directory = await plugin({
      ".tako-plugin/plugin.json": { contract: 1, access: "read" },
      ".mcp.json": {
        mcpServers: {
          "tako-sample": {
            command: "node",
            // biome-ignore lint/suspicious/noTemplateCurlyInString: .mcp.json に書く変数の形
            args: ["${CLAUDE_PLUGIN_ROOT}/mcp.mjs"],
          },
        },
      },
      "mcp.mjs": mcpServer([
        {
          name: "a",
          inputSchema: { type: "object" },
          _meta: { ui: { resourceUri: "ui://a" } },
        },
      ]).replace('"<p>\u2028"', '"x".repeat(11 * 1024 * 1024)'),
    });
    expect(
      detailsOf(await checkPlugin(directory, { timings }), "MCP"),
    ).toContain("10 MiB");
  });

  it.skipIf(process.platform === "win32")(
    "自分のパッケージの npx が動かす、PATH のコマンドと --call を外で動かす",
    async () => {
      const own = {
        name: "@sample/tako-sample",
        bin: { "sample-mcp": "mcp.mjs" },
      };
      const tool = { name: "a", inputSchema: { type: "object" } };
      const directory = await plugin({
        "package.json": own,
        ".tako-plugin/plugin.json": manifest({
          server: {
            command: "npx",
            args: [
              "-y",
              "-p",
              "@sample/tako-sample@1.0.0",
              "node",
              "./server.mjs",
            ],
          },
        }),
        "server.mjs": serverWith(
          "response.writeHead(404).end();",
          `const { existsSync } = await import("node:fs");
          if (existsSync("package.json")) throw new Error("inside");`,
        ),
        ".mcp.json": {
          mcpServers: {
            "tako-sample": {
              command: "npx",
              args: [
                "-y",
                "-p",
                "@sample/tako-sample@1.0.0",
                "-c",
                "dep-cli && sample-mcp --stdio",
              ],
            },
          },
        },
        "node_modules/.bin/dep-cli": "#!/bin/sh\nexit 0\n",
        "mcp.mjs": `#!/usr/bin/env node${mcpServer(
          [tool],
          `const { existsSync } = await import("node:fs");
          if (process.argv[2] !== "--stdio" || existsSync("package.json")) throw new Error("unexpected");`,
        )}`,
      });
      await chmod(path.join(directory, "node_modules/.bin/dep-cli"), 0o755);
      const result = await checkPlugin(directory, { timings });
      expect(result.checks.filter(({ status }) => status === "fail")).toEqual(
        [],
      );
    },
  );

  it.skipIf(process.platform === "win32")(
    "停止の合図が続けて届いても、片付けを終えてから終わる",
    async () => {
      const directory = await plugin({
        ".tako-plugin/plugin.json": manifest({
          server: { command: "node", args: ["wrap.mjs"] },
        }),
        // npx と同じく、受けた合図を子にも送る
        "wrap.mjs": `
import { spawn } from "node:child_process";
const child = spawn("node", ["server.mjs", ...process.argv.slice(2)], { stdio: "inherit" });
process.on("SIGTERM", () => { for (let i = 0; i < 20; i += 1) setTimeout(() => child.kill("SIGTERM"), i); });
child.on("exit", () => process.exit(0));`,
        "server.mjs": serverWith("response.writeHead(404).end();"),
      });
      expect(
        detailsOf(await checkPlugin(directory, { timings }), "サーバーの停止"),
      ).toBe("");
    },
  );

  it.skipIf(process.platform === "win32")(
    "一時的なディレクトリーを消せなくても、結果を返す",
    async () => {
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      const directory = await plugin({
        ".tako-plugin/plugin.json": manifest({ data: true }),
        "server.mjs": serverWith(
          "response.writeHead(404).end();",
          `const fs = await import("node:fs");
          const kept = process.env.TAKO_PLUGIN_DATA + "/kept";
          fs.mkdirSync(kept);
          fs.writeFileSync(kept + "/file", "");
          fs.chmodSync(kept, 0o555);
          fs.writeFileSync(new URL("where", import.meta.url), process.env.TAKO_PLUGIN_DATA);`,
        ),
      });
      try {
        const result = await checkPlugin(directory, { timings });
        expect(result.ok).toBe(true);
      } finally {
        const { readFile } = await import("node:fs/promises");
        const data = await readFile(path.join(directory, "where"), "utf8");
        created.push(path.dirname(data));
        // root で動かすと、権限がなくても消せている
        await chmod(path.join(data, "kept"), 0o755).catch(() => {});
        error.mockRestore();
      }
    },
  );

  it("tako が追加を断る宣言と、サーバーのない描画の宣言を見つける", async () => {
    const result = await checkPlugin(
      await plugin({
        ".tako-plugin/plugin.json": {
          contract: 1,
          access: "read",
          views: [],
          renderers: [{ tool: "Bash", path: "/render" }],
        },
        "hooks/hooks.json": { hooks: { Stop: [{ matcher: "" }] } },
      }),
      { timings },
    );
    expect(detailsOf(result, "Claude Code の宣言")).toContain("hooks");
    expect(detailsOf(result, "tako の宣言")).toContain("server");
  });

  it("トークンの値を確かめないイベントの受け口を見つける", async () => {
    const directory = await plugin({
      ".tako-plugin/plugin.json": manifest({ events: ["turn"] }),
      "server.mjs": serverWith(
        "request.resume(); response.writeHead(request.headers.authorization ? 204 : 401).end();",
      ),
    });
    const details = detailsOf(
      await checkPlugin(directory, { timings }),
      "イベント",
    );
    expect(details).toBe(
      "トークンの違うイベントに 204 を返します。401 で断ってください",
    );
  });

  it("自分のパッケージを npx で動かす宣言では、手元の bin を外で動かす", async () => {
    const files = {
      ".tako-plugin/plugin.json": manifest({
        server: {
          command: "npx",
          args: ["-y", "@sample/tako-sample@9.9.9", "serve", "./config.json"],
        },
      }),
      "package.json": {
        name: "@sample/tako-sample",
        // どの名前も同じファイルを指すとき、npx は最初のものを動かす
        bin: { serve: "server.mjs", "serve-notes": "server.mjs" },
      },
      "config.json": {},
    };
    const missing = await plugin(files);
    expect(
      detailsOf(await checkPlugin(missing, { timings }), "サーバーの起動"),
    ).toContain("ビルド");

    const directory = await plugin({
      ...files,
      "server.mjs": `#!/usr/bin/env -S node --no-warnings
${serverWith(
  "response.writeHead(404).end();",
  `const { existsSync } = await import("node:fs");
        const [, , command, config] = process.argv;
        if (command !== "serve" || !config.startsWith("/") && !/^[A-Z]:/.test(config) || !existsSync(config) || existsSync("config.json"))
          throw new Error("unexpected place");
        if (!process.execArgv.includes("--no-warnings")) throw new Error("no argument");`,
)}`,
    });
    const result = await checkPlugin(directory, { timings });
    expect(detailsOf(result, "サーバーの起動")).toBe("");
    expect(result.ok).toBe(true);
  });
});

it("プラグインの node_modules/.bin を PATH から外す", () => {
  const before = process.env.PATH;
  const root = path.resolve("/srv/work/plugin");
  const kept = path.resolve("/opt/tools/bin");
  const other = path.resolve("/opt/node_modules/.bin");
  process.env.PATH = [
    path.join(root, "node_modules", ".bin"),
    path.join(path.dirname(root), "node_modules", ".bin"),
    kept,
    other,
  ].join(path.delimiter);
  try {
    expect(pluginEnvironment(root, {}).PATH).toBe(
      [kept, other].join(path.delimiter),
    );
  } finally {
    process.env.PATH = before;
  }
});

it("npx が足した変数だけを外す", () => {
  vi.stubEnv("npm_config_package", "@yuske-nakajima/tako-plugin-kit");
  vi.stubEnv("npm_config_registry", "https://registry.example");
  try {
    const env = pluginEnvironment(path.resolve("/srv/plugin"));
    expect(env.npm_config_package).toBeUndefined();
    expect(env.npm_config_registry).toBe("https://registry.example");
  } finally {
    vi.unstubAllEnvs();
  }
});

it("グループに残ったゾンビを、動いているプロセスに数えない", () => {
  const zombie = "12 (node (a) b) Z 1 10 10 0";
  expect(hasLiveMember([zombie, "13 (sh) S 1 11 11 0"], 10)).toBe(false);
  expect(hasLiveMember([zombie, "14 (node) S 1 10 10 0"], 10)).toBe(true);
});

it("Windows の .cmd を、引数を引用して cmd.exe で動かす", async () => {
  const directory = await plugin({ "npx.cmd": "", "tool.exe": "" });
  const env = { Path: directory, ComSpec: "cmd.exe" };
  const cwd = tmpdir();
  const script = windowsScript("npx", ["-y", "a b&c"], cwd, env);
  expect(script?.args.slice(0, 3)).toEqual(["/d", "/s", "/c"]);
  expect(script?.args[3]).toContain('npx.cmd ^"-y^" ^"a^ b^&c^""');
  expect(windowsScript("tool", [], cwd, env)).toBeNull();
  expect(windowsScript("missing", [], cwd, env)).toBeNull();
});

describe("tako-plugin-check", () => {
  it("結果を示し、終了コードで成否を返す", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const good = await plugin({
        ".tako-plugin/plugin.json": { contract: 1, access: "read" },
      });
      expect(await main([good])).toBe(0);
      expect(log.mock.calls.flat()).toContain("✓ tako の宣言");
      expect(await main([await plugin({})])).toBe(1);
      expect(log.mock.calls.flat()).toContain("✗ tako の宣言");
      expect(await main(["--help"])).toBe(0);
      expect(await main(["--unknown"])).toBe(2);
      expect(await main(["a", "b"])).toBe(2);
    } finally {
      log.mockRestore();
      error.mockRestore();
    }
  });
});
