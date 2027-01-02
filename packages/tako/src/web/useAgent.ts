import { useEffect, useState } from "react";
import { rpcCall } from "../shared/rpc-client.js";
import type { Model } from "../shared/rpc-contract.js";

/** モデルの一覧を読めなかったときに、聞き直すまでの長さ。 */
const MODELS_RETRY_MS = 60_000;

/**
 * 使える claude、ターミナル、モデルの一覧。
 * @param choosing モデルを選ぶ欄を開いているか。開くたびに一覧を聞き直す
 */
export function useAgent(connection: number | null, choosing: boolean) {
  /** claude の場所。見つからなければ null、まだわからなければ undefined。 */
  const [executable, setExecutable] = useState<string | null | undefined>();
  const [terminal, setTerminal] = useState(false);
  const [models, setModels] = useState<Model[]>([]);
  useEffect(() => {
    if (connection === null) return;
    rpcCall("agent.status", {})
      .then((result) => {
        setExecutable(result.executable);
        setTerminal(result.terminal);
      })
      .catch(() => {});
  }, [connection]);

  // 一覧はサーバーが覚えているので、始めるダイアログを開くたびに聞き直してよい
  useEffect(() => {
    if (connection === null || !executable) return;
    void choosing;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let active = true;
    const ask = async () => {
      const models = await rpcCall("agent.models", {}).then(
        (result) => result.models,
        () => null,
      );
      if (!active) return;
      // 読めないあいだは、前に読めた一覧を残す
      if (models) setModels(models);
      else retry = setTimeout(ask, MODELS_RETRY_MS);
    };
    void ask();
    return () => {
      active = false;
      clearTimeout(retry);
    };
  }, [connection, executable, choosing]);
  return { executable, terminal, models };
}
