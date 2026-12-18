import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const REPOSITORY = path.resolve(import.meta.dirname, "../..");
const NOREPLY = "1+sample@users.noreply.github.com";
const TERM = "架空商事Fictional";
// 検査の対象になる値を、このファイル自身には完成した形で書かない
const HOME_PATH = ["", "Users", "sample-person", "work"].join("/");
const PLACEHOLDER_PATH = ["", "Users", "<name>", "x"].join("/");
const FAKE_KEY = ["ghp", "x7Kq2mZp9Rt4Wv8Ns3Bc6Yd1Fg5Hj0LaEuTi"].join("_");
const PERSONAL_EMAIL = ["sample", "mail.example"].join("@");

/** mise の shim は HOME を差し替えると動かないため、実体の場所を調べる。 */
function gitleaksDirectory() {
  for (const [command, ...args] of [
    ["mise", "which", "gitleaks"],
    ["which", "gitleaks"],
  ]) {
    const result = spawnSync(command, args, {
      cwd: REPOSITORY,
      encoding: "utf8",
    });
    if (result.status === 0)
      return path.dirname(realpathSync(result.stdout.trim()));
  }
  throw new Error("gitleaks がありません。mise install を実行してください");
}

const PATH = [
  path.dirname(process.execPath),
  gitleaksDirectory(),
  "/usr/bin",
  "/bin",
].join(path.delimiter);

let root;
let work;
let home;

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: work,
    encoding: "utf8",
    input: options.input,
    // フックの中でテストを動かしても、外側の git の環境変数を引き継がない
    env: { PATH, HOME: home, GIT_CONFIG_NOSYSTEM: "1", ...options.env },
  });
  return { status: result.status, output: result.stdout + result.stderr };
}

function git(...args) {
  return run("git", args);
}

function mustGit(...args) {
  const result = git(...args);
  if (result.status !== 0) throw new Error(result.output);
  return result.output.trim();
}

function write(file, text) {
  const target = path.join(work, file);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, text);
}

function commitFile(file, text, message = "chore: sample") {
  write(file, text);
  mustGit("add", "--", file);
  return git("commit", "-m", message);
}

function check(args, options) {
  return run(
    process.execPath,
    ["scripts/public-check/cli.mjs", ...args],
    options,
  );
}

function writeTerms(text = `${TERM}\n`) {
  const directory = path.join(home, ".config", "tako-dev");
  mkdirSync(directory, { recursive: true });
  writeFileSync(path.join(directory, "private-terms.txt"), text);
}

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), "tako-public-check-"));
  work = path.join(root, "work");
  home = path.join(root, "home");
  mkdirSync(work);
  mkdirSync(home);
  writeTerms();
  mustGit("init", "--quiet", "--initial-branch=main");
  mustGit("config", "user.name", "sample");
  mustGit("config", "user.email", NOREPLY);
  mustGit(
    "init",
    "--quiet",
    "--bare",
    "--initial-branch=main",
    path.join(root, "remote.git"),
  );
  mustGit("remote", "add", "origin", path.join(root, "remote.git"));
  cpSync(path.join(REPOSITORY, ".githooks"), path.join(work, ".githooks"), {
    recursive: true,
  });
  for (const file of ["cli.mjs", "git.mjs", "rules.mjs", "terms.mjs"])
    cpSync(
      path.join(REPOSITORY, "scripts/public-check", file),
      path.join(work, "scripts/public-check", file),
    );
  mustGit("config", "core.hooksPath", ".githooks");
  mustGit("add", ".");
  mustGit("commit", "-m", "chore: 検査を入れる");
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("commit 前の検査", () => {
  it("問題のない変更を通す", () => {
    expect(commitFile("ok.txt", "hello\n").status).toBe(0);
  });

  it("鍵を含む変更を、値を出さずに止める", () => {
    const result = commitFile("key.txt", `first\ntoken = "${FAKE_KEY}"\n`);
    expect(result.status).not.toBe(0);
    expect(result.output).toContain("key.txt:2: 秘密情報");
    expect(result.output).not.toContain(FAKE_KEY);
  });

  it("禁止語を、大文字と小文字や全角の違いを問わず、語を出さずに止める", () => {
    const result = commitFile("a.txt", "\n\n架空商事ｆｉｃｔｉｏｎａｌ です\n");
    expect(result.status).not.toBe(0);
    expect(result.output).toContain("a.txt:3: 禁止語");
    expect(result.output.toLowerCase()).not.toContain("架空商事");
  });

  it("ファイル名に禁止語があるとき、その名前を出さずに止める", () => {
    const result = commitFile(`${TERM}.txt`, `${TERM}\n`);
    expect(result.status).not.toBe(0);
    expect(result.output).toContain(
      "(名前を伏せたファイル): ファイル名に禁止語",
    );
    expect(result.output).not.toContain("架空商事");
  });

  it.each([
    HOME_PATH,
    ["", "home", "sample-person"].join("/"),
    ["C:", "Users", "sample-person"].join("\\"),
    `file://${HOME_PATH}`,
  ])("ホームディレクトリの絶対パスを止める: %#", (value) => {
    const result = commitFile("path.txt", `see ${value}\n`);
    expect(result.status).not.toBe(0);
    expect(result.output).toContain("path.txt:1: ホームディレクトリの絶対パス");
    expect(result.output).not.toContain("sample-person");
  });

  it("URL の途中の home とプレースホルダーは通す", () => {
    const text = `https://site.example/home/page ~/.tako ${PLACEHOLDER_PATH}\n`;
    expect(commitFile("url.txt", text).status).toBe(0);
  });

  it("作者かコミッターのメールが noreply でなければ、メールを出さずに止める", () => {
    write("mail.txt", "hello\n");
    mustGit("add", "mail.txt");
    for (const variable of ["GIT_AUTHOR_EMAIL", "GIT_COMMITTER_EMAIL"]) {
      const result = run("git", ["commit", "-m", "chore: sample"], {
        env: { [variable]: PERSONAL_EMAIL },
      });
      expect(result.status).not.toBe(0);
      expect(result.output).toContain("メールが GitHub の noreply ではない");
      expect(result.output).not.toContain(PERSONAL_EMAIL);
    }
  });

  it.each([
    ["ない", undefined],
    ["空の", "\n"],
  ])("禁止語の一覧が%sとき、失敗して作り方を示す", (_name, text) => {
    rmSync(path.join(home, ".config"), { recursive: true });
    if (text !== undefined) writeTerms(text);
    const result = commitFile("ok.txt", "hello\n");
    expect(result.status).not.toBe(0);
    expect(result.output).toContain("1 行に 1 語ずつ書いてください");
  });

  it("貢献者の設定では、禁止語の検査だけを省いて表示する", () => {
    rmSync(path.join(home, ".config"), { recursive: true });
    mustGit("config", "tako.privateTerms", "skip");
    const passed = commitFile("ok.txt", "hello\n");
    expect(passed.status).toBe(0);
    expect(passed.output).toContain("禁止語の検査を省きました");
    expect(commitFile("path.txt", HOME_PATH).status).not.toBe(0);
  });
});

describe("commit メッセージの検査", () => {
  it.each([TERM, HOME_PATH, FAKE_KEY])(
    "違反を含むメッセージを止める: %#",
    (value) => {
      const result = commitFile(
        "ok.txt",
        "hello\n",
        `chore: sample\n\n${value}`,
      );
      expect(result.status).not.toBe(0);
      expect(result.output).toContain("コミットメッセージ:3:");
      expect(result.output).not.toContain(value);
    },
  );
});

describe("push 前の検査", () => {
  function commitWithoutHooks(file, text, env) {
    write(file, text);
    mustGit("add", "--", file);
    const result = run(
      "git",
      ["commit", "--no-verify", "-m", "chore: sample"],
      { env },
    );
    expect(result.status).toBe(0);
  }

  it("問題のない履歴と、ブランチの削除を通す", () => {
    expect(git("push", "origin", "main", "main:topic").status).toBe(0);
    expect(git("push", "origin", "--delete", "topic").status).toBe(0);
  });

  it.each([
    ["鍵", () => `token = "${FAKE_KEY}"\n`, {}, "秘密情報"],
    ["禁止語", () => `${TERM}\n`, {}, "禁止語"],
    ["絶対パス", () => `${HOME_PATH}\n`, {}, "ホームディレクトリの絶対パス"],
    ["メール", () => "x\n", { GIT_AUTHOR_EMAIL: PERSONAL_EMAIL }, "noreply"],
  ])("後のコミットで消した%sも止める", (_name, text, env, expected) => {
    mustGit("push", "origin", "main");
    commitWithoutHooks("bad.txt", text(), env);
    commitWithoutHooks("bad.txt", "fixed\n", {});
    const result = git("push", "origin", "main");
    expect(result.status).not.toBe(0);
    expect(result.output).toContain(expected);
    for (const secret of [FAKE_KEY, TERM, HOME_PATH, PERSONAL_EMAIL])
      expect(result.output).not.toContain(secret);
  });

  it("複数のコミットのうち、鍵を書いたメッセージの場所を示して止める", () => {
    for (const body of ["first", `second\n\n${FAKE_KEY}`, "third"])
      mustGit("commit", "--no-verify", "--allow-empty", "-m", body);
    const commit = mustGit("rev-parse", "HEAD~1").slice(0, 12);
    const result = git("push", "origin", "main");
    expect(result.status).not.toBe(0);
    expect(result.output).toContain(`${commit} コミットメッセージ:3: 秘密情報`);
    expect(result.output).not.toContain(FAKE_KEY);
  });

  it("注釈付きタグの作成者と本文を調べる", () => {
    mustGit("push", "origin", "main");
    const tagged = run(
      "git",
      ["tag", "-a", "v0", "-m", `${TERM}\n${FAKE_KEY}`],
      {
        env: { GIT_COMMITTER_EMAIL: PERSONAL_EMAIL },
      },
    );
    expect(tagged.status).toBe(0);
    const result = git("push", "origin", "v0");
    expect(result.status).not.toBe(0);
    expect(result.output).toContain(
      "作成者のメールが GitHub の noreply ではない",
    );
    expect(result.output).toContain("禁止語");
    expect(result.output).toContain("秘密情報");
  });
});

describe("投稿前の検査", () => {
  it("違反の行番号を示して失敗し、直すと通る", () => {
    write("body.md", `# title\n\n${TERM}\n${HOME_PATH}\n${FAKE_KEY}\n`);
    const result = check(["file", "body.md"]);
    expect(result.status).toBe(1);
    expect(result.output).toContain("body.md:3: 禁止語");
    expect(result.output).toContain("body.md:4: ホームディレクトリの絶対パス");
    expect(result.output).toContain("body.md:5: 秘密情報");
    for (const secret of [TERM, HOME_PATH, FAKE_KEY])
      expect(result.output).not.toContain(secret);

    write("body.md", "# title\n");
    expect(check(["file", "body.md"]).status).toBe(0);
  });

  it("ファイルの指定がないときと、読めないときは失敗する", () => {
    expect(check(["file"]).status).toBe(2);
    expect(check(["file", "missing.md"]).status).toBe(2);
  });
});

describe("CI の検査", () => {
  it("一覧がなくても通り、禁止語の検査を省いたことを表示する", () => {
    rmSync(path.join(home, ".config"), { recursive: true });
    const result = check(["ci"]);
    expect(result.status).toBe(0);
    expect(result.output).toContain("禁止語の検査を省きました");
  });

  it("GitHub の bot と画面で作ったコミットのメールを通す", () => {
    const result = run(
      "git",
      ["commit", "--allow-empty", "--no-verify", "-m", "chore: bot"],
      {
        env: {
          GIT_AUTHOR_EMAIL: "2+sample[bot]@users.noreply.github.com",
          GIT_COMMITTER_EMAIL: "noreply@github.com",
        },
      },
    );
    expect(result.status).toBe(0);
    expect(check(["ci"]).status).toBe(0);
  });

  it("履歴に残る鍵、絶対パス、noreply でないメールを見つける", () => {
    write("bad.txt", `${HOME_PATH}\ntoken = "${FAKE_KEY}"\n`);
    mustGit("add", "bad.txt");
    run("git", ["commit", "--no-verify", "-m", "chore: bad"], {
      env: { GIT_AUTHOR_EMAIL: PERSONAL_EMAIL },
    });
    mustGit("rm", "--quiet", "bad.txt");
    mustGit("commit", "--no-verify", "-m", "chore: remove");
    const result = check(["ci"]);
    expect(result.status).toBe(1);
    expect(result.output).toContain("bad.txt:1: ホームディレクトリの絶対パス");
    expect(result.output).toContain("bad.txt:2: 秘密情報");
    expect(result.output).toContain(
      "作者のメールが GitHub の noreply ではない",
    );
  });

  it("マージコミットで初めて入った鍵を、1 件として見つける", () => {
    mustGit("switch", "--quiet", "-c", "topic");
    mustGit("commit", "--allow-empty", "-m", "chore: topic");
    mustGit("switch", "--quiet", "main");
    mustGit("commit", "--allow-empty", "-m", "chore: main");
    mustGit("merge", "--no-commit", "--no-ff", "topic");
    write("merged.txt", `token = "${FAKE_KEY}"\n`);
    mustGit("add", "merged.txt");
    mustGit("commit", "--no-verify", "-m", "chore: merge");
    const result = check(["ci"]);
    expect(result.status).toBe(1);
    expect(result.output.match(/merged\.txt:1: 秘密情報/g)).toHaveLength(1);
    expect(git("push", "origin", "main").status).not.toBe(0);
  });

  it("履歴が浅いときは、調べずに失敗する", () => {
    mustGit("commit", "--allow-empty", "-m", "chore: second");
    mustGit("push", "origin", "main");
    const shallow = path.join(root, "shallow");
    mustGit(
      "clone",
      "--quiet",
      "--depth=1",
      `file://${path.join(root, "remote.git")}`,
      shallow,
    );
    work = shallow;
    expect(check(["ci"]).status).toBe(2);
  });
});
