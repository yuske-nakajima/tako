import path from "node:path";
import { parseArgs } from "node:util";

export const DEFAULT_PORT = 6300;

/** Fetch の規格で、ブラウザーと Node の fetch が接続を拒否するポート。 */
const BLOCKED_PORTS = new Set([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79,
  87, 95, 101, 102, 103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137,
  139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532,
  540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723,
  2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669,
  6679, 6697, 10080,
]);

export const HELP_TEXT = `Usage: tako [options]
       tako plugin <add|update|list|link|remove> [...]
       tako mcp

Claude のセッションに、生成 UI をプラグインで足すローカルのホストアプリ。
サーバーを裏で起動し、ブラウザーで開く URL を表示します。

Options:
  --port <port>  待ち受けるポート。0 は空いているポートを使う
                 (省略時は ${DEFAULT_PORT}。使われていれば空いているポート)
  --stop         動いているサーバーを止める
  -h, --help     この説明を表示する
  -v, --version  版を表示する

Plugins:
  tako plugin add <name|url> [--yes]
                                   一覧の名前か git の URL から追加する。URL の
                                   あとに #<タグ、ブランチ、コミット> を付けると、
                                   その版を入れる
  tako plugin update [<name>] [--yes]
                                   git から追加したプラグインを新しい版にする
                                   (名前を省くとすべて)
  tako plugin list                 入れたプラグインと、サーバーの様子を表示する
  tako plugin link <path> [--yes]  手元のディレクトリーのプラグインを追加する
                                   (--yes は、示す内容を確かめずに追加する)
  tako plugin remove <name>        プラグインを外す。データを消すかは別に確かめる

MCP:
  tako mcp                         標準入出力の MCP サーバーとして動く。Claude Code など
                                   に入れると、全プラグインのツールを使える`;

export type CliAction =
  | { kind: "help" }
  | { kind: "version" }
  | { kind: "stop" }
  | { kind: "mcp" }
  /** port は、指定がないときに null。 */
  | { kind: "start"; port: number | null }
  | { kind: "plugin-list" }
  /** path は、起動した場所を基準に解決した絶対パス。 */
  | { kind: "plugin-link"; path: string; yes: boolean }
  | { kind: "plugin-add"; source: string; yes: boolean }
  /** name は、すべてのプラグインなら null。 */
  | { kind: "plugin-update"; name: string | null; yes: boolean }
  | { kind: "plugin-remove"; name: string };

function parsePort(value: string): number {
  const port = Number(value);
  if (!/^\d+$/.test(value) || port > 65_535)
    throw new Error("--port には 0 から 65535 の整数を指定してください");
  if (BLOCKED_PORTS.has(port))
    throw new Error(
      `ポート ${port} はブラウザーが接続を拒否します。別のポートを指定してください`,
    );
  return port;
}

function parsePluginArgs(args: string[], cwd: string): CliAction {
  const { values, positionals } = parseArgs({
    args,
    options: { yes: { type: "boolean", short: "y" } },
    allowPositionals: true,
  });
  const [command, target, ...rest] = positionals;
  if (rest.length > 0) throw new Error(`余分な引数があります: ${rest[0]}`);
  const yes = values.yes ?? false;
  if (yes && !["add", "update", "link"].includes(command ?? ""))
    throw new Error("--yes は tako plugin の add、update、link にだけ使えます");
  switch (command) {
    case "list":
      if (target !== undefined)
        throw new Error(`余分な引数があります: ${target}`);
      return { kind: "plugin-list" };
    case "link":
      if (target === undefined)
        throw new Error("追加するプラグインのディレクトリーを指定してください");
      return {
        kind: "plugin-link",
        path: path.resolve(cwd, target),
        yes,
      };
    case "add":
      if (target === undefined)
        throw new Error(
          "追加するプラグインの名前か git の URL を指定してください",
        );
      return { kind: "plugin-add", source: target, yes };
    case "update":
      return { kind: "plugin-update", name: target ?? null, yes };
    case "remove":
      if (target === undefined)
        throw new Error("外すプラグインの名前を指定してください");
      return { kind: "plugin-remove", name: target };
    default:
      throw new Error(
        command === undefined
          ? "tako plugin のあとに add、update、list、link、remove のどれかを指定してください"
          : `tako plugin ${command} はありません`,
      );
  }
}

/** @throws 引数が正しくないとき */
export function parseCliArgs(
  args: string[],
  cwd: string = process.cwd(),
): CliAction {
  if (args[0] === "plugin") return parsePluginArgs(args.slice(1), cwd);
  if (args[0] === "mcp") {
    parseArgs({ args: args.slice(1), options: {} });
    return { kind: "mcp" };
  }
  const { values } = parseArgs({
    args,
    options: {
      port: { type: "string" },
      stop: { type: "boolean" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
    },
  });
  if (values.help) return { kind: "help" };
  if (values.version) return { kind: "version" };
  if (values.stop) {
    if (values.port !== undefined)
      throw new Error("--stop と --port は同時に指定できません");
    return { kind: "stop" };
  }
  return {
    kind: "start",
    port: values.port === undefined ? null : parsePort(values.port),
  };
}
