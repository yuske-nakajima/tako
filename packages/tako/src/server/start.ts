import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import type { FastifyInstance } from "fastify";
import { createApp } from "./app.js";
import { createCommands } from "./commands.js";
import { probeServer, unresponsiveMessage } from "./probe.js";
import {
  type RuntimeRecord,
  readRuntimeRecord,
  removeRuntimeRecord,
  withRuntimeLock,
  writeRuntimeRecord,
} from "./runtime-record.js";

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
  const app = await createApp({
    webRoot:
      options.webRoot ??
      fileURLToPath(new URL("../../dist/web", import.meta.url)),
    commands: createCommands({
      instanceId,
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
    const record = { instanceId, pid: process.pid, port };
    const existing = await claim(options.runtimeFile, record);
    if (!existing) return { record, close };
    await app.close();
    return { record: existing, close: null };
  } catch (error) {
    await app.close();
    throw error;
  }
}
