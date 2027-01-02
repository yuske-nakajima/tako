import type { PluginMcp, ToolDefinition } from "./plugin-mcp.js";

type Listing = Pick<PluginMcp, "modelTools">;

/** ツールの一覧を返すまでに、プラグインの MCP の起動を待つ時間。 */
const WAIT_MS = 10_000;
/** 読めなかったプラグインを読み直すまでの時間。npx の初回の取得は、つなぐ時間の上限を超えることがある。 */
const RETRY_DELAYS_MS = [1_000, 15_000, 60_000];

/** 読み直している途中のプラグイン。一覧を求めた接続の数だけ読み直さないようにする。 */
const retrying = new WeakMap<Listing, Promise<ToolDefinition[]>>();

async function retry(mcp: Listing): Promise<ToolDefinition[]> {
  for (const ms of RETRY_DELAYS_MS) {
    await new Promise((resolve) => setTimeout(resolve, ms).unref());
    try {
      return await mcp.modelTools();
    } catch {
      // 理由は、最初に読めなかったときに記録している
    }
  }
  return [];
}

function retryOnce(mcp: Listing): Promise<ToolDefinition[]> {
  const known = retrying.get(mcp);
  if (known) return known;
  const started = retry(mcp).finally(() => retrying.delete(mcp));
  retrying.set(mcp, started);
  return started;
}

/** 時間内に読めたツールを返す。間に合わないか読めないプラグインは空にし、あとで読めたら late を呼ぶ。 */
export async function toolsInTime(
  mcp: Listing,
  options: {
    waitMs?: number;
    late: () => void;
    logError: (error: unknown) => void;
  },
): Promise<ToolDefinition[]> {
  const listing = mcp.modelTools().catch((error) => {
    options.logError(error);
    return null;
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), options.waitMs ?? WAIT_MS);
  });
  const listed = await Promise.race([listing, timeout]);
  clearTimeout(timer);
  if (listed) return listed;
  void listing
    .then((definitions) => definitions ?? retryOnce(mcp))
    .then((definitions) => {
      if (definitions.length > 0) options.late();
    });
  return [];
}
