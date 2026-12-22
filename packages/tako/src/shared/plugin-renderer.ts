import type { Entry, PluginSummary } from "./rpc-contract.js";

/** 出力を描く、プラグインのサーバーの画面。 */
export interface RendererTarget {
  plugin: string;
  /** プラグインのサーバーのオリジン。 */
  origin: string;
  /** サーバーの中のパス。 */
  path: string;
}

/**
 * コマンドの最初の語から、プログラムの名前を取り出す。前に置いた `NAME=value` は飛ばし、パスは名前だけにする。
 * 語がないとき、`;`、`&`、`|`、改行、`` ` ``、`$(`、`<(`、`>(` で別のコマンドを動かすとき、
 * プログラムの名前までに引用符か `\` があるときは null。
 * 別のコマンドの出力を、最初のコマンドを描くプラグインへ渡さないため。引用符は語の境目を変えるので、解かずに断る。
 */
export function commandName(command: string): string | null {
  if (/[;&|\n\r`]|[$<>]\(/.test(command)) return null;
  for (const word of command.trim().split(/\s+/)) {
    if (/['"\\]/.test(word)) return null;
    if (word === "" || /^[A-Za-z_][A-Za-z0-9_]*=/.test(word)) continue;
    const name = word.split("/").pop();
    return name ? name : null;
  }
  return null;
}

/** 描く対象。ツールの名前と、Bash で動かしたコマンド。 */
export function renderSubject(
  entry: Entry,
): { tool: string; command: string | null } | null {
  if (entry.kind === "shell") return { tool: "Bash", command: entry.command };
  if (entry.kind !== "tool") return null;
  const input = entry.input as { command?: unknown } | null;
  return {
    tool: entry.name,
    command:
      entry.name === "Bash" && typeof input?.command === "string"
        ? input.command
        : null,
  };
}

/**
 * 出力を描くプラグインの画面を選ぶ。サーバーが動いているプラグインのうち、一覧の順で最初に当てはまる宣言を使う。
 * `command` を書いた宣言は、コマンドの最初の語の名前が同じときだけ当てはまる。
 */
export function findRenderer(
  plugins: readonly PluginSummary[],
  subject: { tool: string; command: string | null },
): RendererTarget | null {
  const name = subject.command === null ? null : commandName(subject.command);
  for (const plugin of plugins) {
    if (plugin.origin === null) continue;
    for (const renderer of plugin.renderers) {
      if (renderer.tool !== subject.tool) continue;
      if (renderer.command !== null && renderer.command !== name) continue;
      return {
        plugin: plugin.name,
        origin: plugin.origin,
        path: renderer.path,
      };
    }
  }
  return null;
}
