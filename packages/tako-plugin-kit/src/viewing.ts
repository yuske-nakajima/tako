import {
  isTakoReferenceAttributes,
  limitTakoReferenceText,
  TAKO_REFERENCE_LIMIT,
  type TakoReferenceAttributes,
} from "./reference.js";
import { onTakoOrigin, takoOrigin } from "./tako-origin.js";

/** プラグインの画面が、見ている場所と選んだ内容を tako へ知らせる。 */
export const TAKO_VIEWING = "tako:viewing";

/** 画面で選んだ内容。利用者が送ったときだけ、tako がチャットの文に添える。 */
export interface TakoSelection {
  /** 入力欄の上の札に出す名前。 */
  label: string;
  attributes: TakoReferenceAttributes;
  text: string;
}

export interface TakoViewing {
  /** 画面が見ているディレクトリーの絶対パス。なければ null。 */
  cwd: string | null;
  /** 選んだ内容。選んでいなければ null。 */
  selection: TakoSelection | null;
}

export interface TakoViewingMessage extends TakoViewing {
  type: typeof TAKO_VIEWING;
  version: 1;
}

const CWD_LIMIT = 4_096;

function isSelection(value: unknown): value is TakoSelection {
  if (typeof value !== "object" || value === null) return false;
  const selection = value as Record<string, unknown>;
  return (
    typeof selection.label === "string" &&
    selection.label.trim() !== "" &&
    selection.label.length <= TAKO_REFERENCE_LIMIT.label &&
    isTakoReferenceAttributes(selection.attributes) &&
    typeof selection.text === "string"
  );
}

/**
 * 受け取った tako:viewing を読む。形が違えば null。
 * 選んだ内容が決まりに合わなければ、選んだ内容だけを捨てる。長い本文は切る。
 */
export function readTakoViewing(value: unknown): TakoViewing | null {
  if (typeof value !== "object" || value === null) return null;
  const message = value as Record<string, unknown>;
  if (message.type !== TAKO_VIEWING || message.version !== 1) return null;
  const cwd =
    typeof message.cwd === "string" && message.cwd.length <= CWD_LIMIT
      ? message.cwd || null
      : null;
  if (!isSelection(message.selection)) return { cwd, selection: null };
  const { label, attributes, text } = message.selection;
  return {
    cwd,
    selection: {
      label,
      attributes: { ...attributes },
      text: limitTakoReferenceText(text),
    },
  };
}

let latest: TakoViewing | null = null;

function send(): void {
  const origin = takoOrigin();
  if (origin === null || latest === null) return;
  const message: TakoViewingMessage = {
    type: TAKO_VIEWING,
    version: 1,
    cwd: latest.cwd,
    selection: latest.selection && {
      ...latest.selection,
      text: limitTakoReferenceText(latest.selection.text),
    },
  };
  window.parent.postMessage(message, origin);
}

onTakoOrigin(send);

/**
 * この画面が見ている場所と選んだ内容を tako へ知らせる。変わるたびに、いまの全体を渡す。
 * tako からの知らせが listenTakoInit か listenTakoLocation に届く前に呼んだものは、届いたときに送る。
 */
export function reportTakoViewing(viewing: TakoViewing): void {
  latest = viewing;
  send();
}
