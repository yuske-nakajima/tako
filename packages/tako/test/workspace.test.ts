import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  firstHeading,
  readBranch,
  readWorkspace,
} from "../src/server/workspace.js";

let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "tako-workspace-"));
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

describe("firstHeading", () => {
  it("最初の見出しの文を返す", () => {
    expect(firstHeading("intro\n\n## Price calc ##\n# Later")).toBe(
      "Price calc",
    );
    expect(firstHeading("no heading\n#hashtag")).toBeNull();
  });
});

describe("readWorkspace", () => {
  it("git のブランチ、README の見出し、直下の項目の数を読む", async () => {
    await promisify(execFile)("git", [
      "-C",
      directory,
      "init",
      "--initial-branch=feature",
    ]);
    await promisify(execFile)("git", [
      "-C",
      directory,
      "-c",
      "user.name=tako",
      "-c",
      "user.email=tako@example.com",
      "commit",
      "--allow-empty",
      "-m",
      "init",
    ]);
    await writeFile(path.join(directory, "README.md"), "# price-calc\n");
    await mkdir(path.join(directory, "src"));
    expect(await readWorkspace(directory)).toEqual({
      readable: true,
      branch: "feature",
      readmeTitle: "price-calc",
      // .git、README.md、src
      entryCount: 3,
    });
  });

  it("git のリポジトリでも README でもなければ、項目の数だけを返す", async () => {
    await writeFile(path.join(directory, "a.txt"), "");
    expect(await readWorkspace(directory)).toEqual({
      readable: true,
      branch: null,
      readmeTitle: null,
      entryCount: 1,
    });
  });

  it("読めない cwd は、読めないと返す", async () => {
    expect(await readWorkspace(path.join(directory, "missing"))).toEqual({
      readable: false,
      branch: null,
      readmeTitle: null,
      entryCount: null,
    });
  });
});

describe("readBranch", () => {
  const git = (...args: string[]) =>
    promisify(execFile)("git", [
      "-C",
      directory,
      "-c",
      "user.name=tako",
      "-c",
      "user.email=tako@example.com",
      ...args,
    ]);

  it("git を起動せずに、下のディレクトリーと worktree のブランチを読む", async () => {
    await git("init", "--initial-branch=main");
    await git("commit", "--allow-empty", "-m", "init");
    await mkdir(path.join(directory, "src", "deep"), { recursive: true });
    expect(await readBranch(path.join(directory, "src", "deep"))).toBe("main");
    const worktree = path.join(directory, "wt");
    await git("worktree", "add", "-b", "feat/list", worktree);
    expect(await readBranch(worktree)).toBe("feat/list");
  });

  it("ブランチのない HEAD とリポジトリの外は null", async () => {
    await git("init", "--initial-branch=main");
    await git("commit", "--allow-empty", "-m", "init");
    await git("checkout", "--detach");
    expect(await readBranch(directory)).toBeNull();
    expect(
      await readBranch(path.join(tmpdir(), "tako-no-such-dir")),
    ).toBeNull();
  });
});

describe("readBranch で別のリポジトリのブランチを出さない", () => {
  const git = (...args: string[]) =>
    promisify(execFile)("git", [
      "-C",
      directory,
      "-c",
      "user.name=tako",
      "-c",
      "user.email=tako@example.com",
      ...args,
    ]);

  it("消えた worktree と、指す先のない .git は null", async () => {
    await git("init", "--initial-branch=main");
    await git("commit", "--allow-empty", "-m", "init");
    expect(
      await readBranch(path.join(directory, "gone", "worktree")),
    ).toBeNull();
    const broken = path.join(directory, "broken");
    await mkdir(broken);
    await writeFile(path.join(broken, ".git"), "gitdir: ../missing\n");
    expect(await readBranch(broken)).toBeNull();
  });

  it("reftable のリポジトリは git に聞いてブランチを出す", async () => {
    await git("init", "--initial-branch=feat/table", "--ref-format=reftable");
    await git("commit", "--allow-empty", "-m", "init");
    expect(await readBranch(directory)).toBe("feat/table");
  });
});
