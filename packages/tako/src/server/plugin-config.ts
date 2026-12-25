import { readdir, readFile, rename } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import {
  pluginEventKindSchema,
  pluginGitSourceSchema,
  pluginRendererSchema,
  pluginScheduleSchema,
} from "../shared/rpc-contract.js";
import { writeJsonFile } from "./session-store.js";

/** 利用者が追加のときに確認した内容。宣言がこれより広がったら、改めて確認する。 */
export const pluginApprovalSchema = z.object({
  /** 起動するコマンドと引数。サーバーを持たないプラグインは null。 */
  command: z.array(z.string()).nullable(),
  /** MCP のサーバーのコマンド。記録のない設定では照合しない。 */
  mcp: z.array(z.array(z.string())).optional(),
  /** claude が自動で動かすもの。記録のない設定では照合しない。 */
  automatic: z.array(z.array(z.string())).optional(),
  access: z.enum(["read", "write"]),
  events: z.array(pluginEventKindSchema),
  /** 描く出力。記録のない設定は、何も描かないと確認したものとして読む。 */
  renderers: z.array(pluginRendererSchema).default([]),
  /** 定期実行。記録のない設定は、何も登録しないと確認したものとして読む。 */
  schedules: z.array(pluginScheduleSchema).default([]),
});
export type PluginApproval = z.infer<typeof pluginApprovalSchema>;

export const configuredPluginSchema = z.object({
  name: z.string(),
  /** path は、プラグインを読むディレクトリーの絶対パス。 */
  source: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("link"), path: z.string() }),
    pluginGitSourceSchema.extend({
      path: z.string(),
      /** 一覧から名前で選んだ。 */
      marketplace: z.boolean(),
      /** 利用者が確認した、インストールとビルドのコマンド。 */
      install: z.array(z.array(z.string())),
    }),
  ]),
  approved: pluginApprovalSchema,
});
export type ConfiguredPlugin = z.infer<typeof configuredPluginSchema>;

const fileSchema = z.object({
  version: z.literal(1),
  plugins: z.array(configuredPluginSchema),
});

export interface PluginConfig {
  plugins: ConfiguredPlugin[];
}

/**
 * `config.json` を読む。形が読めないファイルは別名に移して残し、空から始める。
 * 壊れた設定で tako が起動できなくなるのを避け、利用者が中身を確かめられるようにする。
 */
export async function readPluginConfig(
  file: string,
  logError: (error: unknown) => void,
): Promise<PluginConfig> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      return { plugins: [] };
    throw error;
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    value = undefined;
  }
  const parsed = fileSchema.safeParse(value);
  if (parsed.success) return { plugins: parsed.data.plugins };
  const broken = `${file}.broken-${Date.now()}`;
  await rename(file, broken);
  logError(new Error(`プラグインの設定を読めないので、${broken} に移しました`));
  return { plugins: [] };
}

/** 読めずに移した設定が残っているか。利用者が戻すかもしれない。 */
export async function hasBrokenConfig(file: string): Promise<boolean> {
  const names = await readdir(path.dirname(file)).catch(() => []);
  const prefix = `${path.basename(file)}.broken-`;
  return names.some((name) => name.startsWith(prefix));
}

export function writePluginConfig(
  file: string,
  config: PluginConfig,
): Promise<void> {
  return writeJsonFile(file, { version: 1, ...config });
}
