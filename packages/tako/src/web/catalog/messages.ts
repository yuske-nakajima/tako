import type { Language } from "../i18n.js";

/** 明暗。 */
export type Theme = "light" | "dark";

/** カタログの画面から見本の iframe に送るもの。 */
export type ToFrame = {
  type: "show";
  args: Record<string, unknown>;
  theme: Theme;
  language: Language;
};

/** 部品がサーバーに送った通信 1 回分。 */
export interface CallRecord {
  method: string;
  params: unknown;
  /** 偽のサーバーが失敗を返したときの文。 */
  error: string | null;
}

/** 見本の iframe からカタログの画面に送るもの。 */
export type FromFrame =
  | { type: "ready" }
  /** 部品を作り直した。このあとの call は、作り直した部品が呼んだもの。 */
  | { type: "shown" }
  | { type: "height"; height: number }
  | { type: "call"; call: CallRecord };
