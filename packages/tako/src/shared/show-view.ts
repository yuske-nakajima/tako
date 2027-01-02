import { z } from "zod";

/** tako が Claude に渡す共通のツールの、MCP のサーバーの名前。 */
export const TAKO_MCP_SERVER = "tako";
/** 会話の中にグラフや表を出すツールの、Claude Code での名前。 */
export const SHOW_TOOL = `mcp__${TAKO_MCP_SERVER}__show`;

const title = z.string().max(200).optional().describe("A short heading.");
const name = z.string().min(1).max(200);
const time = z
  .string()
  .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$|^24:00$/)
  .describe("24-hour HH:MM.");

const chartSchema = z.object({
  kind: z.literal("chart"),
  type: z.enum(["line", "bar"]),
  title,
  unit: z.string().max(40).optional().describe("The unit of the values."),
  labels: z
    .array(z.string().max(200))
    .min(1)
    .max(500)
    .describe("Labels along the horizontal axis."),
  series: z
    .array(
      z.object({
        name,
        values: z
          .array(z.number().nullable())
          .min(1)
          .max(500)
          .describe("One value per label. null leaves a gap."),
      }),
    )
    .min(1)
    .max(8),
});

const tableSchema = z.object({
  kind: z.literal("table"),
  title,
  columns: z.array(z.string().max(200)).min(1).max(20),
  rows: z
    .array(
      z.array(z.union([z.string().max(2000), z.number(), z.null()])).max(20),
    )
    .max(200)
    .describe("One cell per column."),
});

const comparisonSchema = z.object({
  kind: z.literal("comparison"),
  title,
  options: z
    .array(
      z.object({
        name,
        summary: z.string().max(500).optional(),
        recommended: z.boolean().optional(),
      }),
    )
    .min(2)
    .max(6),
  criteria: z
    .array(
      z.object({
        name,
        values: z
          .array(z.string().max(1000))
          .max(6)
          .describe("One value per option."),
      }),
    )
    .min(1)
    .max(20),
});

const timetableSchema = z.object({
  kind: z.literal("timetable"),
  title,
  columns: z
    .array(z.string().min(1).max(200))
    .min(1)
    .max(7)
    .describe("Days, people or places."),
  items: z
    .array(
      z.object({
        column: z.int().min(0).describe("The index of the column, from 0."),
        start: time,
        end: time,
        name,
        note: z.string().max(500).optional(),
      }),
    )
    .min(1)
    .max(100),
});

const actionsSchema = z.object({
  kind: z.literal("actions"),
  title,
  actions: z
    .array(
      z.object({
        label: z.string().min(1).max(80),
        message: z
          .string()
          .trim()
          .min(1)
          .max(4000)
          .describe("Sent as the user's message when pressed."),
      }),
    )
    .min(1)
    .max(6),
});

function checkShape(
  view: z.infer<typeof displaySchema> | z.infer<typeof actionsSchema>,
  context: z.core.$RefinementCtx,
): void {
  const fail = (message: string) =>
    context.addIssue({ code: "custom", message });
  if (
    view.kind === "chart" &&
    view.series.some(({ values }) => values.length !== view.labels.length)
  )
    fail("Each series needs one value per label.");
  if (
    view.kind === "table" &&
    view.rows.some((row) => row.length !== view.columns.length)
  )
    fail("Each row needs one cell per column.");
  if (
    view.kind === "comparison" &&
    view.criteria.some(({ values }) => values.length !== view.options.length)
  )
    fail("Each criterion needs one value per option.");
  if (view.kind === "timetable") {
    if (view.items.some(({ column }) => column >= view.columns.length))
      fail("An item points at a column that does not exist.");
    // HH:MM は桁がそろっているので、文字の順が時刻の順になる
    if (view.items.some(({ start, end }) => start >= end))
      fail("An item must end after it starts.");
  }
}

const displaySchema = z.discriminatedUnion("kind", [
  chartSchema,
  tableSchema,
  comparisonSchema,
  timetableSchema,
]);
/** 見せるだけの内容。次の指示のボタンは、送る先の会話が tako にないと使えないので含めない。 */
export const displayViewSchema = displaySchema.superRefine(checkShape);

/** ツール show の入力。会話の記録に残るので、画面は入力だけから描き直せる。 */
export const showViewSchema = z
  .discriminatedUnion("kind", [...displaySchema.options, actionsSchema])
  .superRefine(checkShape);
export type DisplayView = z.infer<typeof displayViewSchema>;
export type ShowView = z.infer<typeof showViewSchema>;

/** ツール show の呼び出しの入力を読む。ほかのツールと、形が違うものは null。 */
export function showViewOf(toolName: string, input: unknown): ShowView | null {
  if (toolName !== SHOW_TOOL) return null;
  const parsed = z.object({ view: showViewSchema }).safeParse(input);
  return parsed.success ? parsed.data.view : null;
}
