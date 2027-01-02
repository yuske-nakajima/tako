import { randomUUID } from "node:crypto";
import { rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type StartResult, startServer } from "../src/server/start.js";
import type { RpcParams } from "../src/shared/rpc-contract.js";
import {
  type Connection,
  caller,
  connect,
  copyPlugin,
  link,
  TIMINGS,
  temporary,
} from "./external-stage.js";
import { createFakeSdk } from "./fake-agent.js";

const EXTERNAL = "?client=external";
const QUESTIONS = [
  {
    question: "Which one?",
    options: [{ label: "A" }, { label: "B" }],
    multiSelect: false,
  },
];

let directory: string;
let server: StartResult;
let port: number;
let call: ReturnType<typeof caller>;

async function open(
  sessionId: string | null = null,
  cwd: string | null = null,
): Promise<Connection> {
  const connection = await connect(port, EXTERNAL);
  await call("external.open", {
    connectionId: connection.id,
    client: "test",
    cwd,
    sessionId,
  });
  return connection;
}

/** 呼んだプロセスの環境を、プラグインのツールから読む。 */
async function whoami(connectionId: string, plugin = "alpha") {
  const { result } = await call("external.callTool", {
    connectionId,
    plugin,
    tool: "whoami",
    arguments: {},
    callId: randomUUID(),
  });
  return (result.content as { text: string }[])[0]?.text;
}

beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  directory = await temporary();
  await writeFile(path.join(directory, "index.html"), "<head></head>");
  server = await startServer({
    port: 0,
    fallback: true,
    runtimeFile: path.join(directory, "run", "server.json"),
    webRoot: directory,
    sdk: createFakeSdk(),
    pluginTimings: TIMINGS,
    pageGraceMs: 300,
  });
  port = server.record.port;
  call = caller(port);
});

afterEach(async () => {
  await server.close?.();
  await rm(directory, { recursive: true, force: true });
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it("全プラグインのモデル向けのツールを、宣言のまま集める", async () => {
  await link(port, await copyPlugin("alpha"));
  await link(port, await copyPlugin("beta"));
  const { id } = await open();
  const { tools } = await call("external.tools", { connectionId: id });
  expect(
    tools.map(({ plugin, definition }) => `${plugin}:${definition.name}`),
  ).toEqual([
    "alpha:whoami",
    "alpha:show_note",
    "beta:whoami",
    "beta:show_note",
  ]);
  expect(tools[1]?.definition.inputSchema).toEqual({
    type: "object",
    properties: { text: { type: "string" } },
    required: ["text"],
  });
});

it("tako のセッションは同じプラグインを直接読み込むので、一覧に重ねて出さない", async () => {
  await link(port, await copyPlugin("alpha"));
  const { sessionId } = await call("session.start", { cwd: directory });
  const count = async (id: string | null) => {
    const connection = await open(id);
    const params = { connectionId: connection.id };
    return (await call("external.tools", params)).tools.length;
  };
  expect(await count(sessionId)).toBe(0);
  expect(await count("unknown")).toBe(2);
});

it("画面専用のツール、ないツール、ないプラグインは呼べない", async () => {
  await link(port, await copyPlugin("alpha"));
  const { id } = await open();
  const params = {
    connectionId: id,
    plugin: "alpha",
    arguments: {},
    callId: randomUUID(),
  };
  for (const tool of ["echo", "missing"])
    await expect(
      call("external.callTool", { ...params, tool }),
    ).rejects.toThrow(tool);
  await expect(
    call("external.callTool", { ...params, plugin: "beta", tool: "whoami" }),
  ).rejects.toThrow("not found");
});

it("名乗っていない接続と、画面の接続からの操作を断る", async () => {
  const page = await connect(port);
  await expect(
    call("external.open", {
      connectionId: page.id,
      client: "test",
      cwd: null,
      sessionId: null,
    }),
  ).rejects.toThrow("Connection not found");
  const silent = await connect(port, EXTERNAL);
  await expect(
    call("external.tools", { connectionId: silent.id }),
  ).rejects.toThrow("Connection not found");
});

it("呼び出し元のセッションとディレクトリーだけを渡し、tako の環境を混ぜない", async () => {
  vi.stubEnv("TAKO_SESSION_ID", "leaked");
  vi.stubEnv("TAKO_SCHEDULED", "1");
  vi.stubEnv("CLAUDE_PROJECT_DIR", "/leaked");
  await link(port, await copyPlugin("alpha"));
  const { sessionId } = await call("session.start", { cwd: directory });
  const [outside, inside, unknown] = await Promise.all([
    open(null, "/srv/outside"),
    open(sessionId, "/srv/inside"),
    open("unknown"),
  ]);
  expect(await whoami(outside.id)).toBe(
    "tako session: none, scheduled: none, project: /srv/outside",
  );
  expect(await whoami(inside.id)).toBe(
    `tako session: ${sessionId}, scheduled: 0, project: /srv/inside`,
  );
  // どの回か確かめられないセッションを、利用者の会話として扱わない
  expect(await whoami(unknown.id)).toBe(
    "tako session: unknown, scheduled: 1, project: none",
  );
});

it("プラグインの増減を、外の接続にも知らせる", async () => {
  const { id, events } = await open();
  const alpha = await copyPlugin("alpha");
  await link(port, alpha);
  await vi.waitFor(() => expect(events).toContainEqual({ type: "plugins" }));
  expect(await whoami(id)).toContain("none");
  events.length = 0;
  await call("plugin.remove", { name: "alpha" });
  await vi.waitFor(() => expect(events).toContainEqual({ type: "plugins" }));
  expect((await call("external.tools", { connectionId: id })).tools).toEqual(
    [],
  );
  await expect(whoami(id)).rejects.toThrow("not found");
});

it("質問を画面に出し、答えを聞いた接続にだけ返す", async () => {
  const page = await connect(port);
  const [asker, other] = [await open(null, "/srv/app"), await open()];
  const questionId = randomUUID();
  await call("external.ask", {
    connectionId: asker.id,
    questionId,
    questions: QUESTIONS,
  });
  await vi.waitFor(() =>
    expect(page.events).toContainEqual({ type: "external" }),
  );
  const [item] = (await call("external.list", {})).items;
  expect(item).toMatchObject({
    client: "test",
    cwd: "/srv/app",
    content: { kind: "questions", state: "waiting" },
  });
  const answers = { "Which one?": "A" };
  const respond = () =>
    call("external.respond", { itemId: item?.id ?? "", answers });
  await respond();
  await vi.waitFor(() =>
    expect(asker.events).toContainEqual({
      type: "answer",
      questionId,
      state: "answered",
      answers,
    }),
  );
  expect(other.events.some(({ type }) => type === "answer")).toBe(false);
  await expect(respond()).rejects.toThrow("already");
});

it("待っている質問は、消すと断り、聞いた側が切れると取り消しになる", async () => {
  await connect(port);
  const asker = await open();
  const ask = (params: Partial<RpcParams<"external.ask">> = {}) =>
    call("external.ask", {
      connectionId: asker.id,
      questionId: randomUUID(),
      questions: QUESTIONS,
      ...params,
    });
  await ask();
  const list = async () => (await call("external.list", {})).items;
  await call("external.dismiss", { itemId: (await list())[0]?.id ?? "" });
  expect(await list()).toEqual([]);
  await vi.waitFor(() =>
    expect(asker.events).toContainEqual(
      expect.objectContaining({ type: "answer", state: "declined" }),
    ),
  );
  await ask();
  await asker.close();
  await vi.waitFor(async () =>
    expect((await list())[0]?.content).toMatchObject({ state: "canceled" }),
  );
});

it("画面がなければ質問を断り、図は次に開いたときのために残す", async () => {
  const { id } = await open();
  await expect(
    call("external.ask", {
      connectionId: id,
      questionId: randomUUID(),
      questions: QUESTIONS,
    }),
  ).rejects.toThrow("No tako page is open");
  const view = { kind: "table" as const, columns: ["a"], rows: [[1]] };
  expect(await call("external.show", { connectionId: id, view })).toEqual({
    pages: 0,
  });
  const { items } = await call("external.list", {});
  expect(items.map(({ content }) => content)).toEqual([{ kind: "view", view }]);
});

it("最後の画面が閉じて戻らなければ、待っている質問を終わらせる", async () => {
  const page = await connect(port);
  const asker = await open();
  await call("external.ask", {
    connectionId: asker.id,
    questionId: randomUUID(),
    questions: QUESTIONS,
  });
  const state = async () => (await call("external.list", {})).items[0]?.content;
  // 読み込み直した画面では、続けて答えられる
  await page.close();
  const reloaded = await connect(port);
  await new Promise((resolve) => setTimeout(resolve, 500));
  expect(await state()).toMatchObject({ state: "waiting" });
  await reloaded.close();
  await vi.waitFor(() =>
    expect(asker.events).toContainEqual(
      expect.objectContaining({ type: "answer", state: "canceled" }),
    ),
  );
  expect(await state()).toMatchObject({ state: "canceled" });
});

it("古いものから消し、待っている質問は残す", async () => {
  await connect(port);
  const { id } = await open();
  await call("external.ask", {
    connectionId: id,
    questionId: randomUUID(),
    questions: QUESTIONS,
  });
  for (let index = 0; index < 40; index += 1)
    await call("external.show", {
      connectionId: id,
      view: { kind: "table", title: `${index}`, columns: ["a"], rows: [] },
    });
  const { items } = await call("external.list", {});
  expect(items).toHaveLength(30);
  expect(items[0]?.content.kind).toBe("questions");
  expect(items.at(-1)?.content).toMatchObject({ view: { title: "39" } });
});

it("外の接続は画面として数えず、指し示しの答えを待たない", async () => {
  await link(port, await copyPlugin("alpha"));
  const { id, events } = await open();
  const { result } = await call("external.point", {
    connectionId: id,
    plugin: "alpha",
    target: "1",
  });
  expect(result).toBe("unavailable");
  expect(events.some(({ type }) => type === "point")).toBe(false);
});
