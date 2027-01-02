import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import {
  forkOriginSchema,
  modelNameSchema,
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
  /** 起動のときに渡すモード。null は、設定の permissions.defaultMode に任せる。 */
  permissionMode: permissionModeSchema.nullable(),
  /** 起動のときに渡すモデル。null は、Claude Code の設定に任せる。 */
  model: modelNameSchema.nullable().default(null),
  settingSources: z.array(settingSourceSchema),
  /** 使える組み込みのツール。null は Claude Code の既定のまま。 */
  tools: z.array(z.string()).nullable().default(null),
  permissions: z.array(permissionRequestSchema),
  /**
   * claude に発言を送ったことがあるか。送るまで claude は会話を保存しないので、
   * 送っていないセッションは resume ではなく同じ識別子で始め直す。
   */
  sent: z.boolean().default(true),
  /** tako で変えた名前を、まだ claude の記録に書けていない。 */
  titlePending: z.boolean().default(false),
});
export type StoredSession = z.infer<typeof storedSessionSchema>;

/** プラグインが鍵ごとに持つ会話。閉じたセッションも指し、次の文で開き直す。 */
const storedConversationSchema = z.object({
  plugin: z.string(),
  /** プラグインの取得元。同じ名前の別のプラグインに、会話を引き継がせない。 */
  source: z.string(),
  key: z.string(),
  sessionId: z.string(),
});
export type StoredConversation = z.infer<typeof storedConversationSchema>;

/** チャットで始めた会話。閉じたセッションも残し、一覧から開き直せるようにする。 */
const storedChatSchema = z.object({
  sessionId: z.string(),
  cwd: z.string(),
  title: z.string(),
  repository: z.string().nullable(),
  usedAt: z.number(),
});
export type StoredChat = z.infer<typeof storedChatSchema>;

/** 閉じたセッションで選んでいたモデル。開き直したときに使う。 */
const closedModelSchema = z.object({ id: z.string(), model: modelNameSchema });
export type ClosedModel = z.infer<typeof closedModelSchema>;

const fileSchema = z.object({
  version: z.literal(1),
  sessions: z.array(storedSessionSchema),
  /** ★ を付けたセッションの id。開いていないセッションも含む。 */
  starred: z.array(z.string()).default([]),
  conversations: z.array(storedConversationSchema).default([]),
  /** 閉じた順。 */
  closedModels: z.array(closedModelSchema).default([]),
  chats: z.array(storedChatSchema).default([]),
});

export interface StoredFile {
  sessions: StoredSession[];
  starred: string[];
  conversations: StoredConversation[];
  closedModels: ClosedModel[];
  chats: StoredChat[];
}

export const EMPTY_STORE: StoredFile = {
  sessions: [],
  starred: [],
  conversations: [],
  closedModels: [],
  chats: [],
};

/** 記録のファイルはあるが、形が読めない。 */
export class BrokenSessionsError extends Error {}

export async function readSessions(file: string): Promise<StoredFile> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return EMPTY_STORE;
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
  const { version: _, ...stored } = parsed.data;
  return stored;
}

export function writeSessions(file: string, stored: StoredFile): Promise<void> {
  return writeJsonFile(file, { version: 1, ...stored });
}

/** 書きかけのファイルを読ませないよう、別名で書いてから置き換える。本人だけが読める。 */
export async function writeJsonFile(
  file: string,
  value: unknown,
): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, {
    mode: 0o600,
  });
  await rename(temporary, file);
}
