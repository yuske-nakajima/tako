import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import {
  forkOriginSchema,
  permissionModeSchema,
  permissionRequestSchema,
  settingSourceSchema,
} from "../shared/rpc-contract.js";

/** tako で開いたセッションの記録。tako を再起動しても、一覧と確認待ちを残す。 */
export const storedSessionSchema = z.object({
  id: z.string(),
  cwd: z.string(),
  title: z.string(),
  forkOf: forkOriginSchema.nullable(),
  permissionMode: permissionModeSchema,
  settingSources: z.array(settingSourceSchema),
  permissions: z.array(permissionRequestSchema),
});
export type StoredSession = z.infer<typeof storedSessionSchema>;

const fileSchema = z.object({
  version: z.literal(1),
  sessions: z.array(storedSessionSchema),
});

/** 記録のファイルはあるが、形が読めない。 */
export class BrokenSessionsError extends Error {}

export async function readSessions(file: string): Promise<StoredSession[]> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    value = undefined;
  }
  const parsed = fileSchema.safeParse(value);
  if (!parsed.success)
    throw new BrokenSessionsError(`セッションの記録を読めません: ${file}`);
  return parsed.data.sessions;
}

/** 書きかけのファイルを読ませないよう、別名で書いてから置き換える。 */
export async function writeSessions(
  file: string,
  sessions: StoredSession[],
): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(
    temporary,
    `${JSON.stringify({ version: 1, sessions }, null, 2)}\n`,
    { mode: 0o600 },
  );
  await rename(temporary, file);
}
