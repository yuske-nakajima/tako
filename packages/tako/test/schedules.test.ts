import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { nextRunAfter } from "../src/server/schedule-time.js";
import {
  SCHEDULE_RUN_LIMIT,
  ScheduleManager,
  type ScheduleSessions,
} from "../src/server/schedules.js";
import type {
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
  closed: boolean;
}

let directory: string;
let storeFile: string;
let now: Date;
let started: FakeRun[];
let events: ServerEvent[];
let errors: unknown[];
let failStart: Error | null;
let manager: ScheduleManager;

const sessions: ScheduleSessions = {
  async start(params) {
    if (failStart) throw failStart;
    const run: FakeRun = {
      params,
      id: `s${started.length + 1}`,
      state: { status: "running" },
      reply: null,
      closed: false,
    };
    started.push(run);
    return run.id;
  },
  async get(sessionId) {
    const run = started.find((item) => item.id === sessionId);
    if (!run || run.closed) throw new Error("Session not found");
    const snapshot: SessionSnapshot = {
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
        permissions: [],
        tasks: [],
        ...run.state,
      },
      entries: run.reply
        ? [
            {
              kind: "assistant",
              id: "a1",
              text: run.reply,
              streaming: false,
              messageId: "m1",
            },
          ]
        : [],
      seq: 0,
    };
    return snapshot;
  },
  async close(sessionId) {
    const run = started.find((item) => item.id === sessionId);
    if (run) run.closed = true;
  },
};

function create(): Promise<ScheduleManager> {
  return ScheduleManager.create({
    storeFile,
    sessions,
    publish: (event) => events.push(event),
    logError: (error) => errors.push(error),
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
  manager = await create();
});

afterEach(async () => {
  await manager.stop();
  await rm(directory, { recursive: true, force: true });
});

describe("ScheduleManager", () => {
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
        permissionMode: "default",
        settingSources: ["user", "project", "local"],
        tools: ["Read", "Bash"],
        title: "Daily check",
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

  it("許可の確認を自動で答えず、確認待ちとして記録し、終わったら結果を残して閉じる", async () => {
    await manager.create(DAILY);
    now = local(2026, 12, 16, 9, 0);
    await manager.tick();
    const [run] = started;
    if (!run) throw new Error("no run");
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
    expect(run.closed).toBe(true);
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

  it("利用者が先に閉じた回を、失敗として記録する", async () => {
    await manager.create(DAILY);
    now = local(2026, 12, 16, 9, 0);
    await manager.tick();
    if (started[0]) started[0].closed = true;
    await manager.tick();
    expect(manager.list()[0]?.runs[0]?.status).toBe("failed");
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

  it("プラグインの宣言から、止めた状態で登録し、登録し直すと内容だけを書き換える", async () => {
    const defaults = {
      cwd: "/srv/projects/example",
      frequency: { kind: "daily", time: "08:00" } as Frequency,
    };
    await manager.registerPluginSchedules(
      "example-reports",
      [{ name: "Weekly report", prompt: "Summarize", tools: ["Read"] }],
      defaults,
    );
    const [first] = manager.list();
    expect(first).toMatchObject({
      name: "Weekly report",
      plugin: "example-reports",
      enabled: false,
      nextRunAt: null,
      tools: ["Read"],
    });
    if (!first) throw new Error("no schedule");
    await manager.update(first.id, { enabled: true });
    await manager.registerPluginSchedules(
      "example-reports",
      [{ name: "Weekly report", prompt: "Summarize again", tools: [] }],
      defaults,
    );
    expect(manager.list()).toHaveLength(1);
    expect(manager.list()[0]).toMatchObject({
      id: first.id,
      prompt: "Summarize again",
      tools: [],
      enabled: true,
    });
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
