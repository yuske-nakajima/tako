import { execFile } from "node:child_process";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { requirePackageTerms } from "./public-check/terms.mjs";
import { PACKAGES, tarballName } from "./release/packages.mjs";
import { npmReleaseAgeArgs } from "./release/release-age.mjs";
import { inspectTarball } from "./release/tarball.mjs";

const run = promisify(execFile);
const REPOSITORY = path.resolve(import.meta.dirname, "..");
const REGISTRY = "https://registry.npmjs.org/";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const terms = requirePackageTerms();
// パスに空白と記号があっても動くことを確かめる
const root = await mkdtemp(path.join(os.tmpdir(), "tako verify #%-"));
const consumer = await mkdtemp(path.join(root, "consumer "));
const environment = {
  ...process.env,
  NPM_CONFIG_CACHE: path.join(root, "npm-cache"),
  NPM_CONFIG_REGISTRY: REGISTRY,
  // 利用者が使っているサーバーに触れない
  TAKO_RUNTIME_FILE: path.join(root, "run", "server.json"),
};

async function pack({ directory, name }) {
  const cwd = path.join(REPOSITORY, directory);
  // workspace: と catalog: の指定を実際の版に置き換えるのは pnpm なので、npm pack は使わない
  await run("pnpm", ["pack", "--pack-destination", root], { cwd });
  const { version } = JSON.parse(
    await readFile(path.join(cwd, "package.json"), "utf8"),
  );
  const tarball = path.join(root, tarballName(name, version));
  const problems = inspectTarball(tarball, terms);
  assert(
    problems.length === 0,
    `${name} の tarball に問題があります\n${problems.join("\n")}`,
  );
  return { tarball, version };
}

const bin = path.join(consumer, "node_modules", ".bin", "tako");
const takoEnvironment = {
  ...environment,
  // プロキシーの設定があっても、手元のサーバーへ直接つなぐことを確かめる
  NODE_USE_ENV_PROXY: "1",
  HTTP_PROXY: "http://127.0.0.1:9",
  NO_PROXY: "",
  no_proxy: "",
};
async function tako(...args) {
  const { stdout } = await run(bin, args, {
    cwd: consumer,
    env: takoEnvironment,
    timeout: 30_000,
  });
  return stdout.trim();
}

try {
  const packed = [];
  for (const item of PACKAGES) packed.push(await pack(item));
  await writeFile(
    path.join(consumer, "package.json"),
    JSON.stringify({ private: true, type: "module" }),
  );
  await run(
    "npm",
    [
      "install",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      // Agent SDK の optionalDependencies は claude の実行ファイルで、tako は使わない
      "--omit=optional",
      ...npmReleaseAgeArgs(
        await readFile(path.join(REPOSITORY, "pnpm-workspace.yaml"), "utf8"),
      ),
      ...packed.map(({ tarball }) => tarball),
    ],
    { cwd: consumer, env: environment, timeout: 180_000 },
  );

  await writeFile(
    path.join(consumer, "manifest.ts"),
    `import { PLUGIN_CONTRACT_VERSION, type PluginManifest } from "@yuske-nakajima/tako-plugin-kit";
export const manifest: PluginManifest = { contract: PLUGIN_CONTRACT_VERSION, access: "read" };
`,
  );
  await run(
    path.join(REPOSITORY, "node_modules", ".bin", "tsc"),
    [
      "--noEmit",
      "--strict",
      "--module",
      "NodeNext",
      "--types",
      "",
      "manifest.ts",
    ],
    { cwd: consumer },
  );
  await run(process.execPath, ["manifest.ts"], { cwd: consumer });
  console.log("tako-plugin-kit の型と値を、別のディレクトリーから使えました");

  const plugin = path.join(consumer, "plugin");
  for (const [file, value] of [
    [".claude-plugin/plugin.json", { name: "sample" }],
    [
      ".tako-plugin/plugin.json",
      {
        contract: 1,
        access: "read",
        server: { command: "node", args: ["server.mjs"] },
      },
    ],
  ]) {
    await mkdir(path.dirname(path.join(plugin, file)), { recursive: true });
    await writeFile(path.join(plugin, file), JSON.stringify(value));
  }
  await writeFile(
    path.join(plugin, "server.mjs"),
    `import { createServer } from "node:http";
import { createPluginRuntime } from "@yuske-nakajima/tako-plugin-kit/runtime";
const runtime = createPluginRuntime({ version: "1.0.0" });
await runtime.listen(createServer((request, response) => {
  if (!runtime.handleHealth(request, response)) response.writeHead(404).end();
}));
`,
  );
  await run(
    path.join(consumer, "node_modules", ".bin", "tako-plugin-check"),
    [plugin],
    { cwd: consumer, env: environment, timeout: 60_000 },
  );
  console.log("tako-plugin-check で、最小のプラグインを確かめました");

  const { version } = packed[1];
  assert((await tako("--version")) === version, "--version の版が違います");
  assert(
    (await tako("--help")).includes("Usage: tako"),
    "--help が表示されません",
  );

  const urls = await Promise.all([1, 2, 3].map(() => tako("--port", "0")));
  const url = urls[0];
  assert(new Set(urls).size === 1, "同時の起動でサーバーが 1 つになりません");
  assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(url), "URL が表示されません");
  const page = await fetch(url);
  const html = await page.text();
  assert(page.ok && html.includes('<div id="root">'), "画面を返しません");
  const script = /src="([^"]+\.js)"/.exec(html)?.[1];
  assert(script, "画面にスクリプトがありません");
  const asset = await fetch(new URL(script, url));
  assert(asset.ok, "画面のスクリプトを返しません");
  console.log(`tarball から入れた tako が画面を返しました (${url})`);

  assert((await tako()) === url, "動いているサーバーの URL を返しません");
  const stops = await Promise.all([1, 2, 3].map(() => tako("--stop")));
  assert(
    stops.some((output) => output.includes("止めました")),
    "--stop が失敗しました",
  );
  const stopped = await fetch(url).then(
    () => false,
    () => true,
  );
  assert(stopped, "--stop のあとも応答しています");
  assert(
    (await tako("--stop")).includes("動いていません"),
    "停止後の状態が違います",
  );
  console.log("--stop でサーバーが止まりました");

  await writeFile(
    path.join(consumer, "mcp.mjs"),
    `import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
const client = new Client({ name: "verify", version: "1" });
await client.connect(
  new StdioClientTransport({
    command: process.argv[2],
    args: ["mcp"],
    env: process.env,
    stderr: "inherit",
  }),
);
const { tools } = await client.listTools();
console.log(tools.map(({ name }) => name).join(" "));
await client.close();
`,
  );
  const { stdout: tools } = await run(process.execPath, ["mcp.mjs", bin], {
    cwd: consumer,
    env: takoEnvironment,
    timeout: 60_000,
  });
  assert(
    tools.trim() === "show ask point",
    `tako mcp のツールが違います: ${tools}`,
  );
  assert(
    (await tako("--stop")).includes("止めました"),
    "tako mcp がサーバーを起動していません",
  );
  console.log("tako mcp が、止まっていたサーバーを起動してツールを返しました");

  const releaseDirectory = process.env.TAKO_RELEASE_DIRECTORY;
  if (releaseDirectory) {
    await mkdir(releaseDirectory, { recursive: true });
    for (const { tarball } of packed)
      await copyFile(
        tarball,
        path.join(releaseDirectory, path.basename(tarball)),
      );
    console.log("検証した tarball を TAKO_RELEASE_DIRECTORY に置きました");
  }
} finally {
  await tako("--stop").catch(() => undefined);
  await rm(root, { recursive: true, force: true });
}
