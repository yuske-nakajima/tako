import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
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

  it("Windows では claude.exe を使い、npm の claude.cmd は隣の本体の JavaScript に置き換える", async () => {
    const npm = path.join(directory, "npm");
    await executable(path.join(npm, "claude.cmd"));
    expect(await findClaudeExecutable(npm, "win32")).toBeNull();

    const entry = path.join(
      npm,
      "node_modules",
      "@anthropic-ai",
      "claude-code",
      "cli.js",
    );
    await executable(entry);
    expect(await findClaudeExecutable(npm, "win32")).toBe(entry);

    const native = path.join(directory, "native");
    await executable(path.join(native, "claude.exe"));
    expect(await findClaudeExecutable(`${native};${npm}`, "win32")).toBe(
      path.join(native, "claude.exe"),
    );
  });
});
