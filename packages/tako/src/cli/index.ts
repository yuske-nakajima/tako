import { APP_VERSION } from "../meta.js";
import { type CliAction, HELP_TEXT, parseCliArgs } from "./args.js";
import { runMcp } from "./mcp/index.js";
import { runPlugin, terminalIo } from "./plugin.js";
import { connectOrStart, stopServer } from "./server-control.js";

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function run(action: CliAction): Promise<void> {
  switch (action.kind) {
    case "plugin-add":
    case "plugin-update":
    case "plugin-list":
    case "plugin-link":
    case "plugin-remove":
      await runPlugin(action, terminalIo());
      return;
    case "mcp":
      await runMcp();
      return;
    case "help":
      console.log(HELP_TEXT);
      return;
    case "version":
      console.log(APP_VERSION);
      return;
    case "stop": {
      const stopped = await stopServer();
      console.log(
        stopped
          ? `tako サーバーを止めました (ポート ${stopped.port})`
          : "tako サーバーは動いていません",
      );
      return;
    }
    case "start": {
      const { record, version } = await connectOrStart(action.port);
      const { port } = record;
      if (version !== APP_VERSION)
        console.error(
          `動いている tako サーバーの版は ${version} です。${APP_VERSION} を使うには、tako --stop で止めてからやり直してください`,
        );
      if (action.port && action.port !== port)
        console.error(
          `tako サーバーはすでにポート ${port} で動いています。ポートを変えるには、tako --stop で止めてからやり直してください`,
        );
      console.log(`http://127.0.0.1:${port}`);
    }
  }
}

/** @returns プロセスの終了コード */
export async function main(args: string[]): Promise<number> {
  let action: CliAction;
  try {
    action = parseCliArgs(args);
  } catch (error) {
    console.error(messageOf(error));
    console.error("使い方は tako --help で確認できます");
    return 2;
  }
  try {
    await run(action);
    return 0;
  } catch (error) {
    console.error(messageOf(error));
    return 1;
  }
}
