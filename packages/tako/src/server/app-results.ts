import { readFile } from "node:fs/promises";
import { z } from "zod";
import { writeJsonFile } from "./session-store.js";

/** 覚えておく件数。古いものから捨てる。 */
export const APP_RESULT_LIMIT = 1000;
/** 1 件の JSON の上限。これより大きい結果は覚えず、開き直したときは画面に結果を渡さない。 */
export const APP_RESULT_BYTES = 256 * 1024;
/** 全体の JSON の上限。書くたびにファイルを書き直すので、件数とあわせて大きさでも古いものから捨てる。 */
export const APP_RESULTS_TOTAL_BYTES = 8 * 1024 * 1024;

const fileSchema = z.object({
  version: z.literal(1),
  results: z.array(
    z.object({
      sessionId: z.string(),
      toolUseId: z.string(),
      structuredContent: z.record(z.string(), z.unknown()),
    }),
  ),
});
type Stored = z.infer<typeof fileSchema>["results"][number] & {
  bytes: number;
};

function sizeOf(value: Record<string, unknown>): number {
  return Buffer.byteLength(JSON.stringify(value));
}

/**
 * ツールの呼び出しごとの structuredContent。claude の記録には残らないので、
 * 会話を開き直したときに MCP Apps の画面を描き直すために、tako が覚える。
 */
export class AppResultStore {
  readonly #file: string;
  readonly #logError: (error: unknown) => void;
  #results: Stored[] = [];
  #writes: Promise<void> = Promise.resolve();

  private constructor(file: string, logError: (error: unknown) => void) {
    this.#file = file;
    this.#logError = logError;
  }

  static async create(
    file: string,
    logError: (error: unknown) => void,
  ): Promise<AppResultStore> {
    const store = new AppResultStore(file, logError);
    let text: string | null = null;
    try {
      text = await readFile(file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") logError(error);
    }
    if (text !== null) {
      let value: unknown;
      try {
        value = JSON.parse(text);
      } catch {
        value = undefined;
      }
      const parsed = fileSchema.safeParse(value);
      // 読めない記録は捨てて始める。失うのは描き直しの結果だけ
      if (parsed.success)
        store.#results = parsed.data.results.map((item) => ({
          ...item,
          bytes: sizeOf(item.structuredContent),
        }));
      else logError(new Error(`画面の結果の記録を読めません: ${file}`));
    }
    return store;
  }

  record(
    sessionId: string,
    toolUseId: string,
    structuredContent: Record<string, unknown>,
  ): void {
    this.#put([{ sessionId, toolUseId, structuredContent }]);
  }

  /** 枝を作ったとき、元のセッションの結果を枝の識別子でも持つ。 */
  copy(fromSessionId: string, toSessionId: string): void {
    this.#put(
      this.#results
        .filter((item) => item.sessionId === fromSessionId)
        .map((item) => ({
          sessionId: toSessionId,
          toolUseId: item.toolUseId,
          structuredContent: item.structuredContent,
        })),
    );
  }

  #put(
    items: {
      sessionId: string;
      toolUseId: string;
      structuredContent: Record<string, unknown>;
    }[],
  ): void {
    let changed = false;
    let results = this.#results;
    for (const item of items) {
      const bytes = sizeOf(item.structuredContent);
      if (bytes > APP_RESULT_BYTES) continue;
      const same = (stored: Stored) =>
        stored.sessionId === item.sessionId &&
        stored.toolUseId === item.toolUseId;
      const existing = results.find(same);
      if (
        existing &&
        JSON.stringify(existing.structuredContent) ===
          JSON.stringify(item.structuredContent)
      )
        continue;
      results = [
        ...results.filter((stored) => !same(stored)),
        { ...item, bytes },
      ];
      changed = true;
    }
    if (!changed) return;
    results = results.slice(-APP_RESULT_LIMIT);
    let total = results.reduce((sum, item) => sum + item.bytes, 0);
    while (total > APP_RESULTS_TOTAL_BYTES && results.length > 0) {
      total -= results[0]?.bytes ?? 0;
      results = results.slice(1);
    }
    this.#results = results;
    const saved = results.map(({ bytes: _bytes, ...item }) => item);
    this.#writes = this.#writes
      .then(() => writeJsonFile(this.#file, { version: 1, results: saved }))
      .catch(this.#logError);
  }

  /** ツールの呼び出しの識別子ごとの structuredContent。 */
  forSession(sessionId: string): Map<string, Record<string, unknown>> {
    return new Map(
      this.#results
        .filter((item) => item.sessionId === sessionId)
        .map((item) => [item.toolUseId, item.structuredContent]),
    );
  }

  /** 書きかけの記録を書き終える。 */
  flush(): Promise<void> {
    return this.#writes;
  }
}
