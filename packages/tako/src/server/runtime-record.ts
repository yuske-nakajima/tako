import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";

const LOCK_TIMEOUT_MS = 10_000;
const LOCK_RETRY_MS = 20;
const SQLITE_BUSY = 5;

const recordSchema = z.object({
  instanceId: z.string(),
  pid: z.int().positive(),
  port: z.int().min(1).max(65_535),
});

/** 動いているサーバーを、別のプロセスから見つけるための記録。 */
export type RuntimeRecord = z.infer<typeof recordSchema>;

export function runtimeFilePath(): string {
  return path.resolve(
    process.env.TAKO_RUNTIME_FILE ??
      path.join(os.homedir(), ".tako", "server.json"),
  );
}

/** @returns 記録。ファイルがないときと、記録として読めないときは null */
export async function readRuntimeRecord(
  file: string,
): Promise<RuntimeRecord | null> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  try {
    return recordSchema.parse(JSON.parse(text));
  } catch {
    return null;
  }
}

/**
 * 記録を確かめてから書き換えるまでを、プロセスの間で 1 つずつ行う。
 * SQLite のファイルロックを使うため、途中でプロセスが落ちてもロックは残らない。
 */
export async function withRuntimeLock<T>(
  file: string,
  action: () => Promise<T>,
): Promise<T> {
  // 記録を読むだけの CLI に、Node 22 の node:sqlite が出す警告を表示させない
  const { DatabaseSync } = await import("node:sqlite");
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const database = new DatabaseSync(`${file}.lock`, { timeout: 0 });
  try {
    const deadline = Date.now() + LOCK_TIMEOUT_MS;
    for (;;) {
      try {
        database.exec("BEGIN IMMEDIATE");
        break;
      } catch (error) {
        if ((error as { errcode?: number }).errcode !== SQLITE_BUSY)
          throw error;
        if (Date.now() > deadline)
          throw new Error(`ほかの tako の起動が終わりません: ${file}`, {
            cause: error,
          });
        await delay(LOCK_RETRY_MS);
      }
    }
    return await action();
  } finally {
    database.close();
  }
}

/** 記録を置き換える。読む側に途中の内容を見せない。withRuntimeLock の中で呼ぶ。 */
export async function writeRuntimeRecord(
  file: string,
  record: RuntimeRecord,
): Promise<void> {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, `${JSON.stringify(record)}\n`, { mode: 0o600 });
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
}

/** 指定したサーバーの記録だけを消す。 */
export function removeRuntimeRecord(
  file: string,
  instanceId: string,
): Promise<void> {
  return withRuntimeLock(file, async () => {
    const record = await readRuntimeRecord(file);
    if (record?.instanceId === instanceId) await rm(file, { force: true });
  });
}
