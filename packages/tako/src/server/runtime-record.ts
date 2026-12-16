import { randomUUID } from "node:crypto";
import { link, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { z } from "zod";

const recordSchema = z.object({
  instanceId: z.string(),
  pid: z.int().positive(),
  port: z.int().min(1).max(65_535),
});

/** 動いているサーバーを、別のプロセスから見つけるための記録。 */
export type RuntimeRecord = z.infer<typeof recordSchema>;

export function runtimeFilePath(): string {
  return (
    process.env.TAKO_RUNTIME_FILE ??
    path.join(os.homedir(), ".tako", "server.json")
  );
}

function hasCode(error: unknown, code: string): boolean {
  return (error as NodeJS.ErrnoException).code === code;
}

/** @returns 記録。ファイルがないときと、記録として読めないときは null */
export async function readRuntimeRecord(
  file: string,
): Promise<RuntimeRecord | null> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if (hasCode(error, "ENOENT")) return null;
    throw error;
  }
  try {
    return recordSchema.parse(JSON.parse(text));
  } catch {
    return null;
  }
}

/**
 * 記録がまだないときだけ作る。
 * 書き終えたファイルを link で置くため、同時に起動しても 1 つだけが成功し、途中の内容は読まれない。
 * @returns 作れたか
 */
export async function createRuntimeRecord(
  file: string,
  record: RuntimeRecord,
): Promise<boolean> {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${randomUUID()}.tmp`;
  await writeFile(temporary, `${JSON.stringify(record)}\n`, { mode: 0o600 });
  try {
    await link(temporary, file);
    return true;
  } catch (error) {
    if (hasCode(error, "EEXIST")) return false;
    throw error;
  } finally {
    await rm(temporary, { force: true });
  }
}

/**
 * 指定したサーバーの記録だけを消す。
 * 確かめてから消すまでの間に別のサーバーの記録へ替わりうるため、移してから中身を確かめ、違えば戻す。
 * @param instanceId - 消す記録の識別子。読めない記録を消すときは null
 */
export async function removeRuntimeRecord(
  file: string,
  instanceId: string | null,
): Promise<void> {
  const moved = `${file}.${randomUUID()}.removed`;
  try {
    await rename(file, moved);
  } catch (error) {
    if (hasCode(error, "ENOENT")) return;
    throw error;
  }
  const record = await readRuntimeRecord(moved);
  if ((record?.instanceId ?? null) !== instanceId)
    await link(moved, file).catch((error) => {
      if (!hasCode(error, "EEXIST")) throw error;
    });
  await rm(moved, { force: true });
}
