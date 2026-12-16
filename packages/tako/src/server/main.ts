import type { RuntimeRecord } from "./runtime-record.js";
import { runtimeFilePath } from "./runtime-record.js";
import { startServer } from "./start.js";

/** 起動の結果として、CLI へ一度だけ送るメッセージ。 */
export type StartupMessage =
  | { ok: true; record: RuntimeRecord }
  | { ok: false; message: string };

function report(message: StartupMessage): Promise<void> {
  return new Promise((resolve) => {
    if (!process.send) return resolve();
    // CLI が先に終わっていても、サーバーは動かし続ける
    process.send(message, () => resolve());
  });
}

const [port, fallback] = process.argv.slice(2);

try {
  const { record, close } = await startServer({
    port: Number(port),
    fallback: fallback === "fallback",
    runtimeFile: runtimeFilePath(),
    onShutdown: () => process.exit(0),
  });
  if (close) {
    for (const signal of ["SIGINT", "SIGTERM"] as const)
      process.once(signal, () => {
        void close().finally(() => process.exit(0));
      });
  }
  await report({ ok: true, record });
  if (!close) process.exit(0);
} catch (error) {
  await report({
    ok: false,
    message: error instanceof Error ? error.message : String(error),
  });
  process.exit(1);
}
