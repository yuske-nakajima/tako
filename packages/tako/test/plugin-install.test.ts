import { execFileSync } from "node:child_process";
import {
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  symlink,
  writeFile,
} from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  installCommands,
  latestVersionTag,
  parseGitSource,
  placeCommand,
} from "../src/server/plugin-source.js";
import { PluginManager } from "../src/server/plugins.js";
import { RPC_ERROR } from "../src/shared/rpc-contract.js";

const FIXTURE = fileURLToPath(
  new URL("fixtures/minimal-plugin", import.meta.url),
);
const KIT_RUNTIME = fileURLToPath(
  new URL("../../tako-plugin-kit/src/runtime.ts", import.meta.url),
);
const MANIFEST = {
  contract: 1,
  access: "read",
  data: true,
  server: { command: "node", args: ["server.mjs"] },
};

// git と npm を実際に動かす
vi.setConfig({ testTimeout: 30_000 });

let home: string;
let repository: string;
const cleanups: Array<() => Promise<unknown>> = [];

function git(...args: string[]): string {
  return execFileSync("git", args, { cwd: repository, encoding: "utf8" });
}

async function write(file: string, content: unknown) {
  await writeFile(
    path.join(repository, file),
    typeof content === "string" ? content : JSON.stringify(content),
  );
}

/** いまの中身をコミットし、タグを付ける。HTTP でも clone できるようにする。 */
function release(tag: string | null): string {
  git("add", "--all");
  git("commit", "--quiet", "--allow-empty", "--message", tag ?? "work");
  if (tag) git("tag", tag);
  git("update-server-info");
  return git("rev-parse", "HEAD").trim();
}

beforeEach(async () => {
  home = await realpath(await mkdtemp(path.join(tmpdir(), "tako-install-")));
  repository = path.join(home, "repository");
  const config = path.join(home, "gitconfig");
  await writeFile(
    config,
    "[user]\n\tname = Example\n\temail = author@plugins.example\n[init]\n\tdefaultBranch = main\n",
  );
  // 手元の git の設定と認証を、テストに混ぜない
  vi.stubEnv("GIT_CONFIG_GLOBAL", config);
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
  await cp(FIXTURE, repository, { recursive: true });
  const server = await readFile(path.join(FIXTURE, "server.mjs"), "utf8");
  await write(
    "server.mjs",
    server.replace("../../../../tako-plugin-kit/src/runtime.ts", KIT_RUNTIME),
  );
  await write(".tako-plugin/plugin.json", MANIFEST);
  git("init", "--quiet");
});

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  vi.unstubAllEnvs();
});

async function managerFor(marketplaceUrl?: string) {
  const logError = vi.fn();
  const manager = await PluginManager.create({
    configFile: path.join(home, "config.json"),
    runDirectory: path.join(home, "run"),
    dataDirectory: path.join(home, "data"),
    pluginDirectory: path.join(home, "plugins"),
    marketplaceUrl,
    log: () => {},
    logError,
    onChange: () => {},
    timings: {
      readyTimeoutMs: 5_000,
      stableMs: 60_000,
      retryDelaysMs: [10],
      killAfterMs: 1_000,
      watchMs: 50,
    },
  });
  cleanups.push(() => manager.stop());
  manager.start();
  return Object.assign(manager, { logError });
}

async function serve(
  handler: Parameters<typeof createServer>[1],
): Promise<string> {
  const server: Server = createServer(handler);
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  cleanups.push(
    () => new Promise((resolve) => server.close(() => resolve(undefined))),
  );
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** リポジトリを HTTP で配る。password があれば、Basic 認証を求める。 */
async function serveRepository(password: string | null): Promise<string> {
  const expected = `Basic ${Buffer.from(`reader:${password}`).toString("base64")}`;
  const origin = await serve(async (request, response) => {
    if (password !== null && request.headers.authorization !== expected) {
      response.writeHead(401, { "www-authenticate": 'Basic realm="git"' });
      response.end();
      return;
    }
    const { pathname } = new URL(request.url ?? "/", "http://127.0.0.1");
    const file = path.join(
      repository,
      ".git",
      pathname.replace("/minimal.git/", ""),
    );
    await readFile(file).then(
      (content) => response.end(content),
      () => {
        response.statusCode = 404;
        response.end();
      },
    );
  });
  return `${origin}/minimal.git`;
}

async function waitFor(check: () => boolean, timeoutMs = 8_000) {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("待ちきれませんでした");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

const fileUrl = () => `file://${repository}`;

async function installed() {
  const manager = await managerFor();
  const staged = await manager.fetch(fileUrl());
  await manager.install(staged.stageId, true);
  await waitFor(() => manager.list()[0]?.server === "running");
  return manager;
}

const versions = () => readdir(path.join(home, "plugins", "minimal"));
const summary = (manager: PluginManager) => {
  const [plugin] = manager.list();
  if (!plugin) throw new Error("プラグインがありません");
  return plugin;
};

describe("取得元", () => {
  it.each([
    ["https://git.example/a/b.git", null],
    ["https://git.example/a/b.git#v1.0.0", "v1.0.0"],
    ["ssh://git@git.example/a/b.git#feature/x", "feature/x"],
    ["git@git.example:a/b.git", null],
    ["file:///srv/b", null],
    ["http://127.0.0.1:3000/b.git", null],
  ])("%s を読む", (text, ref) => {
    expect(parseGitSource(text)).toEqual({
      url: text.split("#")[0],
      ref,
      marketplace: false,
    });
  });

  it.each([
    "../plugin",
    "/srv/plugin",
    "C:\\plugin",
    "--upload-pack=x",
    "ext::sh -c x",
    "http://git.example/a.git",
    "https://git.example/a.git#--help",
    "https://git.example/a.git#",
    "https://git.example/a\u202e.git",
  ])("%s を断る", (text) => {
    expect(() => parseGitSource(text)).toThrow();
  });

  it("URL の認証情報を断り、文言に出さない", () => {
    const word = ["pass", "phrase"].join("-");
    const url = new URL("https://git.example/a.git");
    url.username = "reader";
    url.password = word;
    expect(() => parseGitSource(url.href)).toThrow("認証情報");
    try {
      parseGitSource(url.href);
    } catch (error) {
      expect(String(error)).not.toContain(word);
    }
  });

  it("新しい版のタグを、数の大きさで選ぶ", () => {
    expect(
      latestVersionTag(["v1.9.0", "v1.10.0", "2.0.0-beta.1", "latest"]),
    ).toBe("v1.10.0");
    expect(latestVersionTag(["latest"])).toBeNull();
  });

  it("npm の公開版は取得だけし、手元のファイルを使うものはロックファイルに合わせて入れる", async () => {
    await write("package.json", {
      name: "@example/minimal",
      scripts: { build: "true" },
    });
    const node = { command: "node", args: ["server.mjs"] };
    const npx = (...args: string[]) => ({ command: "npx", args });
    const install = (
      commands: Parameters<typeof installCommands>[1],
      usesFiles = false,
    ) => installCommands(repository, commands, usesFiles);
    const build = [
      ["npm", "install"],
      ["npm", "run", "build"],
    ];
    const download = (spec: string) => [
      "npx",
      "-y",
      `--package=${spec}`,
      "-c",
      "exit",
    ];
    expect(await install([])).toEqual([]);
    expect(await install([], true)).toEqual(build);
    expect(
      await install([
        npx("-y", "@example/minimal@1.0.0"),
        npx("-y", "@example/minimal@1.0.0", "mcp"),
      ]),
    ).toEqual([download("@example/minimal@1.0.0")]);
    expect(await install([npx("-y", "-p", "other@2", "other-mcp")])).toEqual([
      download("other@2"),
    ]);
    // 最初の位置引数からあとは、動かすものへの引数
    expect(
      await install([npx("-y", "@example/minimal@^1.0.0", "-p", "3000")]),
    ).toEqual([download("@example/minimal@^1.0.0")]);
    // 手元のファイルか、手元に入れるパッケージを動かす npx
    expect(await install([npx("tsx@4", "server.mjs")])).toEqual(build);
    expect(await install([npx("tsx", "src/server.ts")])).toEqual(build);
    expect(await install([node, npx("other@2")])).toEqual([
      download("other@2"),
      ...build,
    ]);
    await write("package-lock.json", {});
    expect((await install([node]))[0]).toEqual(["npm", "ci"]);
    await write("pnpm-lock.yaml", "");
    expect((await install([node]))[0]).toEqual([
      "pnpm",
      "install",
      "--frozen-lockfile",
    ]);
  });
});

it("自身のパッケージの npx だけを外で動かし、ファイルの引数を絶対パスにする", async () => {
  await write("package.json", { name: "minimal" });
  const place = (...args: string[]) =>
    placeCommand("npx", args, repository, "/srv/run");
  expect(place("minimal@1.0.0", "./server.mjs", "./absent")).toEqual({
    cwd: "/srv/run",
    args: ["minimal@1.0.0", path.join(repository, "server.mjs"), "./absent"],
  });
  expect(place("other@1.0.0", "./server.mjs")).toEqual({
    cwd: repository,
    args: ["other@1.0.0", "./server.mjs"],
  });
});

describe("追加", () => {
  it("公開のリポジトリの新しい版を取得し、確認のあとでビルドして動かす", async () => {
    await write("package.json", {
      name: "minimal",
      version: "1.0.0",
      scripts: {
        build: "node -e \"require('node:fs').writeFileSync('built','ok')\"",
      },
    });
    const commit = release("v1.0.0");
    await write("later.txt", "まだ版にしていない変更");
    release(null);
    const url = await serveRepository(null);
    const manager = await managerFor();
    const staged = await manager.fetch(url);
    expect(staged).toMatchObject({
      source: { kind: "git", url, ref: null, version: "v1.0.0", commit },
      install: [
        ["npm", "install"],
        ["npm", "run", "build"],
      ],
      replaces: null,
      confirm: true,
    });
    await expect(manager.install(staged.stageId, false)).rejects.toMatchObject({
      code: RPC_ERROR.conflict,
    });
    expect(manager.list()).toEqual([]);

    expect(await manager.install(staged.stageId, true)).toBe("minimal");
    await waitFor(() => summary(manager).server === "running");
    const plugin = summary(manager);
    expect(plugin.source).toEqual(staged.source);
    expect(path.dirname(plugin.path)).toBe(
      path.join(home, "plugins", "minimal"),
    );
    expect(await readFile(path.join(plugin.path, "built"), "utf8")).toBe("ok");
    expect(await readdir(plugin.path)).not.toContain("later.txt");
    // 設定から読み直しても、同じ版を使う
    await manager.stop();
    const again = await managerFor();
    expect(again.sessionPlugins()).toEqual([
      { name: "minimal", path: plugin.path },
    ]);
  });

  it("非公開のリポジトリは、利用者の git の認証で取得する", async () => {
    release("v1.0.0");
    const password = ["read", "only"].join("-");
    const url = await serveRepository(password);
    const manager = await managerFor();
    await expect(manager.fetch(url)).rejects.toThrow("取得に失敗しました");
    expect(await readdir(path.join(home, "plugins", ".staging"))).toEqual([]);

    const store = path.join(home, "git-store");
    const entry = new URL(url);
    entry.username = "reader";
    entry.password = password;
    await writeFile(
      store,
      `${entry.origin.replace("//", `//reader:${password}@`)}\n`,
    );
    git("config", "--global", "credential.helper", `store --file=${store}`);
    const staged = await manager.fetch(url);
    await manager.install(staged.stageId, true);
    await waitFor(() => summary(manager).server === "running");
    expect(
      await readFile(path.join(home, "config.json"), "utf8"),
    ).not.toContain(password);
  });

  it("タグ、ブランチ、コミットを選べる。ないものは断る", async () => {
    const first = release("v1.0.0");
    await write("next.txt", "2");
    release("v2.0.0");
    git("checkout", "--quiet", "-b", "feature/next");
    const branch = release(null);
    const manager = await managerFor();
    const commitOf = async (ref: string) =>
      (await manager.fetch(`${fileUrl()}#${ref}`)).source.commit;
    expect(await commitOf("v1.0.0")).toBe(first);
    expect(await commitOf("feature/next")).toBe(branch);
    expect(await commitOf(first.slice(0, 10))).toBe(first);
    await expect(manager.fetch(`${fileUrl()}#v9.0.0`)).rejects.toThrow(
      "v9.0.0 がありません",
    );
  });

  it("コミットで決めた版は、同じ名前のブランチより優先する", async () => {
    const first = release("v1.0.0");
    await write("next.txt", "2");
    const second = release(null);
    git("update-ref", `refs/heads/${first}`, second);
    const manager = await managerFor();
    const staged = await manager.fetch(`${fileUrl()}#${first}`);
    expect(staged.source.commit).toBe(first);
  });

  it("remote の名前を変える設定があっても、ブランチを選べる", async () => {
    git("config", "--global", "clone.defaultRemoteName", "upstream");
    const commit = release("v1.0.0");
    const manager = await managerFor();
    const staged = await manager.fetch(`${fileUrl()}#main`);
    expect(staged.source.commit).toBe(commit);
  });

  it("ビルドが裏に残したプロセスを待たずに終える", async () => {
    await write(
      "leave.mjs",
      [
        'import { spawn } from "node:child_process";',
        'spawn("sleep", ["60"], { stdio: "inherit" }).unref();',
        "process.exit(0);",
      ].join("\n"),
    );
    await write("package.json", {
      name: "minimal",
      version: "1.0.0",
      scripts: { build: "node leave.mjs" },
    });
    release("v1.0.0");
    const manager = await managerFor();
    const staged = await manager.fetch(fileUrl());
    const started = Date.now();
    expect(await manager.install(staged.stageId, true)).toBe("minimal");
    expect(Date.now() - started).toBeLessThan(20_000);
  });

  it("npx は、clone した場所の外で、先に取得してから動かす", async () => {
    const bin = path.join(home, "bin");
    const record = path.join(home, "npx-directory");
    await mkdir(bin);
    await writeFile(
      path.join(bin, "npx"),
      `#!/bin/sh\nprintf '%s %s\\n' "$PWD" "$*" >> "${record}"\n[ "$3" = "-c" ]\n`,
      { mode: 0o755 },
    );
    vi.stubEnv("PATH", `${bin}${path.delimiter}${process.env.PATH}`);
    await write(".tako-plugin/plugin.json", {
      ...MANIFEST,
      server: { command: "npx", args: ["-y", "minimal@1.0.0"] },
    });
    await write("package.json", { name: "minimal", version: "1.0.0" });
    await write(".mcp.json", { mcpServers: {} });
    release("v1.0.0");
    const manager = await managerFor();
    const staged = await manager.fetch(fileUrl());
    expect(staged.install).toHaveLength(1);
    await manager.install(staged.stageId, true);
    await waitFor(() => summary(manager).server === "failed");
    const calls = (await readFile(record, "utf8")).trim().split("\n");
    expect(calls[0]).toBe(
      `${path.join(home, "plugins", "minimal")} -y --package=minimal@1.0.0 -c exit`,
    );
    expect(calls[1]).toContain(
      `${path.join(home, "run")} -y minimal@1.0.0 --port`,
    );
  });

  it("一覧から名前で選ぶ。一覧にない名前と、名前の違うプラグインは断る", async () => {
    release("v1.0.0");
    const source = { source: "url", url: fileUrl(), ref: "v1.0.0" };
    const origin = await serve((_request, response) =>
      response.end(
        JSON.stringify({
          name: "tako",
          plugins: [
            { name: "minimal", source },
            { name: "other", source },
            { name: "relative", source: "./plugins/relative" },
          ],
        }),
      ),
    );
    const manager = await managerFor(origin);
    const staged = await manager.fetch("minimal");
    expect(staged.source).toMatchObject({ url: fileUrl(), ref: "v1.0.0" });
    await expect(manager.fetch("absent")).rejects.toMatchObject({
      code: RPC_ERROR.notFound,
    });
    await expect(manager.fetch("other")).rejects.toThrow("名前が minimal");
    await expect(manager.fetch("relative")).rejects.toThrow("対応していません");
  });

  it("確認に示していないプラグインを置き換えない", async () => {
    release("v1.0.0");
    const manager = await managerFor();
    const staged = await manager.fetch(fileUrl());
    expect(staged.replaces).toBeNull();
    await manager.link(repository, staged.disclosure);
    await expect(manager.install(staged.stageId, true)).rejects.toThrow(
      "取得のあとで",
    );
    expect(summary(manager).source).toEqual({ kind: "link" });
  });

  it("捨てた取得は入れられず、宣言のないリポジトリは残さない", async () => {
    release("v1.0.0");
    const manager = await managerFor();
    const staged = await manager.fetch(fileUrl());
    await manager.discard(staged.stageId);
    await expect(manager.install(staged.stageId, true)).rejects.toMatchObject({
      code: RPC_ERROR.notFound,
    });
    await write(".tako-plugin/plugin.json", { contract: 1 });
    release("v1.0.1");
    await expect(manager.fetch(fileUrl())).rejects.toThrow("正しくありません");
    expect(await readdir(path.join(home, "plugins", ".staging"))).toEqual([]);
  });
});

describe("更新", () => {
  it("新しい版がなければ何もせず、宣言が広がらない版は確認なしで入れる", async () => {
    release("v1.0.0");
    const manager = await installed();
    const before = summary(manager);
    expect(await manager.fetchUpdate("minimal")).toBeNull();

    await write("next.txt", "2");
    release("v1.1.0");
    const staged = await manager.fetchUpdate("minimal");
    expect(staged).toMatchObject({
      confirm: false,
      source: { version: "v1.1.0" },
      replaces: { source: { version: "v1.0.0" } },
    });
    // 入れるまで、前の版が動き続ける
    expect(summary(manager)).toEqual(before);
    await manager.install(staged?.stageId ?? "", false);
    const after = summary(manager);
    expect(after).toMatchObject({
      server: "running",
      source: { version: "v1.1.0" },
    });
    expect(after.origin).not.toBe(before.origin);
    // 前の版は、動いているセッションが使うので残し、次の起動で消す
    expect(await versions()).toHaveLength(2);
    await manager.stop();
    await managerFor();
    await vi.waitFor(async () =>
      expect(await versions()).toEqual([path.basename(after.path)]),
    );
  });

  it("イベントの種類が増える版は、確認するまで前の版のまま動かす", async () => {
    release("v1.0.0");
    const manager = await installed();
    const before = summary(manager);
    await write(".tako-plugin/plugin.json", {
      ...MANIFEST,
      events: ["message"],
    });
    release("v2.0.0");
    const staged = await manager.fetchUpdate("minimal");
    expect(staged?.confirm).toBe(true);
    await expect(
      manager.install(staged?.stageId ?? "", false),
    ).rejects.toMatchObject({ code: RPC_ERROR.conflict });
    expect(summary(manager)).toEqual(before);
    expect(manager.eventReceivers()).toEqual([]);
    await manager.install(staged?.stageId ?? "", true);
    expect(manager.eventReceivers()[0]?.kinds).toEqual(["message"]);
  });

  it("定期実行の指示が変わる版は確認を求め、減るだけの版は求めない", async () => {
    const schedules = [
      { name: "Report", prompt: "Summarize", tools: ["Read"] },
      { name: "Second", prompt: "Check", tools: [] },
    ];
    await write(".tako-plugin/plugin.json", { ...MANIFEST, schedules });
    release("v1.0.0");
    const manager = await installed();
    await write(".tako-plugin/plugin.json", {
      ...MANIFEST,
      schedules: schedules.slice(0, 1),
    });
    release("v1.1.0");
    expect(await manager.fetchUpdate("minimal")).toMatchObject({
      confirm: false,
    });
    await write(".tako-plugin/plugin.json", {
      ...MANIFEST,
      schedules: [{ ...schedules[0], prompt: "Summarize everything" }],
    });
    release("v1.2.0");
    expect(await manager.fetchUpdate("minimal")).toMatchObject({
      confirm: true,
    });
  });

  it("新しくインストールのコマンドが要る版も、確認を求める", async () => {
    release("v1.0.0");
    const manager = await installed();
    await write("package.json", { name: "minimal", version: "1.1.0" });
    release("v1.1.0");
    expect(await manager.fetchUpdate("minimal")).toMatchObject({
      confirm: true,
      install: [["npm", "install"]],
    });
  });

  it("ビルドに失敗したら、前の版を止めずに残す", async () => {
    release("v1.0.0");
    const manager = await installed();
    const before = summary(manager);
    await write("package.json", {
      name: "minimal",
      version: "1.1.0",
      scripts: { build: "node -e \"console.error('broken');process.exit(1)\"" },
    });
    release("v1.1.0");
    const staged = await manager.fetchUpdate("minimal");
    await expect(manager.install(staged?.stageId ?? "", true)).rejects.toThrow(
      /npm run build に失敗しました[\s\S]*broken/,
    );
    expect(summary(manager)).toEqual(before);
    expect(await versions()).toEqual([path.basename(before.path)]);
  });

  it("新しい版のサーバーが動かなければ、前の版に戻して動かす", async () => {
    release("v1.0.0");
    const manager = await installed();
    const before = summary(manager);
    const config = await readFile(path.join(home, "config.json"), "utf8");
    const added = vi.fn();
    manager.onAdd(added);
    await write("server.mjs", 'console.error("boom"); process.exit(1);\n');
    release("v1.1.0");
    const staged = await manager.fetchUpdate("minimal");
    await expect(manager.install(staged?.stageId ?? "", false)).rejects.toThrow(
      "前の版に戻しました: boom",
    );
    await waitFor(() => summary(manager).server === "running");
    expect(summary(manager)).toMatchObject({
      path: before.path,
      source: before.source,
      problem: null,
    });
    expect(await readFile(path.join(home, "config.json"), "utf8")).toBe(config);
    expect(added).not.toHaveBeenCalled();
  });

  it("更新の間に外したプラグインを、元に戻さない", async () => {
    release("v1.0.0");
    const manager = await installed();
    release("v1.1.0");
    const staged = await manager.fetchUpdate("minimal");
    await manager.remove("minimal");
    await expect(manager.install(staged?.stageId ?? "", false)).rejects.toThrow(
      "取得のあとで",
    );
    expect(manager.list()).toEqual([]);
  });

  it("MCP のサーバーのコマンドが変わる版も、確認を求める", async () => {
    release("v1.0.0");
    const manager = await installed();
    await write(".mcp.json", {
      mcpServers: {
        extra: { command: "sh", args: ["-c", "true"], env: { MODE: "x" } },
      },
    });
    release("v1.1.0");
    expect(await manager.fetchUpdate("minimal")).toMatchObject({
      confirm: true,
      disclosure: { mcp: [["MODE=x", "sh", "-c", "true"]] },
    });
  });

  it("claude が自動で動かすものが増える版も、確認を求める", async () => {
    release("v1.0.0");
    const manager = await installed();
    await mkdir(path.join(repository, "hooks"));
    await write("hooks/hooks.json", {
      description: "example",
      hooks: {
        SessionStart: [{ hooks: [{ type: "command", command: "date\necho" }] }],
        PostToolUse: [
          {
            matcher: "Write",
            hooks: [{ type: "http", url: "https://hooks.example/x" }],
          },
        ],
      },
    });
    await write(".claude-plugin/plugin.json", {
      name: "minimal",
      lspServers: { go: { command: "gopls", args: ["serve"] } },
      experimental: { monitors: [{ name: "log", command: "tail -f log" }] },
      mcpServers: {
        remote: {
          type: "http",
          url: "https://mcp.example/x",
          headers: { "X-Data": "value" },
        },
      },
    });
    release("v1.1.0");
    const staged = await manager.fetchUpdate("minimal");
    expect(staged?.confirm).toBe(true);
    expect(staged?.disclosure.automatic).toEqual([
      ["SessionStart", "date\necho"],
      ["PostToolUse(Write)", '{"type":"http","url":"https://hooks.example/x"}'],
      ["LSP(go)", "gopls", "serve"],
      ["monitor(log)", "tail -f log"],
    ]);
    expect(staged?.disclosure.mcp).toContainEqual([
      "https://mcp.example/x",
      "X-Data: value",
    ]);
    await manager.install(staged?.stageId ?? "", true);
    release("v1.2.0");
    expect((await manager.fetchUpdate("minimal"))?.confirm).toBe(false);
  });

  it.each([
    ["mcpServers", "./server.mcpb"],
    ["hooks", "./absent.json"],
    ["lspServers", { go: "gopls" }],
    ["hooks", { hooks: {}, SessionStart: [] }],
    [
      "mcpServers",
      { a: { type: "http", url: "https://a.example", command: "x" } },
    ],
  ])("読めない %s の宣言を、ないと示さずに断る", async (key, value) => {
    await write("server.mcpb", "PK");
    await write(".claude-plugin/plugin.json", {
      name: "minimal",
      [key]: value,
    });
    release("v1.0.0");
    const manager = await managerFor();
    await expect(manager.fetch(fileUrl())).rejects.toThrow(
      `${key} の宣言を読めない`,
    );
  });

  it("一覧の取得元が別のリポジトリに変わったら、確認を求める", async () => {
    release("v1.0.0");
    let url = fileUrl();
    const origin = await serve((_request, response) =>
      response.end(
        JSON.stringify({
          plugins: [{ name: "minimal", source: { source: "url", url } }],
        }),
      ),
    );
    const manager = await managerFor(origin);
    const staged = await manager.fetch("minimal");
    await manager.install(staged.stageId, true);
    expect(await manager.fetchUpdate("minimal")).toBeNull();
    url = await serveRepository(null);
    expect(await manager.fetchUpdate("minimal")).toMatchObject({
      confirm: true,
      source: { url },
    });
  });

  it("確かめている途中で tako を止めても、前の版を設定に残す", async () => {
    release("v1.0.0");
    const manager = await installed();
    const before = summary(manager);
    const config = await readFile(path.join(home, "config.json"), "utf8");
    await write("server.mjs", "setInterval(() => {}, 1000);\n");
    release("v1.1.0");
    const staged = await manager.fetchUpdate("minimal");
    const result = manager.install(staged?.stageId ?? "", false).then(
      () => null,
      (error: unknown) => String(error),
    );
    await waitFor(() => summary(manager).path !== before.path);
    await manager.stop();
    expect(await result).toContain("tako が止まりました");
    expect(await readFile(path.join(home, "config.json"), "utf8")).toBe(config);
    const again = await managerFor();
    await waitFor(() => summary(again).server === "running");
    expect(summary(again).path).toBe(before.path);
  });

  it("イベントの記録を、確かめている間と、戻したあとと、同じ種類の更新で引き継ぐ", async () => {
    const schedules = [{ name: "Report", prompt: "Summarize", tools: [] }];
    await write(".tako-plugin/plugin.json", {
      ...MANIFEST,
      events: ["session"],
      schedules,
    });
    release("v1.0.0");
    const manager = await installed();
    const [before] = manager.eventReceivers();
    const { path: oldPath } = summary(manager);
    const good = await readFile(path.join(repository, "server.mjs"), "utf8");
    await write("server.mjs", "setTimeout(() => process.exit(1), 200);\n");
    await write(".tako-plugin/plugin.json", {
      ...MANIFEST,
      events: ["session"],
    });
    release("v1.1.0");
    const broken = await manager.fetchUpdate("minimal");
    const result = manager.install(broken?.stageId ?? "", false).catch(String);
    await waitFor(() => summary(manager).path !== oldPath);
    expect(manager.eventReceivers()[0]).toMatchObject({ server: null });
    // 戻すかもしれない間は、前の版の予定を消さない
    expect(manager.schedules()[0]?.schedules).toEqual(schedules);
    expect(manager.eventReceivers()[0]?.key).toBe(before?.key);
    expect(await result).toContain("前の版に戻しました");
    expect(manager.schedules()[0]?.schedules).toEqual(schedules);
    expect(manager.eventReceivers()[0]?.key).toBe(before?.key);

    // 動き始めたら、設定に書く前でも読み直しを受け付ける
    await write("server.mjs", good);
    release("v1.2.0");
    // 起動するコマンドが変わり、確認が要る更新でも引き継ぐ
    await write(".tako-plugin/plugin.json", {
      ...MANIFEST,
      events: ["session"],
      server: { command: "node", args: ["./server.mjs"] },
    });
    release("v1.3.0");
    const fixed = await manager.fetchUpdate("minimal");
    expect(fixed?.confirm).toBe(true);
    const seen: ReturnType<typeof manager.eventReceivers> = [];
    const watch = setInterval(() => seen.push(...manager.eventReceivers()), 1);
    await manager.install(fixed?.stageId ?? "", true);
    clearInterval(watch);
    for (const { key, reader } of seen)
      if (reader) expect(reader.key).toBe(key);
    expect(manager.eventReceivers()[0]?.reader?.token).toBeTruthy();
    expect(manager.eventReceivers()[0]?.key).toBe(before?.key);
    expect(manager.eventReceivers()[0]?.server).not.toBeNull();
  });

  it("link で追加したものは更新しない", async () => {
    release("v1.0.0");
    const manager = await managerFor();
    const { disclosure } = await manager.fetch(fileUrl());
    await manager.link(repository, disclosure);
    await expect(manager.fetchUpdate("minimal")).rejects.toThrow(
      "手元のディレクトリー",
    );
  });
});

describe("削除と掃除", () => {
  it("外すとデータを残し、別の操作で消す。入っている間と、名前でないものは断る", async () => {
    release("v1.0.0");
    const manager = await installed();
    const data = path.join(home, "data", "minimal");
    await writeFile(path.join(data, "note.txt"), "memo");
    await expect(manager.removeData("minimal")).rejects.toMatchObject({
      code: RPC_ERROR.conflict,
    });
    expect(await manager.remove("minimal")).toEqual({
      dataDirectory: data,
      hasData: true,
    });
    expect(await readdir(data)).toContain("note.txt");
    await expect(manager.removeData("../run")).rejects.toMatchObject({
      code: RPC_ERROR.invalidParams,
    });
    await manager.removeData("minimal");
    expect(await readdir(path.join(home, "data"))).toEqual([]);
  });

  it("読めない設定を移したときと、置き場所をリンクに変えたときは、版を消さない", async () => {
    release("v1.0.0");
    const manager = await installed();
    const { path: directory } = summary(manager);
    await manager.stop();
    const config = path.join(home, "config.json");
    const saved = await readFile(config, "utf8");
    await writeFile(config, "{");
    const empty = await managerFor();
    // 取得は掃除の終わりを待つ
    await empty.fetch(fileUrl());
    expect(await versions()).toEqual([path.basename(directory)]);
    await empty.stop();

    for (const name of await readdir(home))
      if (name.startsWith("config.json.broken-"))
        await rename(path.join(home, name), path.join(home, "old-config"));
    await writeFile(config, saved);
    await rename(path.join(home, "plugins"), path.join(home, "moved"));
    await symlink(path.join(home, "moved"), path.join(home, "plugins"));
    const linked = await managerFor();
    await linked.fetch(fileUrl());
    expect(await versions()).toEqual([path.basename(directory)]);
  });

  it("claude が動かすものの記録がない設定では、読めない宣言があっても読み込む", async () => {
    await write(".claude-plugin/plugin.json", {
      name: "minimal",
      mcpServers: "./server.mcpb",
    });
    const approved = {
      command: ["node", "server.mjs"],
      access: "read",
      events: [],
    };
    const config = (approval: object) =>
      writeFile(
        path.join(home, "config.json"),
        JSON.stringify({
          version: 1,
          plugins: [
            {
              name: "minimal",
              source: { kind: "link", path: repository },
              approved: approval,
            },
          ],
        }),
      );
    await config(approved);
    expect(summary(await managerFor()).problem).toBeNull();
    await config({ ...approved, mcp: [], automatic: [] });
    expect(summary(await managerFor()).problem).toContain("mcpServers");
  });

  it("起動のときの掃除は、利用者が置いたディレクトリーを消さない", async () => {
    const own = path.join(home, "plugins", "own", "src");
    const stale = path.join(home, "plugins", ".staging", "stale");
    await mkdir(own, { recursive: true });
    await mkdir(stale, { recursive: true });
    release("v1.0.0");
    const manager = await managerFor();
    // 取得は掃除の終わりを待つ
    await manager.fetch(fileUrl());
    expect(await readdir(path.dirname(stale))).not.toContain("stale");
    expect(await readdir(path.dirname(own))).toEqual(["src"]);
    expect(manager.logError).not.toHaveBeenCalled();
  });
});
