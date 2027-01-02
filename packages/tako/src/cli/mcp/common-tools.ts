import type { CallToolResult } from "@modelcontextprotocol/server";
import { z } from "zod";
import { externalQuestionsSchema } from "../../shared/external.js";
import { RpcClientError } from "../../shared/rpc-client.js";
import { pointingStyleSchema } from "../../shared/rpc-contract.js";
import { displayViewSchema } from "../../shared/show-view.js";
import type { ServerLink } from "./link.js";
import type { WaitingQuestions } from "./questions.js";

export interface CommonToolContext {
  link: ServerLink;
  questions: WaitingQuestions;
  signal: AbortSignal;
}

interface CommonTool {
  definition: {
    name: string;
    description: string;
    inputSchema: { type: "object"; [key: string]: unknown };
    annotations: { readOnlyHint: true };
  };
  run: (input: unknown, context: CommonToolContext) => Promise<CallToolResult>;
}

/** 質問を出せる画面がないときの案内。 */
function askElsewhere(reason: string, link: ServerLink): CallToolResult {
  const open = link.current
    ? `, or ask the user to open ${urlOf(link.current.port)}`
    : "";
  return text(`${reason} Ask in your own conversation${open}.`, true);
}

export function text(value: string, isError = false): CallToolResult {
  return {
    content: [{ type: "text", text: value }],
    ...(isError ? { isError } : {}),
  };
}

function urlOf(port: number): string {
  return `http://127.0.0.1:${port}`;
}

/** プラグインのツールと違い、入力を中継の側で確かめ、Claude が直せる誤りを返す。 */
function commonTool<S extends z.ZodObject>(
  name: string,
  description: string,
  schema: S,
  run: (
    input: z.output<S>,
    context: CommonToolContext,
  ) => Promise<CallToolResult>,
): CommonTool {
  return {
    definition: {
      name,
      description,
      inputSchema: {
        ...z.toJSONSchema(schema, { io: "input" }),
        type: "object",
      },
      annotations: { readOnlyHint: true },
    },
    run: async (input, context) => {
      const parsed = schema.safeParse(input);
      return parsed.success
        ? run(parsed.data, context)
        : text(`Invalid input.\n${z.prettifyError(parsed.error)}`, true);
    },
  };
}

const show = commonTool(
  "show",
  [
    "Show a chart, table, comparison, or timetable to the user in tako's chat panel.",
    "Use it when a picture or a grid is easier to read than prose. Do not repeat its contents in your reply.",
    "Limits: 8 series of 500 points, 20 columns by 200 rows.",
  ].join(" "),
  z.object({ view: displayViewSchema }),
  async (input, { link, signal }) => {
    const { result, port } = await link.call("external.show", input, signal);
    return text(
      result.pages > 0
        ? "Shown to the user in tako's chat panel."
        : `No tako page is open. The user will see it in the chat panel after opening ${urlOf(port)}.`,
    );
  },
);

const ask = commonTool(
  "ask",
  [
    "Ask the user up to 4 questions in tako's chat panel and wait for the answers.",
    "Each question needs at least one option, and the user can also write their own answer.",
    "The result is a JSON object from each question's text to the answer.",
    "Use it only when the user is working in tako; otherwise ask in your own conversation.",
  ].join(" "),
  z.object({ questions: externalQuestionsSchema }),
  async ({ questions }, { questions: waiting, link, signal }) => {
    let answer: Awaited<ReturnType<WaitingQuestions["ask"]>>;
    try {
      answer = await waiting.ask(link, questions, signal);
    } catch (error) {
      if (!(error instanceof RpcClientError)) throw error;
      return askElsewhere(error.message, link);
    }
    // 聞いた側がやめた質問は、答えを待たずに終わっている
    if (answer.state === "canceled")
      return askElsewhere("The user closed tako before answering.", link);
    return text(
      answer.state === "answered"
        ? JSON.stringify(answer.answers)
        : "The user chose not to answer.",
    );
  },
);

const point = commonTool(
  "point",
  [
    "Point the user at something in a tako plugin's view.",
    "tako opens the plugin's view, moves to the target, and highlights it with an optional explanation bubble.",
    "Use the plugin's name as it appears before the first underscore of its tool names, and a target in the form the plugin documents.",
    "The result says whether the target was shown, was not found, or the view could not be shown.",
  ].join(" "),
  z.object({
    plugin: z.string().min(1).describe("The plugin's name."),
    target: z
      .string()
      .min(1)
      .describe("What to point at, as the plugin defines it."),
    style: pointingStyleSchema
      .optional()
      .describe(
        "pulse (default) blinks, trace draws the outline, zoom grows in.",
      ),
    message: z
      .string()
      .max(500)
      .optional()
      .describe("A short explanation shown next to the target."),
  }),
  async (input, { link, signal }) => {
    const { result, port } = await link.call("external.point", input, signal);
    return text(
      result.result === "unavailable"
        ? `${result.text} tako is at ${urlOf(port)}.`
        : result.text,
    );
  },
);

export const COMMON_TOOLS: readonly CommonTool[] = [show, ask, point];
