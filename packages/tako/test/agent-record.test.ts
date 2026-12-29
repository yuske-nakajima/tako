import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { hasRecord } from "../src/server/agent.js";

let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), "tako-record-"));
});

afterEach(() => rm(directory, { recursive: true, force: true }));

it("どのディレクトリーの記録でも見つけ、なければ false を返す", async () => {
  expect(await hasRecord("s1", directory)).toBe(false);
  const project = path.join(directory, "projects", "-srv-a");
  await mkdir(project, { recursive: true });
  await writeFile(path.join(directory, "projects", "note.txt"), "");
  await writeFile(path.join(project, "s1.jsonl"), "");
  expect(await hasRecord("s1", directory)).toBe(true);
  expect(await hasRecord("s2", directory)).toBe(false);
});

// root は権限のないディレクトリーも読める
it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
  "読めないディレクトリーがあれば、ないとは言わずに投げる",
  async () => {
    const project = path.join(directory, "projects", "-srv-a");
    await mkdir(project, { recursive: true });
    await chmod(project, 0o000);
    try {
      await expect(hasRecord("s1", directory)).rejects.toThrow("EACCES");
    } finally {
      await chmod(project, 0o700);
    }
  },
);
