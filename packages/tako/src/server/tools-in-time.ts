import type { PluginMcp, ToolDefinition } from "./plugin-mcp.js";

/** ツールの一覧を返すまでに、プラグインの MCP の起動を待つ時間。 */
const WAIT_MS = 10_000;

/** 時間内に読めたツールを返す。間に合わないか読めないプラグインは空にし、あとで読めたら late を呼ぶ。 */
export async function toolsInTime(
  mcp: PluginMcp,
  options: {
    waitMs?: number;
    late: () => void;
    logError: (error: unknown) => void;
  },
): Promise<ToolDefinition[]> {
  const listing = mcp.modelTools().catch((error): ToolDefinition[] => {
    options.logError(error);
    return [];
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), options.waitMs ?? WAIT_MS);
  });
  const listed = await Promise.race([listing, timeout]);
  clearTimeout(timer);
  if (listed) return listed;
  void listing.then((definitions) => {
    if (definitions.length > 0) options.late();
  });
  return [];
}
