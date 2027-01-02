import type { TakoViewing } from "@yuske-nakajima/tako-plugin-kit";
import { useCallback, useState } from "react";
import type { Reference } from "../shared/rpc-contract.js";
import { type DockLayout, viewOf } from "./PluginDock.js";

interface ViewState {
  viewing: TakoViewing | null;
  /** 送ったか外した選択。同じ選択が届き直しても、札に出さない。 */
  dismissed: string | null;
}

/** 入力欄の上に札で出す、前の画面で選んだ内容。 */
export interface AttachedSelection {
  /** 選んだ画面の鍵。 */
  view: string;
  label: string;
  reference: Reference;
}

const signature = (viewing: TakoViewing | null) =>
  viewing?.selection ? JSON.stringify(viewing.selection) : null;

/** 画面が知らせた、見ているディレクトリーと選んだ内容。前に出している画面のものだけを使う。 */
export function useViewing(layout: DockLayout): {
  cwd: string | null;
  attached: AttachedSelection | null;
  /** 画面が知らせた内容。null は、画面が読み込み直したか閉じた。 */
  report: (view: string, viewing: TakoViewing | null) => void;
  /** 送ったか外した選択を、別の場所を選ぶまで札に出さない。 */
  dismiss: (attached: AttachedSelection) => void;
} {
  const [views, setViews] = useState<Record<string, ViewState>>({});
  const report = useCallback((view: string, viewing: TakoViewing | null) => {
    setViews((current) => {
      const before = current[view];
      if (!before && viewing === null) return current;
      const dismissed = before?.dismissed ?? null;
      return {
        ...current,
        [view]: {
          viewing,
          dismissed:
            viewing === null || signature(viewing) === dismissed
              ? dismissed
              : null,
        },
      };
    });
  }, []);
  const dismiss = useCallback(
    ({ view, label, reference }: AttachedSelection) => {
      setViews((current) => {
        const before = current[view];
        if (!before) return current;
        const { attributes, text } = reference;
        return {
          ...current,
          [view]: {
            ...before,
            dismissed: JSON.stringify({ label, attributes, text }),
          },
        };
      });
    },
    [],
  );

  const front = layout.active;
  const state = front === null ? undefined : views[front];
  const selection = state?.viewing?.selection;
  return {
    cwd: state?.viewing?.cwd ?? null,
    attached:
      front !== null &&
      selection &&
      signature(state.viewing) !== state.dismissed
        ? {
            view: front,
            label: selection.label,
            reference: {
              plugin: viewOf(front).plugin,
              attributes: selection.attributes,
              text: selection.text,
            },
          }
        : null,
    report,
    dismiss,
  };
}
