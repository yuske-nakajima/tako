import { z } from "zod";
import { hasDistinctTexts, questionSchema } from "./question.js";
import { displayViewSchema } from "./show-view.js";

/** 画面ではなく外の Claude の接続であることを示す、/ws の client の値。 */
export const EXTERNAL_CLIENT = "external";

/** 外の Claude が 1 度に聞ける質問の数。 */
const QUESTIONS_LIMIT = 4;

/** 外の Claude がツール ask で聞く質問。 */
export const externalQuestionsSchema = z
  .array(questionSchema)
  .min(1)
  .max(QUESTIONS_LIMIT)
  .refine(hasDistinctTexts, "Each question needs a different text.");

export const answersSchema = z.record(z.string(), z.string());

export const questionStateSchema = z.enum([
  "waiting",
  "answered",
  /** 利用者が答えないことを選んだ。 */
  "declined",
  /** 聞いた側が待つのをやめた。 */
  "canceled",
]);
export type QuestionState = z.infer<typeof questionStateSchema>;

/** 外の Claude がチャットの欄に出したもの。 */
export const externalItemSchema = z.object({
  id: z.string(),
  /** つないだアプリの名前。つないだ側の申告。 */
  client: z.string(),
  /** つないだアプリのディレクトリー。わからなければ null。 */
  cwd: z.string().nullable(),
  /** 出した時刻。ミリ秒。 */
  at: z.number(),
  content: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("view"), view: displayViewSchema }),
    z.object({
      kind: z.literal("questions"),
      questions: externalQuestionsSchema,
      state: questionStateSchema,
      /** 質問の文を鍵にした答え。 */
      answers: answersSchema,
    }),
  ]),
});
export type ExternalItem = z.infer<typeof externalItemSchema>;

/** プラグインの MCP のツール。definition は tools/list が返したもの。 */
export const externalToolSchema = z.object({
  plugin: z.string(),
  definition: z.looseObject({
    name: z.string(),
    inputSchema: z.looseObject({ type: z.literal("object") }),
  }),
});
export type ExternalTool = z.infer<typeof externalToolSchema>;
