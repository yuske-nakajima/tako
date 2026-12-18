export * from "./theme.js";

/** 宣言の形式の版。 */
export const PLUGIN_CONTRACT_VERSION = 1;

/** 画面の中の場所を指し示すときの見せ方。 */
export type PointingStyle = "pulse" | "trace" | "zoom";

/** プラグインのサーバーを起動するコマンド。 */
export interface PluginServer {
  command: string;
  args?: string[];
}

/** ペインに iframe で出す画面。 */
export interface PluginView {
  /** プラグインのサーバーの中のパス。`/` から始める。 */
  path: string;
  /** ペインの名前。 */
  title: string;
}

/** 画面の場所を指し示すときに、プラグインのサーバーで呼ぶ RPC。 */
export interface PluginPointing {
  method: string;
  /** 対応する見せ方。 */
  styles: PointingStyle[];
}

/** 定期実行する内容。 */
export interface PluginSchedule {
  name: string;
  prompt: string;
  /** 実行中に使うツールの名前。 */
  tools: string[];
}

/** ツールやコマンドの出力のうち、プラグインの画面で描くもの。 */
export interface PluginRenderer {
  /** 出力を描くツールの名前。 */
  tool: string;
  /** Bash などのツールで、対象をこのコマンドの出力に絞る。 */
  command?: string;
  /** 描画に使う、プラグインのサーバーの中のパス。 */
  path: string;
}

/** `.tako-plugin/plugin.json` に書く、tako 用の宣言。 */
export interface PluginManifest {
  contract: typeof PLUGIN_CONTRACT_VERSION;
  /** サーバーを持たないプラグインでは省く。 */
  server?: PluginServer;
  views?: PluginView[];
  navigate?: PluginPointing;
  highlight?: PluginPointing;
  /** `read` は読むだけ、`write` は書き込みを持つ。 */
  access: "read" | "write";
  /** `~/.tako/data/<name>/` を使うか。 */
  data?: boolean;
  schedules?: PluginSchedule[];
  renderers?: PluginRenderer[];
}
