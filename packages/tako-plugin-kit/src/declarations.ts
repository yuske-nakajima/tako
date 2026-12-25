import { readFile } from "node:fs/promises";
import path from "node:path";

/** claude が MCP のサーバーとして起動するもの。 */
export interface McpDeclaration {
  /** 確認に示す形。環境変数は `NAME=value` として前に置く。 */
  line: string[];
  /** stdio のサーバーのコマンド。URL につなぐサーバーは null。 */
  command: string | null;
  args: string[];
}

export interface ClaudeDeclarations {
  mcp: McpDeclaration[];
  /** hooks、LSP のサーバー、監視のコマンド。先頭に、何として動くかを置く。 */
  automatic: string[][];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 読めない宣言を「なし」と示すと、確認していないものを claude が動かすので、断る。 */
function unreadable(label: string): Error {
  return new Error(
    `${label} の宣言を読めないか、対応していない形です。何が動くかを示せないので追加できません`,
  );
}

function strings(value: unknown, label: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw unreadable(label);
  return value.map(String);
}

function environment(value: unknown, label: string): string[] {
  if (value === undefined) return [];
  if (!isRecord(value)) throw unreadable(label);
  return Object.entries(value).map(([name, item]) => `${name}=${String(item)}`);
}

function headers(value: unknown): string[] {
  if (value === undefined) return [];
  if (!isRecord(value)) throw unreadable("mcpServers");
  return Object.entries(value).map(
    ([name, item]) => `${name}: ${String(item)}`,
  );
}

/** 既定のファイルと、plugin.json のキーの宣言を集める。キーには、パス、中身、その配列を書ける。 */
async function sources(
  directory: string,
  defaultFile: string,
  declared: unknown,
  label: string,
): Promise<unknown[]> {
  const read = async (file: string, optional: boolean): Promise<unknown[]> => {
    let text: string;
    try {
      text = await readFile(path.resolve(directory, file), "utf8");
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if (optional && (code === "ENOENT" || code === "ENOTDIR")) return [];
      throw unreadable(label);
    }
    try {
      return [JSON.parse(text)];
    } catch {
      throw unreadable(label);
    }
  };
  const found = await read(defaultFile, true);
  if (declared === undefined || declared === null) return found;
  for (const item of Array.isArray(declared) ? declared : [declared])
    if (item === undefined || item === null) continue;
    else if (typeof item === "string") found.push(...(await read(item, false)));
    else found.push(item);
  return found;
}

/** 包みの中身を取り出す。包みの隣に別の宣言があれば、見落とさないよう断る。 */
function unwrap(
  value: unknown,
  key: string,
  label: string,
): Record<string, unknown> {
  if (!isRecord(value)) throw unreadable(label);
  if (!(key in value)) return value;
  const { [key]: inner, ...rest } = value;
  if (
    !isRecord(inner) ||
    Object.values(rest).some((item) => typeof item === "object")
  )
    throw unreadable(label);
  return inner;
}

/** `{ [key]: 名前ごとの宣言 }` か、名前ごとの宣言そのものを読む。 */
function entries(
  value: unknown,
  key: string,
  label: string,
): Array<[string, Record<string, unknown>]> {
  return Object.entries(unwrap(value, key, label)).map(([name, item]) => {
    if (!isRecord(item)) throw unreadable(label);
    return [name, item];
  });
}

function hookCommands(value: unknown): string[][] {
  const label = "hooks";
  return Object.entries(unwrap(value, "hooks", label)).flatMap(
    ([event, groups]) => {
      // hooks のファイルには説明も書ける
      if (!Array.isArray(groups)) {
        if (typeof groups === "string") return [];
        throw unreadable(label);
      }
      return groups.flatMap((group: unknown) => {
        if (!isRecord(group) || !Array.isArray(group.hooks))
          throw unreadable(label);
        const name =
          typeof group.matcher === "string" && group.matcher !== ""
            ? `${event}(${group.matcher})`
            : event;
        return group.hooks.map((hook: unknown) => {
          if (!isRecord(hook)) throw unreadable(label);
          return hook.type === "command" && typeof hook.command === "string"
            ? [name, hook.command, ...strings(hook.args, label)]
            : [name, JSON.stringify(hook)];
        });
      });
    },
  );
}

/** 確認に示すコマンドに、制御文字か見えない文字が混ざっているか。 */
export function hasHiddenDeclaration({
  mcp,
  automatic,
}: ClaudeDeclarations): boolean {
  return [...mcp.flatMap(({ line }) => line), ...automatic.flat()].some(
    (part) =>
      // hooks のコマンドには、改行とタブを書ける。示すときは \n と \t にする
      /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(part.replace(/[\n\t]/g, "")),
  );
}

/**
 * `.claude-plugin/plugin.json` と既定のファイルから、claude が自動で動かすものを集める。変数は展開しない。
 * @throws 読めないか、対応していない形の宣言があるとき
 */
export async function readClaudeDeclarations(
  directory: string,
  claudeManifest: unknown,
): Promise<ClaudeDeclarations> {
  const manifest = isRecord(claudeManifest) ? claudeManifest : {};
  const experimental = isRecord(manifest.experimental)
    ? manifest.experimental
    : {};

  const mcp: McpDeclaration[] = [];
  for (const source of await sources(
    directory,
    ".mcp.json",
    manifest.mcpServers,
    "mcpServers",
  ))
    for (const [, server] of entries(source, "mcpServers", "mcpServers")) {
      const args = strings(server.args, "mcpServers");
      const remote = server.type !== undefined && server.type !== "stdio";
      // どちらで動くかを決められない宣言は、片方だけを示さずに断る
      if (server.command !== undefined && (remote || server.url !== undefined))
        throw unreadable("mcpServers");
      if (typeof server.command === "string")
        mcp.push({
          line: [
            ...environment(server.env, "mcpServers"),
            server.command,
            ...args,
          ],
          command: server.command,
          args,
        });
      else if (typeof server.url === "string")
        mcp.push({
          line: [
            server.url,
            ...headers(server.headers),
            ...(typeof server.headersHelper === "string"
              ? [`headersHelper=${server.headersHelper}`]
              : []),
          ],
          command: null,
          args: [],
        });
      else throw unreadable("mcpServers");
    }

  const automatic: string[][] = [];
  for (const source of await sources(
    directory,
    "hooks/hooks.json",
    manifest.hooks,
    "hooks",
  ))
    automatic.push(...hookCommands(source));
  for (const source of await sources(
    directory,
    ".lsp.json",
    manifest.lspServers,
    "lspServers",
  ))
    for (const [name, server] of entries(source, "lspServers", "lspServers")) {
      if (typeof server.command !== "string") throw unreadable("lspServers");
      automatic.push([
        `LSP(${name})`,
        ...environment(server.env, "lspServers"),
        server.command,
        ...strings(server.args, "lspServers"),
      ]);
    }
  for (const source of await sources(
    directory,
    "monitors/monitors.json",
    [manifest.monitors, experimental.monitors].flat(),
    "monitors",
  ))
    for (const monitor of Array.isArray(source) ? source : [source]) {
      if (!isRecord(monitor) || typeof monitor.command !== "string")
        throw unreadable("monitors");
      automatic.push([`monitor(${String(monitor.name)})`, monitor.command]);
    }
  return { mcp, automatic };
}
