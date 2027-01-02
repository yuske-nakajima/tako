import { useEffect, useState } from "react";
import { rpcCall } from "../shared/rpc-client.js";
import type { PluginSummary } from "../shared/rpc-contract.js";
import { onServerEvent } from "./server-events.js";

/** プラグインの画面 1 つ。 */
export interface PluginViewRef {
  plugin: string;
  path: string;
}

/** 配置の保存と、開いているタブの照合に使う鍵。path は / で始まるので、名前との境目は一意になる。 */
export function viewKey(view: PluginViewRef): string {
  return `${view.plugin}${view.path}`;
}

/** viewKey で作った鍵の画面。 */
export function viewOf(key: string): PluginViewRef {
  const at = key.indexOf("/");
  return { plugin: key.slice(0, at), path: key.slice(at) };
}

/** タブ列に並ぶ画面と、前に出している画面。 */
export interface ShownViews {
  /** 並び順。 */
  open: PluginViewRef[];
  /** 前に出している画面の鍵。 */
  active: string | null;
}

/** プラグインの一覧を読み、サーバーが変化を知らせるたびに読み直す。まだ読めていなければ null。 */
export function usePlugins(connection: number | null): PluginSummary[] | null {
  const [plugins, setPlugins] = useState<PluginSummary[] | null>(null);
  useEffect(() => {
    if (connection === null) return;
    let disposed = false;
    // 遅れて届いた古い応答で、新しい一覧を上書きしない
    let latest = 0;
    const load = async () => {
      const request = ++latest;
      try {
        const result = await rpcCall("plugin.list", {});
        if (!disposed && request === latest) setPlugins(result.plugins);
      } catch {}
    };
    void load();
    const off = onServerEvent((event) => {
      if (event.type === "plugins") void load();
    });
    return () => {
      disposed = true;
      off();
    };
  }, [connection]);
  return plugins;
}
