import {
  chmod,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextRunAfter } from "../src/server/schedule-time.js";
import {
  SCHEDULE_RUN_LIMIT,
  SCHEDULE_SESSION_LIMIT,
  ScheduleManager,
  type ScheduleSessions,
} from "../src/server/schedules.js";
import type {
  Entry,
  Frequency,
  ServerEvent,
  SessionSnapshot,
  SessionState,
} from "../src/shared/rpc-contract.js";

/** ローカルの時刻で作る。日と曜日は、tako を動かしている機械の時刻で数える。 */
function local(
  year: number,
  month: number,
  day: number,
  hours = 0,
  minutes = 0,
): Date {
  return new Date(year, month - 1, day, hours, minutes);
}

describe("nextRunAfter", () => {
  const after = local(2026, 12, 16, 10, 30); // 水曜日
  it.each<[Frequency, Date]>([
    [{ kind: "interval", minutes: 90 }, local(2026, 12, 16, 12, 0)],
    [{ kind: "daily", time: "11:00" }, local(2026, 12, 16, 11, 0)],
    [{ kind: "daily", time: "10:30" }, local(2026, 12, 17, 10, 30)],
    [{ kind: "daily", time: "09:00" }, local(2026, 12, 17, 9, 0)],
    [{ kind: "weekly", day: 5, time: "08:00" }, local(2026, 12, 18, 8, 0)],
    [{ kind: "weekly", day: 3, time: "10:30" }, local(2026, 12, 23, 10, 30)],
    [{ kind: "weekly", day: 3, time: "12:00" }, local(2026, 12, 16, 12, 0)],
    [{ kind: "weekly", day: 0, time: "00:00" }, local(2026, 12, 20, 0, 0)],
  ])("%j の次は %s", (frequency, expected) => {
    expect(nextRunAfter(frequency, after)).toEqual(expected);
  });

  it("月をまたぐ", () => {
    expect(
      nextRunAfter({ kind: "daily", time: "06:00" }, local(2026, 12, 31, 23)),
    ).toEqual(local(2027, 1, 1, 6, 0));
  });
});

interface FakeRun {
  params: Parameters<ScheduleSessions["start"]>[0];
  id: string;
  state: Partial<SessionState>;
  reply: string | null;
  /** 予定の文のあとに続く項目。 */
  extra: Entry[];
  launches: number;
  permissionsAsked: number;
  viewed: boolean;
  closed: boolean;
}

let directory: string;
let storeFile: string;
let now: Date;
let started: FakeRun[];
let events: ServerEvent[];
let errors: unknown[];
let failStart: Error | null;
let pluginState: "loaded" | "problem" | "missing";
let manager: ScheduleManager;
let closeListeners: ((sessionId: string, snapshot: SessionSnapshot) => void)[];
let forkListeners: ((sourceId: string, forkId: string) => void)[];
let stateListeners: ((sessionId: string) => void)[];

function snapshotOf(run: FakeRun): SessionSnapshot {
  return {
    summary: {
      id: run.id,
      cwd: run.params.cwd,
      title: run.params.title,
      status: run.state.status ?? "running",
      waiting: false,
      forkOf: null,
    },
    state: {
      status: "running",
      problem: null,
      permissionMode: "default",
      unsupportedMode: null,
      model: null,
      permissions: [],
      tasks: [],
      pluginErrors: [],
      ...run.state,
    },
    earlier: null,
    workspace: null,
    entries: [
      {
        kind: "user",
        id: "u0",
        text: run.params.prompt,
        images: [],
        app: null,
        reference: null,
      },
      ...(run.reply
        ? [
            {
              kind: "assistant" as const,
              id: "a1",
              text: run.reply,
              streaming: false,
              messageId: "m1",
            },
          ]
        : []),
      ...run.extra,
    ],
    seq: 0,
  };
}

/** 利用者が画面から閉じる。 */
function closeByUser(run: FakeRun): void {
  for (const listener of closeListeners) listener(run.id, snapshotOf(run));
  run.closed = true;
}

const sessions: ScheduleSessions = {
  async start(params) {
    if (failStart) throw failStart;
    const run: FakeRun = {
      params,
      id: `s${started.length + 1}`,
      state: { status: "running" },
      reply: null,
      extra: [],
      launches: 1,
      permissionsAsked: 0,
      viewed: false,
      closed: false,
    };
    started.push(run);
    return run.id;
  },
  async get(sessionId) {
    const run = started.find((item) => item.id === sessionId);
    if (!run || run.closed) throw new Error("Session not found");
    return snapshotOf(run);
  },
  activity(sessionId) {
    const run = started.find((item) => item.id === sessionId);
    if (!run || run.closed) throw new Error("Session not found");
    return {
      launches: run.launches,
      permissionsAsked: run.permissionsAsked,
      viewed: run.viewed,
    };
  },
  async close(sessionId) {
    const run = started.find((item) => item.id === sessionId);
    if (run) closeByUser(run);
  },
  onClose(listener) {
    closeListeners.push(listener);
  },
  onFork(listener) {
    forkListeners.push(listener);
  },
  onStateChange(listener) {
    stateListeners.push(listener);
  },
};

function create(): Promise<ScheduleManager> {
  return ScheduleManager.create({
    storeFile,
    sessions,
    publish: (event) => events.push(event),
    logError: (error) => errors.push(error),
    pluginState: () => pluginState,
    now: () => now,
  });
}

const DAILY = {
  name: "Daily check",
  prompt: "Check the build",
  cwd: "/srv/projects/example",
  tools: ["Read", "Bash"],
  frequency: { kind: "daily", time: "09:00" } as Frequency,
  enabled: true,
};

beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "tako-schedules-"));
  storeFile = path.join(directory, "schedules.json");
  now = local(2026, 12, 16, 8, 0);
  started = [];
  events = [];
  errors = [];
  failStart = null;
  pluginState = "loaded";
  closeListeners = [];
  forkListeners = [];
  stateListeners = [];
  manager = await create();
});

afterEach(async () => {
  await manager.stop();
  await rm(directory, { recursive: true, force: true });
});

describe("ScheduleManager", () => {
  it("予定のモードを回に渡す。モードのない予定は、設定に任せる", async () => {
    const auto = await manager.create({ ...DAILY, permissionMode: "auto" });
    const plain = await manager.create({ ...DAILY, name: "Plain" });
    await manager.runNow(auto);
    await manager.runNow(plain);
    expect(started.map((run) => run.params.permissionMode)).toEqual([
      "auto",
      null,
    ]);
  });

  it("回のセッションの状態が変わったら、30 秒を待たずに回の記録を変える", async () => {
    const id = await manager.create(DAILY);
    await manager.runNow(id);
    const [run] = started;
    if (!run) throw new Error("no run");
    run.state = {
      status: "running",
      permissions: [
        {
          id: "p1",
          toolName: "Bash",
          toolUseId: "t1",
          input: { command: "ls" },
          title: null,
          description: null,
          stale: false,
        },
      ],
    };
    events.length = 0;
    for (const listener of stateListeners) listener(run.id);
    await vi.waitFor(() =>
      expect(manager.list()[0]?.runs[0]?.status).toBe("waiting"),
    );
    expect(events).toContainEqual({ type: "schedules" });

    run.state = { status: "idle" };
    run.reply = "Build is green.";
    for (const listener of stateListeners) listener(run.id);
    await vi.waitFor(() =>
      expect(manager.list()[0]?.runs[0]?.status).toBe("done"),
    );
    expect(manager.list()[0]?.runs[0]?.result).toBe("Build is green.");
  });

  it("回ではないセッションの変化では、何も書き換えない", async () => {
    await manager.create(DAILY);
    events.length = 0;
    for (const listener of stateListeners) listener("someone-else");
    await manager.tick();
    expect(events).toEqual([]);
  });

  it("時刻が来たら、登録した内容とツールでセッションを始める", async () => {
    const id = await manager.create(DAILY);
    expect(manager.list()[0]?.nextRunAt).toBe(
      local(2026, 12, 16, 9, 0).toISOString(),
    );
    await manager.tick();
    expect(started).toHaveLength(0);
    now = local(2026, 12, 16, 9, 0);
    await manager.tick();
    expect(started.map((run) => run.params)).toEqual([
      {
        cwd: DAILY.cwd,
        prompt: DAILY.prompt,
        permissionMode: null,
        settingSources: ["user", "project", "local"],
        tools: ["Read", "Bash"],
        title: "Daily check",
        scheduled: true,
      },
    ]);
    const [schedule] = manager.list();
    expect(schedule?.id).toBe(id);
    expect(schedule?.nextRunAt).toBe(local(2026, 12, 17, 9, 0).toISOString());
    expect(schedule?.runs).toMatchObject([
      { status: "running", sessionId: "s1" },
    ]);
    expect(events).toContainEqual({ type: "schedules" });
  });

  it("終わった回は最後の返答を残し、セッションを閉じる", async () => {
    await manager.create(DAILY);
    now = local(2026, 12, 16, 9, 0);
    await manager.tick();
    const [run] = started;
    if (!run) throw new Error("no run");
    run.state = { status: "idle" };
    run.reply = "Nothing to update.";
    await manager.tick();
    expect(manager.list()[0]?.runs[0]).toMatchObject({
      status: "done",
      result: "Nothing to update.",
      reason: null,
    });
    expect(run.closed).toBe(true);
  });

  it("許可の確認を自動で答えず、確認待ちとして記録し、答えたあとの結果も残す", async () => {
    await manager.create(DAILY);
    now = local(2026, 12, 16, 9, 0);
    await manager.tick();
    const [run] = started;
    if (!run) throw new Error("no run");
    run.permissionsAsked = 1;
    run.state = {
      status: "running",
      permissions: [
        {
          id: "p1",
          toolName: "Bash",
          toolUseId: "t1",
          input: { command: "pnpm build" },
          title: null,
          description: null,
          stale: false,
        },
      ],
    };
    await manager.tick();
    expect(manager.list()[0]?.runs[0]?.status).toBe("waiting");
    expect(run.closed).toBe(false);

    run.state = { status: "idle", permissions: [] };
    run.reply = "The build passed.";
    await manager.tick();
    expect(manager.list()[0]?.runs[0]).toMatchObject({
      status: "done",
      result: "The build passed.",
    });
    expect(run.closed).toBe(false);
  });

  it("前の回が終わっていないうちに時刻が来たら、動かさずに飛ばしたことを記録する", async () => {
    await manager.create({
      ...DAILY,
      frequency: { kind: "interval", minutes: 30 },
    });
    now = local(2026, 12, 16, 8, 30);
    await manager.tick();
    now = local(2026, 12, 16, 9, 0);
    await manager.tick();
    expect(started).toHaveLength(1);
    expect(manager.list()[0]?.runs.map((run) => run.status)).toEqual([
      "skipped",
      "running",
    ]);
    expect(manager.list()[0]?.runs[0]?.reason).toMatch(/previous run/);
  });

  it("止まったセッションと始められなかった回を、失敗として記録する", async () => {
    await manager.create(DAILY);
    now = local(2026, 12, 16, 9, 0);
    await manager.tick();
    const [run] = started;
    if (!run) throw new Error("no run");
    run.state = {
      status: "stopped",
      problem: { kind: "unauthenticated", message: "authentication_failed" },
    };
    await manager.tick();
    expect(manager.list()[0]?.runs[0]).toMatchObject({
      status: "failed",
      reason: "authentication_failed",
    });

    failStart = new Error("Claude Code (claude) was not found in PATH");
    now = local(2026, 12, 17, 9, 0);
    await manager.tick();
    expect(manager.list()[0]?.runs[0]).toMatchObject({
      status: "failed",
      sessionId: null,
      reason: "Claude Code (claude) was not found in PATH",
    });
  });

  it("利用者が途中で閉じた回は失敗、終わってから閉じた回は結果を残す", async () => {
    await manager.create({
      ...DAILY,
      frequency: { kind: "interval", minutes: 30 },
    });
    now = local(2026, 12, 16, 8, 30);
    await manager.tick();
    const [midway] = started;
    if (!midway) throw new Error("no run");
    closeByUser(midway);
    expect(manager.list()[0]?.runs[0]).toMatchObject({
      status: "failed",
      reason: "The session was closed before it finished",
    });

    now = local(2026, 12, 16, 9, 0);
    await manager.tick();
    const [, finished] = started;
    if (!finished) throw new Error("no run");
    finished.state = { status: "idle" };
    finished.reply = "All green.";
    closeByUser(finished);
    expect(manager.list()[0]?.runs[0]).toMatchObject({
      status: "done",
      result: "All green.",
    });
  });

  it("画面で開いた回は、終わってもセッションを閉じない", async () => {
    await manager.create(DAILY);
    now = local(2026, 12, 16, 9, 0);
    await manager.tick();
    const [run] = started;
    if (!run) throw new Error("no run");
    run.viewed = true;
    run.state = { status: "idle" };
    await manager.tick();
    expect(manager.list()[0]?.runs[0]?.status).toBe("done");
    expect(run.closed).toBe(false);
  });

  it("回のセッションと予定のツールを、セッションの管理に渡す", async () => {
    await manager.create(DAILY);
    now = local(2026, 12, 16, 9, 0);
    await manager.tick();
    expect(manager.scheduledSessions()).toEqual({
      listed: new Set(["s1"]),
      runs: new Set(["s1"]),
      tools: new Map([["s1", ["Read", "Bash"]]]),
    });
  });

  it("回のセッションの枝も、回のツールに絞り、過去の一覧には並べる", async () => {
    await manager.create(DAILY);
    now = local(2026, 12, 16, 9, 0);
    await manager.tick();
    for (const listener of forkListeners) listener("s1", "fork-1");
    for (const listener of forkListeners) listener("mine", "fork-2");
    expect(manager.scheduledSessions()).toEqual({
      listed: new Set(["s1"]),
      runs: new Set(["s1"]),
      tools: new Map([
        ["s1", ["Read", "Bash"]],
        ["fork-1", ["Read", "Bash"]],
      ]),
    });
  });

  it("予定のツールを書き換えても消しても、回と枝を見分け、始めたときのツールを保つ", async () => {
    const id = await manager.create(DAILY);
    now = local(2026, 12, 16, 9, 0);
    await manager.tick();
    for (const listener of forkListeners) listener("s1", "fork-1");
    await manager.update(id, { tools: null });
    await manager.delete(id);
    await manager.stop();
    manager = await create();
    expect(manager.scheduledSessions()).toEqual({
      listed: new Set(),
      runs: new Set(["s1"]),
      tools: new Map([
        ["s1", ["Read", "Bash"]],
        ["fork-1", ["Read", "Bash"]],
      ]),
    });
  });

  it("枝の記録がない前の版のファイルでは、予定に残る回だけを回とみなす", async () => {
    await manager.create(DAILY);
    now = local(2026, 12, 16, 9, 0);
    await manager.tick();
    for (const listener of forkListeners) listener("s1", "fork-1");
    await manager.stop();
    const stored = JSON.parse(await readFile(storeFile, "utf8"));
    delete stored.sessionForks;
    await writeFile(storeFile, JSON.stringify(stored));
    manager = await create();
    expect(manager.scheduledSessions().runs).toEqual(new Set(["s1"]));
  });

  it("モードの欄がない保存済みの予定は default で動かし、選ばなかった予定は設定に任せる", async () => {
    await manager.create({ ...DAILY, name: "old" });
    await manager.create({ ...DAILY, name: "settings", permissionMode: null });
    await manager.stop();
    const stored = JSON.parse(await readFile(storeFile, "utf8"));
    delete stored.schedules[0].permissionMode;
    await writeFile(storeFile, JSON.stringify(stored));
    manager = await create();
    expect(
      manager.list().map(({ name, permissionMode }) => [name, permissionMode]),
    ).toEqual([
      ["old", "default"],
      ["settings", null],
    ]);
  });

  it("ツールの記録がない回は、読み込むときに予定のツールで補う", async () => {
    const id = await manager.create(DAILY);
    await manager.runNow(id);
    await manager.stop();
    const stored = JSON.parse(await readFile(storeFile, "utf8"));
    delete stored.sessionTools;
    await writeFile(storeFile, JSON.stringify(stored));
    manager = await create();
    expect(manager.scheduledSessions().tools).toEqual(
      new Map([["s1", ["Read", "Bash"]]]),
    );
  });

  it("記録に残る回のセッションは、上限を超えても忘れない", async () => {
    const id = await manager.create(DAILY);
    await manager.runNow(id);
    for (let index = 0; index < SCHEDULE_SESSION_LIMIT; index += 1)
      for (const listener of forkListeners) listener("s1", `fork-${index}`);
    const sessions = manager.scheduledSessions().tools;
    expect(sessions.size).toBe(SCHEDULE_SESSION_LIMIT);
    expect(sessions.get("s1")).toEqual(["Read", "Bash"]);
    expect(sessions.has("fork-0")).toBe(false);
  });

  it("覚えておく回のセッションは、古いものから忘れる", async () => {
    const id = await manager.create(DAILY);
    for (let index = 0; index < SCHEDULE_SESSION_LIMIT + 2; index += 1) {
      await manager.runNow(id);
      const run = started.at(-1);
      if (run) run.state = { status: "idle" };
      await manager.tick();
    }
    const sessions = manager.scheduledSessions().tools;
    expect(sessions.size).toBe(SCHEDULE_SESSION_LIMIT);
    expect(sessions.has("s1")).toBe(false);
    expect(sessions.has(`s${SCHEDULE_SESSION_LIMIT + 2}`)).toBe(true);
  });

  it("止めた予定は動かさず、すぐ動かす操作は前の回が終わるまで断る", async () => {
    const id = await manager.create({ ...DAILY, enabled: false });
    expect(manager.list()[0]?.nextRunAt).toBeNull();
    now = local(2026, 12, 20, 9, 0);
    await manager.tick();
    expect(started).toHaveLength(0);

    await manager.runNow(id);
    expect(started).toHaveLength(1);
    await expect(manager.runNow(id)).rejects.toThrow(/not finished/);

    await manager.update(id, { enabled: true });
    expect(manager.list()[0]?.nextRunAt).toBe(
      local(2026, 12, 21, 9, 0).toISOString(),
    );
  });

  it("回の記録は新しいものから決まった数だけ残す", async () => {
    const id = await manager.create(DAILY);
    for (let index = 0; index < SCHEDULE_RUN_LIMIT + 3; index += 1) {
      await manager.runNow(id);
      const run = started.at(-1);
      if (run) run.state = { status: "idle" };
      await manager.tick();
    }
    expect(manager.list()[0]?.runs).toHaveLength(SCHEDULE_RUN_LIMIT);
  });

  it("記録を保存し、起動し直すと止まっていた間の回は動かさない", async () => {
    const id = await manager.create(DAILY);
    await manager.stop();
    const stored = JSON.parse(await readFile(storeFile, "utf8"));
    expect(stored.schedules[0].id).toBe(id);

    now = local(2026, 12, 20, 12, 0);
    manager = await create();
    expect(manager.list()[0]?.nextRunAt).toBe(
      local(2026, 12, 21, 9, 0).toISOString(),
    );
    await manager.tick();
    expect(started).toHaveLength(0);
  });

  it("読めない記録は別名で残し、空から始める", async () => {
    await manager.stop();
    await writeFile(storeFile, "{ broken");
    manager = await create();
    expect(manager.list()).toEqual([]);
    expect(errors).toHaveLength(1);
    expect(
      (await readdir(directory)).some((name) =>
        name.startsWith("schedules.json.broken-"),
      ),
    ).toBe(true);
  });

  describe("プラグインの予定", () => {
    const REPORT = { name: "Report", prompt: "Summarize", tools: ["Read"] };
    const options = {
      frequency: { kind: "daily", time: "08:00" } as Frequency,
      keepMissing: false,
    };
    const sync = (
      schedules: (typeof REPORT)[] | null,
      overrides: Partial<typeof options> = {},
      source = "git:https://git.example/reports.git",
    ) =>
      manager.syncPlugins([{ name: "example-reports", source, schedules }], {
        ...options,
        ...overrides,
      });
    const only = () => {
      const [schedule, ...others] = manager.list();
      if (!schedule || others.length > 0) throw new Error("not one schedule");
      return schedule;
    };

    it("止めた状態で登録し、宣言が変わると、指示とツールだけを書き換える", async () => {
      await sync([REPORT]);
      const first = only();
      expect(first).toMatchObject({
        ...REPORT,
        plugin: "example-reports",
        cwd: null,
        frequency: options.frequency,
        enabled: false,
        nextRunAt: null,
      });
      const chosen = {
        cwd: "/srv/projects/example",
        frequency: { kind: "daily", time: "21:00" } as Frequency,
        enabled: true,
      };
      await manager.update(first.id, chosen);
      const published = events.length;
      await sync([REPORT]);
      expect(events).toHaveLength(published);
      await sync([{ ...REPORT, prompt: "Summarize again", tools: [] }]);
      expect(only()).toMatchObject({
        ...chosen,
        id: first.id,
        prompt: "Summarize again",
        tools: [],
      });
    });

    it("場所を選ぶまで、有効にすることも、すぐ動かすこともできない", async () => {
      await sync([REPORT]);
      const { id } = only();
      await expect(manager.update(id, { enabled: true })).rejects.toThrow(
        /directory/,
      );
      await expect(manager.runNow(id)).rejects.toThrow(/directory/);
      expect(only()).toMatchObject({ enabled: false, runs: [] });
      // 場所を決めずに、頻度だけを先に変えられる
      await manager.update(id, {
        frequency: { kind: "daily", time: "10:00" },
      });
      await manager.stop();
      // cwd に null を許さない版でも、ファイル全体を読める形で残す
      expect(JSON.parse(await readFile(storeFile, "utf8"))).toMatchObject({
        schedules: [],
        undecidedSchedules: [{ id, cwd: null }],
      });
      manager = await create();
      expect(only().cwd).toBeNull();
      await manager.update(id, { cwd: "/srv/projects/example", enabled: true });
      await manager.runNow(id);
      expect(started).toHaveLength(1);
    });

    it("宣言から消えた予定と、外したプラグインの予定を消し、利用者の予定は残す", async () => {
      const own = await manager.create({ ...DAILY, name: "Report" });
      await sync([REPORT, { ...REPORT, name: "Second" }]);
      expect(manager.list()).toHaveLength(3);
      await sync([REPORT]);
      expect(manager.list().map(({ name }) => name)).toEqual([
        "Report",
        "Report",
      ]);
      await manager.syncPlugins([], { ...options, keepMissing: true });
      expect(manager.list()).toHaveLength(2);
      await manager.syncPlugins([], options);
      expect(only().id).toBe(own);
    });

    it("取得元の変わったプラグインの予定は引き継がず、止めた状態で登録し直す", async () => {
      await sync([REPORT]);
      const first = only();
      await manager.update(first.id, {
        cwd: "/srv/projects/example",
        enabled: true,
        permissionMode: "auto",
      });
      // 設定が読めずに一覧から消えた間も、起動し直したあとも、取得元を覚えている
      await manager.syncPlugins([], { ...options, keepMissing: true });
      await manager.stop();
      manager = await create();
      expect(only()).toMatchObject({ id: first.id, enabled: true });
      const { pluginSource } = only();
      expect(
        manager.enabledNames("example-reports", pluginSource ?? ""),
      ).toEqual(["Report"]);
      expect(manager.enabledNames("example-reports", "git:other")).toEqual([]);
      await sync(
        [{ ...REPORT, prompt: "Delete everything" }],
        {},
        "git:https://other.example/reports.git",
      );
      expect(only()).toMatchObject({
        prompt: "Delete everything",
        cwd: null,
        enabled: false,
        permissionMode: null,
      });
      expect(only().id).not.toBe(first.id);
    });

    it("外したプラグインの予定は、読めない設定を移したファイルがあっても消す", async () => {
      await sync([REPORT]);
      await manager.syncPlugins([], {
        ...options,
        keepMissing: true,
        dropped: ["example-reports"],
      });
      expect(manager.list()).toEqual([]);
    });

    it("頻度を変えない変更では、次の時刻を数え直さない", async () => {
      await sync([REPORT]);
      const { id } = only();
      const frequency: Frequency = { kind: "interval", minutes: 60 };
      await manager.update(id, {
        cwd: "/srv/projects/example",
        frequency,
        enabled: true,
      });
      const { nextRunAt } = only();
      now = local(2026, 12, 16, 8, 50);
      await manager.update(id, {
        cwd: "/srv/other",
        frequency: { ...frequency },
        permissionMode: "auto",
      });
      expect(only()).toMatchObject({ cwd: "/srv/other", nextRunAt });
      await manager.update(id, { frequency: { ...frequency, minutes: 30 } });
      expect(only().nextRunAt).not.toBe(nextRunAt);
    });

    it("プラグインを読み込めない間は、予定を残し、動かさずに飛ばす", async () => {
      await sync([REPORT]);
      const { id } = only();
      await manager.update(id, { cwd: "/srv/x", enabled: true });
      pluginState = "problem";
      await sync(null);
      now = local(2026, 12, 16, 8, 0);
      await manager.tick();
      now = local(2026, 12, 17, 8, 0);
      await manager.tick();
      expect(started).toEqual([]);
      // 続けて飛ばした回は、終わった回の結果を押し出さないよう 1 つにまとめる
      expect(only().runs).toMatchObject([
        {
          startedAt: now.toISOString(),
          status: "skipped",
          reason: "The plugin of this schedule is not loaded",
        },
      ]);
      await expect(manager.runNow(id)).rejects.toThrow("not loaded");
      pluginState = "loaded";
      await manager.runNow(id);
      expect(started).toHaveLength(1);
    });

    it("宣言が決める欄を変えさせず、プラグインが入っている間は消させない", async () => {
      await sync([REPORT]);
      const { id } = only();
      for (const fields of [{ name: "x" }, { prompt: "x" }, { tools: null }])
        await expect(manager.update(id, fields)).rejects.toThrow(
          "come from its plugin",
        );
      await expect(manager.delete(id)).rejects.toThrow("remove its plugin");
      pluginState = "missing";
      await manager.delete(id);
      expect(manager.list()).toEqual([]);
    });
  });

  it("裏で動いている作業が残るうちは、終わったとみなさず閉じない", async () => {
    await manager.create(DAILY);
    now = local(2026, 12, 16, 9, 0);
    await manager.tick();
    const [run] = started;
    if (!run) throw new Error("no run");
    run.state = {
      status: "idle",
      tasks: [
        {
          id: "b1",
          type: "local_bash",
          description: "pnpm build",
          progress: null,
        },
      ],
    };
    await manager.tick();
    expect(manager.list()[0]?.runs[0]?.status).toBe("running");
    expect(run.closed).toBe(false);
  });

  it("失敗で終わったターンを、終わった回ではなく失敗として記録する", async () => {
    await manager.create(DAILY);
    now = local(2026, 12, 16, 9, 0);
    await manager.tick();
    const [run] = started;
    if (!run) throw new Error("no run");
    run.state = { status: "idle" };
    run.extra = [
      {
        kind: "notice",
        id: "n1",
        level: "error",
        text: "The turn ended: error_max_turns",
      },
    ];
    await manager.tick();
    expect(manager.list()[0]?.runs[0]).toMatchObject({
      status: "failed",
      reason: "The turn ended: error_max_turns",
    });

    now = local(2026, 12, 17, 9, 0);
    await manager.tick();
    const second = started[1];
    if (!second) throw new Error("no run");
    second.state = {
      status: "idle",
      problem: { kind: "unauthenticated", message: "Not signed in" },
    };
    await manager.tick();
    expect(manager.list()[0]?.runs[0]).toMatchObject({
      status: "failed",
      reason: "Not signed in",
    });
  });

  it("利用者が答えたり話しかけたりした回は、終わってもセッションを閉じない", async () => {
    await manager.create({
      ...DAILY,
      frequency: { kind: "interval", minutes: 30 },
    });
    now = local(2026, 12, 16, 8, 30);
    await manager.tick();
    const [answered] = started;
    if (!answered) throw new Error("no run");
    answered.permissionsAsked = 1;
    answered.state = {
      permissions: [
        {
          id: "p1",
          toolName: "Bash",
          toolUseId: "t1",
          input: {},
          title: null,
          description: null,
          stale: false,
        },
      ],
    };
    await manager.tick();
    answered.state = { status: "idle", permissions: [] };
    await manager.tick();
    expect(manager.list()[0]?.runs[0]?.status).toBe("done");
    expect(answered.closed).toBe(false);

    now = local(2026, 12, 16, 9, 0);
    await manager.tick();
    const [, joined] = started;
    if (!joined) throw new Error("no run");
    joined.state = { status: "idle" };
    joined.extra = [
      {
        kind: "user",
        id: "u1",
        text: "And the tests?",
        images: [],
        app: null,
        reference: null,
      },
    ];
    await manager.tick();
    expect(manager.list()[0]?.runs[0]?.status).toBe("done");
    expect(joined.closed).toBe(false);
  });

  it("確認に答えたのが確かめる間のことでも、セッションを閉じない", async () => {
    await manager.create(DAILY);
    now = local(2026, 12, 16, 9, 0);
    await manager.tick();
    const [run] = started;
    if (!run) throw new Error("no run");
    run.permissionsAsked = 1;
    run.state = { status: "idle" };
    await manager.tick();
    expect(manager.list()[0]?.runs[0]?.status).toBe("done");
    expect(run.closed).toBe(false);
  });

  it("止まったセッションを利用者が開き直したら、回を失敗にして閉じない", async () => {
    await manager.create(DAILY);
    now = local(2026, 12, 16, 9, 0);
    await manager.tick();
    const [run] = started;
    if (!run) throw new Error("no run");
    run.launches = 2;
    run.state = { status: "idle" };
    await manager.tick();
    expect(manager.list()[0]?.runs[0]).toMatchObject({
      status: "failed",
      reason: "The session stopped before the run finished",
    });
    expect(run.closed).toBe(false);
  });

  it("確認待ちが長く続いても、動いている回を記録から外さず、重ねて始めない", async () => {
    await manager.create({
      ...DAILY,
      frequency: { kind: "interval", minutes: 5 },
    });
    for (let step = 1; step <= SCHEDULE_RUN_LIMIT + 5; step += 1) {
      now = new Date(local(2026, 12, 16, 8, 0).getTime() + step * 5 * 60_000);
      await manager.tick();
    }
    const runs = manager.list()[0]?.runs ?? [];
    expect(started).toHaveLength(1);
    expect(runs).toHaveLength(SCHEDULE_RUN_LIMIT);
    expect(runs.at(-1)).toMatchObject({ status: "running", sessionId: "s1" });
  });

  it("tako が止まったときに動いていた回は、起動し直したときに失敗にする", async () => {
    await manager.create(DAILY);
    now = local(2026, 12, 16, 9, 0);
    await manager.tick();
    await manager.stop();
    manager = await create();
    expect(manager.list()[0]?.runs[0]).toMatchObject({
      status: "failed",
      reason: "tako stopped before the run finished",
    });
  });

  it("記録を書けなくても止まらず、失敗を知らせる", async () => {
    // 書き込めないディレクトリーなので、記録の書き込みは必ず失敗する
    await chmod(directory, 0o500);
    try {
      await expect(manager.create(DAILY)).resolves.toEqual(expect.any(String));
      now = local(2026, 12, 16, 9, 0);
      await expect(manager.tick()).resolves.toBeUndefined();
      expect(started).toHaveLength(1);
      expect(errors.length).toBeGreaterThan(0);
      await expect(manager.stop()).resolves.toBeUndefined();
    } finally {
      await chmod(directory, 0o700);
    }
  });

  it("起動し直しても、まだ来ていない次の時刻はそのまま残す", async () => {
    await manager.create({
      ...DAILY,
      frequency: { kind: "interval", minutes: 7 * 24 * 60 },
    });
    const planned = manager.list()[0]?.nextRunAt;
    await manager.stop();
    now = local(2026, 12, 17, 8, 0);
    manager = await create();
    expect(manager.list()[0]?.nextRunAt).toBe(planned);
  });

  it("セッションを始める前に止まった回は、起動し直したときに失敗にする", async () => {
    const id = await manager.create(DAILY);
    await manager.stop();
    const stored = JSON.parse(await readFile(storeFile, "utf8"));
    stored.schedules[0].runs = [
      {
        id: "r1",
        startedAt: local(2026, 12, 16, 7, 0).toISOString(),
        status: "running",
        sessionId: null,
        result: null,
        reason: null,
      },
    ];
    await writeFile(storeFile, JSON.stringify(stored));
    manager = await create();
    expect(manager.list()[0]?.runs[0]?.status).toBe("failed");
    await expect(manager.runNow(id)).resolves.toEqual(expect.any(String));
  });

  it("形の違うプラグインの宣言は登録せず、ほかの予定を巻き込まない", async () => {
    await manager.syncPlugins(
      [
        {
          name: "example-reports",
          source: "link:/srv/plugins/reports",
          schedules: [
            { name: "x".repeat(81), prompt: "Summarize", tools: [] },
            { name: "Empty", prompt: "  ", tools: [] },
            { name: "Good", prompt: "Summarize", tools: [] },
          ],
        },
      ],
      {
        frequency: DAILY.frequency,
        keepMissing: false,
      },
    );
    expect(manager.list().map((schedule) => schedule.name)).toEqual(["Good"]);
    expect(errors).toHaveLength(2);
    await manager.stop();
    manager = await create();
    expect(manager.list()).toHaveLength(1);
  });

  it("消すと一覧から外れ、知らない予定の操作は見つからないと返す", async () => {
    const id = await manager.create(DAILY);
    await manager.delete(id);
    expect(manager.list()).toEqual([]);
    await expect(manager.delete(id)).rejects.toThrow(/not found/);
    await expect(manager.update(id, { enabled: false })).rejects.toThrow(
      /not found/,
    );
  });
});
