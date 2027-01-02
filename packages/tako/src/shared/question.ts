import { z } from "zod";

/** 利用者への質問。Claude Code の AskUserQuestion と同じ形。 */
export const questionSchema = z.object({
  question: z.string().min(1),
  header: z.string().optional(),
  options: z
    .array(
      z.object({
        label: z.string().min(1),
        description: z.string().optional(),
        preview: z.string().optional(),
      }),
    )
    .min(1),
  multiSelect: z.boolean().default(false),
});
export type Question = z.infer<typeof questionSchema>;

/** 答えは質問の文を鍵にして返すので、同じ文が並ぶと区別できない。 */
export function hasDistinctTexts(questions: readonly Question[]): boolean {
  return (
    new Set(questions.map(({ question }) => question)).size === questions.length
  );
}
