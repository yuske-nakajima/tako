/**
 * Claude Code は、プラグインの MCP のツールを `mcp__plugin_<プラグイン>_<サーバー>__<ツール>` と名付ける。
 * tako のプラグインのサーバーは `tako-<プラグイン>` なので、両方の名前がそろうものだけを読む。
 */
const PLUGIN_TOOL = /^mcp__plugin_([a-z0-9][a-z0-9-]{0,63})_tako-\1__(.+)$/;

/** プラグインの名前。宣言の名前と同じ形。 */
export const PLUGIN_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** MCP のツールの名前に使える形。 */
export const TOOL_NAME = /^[A-Za-z0-9_.-]{1,128}$/;

export function pluginToolOf(
  name: string,
): { plugin: string; tool: string } | null {
  const [, plugin, tool] = PLUGIN_TOOL.exec(name) ?? [];
  return plugin && tool ? { plugin, tool } : null;
}
