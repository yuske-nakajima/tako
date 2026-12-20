import { execFile } from "node:child_process";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findClaudeExecutable } from "../src/server/agent.js";

let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "tako-agent-"));
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

async function executable(file: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, "");
  await chmod(file, 0o755);
}

describe("findClaudeExecutable", () => {
  it("PATH の順に claude を探す", async () => {
    const first = path.join(directory, "a");
    const second = path.join(directory, "b");
    await executable(path.join(second, "claude"));
    expect(await findClaudeExecutable(`${first}:${second}`, "darwin")).toBe(
      path.join(second, "claude"),
    );
    expect(await findClaudeExecutable(first, "darwin")).toBeNull();
  });

  it("Windows では claude.exe を使い、npm の claude.cmd は npm が入れた本体に置き換える", async () => {
    const npm = path.join(directory, "npm");
    await executable(path.join(npm, "claude.cmd"));
    expect(await findClaudeExecutable(npm, "win32")).toBeNull();

    const entry = path.join(
      npm,
      "node_modules",
      "@anthropic-ai",
      "claude-code",
      "bin",
      "claude.exe",
    );
    await executable(entry);
    expect(await findClaudeExecutable(npm, "win32")).toBe(entry);

    const legacy = path.join(directory, "legacy");
    const script = path.join(
      legacy,
      "node_modules",
      "@anthropic-ai",
      "claude-code",
      "cli.js",
    );
    await mkdir(path.dirname(script), { recursive: true });
    await writeFile(script, "");
    expect(await findClaudeExecutable(legacy, "win32")).toBe(script);

    const native = path.join(directory, "native");
    await executable(path.join(native, "claude.exe"));
    expect(await findClaudeExecutable(`${native};${npm}`, "win32")).toBe(
      path.join(native, "claude.exe"),
    );
  });

  // CI の Windows のジョブで、npm で入れた本物の claude を探して起動する
  it.runIf(process.env.TAKO_REAL_CLAUDE === "1")(
    "PATH にある本物の claude を見つけ、shell なしで起動できる",
    async () => {
      const found = await findClaudeExecutable();
      expect(found).not.toBeNull();
      const { stdout } = await promisify(execFile)(found as string, [
        "--version",
      ]);
      expect(stdout).toContain("Claude Code");
    },
  );
});
