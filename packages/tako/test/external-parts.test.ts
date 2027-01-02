import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { ExternalBoard } from "../src/server/external-board.js";
import { PluginMcp, type ToolDefinition } from "../src/server/plugin-mcp.js";
import { toolsInTime } from "../src/server/tools-in-time.js";
import { copyPlugin } from "./external-stage.js";

const source = { client: "test", cwd: null };
const QUESTIONS = [
  { question: "Q", options: [{ label: "A" }], multiSelect: false },
];
const view = { kind: "table" as const, columns: ["a"], rows: [] };

afterEach(() => {
  vi.useRealTimers();
});

it("待っている質問だけで上限に達していても、出した図を残す", () => {
  const board = new ExternalBoard({
    publish: () => ["page"],
    answer: () => {},
    watched: () => true,
  });
  const ids = Array.from({ length: 32 }, () => randomUUID());
  for (const questionId of ids)
    board.ask(source, { connectionId: "c", questionId }, QUESTIONS);
  board.show(source, view);
  expect(board.list().at(-1)?.content.kind).toBe("view");
  // 待つ質問がなくなったら、上限まで減らす
  board.cancel("c");
  board.show(source, view);
  expect(board.list()).toHaveLength(30);
});

it("読めなかったプラグインを読み直し、読めたら 1 度だけ知らせる", async () => {
  vi.useFakeTimers();
  const tool: ToolDefinition = { name: "a", inputSchema: { type: "object" } };
  const modelTools = vi
    .fn<() => Promise<ToolDefinition[]>>()
    .mockRejectedValueOnce(new Error("slow"))
    .mockRejectedValueOnce(new Error("slow"))
    .mockResolvedValue([tool]);
  const mcp = { modelTools };
  const late = vi.fn();
  const read = () => toolsInTime(mcp, { late, logError: () => {} });
  expect(await read()).toEqual([]);
  expect(late).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(5 * 60_000);
  expect(late).toHaveBeenCalledOnce();
  expect(await read()).toEqual([tool]);
});

it("起動に答えないプラグインの MCP も、待たずに閉じる", async () => {
  const directory = await copyPlugin("alpha");
  const log = path.join(directory, "started.log");
  await writeFile(
    path.join(directory, "mcp.mjs"),
    `import { writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(log)}, String(process.pid));
process.stdin.resume();
`,
  );
  const mcp = new PluginMcp({
    name: "alpha",
    directory,
    npxDirectory: directory,
    logError: () => {},
  });
  const listing = mcp.modelTools().catch(() => "closed");
  const pid = await vi.waitFor(async () => {
    const written = Number(await readFile(log, "utf8"));
    if (!written) throw new Error("waiting");
    return written;
  });
  const before = Date.now();
  await mcp.close();
  expect(Date.now() - before).toBeLessThan(5_000);
  expect(await listing).toBe("closed");
  expect(() => process.kill(pid, 0)).toThrow();
});
