import { createInterface } from "node:readline/promises";
import { callServer } from "../server/probe.js";
import type {
  PluginDisclosure,
  PluginSummary,
} from "../shared/rpc-contract.js";
import type { CliAction } from "./args.js";
import { connectOrStart } from "./server-control.js";

const TIMEOUT_MS = 30_000;

export interface PluginIo {
  print: (line: string) => void;
  /** 端末で y/N を聞く。端末でないときは null。 */
  confirm: ((question: string) => Promise<boolean>) | null;
}

export function terminalIo(): PluginIo {
  return {
    print: (line) => console.log(line),
    confirm: process.stdin.isTTY
      ? async (question) => {
          const prompt = createInterface({
            input: process.stdin,
            output: process.stdout,
          });
          try {
            const answer = await prompt.question(question);
            return /^y(es)?$/i.test(answer.trim());
          } finally {
            prompt.close();
          }
        }
      : null,
  };
}

/** 空白や記号を含む引数は引用符で囲み、1 つの引数の境目を見せる。 */
function quote(arg: string): string {
  return /^[\w@%+=:,./-]+$/.test(arg) ? arg : JSON.stringify(arg);
}

/** 追加の前に示す、プラグインが行うこと。 */
export function describeDisclosure(disclosure: PluginDisclosure): string[] {
  return [
    `プラグイン ${disclosure.name} を追加します`,
    `  取得元: ${JSON.stringify(disclosure.path)}`,
    `  起動するコマンド: ${disclosure.command ? disclosure.command.map(quote).join(" ") : "なし"}`,
    `  書き込み: ${disclosure.access === "write" ? "する（書き込みのツールは許可の確認を通る）" : "しない"}`,
    `  受け取るイベント: ${disclosure.events.length > 0 ? disclosure.events.join("、") : "なし"}`,
    `  描く出力（入力と出力がプラグインの画面に渡る）: ${
      disclosure.renderers.length > 0
        ? disclosure.renderers
            .map(({ tool, command }) =>
              command === null
                ? quote(tool)
                : `${quote(tool)} の ${quote(command)}`,
            )
            .join("、")
        : "なし"
    }`,
  ];
}

const SERVER_LABEL: Record<PluginSummary["server"], string> = {
  none: "サーバーなし",
  starting: "起動中",
  running: "動いている",
  external: "動いている（tako の外で起動）",
  failed: "止めた",
};

export function describePlugins(plugins: PluginSummary[]): string[] {
  if (plugins.length === 0) return ["プラグインは入っていません"];
  return plugins.flatMap((plugin) => [
    `${plugin.name}  ${SERVER_LABEL[plugin.server]}  ${plugin.path}`,
    ...(plugin.problem ? [`  ${plugin.problem}`] : []),
  ]);
}

type PluginAction = Extract<
  CliAction,
  { kind: "plugin-list" | "plugin-link" | "plugin-remove" }
>;

/** @throws 断られたとき、サーバーが誤りを返したとき */
export async function runPlugin(
  action: PluginAction,
  io: PluginIo,
): Promise<void> {
  const { record } = await connectOrStart(null);
  const call = <
    M extends
      | "plugin.list"
      | "plugin.inspect"
      | "plugin.link"
      | "plugin.remove",
  >(
    method: M,
    params: Parameters<typeof callServer<M>>[2],
  ) => callServer(record.port, method, params, TIMEOUT_MS);

  switch (action.kind) {
    case "plugin-list": {
      const { plugins } = await call("plugin.list", {});
      for (const line of describePlugins(plugins)) io.print(line);
      return;
    }
    case "plugin-link": {
      const disclosure = await call("plugin.inspect", { path: action.path });
      for (const line of describeDisclosure(disclosure)) io.print(line);
      if (!action.yes) {
        if (!io.confirm)
          throw new Error(
            "端末でないときは、示した内容を確かめたうえで --yes を付けてください",
          );
        if (!(await io.confirm("追加しますか? [y/N] ")))
          throw new Error("追加をやめました");
      }
      const { name } = await call("plugin.link", {
        path: action.path,
        approved: {
          name: disclosure.name,
          command: disclosure.command,
          access: disclosure.access,
          events: disclosure.events,
          renderers: disclosure.renderers,
        },
      });
      io.print(`プラグイン ${name} を追加しました`);
      return;
    }
    case "plugin-remove": {
      const { dataDirectory } = await call("plugin.remove", {
        name: action.name,
      });
      io.print(
        `プラグイン ${action.name} を外しました。データは ${dataDirectory} に残しています`,
      );
    }
  }
}
