import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { PACKAGES, tarballName } from "./packages.mjs";

const SCRIPTS = path.resolve(import.meta.dirname, "..");
const NEXT = "0.2.0";
const PREVIOUS = "0.1.0";
const directories = [];

export const KIT_TAG = `tako-plugin-kit-v${NEXT}`;
export const TAKO_TAG = `tako-v${NEXT}`;
export const NOTES = "### Features\n\n* 確認した変更";

/** 下書きを含む Release と、npm の公開状態を state.json に持つ gh の代役。 */
const FAKE_GH = `
const fs = require("node:fs");
const { STATE } = process.env;
const state = JSON.parse(fs.readFileSync(STATE, "utf8"));
const args = process.argv.slice(2);
const fail = (message) => { console.error(message); process.exit(1); };
const reply = (value) => console.log(JSON.stringify(value));
const log = (line) => state.log.push(line);
const save = () => fs.writeFileSync(STATE, JSON.stringify(state));
if (args[0] === "workflow") { log(args.join(" ")); save(); }
else if (args[0] === "release") {
  const release = state.releases.find((item) => item.tag_name === args[2]);
  if (!release) fail("release not found");
  reply({ databaseId: release.id });
} else if (args.includes("PATCH")) {
  const body = JSON.parse(fs.readFileSync(0, "utf8"));
  const release = state.releases.find((item) => args[3].endsWith("/releases/" + item.id));
  if ("target_commitish" in body) fail("HTTP 403: Resource not accessible by integration");
  if (release.draft && !body.tag_name) body.tag_name = "untagged-fixture";
  const { make_latest, ...stored } = body;
  Object.assign(release, stored);
  log((body.draft === false ? "release " : "notes ") + release.tag_name + (make_latest ? " latest=" + make_latest : ""));
  const response = { ...release };
  const corrupt = { id: 999, tag_name: "changed", target_commitish: "b".repeat(40), draft: !release.draft, prerelease: true, body: "changed" };
  if (state.corruptResponse) response[state.corruptResponse] = corrupt[state.corruptResponse];
  if (state.corruptStored) release[state.corruptStored] = corrupt[state.corruptStored];
  save();
  reply(response);
} else if (args[1].includes("/git/ref/tags/")) {
  const tag = args[1].split("/").at(-1);
  if (!state.tags[tag]) fail("HTTP 404");
  reply({ object: { type: "commit", sha: state.tags[tag] } });
} else if (args[1].includes("/pulls/")) reply(state.pull);
else if (args[1].includes("/releases?")) reply(state.releases);
else {
  const release = state.releases.find((item) => args[1].endsWith("/releases/" + item.id));
  if (!release) fail("HTTP 404");
  reply(release);
}
`;

const FAKE_NPM = `
const fs = require("node:fs");
const { createHash } = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { STATE } = process.env;
const state = JSON.parse(fs.readFileSync(STATE, "utf8"));
const tarball = process.argv[3];
const { name, version } = JSON.parse(execFileSync("tar", ["-xzOf", tarball, "package/package.json"], { encoding: "utf8" }));
const failed = state.npmFails === name;
state.log.push("npm " + name + "@" + version + (process.argv.includes("--provenance") ? " provenance" : "") + (failed ? " failed" : ""));
if (!failed) {
  const integrity = "sha512-" + createHash("sha512").update(fs.readFileSync(tarball)).digest("base64");
  state.npm[name][version] = { name, version, dist: { integrity } };
  state.npm[name].latest = state.npm[name][version];
}
fs.writeFileSync(STATE, JSON.stringify(state));
process.exit(failed ? 1 : 0);
`;

const FAKE_FETCH = `
import fs from "node:fs";
globalThis.fetch = async (url) => {
  const state = JSON.parse(fs.readFileSync(process.env.STATE, "utf8"));
  if (state.registryStatus) return new Response(null, { status: state.registryStatus });
  const [name, version] = new URL(url).pathname.slice(1).split("/").map(decodeURIComponent);
  const found = state.npm[name]?.[version];
  return found ? Response.json(found) : new Response(null, { status: 404 });
};
`;

export function temporaryDirectory(name) {
  const directory = mkdtempSync(path.join(os.tmpdir(), `tako-${name}-`));
  directories.push(directory);
  return directory;
}

function writeJson(file, value) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value));
}

/** package/ の下にファイルを置いた tarball を作る。 */
export function createTarball(file, files) {
  const source = temporaryDirectory("tarball");
  for (const [name, content] of Object.entries(files)) {
    const target = path.join(source, "package", name);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  mkdirSync(path.dirname(file), { recursive: true });
  execFileSync("tar", ["-czf", file, "-C", source, "package"]);
  return file;
}

/** 2 つのパッケージをリリースしたコミットと、GitHub と npm の代役を作る。 */
export function createReleaseFixture(overrides = {}) {
  const repository = temporaryDirectory("release");
  const tools = temporaryDirectory("release-tools");
  for (const name of ["release", "public-check"])
    cpSync(path.join(SCRIPTS, name), path.join(tools, name), {
      recursive: true,
    });

  const git = (...args) =>
    execFileSync("git", args, { cwd: repository, encoding: "utf8" }).trim();
  git("init", "--quiet", "--initial-branch=main");
  for (const { directory, name } of PACKAGES) {
    writeJson(path.join(repository, directory, "package.json"), {
      name,
      version: NEXT,
    });
    writeFileSync(
      path.join(repository, directory, "CHANGELOG.md"),
      `# Changelog\n\n## [${NEXT}](https://example.com/compare) (2026-01-02)\n\n\n${NOTES}\n\n## ${PREVIOUS} (2026-01-01)\n\n* 前の版\n`,
    );
  }
  writeJson(
    path.join(repository, ".release-please-manifest.json"),
    Object.fromEntries(PACKAGES.map(({ directory }) => [directory, NEXT])),
  );
  git("add", ".");
  git(
    "-c",
    "user.name=Release test",
    "-c",
    "user.email=test@users.noreply.github.com",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "--quiet",
    "-m",
    "chore: release main",
  );
  const sha = git("rev-parse", "HEAD");
  git("update-ref", "refs/remotes/origin/main", sha);

  const tarballs = path.join(tools, "tarballs");
  const [kit, tako] = PACKAGES;
  for (const { name } of PACKAGES)
    createTarball(path.join(tarballs, tarballName(name, NEXT)), {
      "package.json": JSON.stringify({
        name,
        version: NEXT,
        ...(name === tako.name ? { dependencies: { [kit.name]: NEXT } } : {}),
      }),
    });

  const bin = path.join(tools, "bin");
  mkdirSync(bin);
  for (const [name, source] of [
    ["gh", FAKE_GH],
    ["npm", FAKE_NPM],
  ]) {
    writeFileSync(path.join(bin, name), `#!${process.execPath}\n${source}`);
    chmodSync(path.join(bin, name), 0o755);
  }
  const fetchModule = path.join(tools, "fetch.mjs");
  writeFileSync(fetchModule, FAKE_FETCH);

  const stateFile = path.join(tools, "state.json");
  const previous = (name) => ({ name, version: PREVIOUS });
  const initial = {
    log: [],
    tags: { [KIT_TAG]: sha, [TAKO_TAG]: sha },
    releases: [KIT_TAG, TAKO_TAG].map((tag, index) => ({
      id: index + 1,
      tag_name: tag,
      target_commitish: sha,
      draft: true,
      prerelease: false,
      body: NOTES,
    })),
    npm: Object.fromEntries(
      PACKAGES.map(({ name }) => [
        name,
        { [PREVIOUS]: previous(name), latest: previous(name) },
      ]),
    ),
  };
  writeJson(stateFile, { ...initial, ...overrides });

  const readState = () => JSON.parse(readFileSync(stateFile, "utf8"));
  const outputFile = path.join(tools, "output.txt");
  return {
    repository,
    sha,
    readState,
    /** 状態を書き換える。change は今の状態を受け取り、変える項目を返す。 */
    update(change) {
      const state = readState();
      writeJson(stateFile, { ...state, ...change(state) });
    },
    release: (tag) => readState().releases.find((r) => r.tag_name === tag),
    output: () => readFileSync(outputFile, "utf8"),
    run(script, environment = {}) {
      const result = spawnSync(
        process.execPath,
        [path.join(tools, "release", script)],
        {
          cwd: repository,
          encoding: "utf8",
          env: {
            ...process.env,
            PATH: `${bin}${path.delimiter}${process.env.PATH}`,
            NODE_OPTIONS: `--import=${fetchModule}`,
            STATE: stateFile,
            GITHUB_REPOSITORY: "owner/repo",
            GITHUB_OUTPUT: outputFile,
            TAKO_RELEASE_DIRECTORY: tarballs,
            RELEASE_TAGS: `${TAKO_TAG} ${KIT_TAG}`,
            ...environment,
          },
        },
      );
      return {
        status: result.status,
        output: `${result.stdout}${result.stderr}`,
      };
    },
  };
}

export function cleanupFixtures() {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
}
