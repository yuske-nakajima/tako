import { execFile } from "node:child_process";
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import type { Workspace } from "../shared/rpc-contract.js";

/** git の応答を待つ上限。大きなリポジトリや壊れたリポジトリで、会話を開くのを待たせない。 */
const GIT_TIMEOUT_MS = 2_000;

function gitBranch(cwd: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      "git",
      ["-C", cwd, "rev-parse", "--abbrev-ref", "HEAD"],
      { timeout: GIT_TIMEOUT_MS, windowsHide: true },
      (error, stdout) => {
        const branch = stdout.trim();
        // まだコミットのないリポジトリでは HEAD を名前にできず、失敗する
        resolve(error || !branch ? null : branch);
      },
    );
  });
}

/**
 * 一覧に出すブランチ。一覧は何度も読み直すので git を起動せず、`.git` の HEAD を読む。
 * worktree の `.git` はファイルで、`gitdir:` の先に HEAD がある。
 * reftable の HEAD のファイルは `refs/heads/.invalid` を指す置き物なので、そのときだけ git に聞く。
 */
export async function readBranch(cwd: string): Promise<string | null> {
  let directory = path.resolve(cwd);
  // 消えた worktree の上にある別のリポジトリのブランチを出さない
  if (!(await exists(directory))) return null;
  for (;;) {
    const dotGit = path.join(directory, ".git");
    let isFile: boolean;
    try {
      isFile = (await stat(dotGit)).isFile();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") return null;
      const parent = path.dirname(directory);
      if (parent === directory) return null;
      directory = parent;
      continue;
    }
    // 見つけた `.git` が読めなければ、上には探しに行かない
    try {
      let gitDir = dotGit;
      if (isFile) {
        const match = /^gitdir:\s*(.+?)\s*$/m.exec(
          await readFile(dotGit, "utf8"),
        );
        if (!match?.[1]) return null;
        gitDir = path.resolve(directory, match[1]);
      }
      const head = await readFile(path.join(gitDir, "HEAD"), "utf8");
      const branch = /^ref: refs\/heads\/(.+?)\s*$/.exec(head)?.[1] ?? null;
      if (branch !== ".invalid") return branch;
      const reported = await gitBranch(cwd);
      return reported === "HEAD" ? null : reported;
    } catch {
      return null;
    }
  }
}

/**
 * 会話をまとめるリポジトリ。worktree は元のリポジトリにまとめ、git の外ではそのディレクトリーを返す。
 * worktree の gitdir には commondir があり、submodule の gitdir にはない。
 * @returns ディレクトリーがなければ null
 */
export async function readRepository(cwd: string): Promise<string | null> {
  let start: string;
  try {
    start = await realpath(cwd);
    if (!(await stat(start)).isDirectory()) return null;
  } catch {
    return null;
  }
  for (let directory = start; ; directory = path.dirname(directory)) {
    const dotGit = path.join(directory, ".git");
    try {
      if (!(await stat(dotGit)).isFile()) return directory;
      const match = /^gitdir:\s*(.+?)\s*$/m.exec(
        await readFile(dotGit, "utf8"),
      );
      if (!match?.[1]) return directory;
      const gitDir = path.resolve(directory, match[1]);
      const common = await readFile(
        path.join(gitDir, "commondir"),
        "utf8",
      ).then(
        (text) => path.resolve(gitDir, text.trim()),
        () => null,
      );
      if (common === null) return directory;
      const owner =
        path.basename(common) === ".git" ? path.dirname(common) : common;
      return await realpath(owner).catch(() => directory);
    } catch {
      if (path.dirname(directory) === directory) return start;
    }
  }
}

async function exists(target: string): Promise<boolean> {
  try {
    await stat(target);
    return true;
  } catch {
    return false;
  }
}

/** Markdown の最初の ATX 見出し。 */
export function firstHeading(markdown: string): string | null {
  for (const line of markdown.split("\n")) {
    const match = /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    if (match?.[1]) return match[1];
  }
  return null;
}

async function readmeTitle(cwd: string): Promise<string | null> {
  try {
    return firstHeading(await readFile(path.join(cwd, "README.md"), "utf8"));
  } catch {
    return null;
  }
}

/** cwd の概要を読む。どの項目も、読めなければ null にして、会話を開くのを止めない。 */
export async function readWorkspace(cwd: string): Promise<Workspace> {
  let entryCount: number;
  try {
    entryCount = (await readdir(cwd)).length;
  } catch {
    return {
      readable: false,
      branch: null,
      readmeTitle: null,
      entryCount: null,
    };
  }
  const [branch, title] = await Promise.all([gitBranch(cwd), readmeTitle(cwd)]);
  return { readable: true, branch, readmeTitle: title, entryCount };
}
