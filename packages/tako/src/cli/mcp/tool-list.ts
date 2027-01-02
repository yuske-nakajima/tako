import { normalizeToolName } from "../../server/plugin-mcp.js";
import type { ExternalTool } from "../../shared/external.js";
import { COMMON_TOOLS } from "./common-tools.js";

export interface ListedTool {
  plugin: string;
  tool: string;
  definition: ExternalTool["definition"];
}

/**
 * つないだ側に見せる名前から、プラグインのツールを引く表。
 * プラグインの名前は _ を含まず、共通のツールの名前にも _ がないので、頭の部分は重ならない。
 */
export function nameTools(tools: readonly ExternalTool[]) {
  const named = new Map<string, ListedTool>();
  for (const { plugin, definition } of tools) {
    let name = `${plugin}_${normalizeToolName(definition.name)}`;
    while (named.has(name)) name += "_";
    const { _meta: meta, ...rest } = definition;
    const {
      ui: _,
      "ui/resourceUri": __,
      ...kept
    } = (meta ?? {}) as Record<string, unknown>;
    named.set(name, {
      plugin,
      tool: definition.name,
      definition: {
        ...rest,
        name,
        ...(Object.keys(kept).length > 0 ? { _meta: kept } : {}),
      },
    });
  }
  return named;
}

export function definitionsOf(named: ReadonlyMap<string, ListedTool>) {
  return [
    ...COMMON_TOOLS.map(({ definition }) => definition),
    ...[...named.values()].map(({ definition }) => definition),
  ];
}
