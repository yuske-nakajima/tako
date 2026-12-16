import { parseArgs } from "node:util";

export const DEFAULT_PORT = 6300;

export const HELP_TEXT = `Usage: tako [options]

Claude のセッションに、生成 UI をプラグインで足すローカルのホストアプリ。
サーバーを裏で起動し、ブラウザーで開く URL を表示します。

Options:
  --port <port>  待ち受けるポート。0 は空いているポートを使う
                 (省略時は ${DEFAULT_PORT}。使われていれば空いているポート)
  --stop         動いているサーバーを止める
  -h, --help     この説明を表示する
  -v, --version  版を表示する`;

export type CliAction =
  | { kind: "help" }
  | { kind: "version" }
  | { kind: "stop" }
  /** port は、指定がないときに null。 */
  | { kind: "start"; port: number | null };

function parsePort(value: string): number {
  const port = Number(value);
  if (!/^\d+$/.test(value) || port > 65_535)
    throw new Error("--port には 0 から 65535 の整数を指定してください");
  return port;
}

/** @throws 引数が正しくないとき */
export function parseCliArgs(args: string[]): CliAction {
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
