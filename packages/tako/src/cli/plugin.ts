import { createInterface } from "node:readline/promises";
import { APP_VERSION } from "../meta.js";
import { callServer } from "../server/probe.js";
import { versionLabel } from "../shared/plugin-version.js";
import type {
  PluginDisclosure,
  PluginSummary,
  RpcMethod,
  RpcParams,
  StagedPlugin,
} from "../shared/rpc-contract.js";
import type { CliAction } from "./args.js";
import { connectOrStart } from "./server-control.js";

const TIMEOUT_MS = 30_000;
/** 取得、インストール、ビルドと、進んでいる入れ替えの終わりを待つ操作の上限。それぞれの時間切れはサーバーが決める。 */
const INSTALL_TIMEOUT_MS = 60 * 60_000;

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

/** git から取得したプラグインの、取得元と、入れるときに動かすコマンド。 */
function describeStaged(staged: StagedPlugin): string[] {
  const { source, install, replaces } = staged;
  const previous = replaces
    ? replaces.source.kind === "git"
      ? `${replaces.source.url} ${versionLabel(replaces.source)}`
      : replaces.path
    : null;
  return [
    `  取得元: ${source.url}`,
    `  版: ${versionLabel(source)}（コミット ${source.commit.slice(0, 12)}）`,
    ...(previous ? [`  置き換えるもの: ${previous}`] : []),
    `  入れるときに動かすコマンド: ${install.length > 0 ? install.map((command) => command.map(quote).join(" ")).join("、") : "なし"}`,
  ];
}

/** 追加と更新の前に示す、プラグインが行うこと。 */
export function describeDisclosure(
  disclosure: PluginDisclosure,
  staged: StagedPlugin | null = null,
  action: "追加" | "更新" = "追加",
  enabledSchedules: readonly string[] = staged?.enabledSchedules ?? [],
): string[] {
  return [
    `プラグイン ${disclosure.name} を${action}します`,
    ...(staged
      ? describeStaged(staged)
      : [`  取得元: ${JSON.stringify(disclosure.path)}`]),
    `  起動するコマンド: ${disclosure.command ? disclosure.command.map(quote).join(" ") : "なし"}`,
    `  起動する MCP のサーバー: ${disclosure.mcp.length > 0 ? disclosure.mcp.map((command) => command.map(quote).join(" ")).join("、") : "なし"}`,
    `  自動で動く hooks など: ${disclosure.automatic.length > 0 ? disclosure.automatic.map((command) => command.map(quote).join(" ")).join("、") : "なし"}`,
    `  書き込み: ${disclosure.access === "write" ? "する（書き込みのツールは許可の確認を通る）" : "しない"}`,
    `  受け取るイベント（session では、開いているセッションの作業ディレクトリーも画面に渡る）: ${disclosure.events.length > 0 ? disclosure.events.join("、") : "なし"}`,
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
    `  定期実行（新しい予定は止めた状態で足す）:${disclosure.schedules.length > 0 ? "" : " なし"}`,
    ...disclosure.schedules.flatMap(({ name, prompt, tools }) => [
      `    ${JSON.stringify(name)}（ツール: ${tools.map(quote).join("、") || "なし"}）`,
      ...(enabledSchedules.includes(name)
        ? [
            `      有効にしてあります。${action}のあとも有効のまま、この指示とツールで動きます`,
          ]
        : []),
      ...prompt.split("\n").map((line) => `      ${line}`),
    ]),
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
    `${plugin.name}  ${SERVER_LABEL[plugin.server]}  ${
      plugin.source.kind === "git"
        ? `${versionLabel(plugin.source)}  ${plugin.source.url}`
        : plugin.path
    }`,
    ...(plugin.problem ? [`  ${plugin.problem}`] : []),
  ]);
}

type PluginAction = Extract<
  CliAction,
  {
    kind:
      | "plugin-add"
      | "plugin-update"
      | "plugin-list"
      | "plugin-link"
      | "plugin-remove";
  }
>;

/** 示した内容でよいかを確かめる。--yes があれば聞かない。 */
async function requireConsent(
  yes: boolean,
  io: PluginIo,
  action: "追加" | "更新",
): Promise<void> {
  if (yes) return;
  if (!io.confirm)
    throw new Error(
      "端末でないときは、示した内容を確かめたうえで --yes を付けてください",
    );
  if (!(await io.confirm(`${action}しますか? [y/N] `)))
    throw new Error(`${action}をやめました`);
}

/** @throws 断られたとき、サーバーが誤りを返したとき */
export async function runPlugin(
  action: PluginAction,
  io: PluginIo,
): Promise<void> {
  const { record, version } = await connectOrStart(null);
  // 版が違うサーバーは、CLI が送る内容か操作を知らないことがある
  if (
    version !== APP_VERSION &&
    action.kind !== "plugin-list" &&
    action.kind !== "plugin-remove"
  )
    throw new Error(
      `動いている tako サーバーの版は ${version} で、この CLI の ${APP_VERSION} と違います。tako --stop で止めてからやり直してください`,
    );
  const call = <M extends RpcMethod>(
    method: M,
    params: RpcParams<M>,
    timeoutMs = TIMEOUT_MS,
  ) => callServer(record.port, method, params, timeoutMs);

  /** 取得したものを、要るときは確認を取って入れる。断られたら捨てる。 */
  const install = async (
    staged: StagedPlugin,
    yes: boolean,
    kind: "追加" | "更新",
  ) => {
    const { stageId, disclosure } = staged;
    if (staged.confirm) {
      for (const line of describeDisclosure(disclosure, staged, kind))
        io.print(line);
      try {
        await requireConsent(yes, io, kind);
      } catch (error) {
        await call("plugin.discard", { stageId }).catch(() => {});
        throw error;
      }
    }
    io.print("入れています…");
    const { name } = await call(
      "plugin.install",
      { stageId, confirmed: staged.confirm },
      INSTALL_TIMEOUT_MS,
    );
    io.print(
      `プラグイン ${name} を${kind}しました（${versionLabel(staged.source)}）`,
    );
  };
  const update = async (name: string, yes: boolean) => {
    io.print(`${name} の新しい版を確かめています…`);
    const { staged } = await call(
      "plugin.fetchUpdate",
      { name },
      INSTALL_TIMEOUT_MS,
    );
    if (staged) await install(staged, yes, "更新");
    else io.print(`${name} は新しい版です`);
  };

  switch (action.kind) {
    case "plugin-list": {
      const { plugins } = await call("plugin.list", {});
      for (const line of describePlugins(plugins)) io.print(line);
      return;
    }
    case "plugin-add": {
      io.print("取得しています…");
      const staged = await call(
        "plugin.fetch",
        { source: action.source },
        INSTALL_TIMEOUT_MS,
      );
      await install(staged, action.yes, "追加");
      return;
    }
    case "plugin-update": {
      if (action.name !== null) {
        await update(action.name, action.yes);
        return;
      }
      const { plugins } = await call("plugin.list", {});
      const names = plugins
        .filter((plugin) => plugin.source.kind === "git")
        .map((plugin) => plugin.name);
      if (names.length === 0)
        io.print("git から追加したプラグインはありません");
      // 1 つの失敗で、残りの更新をやめない
      const failures: string[] = [];
      for (const name of names)
        try {
          await update(name, action.yes);
        } catch (error) {
          failures.push(
            `${name}: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      if (failures.length > 0) throw new Error(failures.join("\n"));
      return;
    }
    case "plugin-link": {
      const { enabledSchedules, ...disclosure } = await call("plugin.inspect", {
        path: action.path,
      });
      for (const line of describeDisclosure(
        disclosure,
        null,
        "追加",
        enabledSchedules,
      ))
        io.print(line);
      await requireConsent(action.yes, io, "追加");
      const link = {
        path: action.path,
        approved: {
          name: disclosure.name,
          command: disclosure.command,
          mcp: disclosure.mcp,
          automatic: disclosure.automatic,
          access: disclosure.access,
          events: disclosure.events,
          renderers: disclosure.renderers,
          schedules: disclosure.schedules,
        },
      };
      const { name } = await call("plugin.link", link, INSTALL_TIMEOUT_MS);
      io.print(`プラグイン ${name} を追加しました`);
      return;
    }
    case "plugin-remove": {
      const { name } = action;
      const { dataDirectory, hasData } = await call(
        "plugin.remove",
        { name },
        INSTALL_TIMEOUT_MS,
      );
      io.print(`プラグイン ${name} を外しました`);
      if (!hasData) return;
      const remove = await io.confirm?.(
        `データ（${dataDirectory}）も消しますか? 元に戻せません [y/N] `,
      );
      if (remove) {
        await call("plugin.removeData", { name }, INSTALL_TIMEOUT_MS);
        io.print("データを消しました");
      } else io.print(`データは ${dataDirectory} に残しています`);
    }
  }
}
