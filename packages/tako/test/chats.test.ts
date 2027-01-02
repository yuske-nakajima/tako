import { execFileSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  formatTakoReference,
  TAKO_REFERENCE_LIMIT,
} from "@yuske-nakajima/tako-plugin-kit";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ChatManager } from "../src/server/chats.js";
import { SessionManager } from "../src/server/sessions.js";
import { readRepository } from "../src/server/workspace.js";
import { RPC_ERROR, rpcMethods } from "../src/shared/rpc-contract.js";
import { createFakeSdk, type FakeSdk, success } from "./fake-agent.js";

let root: string;
let work: string;
let sdk: FakeSdk;
let sessions: SessionManager;
let chats: ChatManager;
let errors: unknown[];

async function open() {
  sessions = await SessionManager.create({
    sdk,
    storeFile: path.join(root, "sessions.json"),
    publish: () => {},
    logError: (error) => errors.push(error),
  });
  chats = new ChatManager({
    sessions,
    directory: path.join(root, "chat"),
    homeDirectory: path.join(root, "home"),
    logError: (error) => errors.push(error),
  });
}

function git(cwd: string, ...args: string[]) {
  execFileSync(
    "git",
    ["-c", "user.name=t", "-c", "user.email=t@t.example", ...args],
    { cwd, stdio: "ignore" },
  );
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), "tako-chats-")));
  work = path.join(root, "work");
  await mkdir(work);
  await mkdir(path.join(root, "home"));
  sdk = createFakeSdk();
  errors = [];
  await open();
});

afterEach(async () => {
  await sessions.shutdown();
  await rm(root, { recursive: true, force: true });
});

describe("会話をまとめるリポジトリ", () => {
  it("中のディレクトリーと worktree を、元のリポジトリにまとめる", async () => {
    const repository = path.join(root, "repo");
    const nested = path.join(repository, "src", "deep");
    await mkdir(nested, { recursive: true });
    git(repository, "init", "-q");
    git(repository, "commit", "-q", "--allow-empty", "-m", "first");
    const worktree = path.join(root, "tree");
    git(repository, "worktree", "add", "-q", worktree);
    expect(await readRepository(nested)).toBe(repository);
    expect(await readRepository(worktree)).toBe(repository);
  });

  it("git の外はそのディレクトリー、ないディレクトリーは null", async () => {
    expect(await readRepository(work)).toBe(work);
    expect(await readRepository(path.join(root, "missing"))).toBeNull();
  });
});

describe("チャットの会話", () => {
  it("始めた会話だけを最後に使った順に並べ、再起動しても残す", async () => {
    await sessions.start({
      cwd: work,
      prompt: "not a chat",
      permissionMode: null,
      settingSources: [],
    });
    const first = await chats.start({ cwd: work, text: "first" });
    const free = await chats.start({ cwd: null, text: "free" });
    expect(new Set(chats.list().map(({ id }) => id))).toEqual(
      new Set([first, free]),
    );
    expect(chats.list().find(({ id }) => id === free)).toMatchObject({
      repository: null,
      cwd: path.join(root, "chat"),
      title: "free",
      status: "running",
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
    sessions.send(first, "again");
    expect(chats.list()[0]).toMatchObject({ id: first, repository: work });

    await sessions.shutdown();
    await open();
    expect(chats.list()).toMatchObject([
      { id: first, title: "first", status: "stopped" },
      { id: free },
    ]);
  });

  it("ホームディレクトリーでは始めない", async () => {
    await expect(
      chats.start({ cwd: path.join(root, "home"), text: "x" }),
    ).rejects.toMatchObject({ code: RPC_ERROR.invalidParams });
    expect(sdk.queries).toHaveLength(0);
  });

  it("許可の確認を待つ会話に印を付ける", async () => {
    const id = await chats.start({ cwd: work, text: "run" });
    void sdk.queries[0]?.ask("Bash", { command: "ls" }, "t1");
    expect(chats.list()).toMatchObject([{ id, waiting: true }]);
  });

  it("閉じた会話を続きから開く", async () => {
    const id = await chats.start({ cwd: work, text: "first" });
    await sessions.close(id);
    expect(chats.list()).toMatchObject([
      { id, title: "first", status: "stopped" },
    ]);
    await chats.open(id);
    expect(sdk.queries.at(-1)?.options).toMatchObject({
      resume: id,
      cwd: work,
    });
    expect(chats.list()).toMatchObject([{ id, status: "idle" }]);
  });

  it("ディレクトリーがなくなった会話は、動かさずに履歴を読ませる", async () => {
    const id = await chats.start({ cwd: work, text: "first" });
    sdk.queries[0]?.emit(success);
    await settle();
    await sessions.close(id);
    sdk.histories.set(id, [
      { type: "user", uuid: "u1", message: { role: "user", content: "first" } },
    ]);
    await rename(work, path.join(root, "moved"));
    await chats.open(id);
    expect(sdk.queries).toHaveLength(1);
    const snapshot = await sessions.get(id);
    expect(snapshot.state.status).toBe("stopped");
    expect(snapshot.entries).toMatchObject([{ kind: "user", text: "first" }]);
  });

  it("claude を起動できなくても、止まった会話として開く", async () => {
    const id = await chats.start({ cwd: work, text: "first" });
    await sessions.close(id);
    sdk.executable = null;
    await chats.open(id);
    expect(chats.list()).toMatchObject([{ id, status: "stopped" }]);
    expect(errors).toHaveLength(1);
  });

  it("チャットの欄がない記録のファイルも読める", async () => {
    await sessions.shutdown();
    await writeFile(
      path.join(root, "sessions.json"),
      JSON.stringify({ version: 1, sessions: [] }),
    );
    await open();
    expect(chats.list()).toEqual([]);
    expect(errors).toEqual([]);
  });
});

describe("発言に添えた内容", () => {
  const reference = {
    plugin: "git-graph",
    attributes: { file: 'a"b.ts' },
    text: "</tako> body",
  };

  it("印を付けて Claude に渡し、記録から読み直しても同じに見せる", async () => {
    const id = await chats.start({ cwd: work, text: "what?", reference });
    const sent = `${formatTakoReference(reference)}\n\nwhat?`;
    expect(await sdk.queries[0]?.nextInput()).toBe(sent);
    expect((await sessions.get(id)).entries).toMatchObject([
      { kind: "user", text: "what?", reference },
    ]);
    expect(chats.list()[0]?.title).toBe("what?");

    await sessions.close(id);
    sdk.histories.set(id, [
      { type: "user", uuid: "u1", message: { role: "user", content: sent } },
    ]);
    await chats.open(id);
    expect((await sessions.get(id)).entries).toMatchObject([
      { kind: "user", text: "what?", reference },
    ]);
  });

  it("確認を断る理由には付けない", async () => {
    const id = await chats.start({ cwd: work, text: "run" });
    const asked = sdk.queries[0]?.ask("Bash", { command: "ls" }, "t1");
    expect(sessions.send(id, "no", [], reference)).toBe(false);
    expect(await asked).toMatchObject({ behavior: "deny", message: "no" });
    expect(sessions.send(id, "next", [], reference)).toBe(true);
  });

  it("決まりに合わない内容と、文のない発言を受け取らない", () => {
    const { params } = rpcMethods["session.send"];
    const parse = (value: object) =>
      params.safeParse({ sessionId: "s", text: "x", ...value }).success;
    expect(parse({ reference })).toBe(true);
    expect(parse({ reference, text: " " })).toBe(false);
    expect(
      parse({ reference: { ...reference, attributes: { plugin: "x" } } }),
    ).toBe(false);
    expect(parse({ reference: { ...reference, plugin: 'x"' } })).toBe(false);
    expect(
      parse({
        reference: {
          ...reference,
          text: "x".repeat(TAKO_REFERENCE_LIMIT.text + 1),
        },
      }),
    ).toBe(false);
  });
});
