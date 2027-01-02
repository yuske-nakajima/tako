import { randomBytes, randomUUID } from "node:crypto";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import type { FastifyInstance } from "fastify";
import { type AgentSdk, createAgentSdk } from "./agent.js";
import { createApp } from "./app.js";
import { AppResultStore } from "./app-results.js";
import { AppSandbox } from "./app-sandbox.js";
import { ChatManager } from "./chats.js";
import { createCommands } from "./commands.js";
import { EventHub } from "./event-hub.js";
import { ExternalBoard } from "./external-board.js";
import { ExternalClients } from "./external-clients.js";
import { hasBrokenConfig } from "./plugin-config.js";
import { PluginEventHub } from "./plugin-events.js";
import type { PluginProcessTimings } from "./plugin-process.js";
import { PluginManager } from "./plugins.js";
import { describeOutcome, PointingHub } from "./pointing.js";
import { probeServer, unresponsiveMessage } from "./probe.js";
import {
  type RuntimeRecord,
  readRuntimeRecord,
  removeRuntimeRecord,
  withRuntimeLock,
  writeRuntimeRecord,
} from "./runtime-record.js";
import { ScheduleManager } from "./schedules.js";
import { SessionManager } from "./sessions.js";
import { TerminalManager } from "./terminal.js";

const HOST = "127.0.0.1";
const WINNER_TIMEOUT_MS = 2_000;
const WINNER_RETRY_MS = 50;

export interface StartOptions {
  /** 0 のときは、空いているポートを OS が選ぶ。 */
  port: number;
  /** 指定のポートが使われているとき、空いているポートで待ち受けるか。 */
  fallback: boolean;
  runtimeFile: string;
  webRoot?: string;
  /** 省略時は実際の Agent SDK。 */
  sdk?: AgentSdk;
  /** プラグインのサーバーの起動を待つ時間など。テストで縮める。 */
  pluginTimings?: PluginProcessTimings;
  /** 最後の画面が閉じてから、外の Claude の質問を終わらせるまでの時間。テストで縮める。 */
  pageGraceMs?: number;
  /** 停止の操作でサーバーを閉じたあとに呼ぶ。 */
  onShutdown?: () => void;
}

export interface StartResult {
  record: RuntimeRecord;
  /** 先に動いていたサーバーを返したときは null。 */
  close: (() => Promise<void>) | null;
}

/** @returns 待ち受けたポート。指定のポートが使われていて、避けないときは null */
async function listen(
  app: FastifyInstance,
  { port, fallback }: StartOptions,
): Promise<number | null> {
  try {
    await app.listen({ host: HOST, port });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
    if (!fallback) return null;
    await app.listen({ host: HOST, port: 0 });
  }
  const address = app.server.address();
  if (address === null || typeof address === "string")
    throw new Error("待ち受けたポートを取得できません");
  return address.port;
}

/** 同時に起動した相手がポートを取ってから記録を置くまでを待ち、その記録を返す。 */
async function findWinner(file: string): Promise<RuntimeRecord | null> {
  const deadline = Date.now() + WINNER_TIMEOUT_MS;
  do {
    const record = await readRuntimeRecord(file);
    if (record && (await probeServer(record)).state === "running")
      return record;
    await delay(WINNER_RETRY_MS);
  } while (Date.now() < deadline);
  return null;
}

/** @returns 記録を置けたときは null。先に動いているサーバーがあるときは、その記録 */
function claim(
  file: string,
  record: RuntimeRecord,
): Promise<RuntimeRecord | null> {
  return withRuntimeLock(file, async () => {
    const existing = await readRuntimeRecord(file);
    if (existing) {
      const { state } = await probeServer(existing);
      if (state === "running") return existing;
      if (state === "unresponsive")
        throw new Error(unresponsiveMessage(existing, file));
    }
    await writeRuntimeRecord(file, record);
    return null;
  });
}

/** サーバーを起動して記録を置く。すでに動いていれば、新しいほうを閉じて既存の記録を返す。 */
export async function startServer(options: StartOptions): Promise<StartResult> {
  const instanceId = randomUUID();
  const events = new EventHub();
  const externalEvents = new EventHub();
  let takoPort: number | null = null;
  const pluginEvents = new PluginEventHub({
    takoInstanceId: instanceId,
    takoUrl: () => `http://${HOST}:${takoPort}`,
    receivers: () => plugins.eventReceivers(),
  });
  const sdk = options.sdk ?? createAgentSdk();
  // サーバーの記録と同じ場所に置き、開発中の起動を利用者の設定から分ける
  const home = path.dirname(options.runtimeFile);
  const configFile = path.join(home, "config.json");
  const plugins = await PluginManager.create({
    configFile,
    runDirectory: path.join(home, "run"),
    dataDirectory: path.join(home, "data"),
    pluginDirectory: path.join(home, "plugins"),
    log: (message) => console.error(message),
    logError: (error) => console.error(error),
    onChange: () => {
      events.publish({ type: "plugins" });
      externals.sweep();
      externalEvents.publish({ type: "plugins" });
      pluginEvents.wake();
    },
    timings: options.pluginTimings,
  });
  const appResults = await AppResultStore.create(
    path.join(home, "app-results.json"),
    (error) => console.error(error),
  );
  const pointing = new PointingHub({
    plugin: (name) => plugins.pointing(name),
    publish: (event) => events.publish(event),
  });
  const sessions = await SessionManager.create({
    sdk,
    // サーバーの記録と同じ場所に置き、開発中の起動を利用者の記録から分ける
    storeFile: path.join(path.dirname(options.runtimeFile), "sessions.json"),
    publish: (event) => events.publish(event),
    logError: (error) => console.error(error),
    plugins: () => plugins.sessionPlugins(),
    appResults,
    onEvent: (sessionId, event) => pluginEvents.publish(sessionId, event),
    point: async (sessionId, request) =>
      describeOutcome(request, await pointing.point(sessionId, request)),
  });
  plugins.onAdd((plugin) => sessions.addPlugin(plugin));
  const externals = new ExternalClients({
    plugins,
    isConnected: (connectionId) => externalEvents.has(connectionId),
    isScheduled: (sessionId) => sessions.isScheduled(sessionId),
    notify: (connectionId) =>
      externalEvents.sendTo(connectionId, { type: "plugins" }),
    logError: (error) => console.error(error),
  });
  const externalBoard = new ExternalBoard({
    publish: () => events.publish({ type: "external" }),
    answer: (connectionId, event) => externalEvents.sendTo(connectionId, event),
    watched: () => events.connected,
    pageGraceMs: options.pageGraceMs,
  });
  externalEvents.onDisconnect((connectionId) => {
    externalBoard.cancel(connectionId);
    void externals
      .disconnect(connectionId)
      .catch((error) => console.error(error));
  });
  const terminals = new TerminalManager({
    send: (connectionId, event) => events.sendTo(connectionId, event),
  });
  events.onDisconnect((connectionId) => {
    terminals.closeForConnection(connectionId);
    pointing.disconnect(connectionId);
    externalBoard.pageClosed();
  });
  const pageToken = randomBytes(32).toString("base64url");
  const sandbox = new AppSandbox(() => takoPort);
  const schedules = await ScheduleManager.create({
    storeFile: path.join(path.dirname(options.runtimeFile), "schedules.json"),
    sessions,
    publish: (event) => events.publish(event),
    logError: (error) => console.error(error),
    pluginState: (name, source) => {
      const plugin = plugins.schedules().find((item) => item.name === name);
      if (!plugin) return "missing";
      return plugin.schedules && plugin.source === source
        ? "loaded"
        : "problem";
    },
  });
  let syncing: Promise<void> = Promise.resolve();
  const syncSchedules = (dropped: string[] = []): Promise<void> => {
    syncing = syncing
      .then(() => syncSchedulesNow(dropped))
      .catch((error) => console.error(error));
    return syncing;
  };
  const syncSchedulesNow = async (dropped: string[]) => {
    // 読めずに移した設定が残る間は、戻したときに利用者の決めた頻度と場所を失わないよう、予定を消さない
    const keepMissing = await hasBrokenConfig(configFile);
    const installed = plugins.schedules();
    await schedules.syncPlugins(installed, {
      frequency: { kind: "daily", time: "09:00" },
      keepMissing,
      dropped,
    });
    await sessions.syncConversations(installed, { keepMissing, dropped });
  };
  sessions.setScheduledSessions(() => schedules.scheduledSessions());
  const app = await createApp({
    events,
    externals: externalEvents,
    pageToken,
    webRoot:
      options.webRoot ??
      fileURLToPath(new URL("../../dist/web", import.meta.url)),
    commands: createCommands({
      instanceId,
      sessions,
      chats: new ChatManager({
        sessions,
        directory: path.join(home, "chat"),
        logError: (error) => console.error(error),
      }),
      schedules,
      plugins,
      pointing,
      pluginEvents,
      externals,
      externalBoard,
      sdk,
      terminals,
      isConnected: (connectionId) => events.has(connectionId),
      pageToken,
      sandboxUrl: () => sandbox.url,
      shutdown: async () => {
        try {
          await close();
        } finally {
          options.onShutdown?.();
        }
      },
    }),
  });
  async function close() {
    await schedules.stop();
    terminals.closeAll();
    pointing.close();
    await sessions.shutdown();
    // セッションの終了のイベントを、プラグインのサーバーを止める前に送る
    await pluginEvents.close();
    await externals.closeAll();
    await plugins.stop();
    // 進んでいた追加と削除を、予定に書き終える
    await syncing;
    await sandbox.close();
    await appResults.flush();
    await app.close();
    await removeRuntimeRecord(options.runtimeFile, instanceId);
  }

  try {
    const port = await listen(app, options);
    if (port === null) {
      const winner = await findWinner(options.runtimeFile);
      if (!winner) throw new Error(`ポート ${options.port} は使われています`);
      await app.close();
      return { record: winner, close: null };
    }
    // 起動情報を書く前に待ち受け、失敗したときに起動情報を残さない
    takoPort = port;
    await sandbox.listen();
    const record = { instanceId, pid: process.pid, port };
    const existing = await claim(options.runtimeFile, record);
    if (!existing) {
      // 同時に起動して負けたサーバーが、同じ予定を動かさないよう、残ったときだけ始める
      // 起動の直後の追加と削除を取りこぼさないよう、先に知らせを受け始める
      plugins.onSchedulesChange((dropped) => void syncSchedules(dropped));
      await syncSchedules();
      schedules.start();
      sessions.syncPendingTitles();
      sessions.follow(() => events.connected);
      plugins.start();
      return { record, close };
    }
    await sandbox.close();
    await app.close();
    return { record: existing, close: null };
  } catch (error) {
    await sandbox.close();
    await app.close();
    throw error;
  }
}
