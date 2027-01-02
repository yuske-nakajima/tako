import { randomUUID } from "node:crypto";
import { readFile, rename } from "node:fs/promises";
import type { PluginSchedule } from "@yuske-nakajima/tako-plugin-kit";
import { z } from "zod";
import {
  type Frequency,
  type PermissionMode,
  RPC_ERROR,
  type Schedule,
  type ScheduleRun,
  type ServerEvent,
  type SessionSnapshot,
  scheduleFields,
  scheduleSchema,
} from "../shared/rpc-contract.js";
import { CommandError } from "./command-error.js";
import type { PluginSchedules } from "./plugins.js";
import { nextRunAfter } from "./schedule-time.js";
import { writeJsonFile } from "./session-store.js";
import {
  DEFAULT_SETTING_SOURCES,
  type ScheduledSessions,
  type SessionActivity,
} from "./sessions.js";

/** 1 つの予定に残す、新しい順の回の数。 */
export const SCHEDULE_RUN_LIMIT = 20;
/** 終わった回に残す、最後の返答の文字数。 */
export const SCHEDULE_RESULT_LIMIT = 4_000;
/** 予定の時刻と、動いている回の様子を確かめる間隔。 */
const TICK_MS = 30_000;
const NO_DIRECTORY = "Choose a directory for this schedule first";
const PLUGIN_NOT_LOADED = "The plugin of this schedule is not loaded";

/** 定期実行が使う、セッションの管理の機能。 */
export interface ScheduleSessions {
  start(params: {
    cwd: string;
    prompt: string;
    /** null は、設定の permissions.defaultMode に任せる。 */
    permissionMode: PermissionMode | null;
    settingSources: typeof DEFAULT_SETTING_SOURCES;
    tools: string[] | null;
    title: string;
    scheduled: true;
  }): Promise<string>;
  get(sessionId: string, options: { view: false }): Promise<SessionSnapshot>;
  activity(sessionId: string): SessionActivity;
  close(sessionId: string): Promise<void>;
  onClose(
    listener: (sessionId: string, snapshot: SessionSnapshot) => void,
  ): void;
  onFork(listener: (sourceId: string, forkId: string) => void): void;
  onStateChange(listener: (sessionId: string) => void): void;
}

export interface ScheduleManagerOptions {
  storeFile: string;
  sessions: ScheduleSessions;
  publish: (event: ServerEvent) => void;
  logError: (error: unknown) => void;
  /** problem は、入っているが、読み込めないか取得元が違う。 */
  pluginState: (
    name: string,
    source: string | null,
  ) => "loaded" | "problem" | "missing";
  now?: () => Date;
}

export type ScheduleFields = Pick<
  Schedule,
  "name" | "prompt" | "tools" | "frequency" | "enabled" | "permissionMode"
> & { cwd: string };

/** 使えるツールを覚えておく、回のセッションの数。古いものから忘れる。 */
export const SCHEDULE_SESSION_LIMIT = 1_000;

const fileSchema = z.object({
  version: z.literal(1),
  schedules: z.array(scheduleSchema),
  /**
   * 場所の決まっていない予定。cwd に null を許さない v0.5.0 は、schedules に 1 つでも混ざると
   * ファイル全体を読めないので、分けて書く。
   */
  undecidedSchedules: z.array(scheduleSchema).default([]),
  /** 回のセッションと、始めたときの使えるツール。予定を消しても残す。 */
  sessionTools: z
    .array(z.tuple([z.string(), z.array(z.string()).nullable()]))
    .default([]),
  /** sessionTools のうち、回ではなく、利用者が回から作った枝。v0.13.0 までの記録にはない。 */
  sessionForks: z.array(z.string()).optional(),
});
type StoreFile = z.infer<typeof fileSchema>;

function notFound(): CommandError {
  return new CommandError(RPC_ERROR.notFound, "Schedule not found");
}

function isActive(run: ScheduleRun): boolean {
  return run.status === "running" || run.status === "waiting";
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 最後の返答。結果として残す。 */
function lastReply(snapshot: SessionSnapshot): string | null {
  for (let index = snapshot.entries.length - 1; index >= 0; index -= 1) {
    const entry = snapshot.entries[index];
    if (entry?.kind === "assistant" && entry.text.trim())
      return entry.text.slice(0, SCHEDULE_RESULT_LIMIT);
  }
  return null;
}

/** 最後に送った文のあとに出た、ターンの失敗の知らせ。 */
function turnError(snapshot: SessionSnapshot): string | null {
  for (let index = snapshot.entries.length - 1; index >= 0; index -= 1) {
    const entry = snapshot.entries[index];
    if (entry?.kind === "user") return null;
    if (entry?.kind === "notice" && entry.level === "error") return entry.text;
  }
  return null;
}

/** 予定の文のほかに、利用者が送った文があるか。 */
function userJoined(snapshot: SessionSnapshot): boolean {
  return snapshot.entries.filter((entry) => entry.kind === "user").length > 1;
}

/** プラグインの宣言を、記録の形に合うものだけ受け取る。 */
const pluginItemSchema = z.object({
  name: scheduleFields.name,
  prompt: scheduleFields.prompt,
  tools: scheduleFields.tools,
});

/**
 * 定期実行の予定を持ち、時刻が来たらセッションを始めて、結果を記録する。
 * 許可の確認は自動で答えず、セッションの確認待ちとして残す。
 */
export class ScheduleManager {
  readonly #options: ScheduleManagerOptions;
  readonly #schedules = new Map<string, Schedule>();
  #timer: NodeJS.Timeout | null = null;
  #ticking: Promise<void> | null = null;
  /** 時刻の確かめと、回のセッションの変化に合わせた確かめを、1 つずつ動かす順番待ち。 */
  #queue: Promise<void> = Promise.resolve();
  #saving: Promise<void> = Promise.resolve();
  /** 回を始めたときの、セッションのプロセスの起動回数。違えば利用者が開き直している。 */
  readonly #launches = new Map<string, number>();
  /** 回のセッションと、始めたときの使えるツール。古い順。 */
  readonly #sessionTools = new Map<string, string[] | null>();
  /** #sessionTools のうち、回ではなく枝のもの。 */
  readonly #sessionForks = new Set<string>();

  private constructor(options: ScheduleManagerOptions) {
    this.#options = options;
  }

  /** 記録を読む。読めない記録は別名で残し、空から始める。 */
  static async create(
    options: ScheduleManagerOptions,
  ): Promise<ScheduleManager> {
    const manager = new ScheduleManager(options);
    options.sessions.onClose((sessionId, snapshot) =>
      manager.#sessionClosed(sessionId, snapshot),
    );
    options.sessions.onFork((sourceId, forkId) =>
      manager.#forked(sourceId, forkId),
    );
    options.sessions.onStateChange((sessionId) =>
      manager.#sessionChanged(sessionId),
    );
    const now = manager.#now();
    const stored = await manager.#read();
    for (const [sessionId, tools] of stored.sessionTools)
      manager.#sessionTools.set(sessionId, tools);
    const listed = new Set(
      stored.schedules.flatMap(({ runs }) => runs.map((run) => run.sessionId)),
    );
    // 枝の記録がなければ、予定に残る回のほかは枝とみなす。利用者の会話を、回として断らせない
    const forks =
      stored.sessionForks ??
      [...manager.#sessionTools.keys()].filter((id) => !listed.has(id));
    for (const sessionId of forks) manager.#sessionForks.add(sessionId);
    // 記録に残る回は、ツールの記録がなければ予定のツールで補う
    for (const schedule of stored.schedules)
      for (const run of schedule.runs)
        if (run.sessionId && !manager.#sessionTools.has(run.sessionId))
          manager.#sessionTools.set(run.sessionId, schedule.tools);
    for (const schedule of stored.schedules) {
      // モードの欄がない予定は default で動いていたので、設定のモードに変わらないよう default にする
      if (schedule.permissionMode === undefined)
        schedule.permissionMode = "default";
      // tako が止まっていた間に過ぎた回は、後から動かさない
      if (!schedule.enabled) schedule.nextRunAt = null;
      else if (!schedule.nextRunAt || new Date(schedule.nextRunAt) <= now)
        schedule.nextRunAt = nextRunAfter(
          schedule.frequency,
          now,
        ).toISOString();
      // tako が止まるとセッションのプロセスも終わるので、動いていた回は続かない
      for (const run of schedule.runs)
        if (isActive(run)) {
          run.status = "failed";
          run.reason = run.sessionId
            ? "tako stopped before the run finished"
            : "tako stopped before the run started";
        }
      manager.#schedules.set(schedule.id, schedule);
    }
    return manager;
  }

  #now(): Date {
    return this.#options.now?.() ?? new Date();
  }

  async #read(): Promise<StoreFile> {
    const empty: StoreFile = {
      version: 1,
      schedules: [],
      undecidedSchedules: [],
      sessionTools: [],
      sessionForks: [],
    };
    let text: string;
    try {
      text = await readFile(this.#options.storeFile, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return empty;
      throw error;
    }
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      value = undefined;
    }
    const parsed = fileSchema.safeParse(value);
    if (parsed.success) {
      const { schedules, undecidedSchedules } = parsed.data;
      return {
        ...parsed.data,
        schedules: [...schedules, ...undecidedSchedules],
      };
    }
    const broken = `${this.#options.storeFile}.broken-${Date.now()}`;
    await rename(this.#options.storeFile, broken);
    this.#options.logError(
      new Error(`定期実行の記録を読めないので、${broken} に移しました`),
    );
    return empty;
  }

  /** 書き込みの失敗は記録だけにする。次の変化で書き直す。 */
  #save(): Promise<void> {
    this.#saving = this.#saving.then(() => {
      const schedules = [...this.#schedules.values()];
      return writeJsonFile(this.#options.storeFile, {
        version: 1,
        schedules: schedules.filter(({ cwd }) => cwd !== null),
        undecidedSchedules: schedules.filter(({ cwd }) => cwd === null),
        sessionTools: [...this.#sessionTools],
        sessionForks: [...this.#sessionForks],
      } satisfies StoreFile).catch((error) => this.#options.logError(error));
    });
    return this.#saving;
  }

  async #changed(): Promise<void> {
    this.#options.publish({ type: "schedules" });
    await this.#save();
  }

  #get(scheduleId: string): Schedule {
    const schedule = this.#schedules.get(scheduleId);
    if (!schedule) throw notFound();
    return schedule;
  }

  /** 予定の時刻を、30 秒ごとに確かめ始める。 */
  start(): void {
    this.#timer ??= setInterval(() => void this.tick(), TICK_MS);
    this.#timer.unref();
  }

  async stop(): Promise<void> {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    await this.#ticking;
    await this.#queue;
    await this.#saving;
  }

  list(): Schedule[] {
    return [...this.#schedules.values()];
  }

  /**
   * 記録に残る回のセッションと、回とその枝の使えるツール。
   * ツールは予定を消しても残し、開き直したときに絞り続ける。
   */
  scheduledSessions(): ScheduledSessions {
    const listed = new Set<string>();
    for (const schedule of this.#schedules.values())
      for (const run of schedule.runs)
        if (run.sessionId) listed.add(run.sessionId);
    const runs = new Set(
      [...this.#sessionTools.keys()].filter(
        (id) => !this.#sessionForks.has(id),
      ),
    );
    return { listed, runs, tools: new Map(this.#sessionTools) };
  }

  /** 回のセッションの枝も、回のツールに絞る。 */
  #forked(sourceId: string, forkId: string): void {
    if (!this.#sessionTools.has(sourceId)) return;
    this.#sessionForks.add(forkId);
    this.#rememberSession(forkId, this.#sessionTools.get(sourceId) ?? null);
    void this.#save();
  }

  /** 新しいものを末尾に置き、上限を超えたら古いものから忘れる。記録に残る回は忘れない。 */
  #rememberSession(sessionId: string, tools: string[] | null): void {
    this.#sessionTools.delete(sessionId);
    this.#sessionTools.set(sessionId, tools);
    const listed = this.scheduledSessions().listed;
    for (const oldest of [...this.#sessionTools.keys()]) {
      if (this.#sessionTools.size <= SCHEDULE_SESSION_LIMIT) break;
      if (listed.has(oldest)) continue;
      this.#sessionTools.delete(oldest);
      this.#sessionForks.delete(oldest);
    }
  }

  /**
   * 回のセッションで、確認が出た・答えた・ターンが終わった。30 秒を待たずに回の状態を変える。
   * 時刻の確かめと重ならないよう、同じ順番待ちに並べる。
   */
  #sessionChanged(sessionId: string): void {
    const run = [...this.#schedules.values()]
      .flatMap((schedule) => schedule.runs)
      .find((item) => item.sessionId === sessionId && isActive(item));
    if (!run) return;
    void this.#serial(async () => {
      if (isActive(run) && (await this.#follow(run))) await this.#changed();
    }).catch((error) => this.#options.logError(error));
  }

  #serial(task: () => Promise<void>): Promise<void> {
    const next = this.#queue.then(task);
    this.#queue = next.catch(() => {});
    return next;
  }

  /** 利用者がセッションを先に閉じた。閉じる直前の様子で、回を締める。 */
  #sessionClosed(sessionId: string, snapshot: SessionSnapshot): void {
    const run = [...this.#schedules.values()]
      .flatMap((schedule) => schedule.runs)
      .find((item) => item.sessionId === sessionId && isActive(item));
    if (!run) return;
    this.#launches.delete(run.id);
    if (!this.#settle(run, snapshot)) {
      run.status = "failed";
      run.reason = "The session was closed before it finished";
    }
    void this.#changed().catch((error) => this.#options.logError(error));
  }

  /**
   * 終わったターンなら、結果を記録する。
   * @returns 終わっていたか
   */
  #settle(run: ScheduleRun, snapshot: SessionSnapshot): boolean {
    const { state } = snapshot;
    if (
      state.status !== "idle" ||
      state.tasks.length > 0 ||
      state.permissions.some((request) => !request.stale)
    )
      return false;
    const failure = state.problem?.message ?? turnError(snapshot);
    run.status = failure ? "failed" : "done";
    run.reason = failure;
    run.result = lastReply(snapshot);
    return true;
  }

  async create(
    fields: ScheduleFields,
    plugin: string | null = null,
  ): Promise<string> {
    const schedule: Schedule = {
      id: randomUUID(),
      ...fields,
      permissionMode: fields.permissionMode ?? null,
      plugin,
      pluginSource: null,
      nextRunAt: this.#nextRunAt(fields.frequency, fields.enabled),
      runs: [],
    };
    this.#schedules.set(schedule.id, schedule);
    await this.#changed();
    return schedule.id;
  }

  #nextRunAt(frequency: Frequency, enabled: boolean): string | null {
    return enabled ? nextRunAfter(frequency, this.#now()).toISOString() : null;
  }

  async update(
    scheduleId: string,
    fields: Partial<ScheduleFields>,
  ): Promise<void> {
    const current = this.#get(scheduleId);
    if (
      current.plugin !== null &&
      (fields.name !== undefined ||
        fields.prompt !== undefined ||
        fields.tools !== undefined)
    )
      throw new CommandError(
        RPC_ERROR.conflict,
        "The name, prompt, and tools of this schedule come from its plugin",
      );
    const next = { ...current, ...fields };
    if (next.enabled && next.cwd === null)
      throw new CommandError(RPC_ERROR.conflict, NO_DIRECTORY);
    // 頻度も有効かどうかも同じなら、次の時刻を数え直さない
    if (
      JSON.stringify(next.frequency) !== JSON.stringify(current.frequency) ||
      next.enabled !== current.enabled
    )
      next.nextRunAt = this.#nextRunAt(next.frequency, next.enabled);
    this.#schedules.set(scheduleId, next);
    await this.#changed();
  }

  /** 動いている回のセッションは閉じない。利用者が一覧から続けられる。 */
  async delete(scheduleId: string): Promise<void> {
    const schedule = this.#get(scheduleId);
    if (
      schedule.plugin !== null &&
      this.#options.pluginState(schedule.plugin, schedule.pluginSource) !==
        "missing"
    )
      throw new CommandError(
        RPC_ERROR.conflict,
        "This schedule goes away when you remove its plugin",
      );
    this.#forget(schedule);
    await this.#changed();
  }

  /** 予定の時刻を待たずに動かす。 */
  async runNow(scheduleId: string): Promise<string> {
    const schedule = this.#get(scheduleId);
    if (schedule.runs.some(isActive))
      throw new CommandError(
        RPC_ERROR.conflict,
        "The previous run has not finished",
      );
    if (schedule.cwd === null)
      throw new CommandError(RPC_ERROR.conflict, NO_DIRECTORY);
    if (!this.#loaded(schedule))
      throw new CommandError(RPC_ERROR.conflict, PLUGIN_NOT_LOADED);
    const run = await this.#run(schedule);
    await this.#changed();
    return run.id;
  }

  /**
   * プラグインの予定を、宣言にそろえる。宣言は頻度と cwd を持たないので、渡した頻度で、
   * 場所を決めずに、止めた状態で登録する。同じプラグインの同じ名前の予定は、指示とツールだけを書き換える。
   * 取得元が違えば、別の作者の指示が有効のまま動かないよう、止めた状態で登録し直す。
   * 宣言から消えた予定と、一覧にないプラグインの予定は消す。読み込めないプラグインの予定は残す。
   */
  async syncPlugins(
    plugins: readonly PluginSchedules[],
    {
      keepMissing,
      dropped = [],
      frequency,
    }: {
      frequency: Frequency;
      /** 一覧にないプラグインの予定を残す。 */
      keepMissing: boolean;
      /** 外したプラグイン。keepMissing でも予定を消す。 */
      dropped?: readonly string[];
    },
  ): Promise<void> {
    let changed = false;
    const declared = new Map(
      plugins.map(({ name, source, schedules }) => [
        name,
        { source, items: schedules && this.#declaredItems(name, schedules) },
      ]),
    );
    for (const schedule of [...this.#schedules.values()]) {
      if (schedule.plugin === null) continue;
      const found = declared.get(schedule.plugin);
      const keep =
        !dropped.includes(schedule.plugin) &&
        (found === undefined
          ? keepMissing
          : found.items === null ||
            (found.source === schedule.pluginSource &&
              found.items.some(({ name }) => name === schedule.name)));
      if (keep) continue;
      this.#forget(schedule);
      changed = true;
    }
    for (const [plugin, { source, items }] of declared)
      for (const item of items ?? []) {
        const existing = [...this.#schedules.values()].find(
          (schedule) =>
            schedule.plugin === plugin && schedule.name === item.name,
        );
        if (existing) {
          if (
            existing.prompt === item.prompt &&
            JSON.stringify(existing.tools) === JSON.stringify(item.tools)
          )
            continue;
          this.#schedules.set(existing.id, {
            ...existing,
            prompt: item.prompt,
            tools: item.tools,
          });
        } else {
          const id = randomUUID();
          this.#schedules.set(id, {
            id,
            ...item,
            cwd: null,
            frequency,
            enabled: false,
            permissionMode: null,
            plugin,
            pluginSource: source,
            nextRunAt: null,
            runs: [],
          });
        }
        changed = true;
      }
    if (changed) await this.#changed();
  }

  #declaredItems(plugin: string, schedules: PluginSchedule[]) {
    return schedules.flatMap((declared) => {
      const parsed = pluginItemSchema.safeParse(declared);
      if (parsed.success) return [parsed.data];
      this.#options.logError(
        new Error(
          `${plugin} の定期実行の宣言 ${JSON.stringify(declared.name)} は形が違うので登録しません`,
        ),
      );
      return [];
    });
  }

  /** 同じ取得元のプラグインを入れても、有効のまま残る予定の名前。 */
  enabledNames(plugin: string, source: string): string[] {
    return [...this.#schedules.values()]
      .filter(
        (schedule) =>
          schedule.plugin === plugin &&
          schedule.pluginSource === source &&
          schedule.enabled,
      )
      .map(({ name }) => name);
  }

  #forget(schedule: Schedule): void {
    for (const run of schedule.runs) this.#launches.delete(run.id);
    this.#schedules.delete(schedule.id);
  }

  /** 予定のプラグインを読み込めているか。利用者の予定は、いつも動かせる。 */
  #loaded({ plugin, pluginSource }: Schedule): boolean {
    return (
      plugin === null ||
      this.#options.pluginState(plugin, pluginSource) === "loaded"
    );
  }

  /** 予定の時刻が来た予定を動かし、動いている回の様子を記録する。 */
  tick(): Promise<void> {
    this.#ticking ??= this.#serial(() => this.#tick()).finally(() => {
      this.#ticking = null;
    });
    return this.#ticking;
  }

  async #tick(): Promise<void> {
    let changed = false;
    try {
      for (const schedule of this.#schedules.values())
        for (const run of schedule.runs)
          if (isActive(run) && (await this.#follow(run))) changed = true;
      const now = this.#now();
      for (const schedule of this.#schedules.values()) {
        if (!schedule.enabled || !schedule.nextRunAt) continue;
        if (new Date(schedule.nextRunAt) > now) continue;
        schedule.nextRunAt = nextRunAfter(
          schedule.frequency,
          now,
        ).toISOString();
        changed = true;
        const skipped = schedule.runs.some(isActive)
          ? "The previous run has not finished"
          : this.#loaded(schedule)
            ? null
            : PLUGIN_NOT_LOADED;
        if (skipped !== null)
          this.#record(schedule, {
            id: randomUUID(),
            startedAt: now.toISOString(),
            status: "skipped",
            sessionId: null,
            result: null,
            reason: skipped,
          });
        else await this.#run(schedule);
      }
      if (changed) await this.#changed();
    } catch (error) {
      this.#options.logError(error);
    }
  }

  /** 古い回から消す。動いている回は追い続けるため消さない。 */
  #record(schedule: Schedule, run: ScheduleRun): void {
    const [latest, ...earlier] = schedule.runs;
    // 読み込めないまま続けて飛ばした回は 1 つにまとめ、終わった回の結果を押し出さない
    const repeated =
      run.reason === PLUGIN_NOT_LOADED && latest?.reason === run.reason;
    const runs = [run, ...(repeated ? earlier : schedule.runs)];
    while (runs.length > SCHEDULE_RUN_LIMIT) {
      const oldest = runs.findLastIndex((item) => !isActive(item));
      if (oldest < 0) break;
      runs.splice(oldest, 1);
    }
    schedule.runs = runs;
  }

  async #run(schedule: Schedule): Promise<ScheduleRun> {
    const run: ScheduleRun = {
      id: randomUUID(),
      startedAt: this.#now().toISOString(),
      status: "running",
      sessionId: null,
      result: null,
      reason: null,
    };
    this.#record(schedule, run);
    try {
      if (schedule.cwd === null) throw new Error(NO_DIRECTORY);
      const sessionId = await this.#options.sessions.start({
        cwd: schedule.cwd,
        prompt: schedule.prompt,
        permissionMode: schedule.permissionMode ?? null,
        settingSources: DEFAULT_SETTING_SOURCES,
        tools: schedule.tools,
        title: schedule.name,
        scheduled: true,
      });
      run.sessionId = sessionId;
      this.#rememberSession(sessionId, schedule.tools);
      this.#launches.set(
        run.id,
        this.#options.sessions.activity(sessionId).launches,
      );
    } catch (error) {
      run.status = "failed";
      run.reason = reasonOf(error);
    }
    return run;
  }

  /** @returns 回の記録を書き換えたか */
  async #follow(run: ScheduleRun): Promise<boolean> {
    if (!run.sessionId) return false;
    let snapshot: SessionSnapshot;
    let activity: SessionActivity;
    try {
      snapshot = await this.#options.sessions.get(run.sessionId, {
        view: false,
      });
      activity = this.#options.sessions.activity(run.sessionId);
    } catch {
      // 閉じたときの様子は #sessionClosed が記録する。ここに来るのは、それより前に消えたとき
      this.#launches.delete(run.id);
      run.status = "failed";
      run.reason = "The session was closed before it finished";
      return true;
    }
    if (activity.launches !== this.#launches.get(run.id)) {
      // 止まったセッションを利用者が開き直した。回のプロセスは終わっている
      this.#launches.delete(run.id);
      run.status = "failed";
      run.reason = "The session stopped before the run finished";
      return true;
    }
    const { state } = snapshot;
    const before = run.status;
    if (state.permissions.some((request) => !request.stale)) {
      run.status = "waiting";
    } else if (state.status === "running" || state.tasks.length > 0) {
      // 裏で動いている作業が残るうちは、終わったとみなさない
      run.status = "running";
    } else if (this.#settle(run, snapshot)) {
      this.#launches.delete(run.id);
      // 終わった回のプロセスは残さない。会話は、定期実行の一覧から開ける。
      // 画面で開いたり、確認に答えたり、話しかけたりした会話は、利用者が閉じるまで残す
      const joined =
        activity.viewed ||
        activity.permissionsAsked > 0 ||
        userJoined(snapshot);
      if (!joined)
        await this.#options.sessions.close(run.sessionId).catch((error) => {
          this.#options.logError(error);
        });
    } else {
      this.#launches.delete(run.id);
      run.status = "failed";
      run.reason = state.problem?.message ?? "The session stopped";
    }
    return run.status !== before || !isActive(run);
  }
}
