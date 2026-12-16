import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import type { FastifyInstance } from "fastify";
import { createApp } from "./app.js";
import { createCommands } from "./commands.js";
import { probeServer, unresponsiveMessage } from "./probe.js";
import {
  createRuntimeRecord,
  type RuntimeRecord,
  readRuntimeRecord,
  removeRuntimeRecord,
} from "./runtime-record.js";

const HOST = "127.0.0.1";
const CLAIM_ATTEMPTS = 5;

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

async function listen(
  app: FastifyInstance,
  { port, fallback }: StartOptions,
): Promise<number> {
  try {
    await app.listen({ host: HOST, port });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
    if (!fallback)
      throw new Error(`ポート ${port} は使われています`, { cause: error });
    await app.listen({ host: HOST, port: 0 });
  }
  const address = app.server.address();
  if (address === null || typeof address === "string")
    throw new Error("待ち受けたポートを取得できません");
  return address.port;
}

/** @returns 記録を置けたときは null。先に動いているサーバーがあるときは、その記録 */
async function claim(
  file: string,
  record: RuntimeRecord,
): Promise<RuntimeRecord | null> {
  for (let attempt = 0; attempt < CLAIM_ATTEMPTS; attempt += 1) {
    if (await createRuntimeRecord(file, record)) return null;
    const existing = await readRuntimeRecord(file);
    if (existing) {
      const { state } = await probeServer(existing);
      if (state === "running") return existing;
      if (state === "unresponsive")
        throw new Error(unresponsiveMessage(existing));
    }
    await removeRuntimeRecord(file, existing?.instanceId ?? null);
  }
  throw new Error(`サーバーの記録を作れません: ${file}`);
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
        await close();
        options.onShutdown?.();
      },
    }),
  });
  async function close() {
    await app.close();
    await removeRuntimeRecord(options.runtimeFile, instanceId);
  }

  try {
    const port = await listen(app, options);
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
