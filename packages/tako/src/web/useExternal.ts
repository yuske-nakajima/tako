import { useEffect, useState } from "react";
import type { ExternalItem } from "../shared/external.js";
import { rpcCall } from "../shared/rpc-client.js";
import { onServerEvent } from "./server-events.js";
import type { ChatActions } from "./useChat.js";

export interface ExternalFeedState {
  /** 古い順。 */
  items: ExternalItem[];
  /** 答えを待っている質問の数。 */
  waiting: number;
  /** チャットの欄を開かずに、まだ見ていないものがある。 */
  unseen: boolean;
  /** 欄を開いたのは利用者ではない。焦点を移さない。 */
  quiet: boolean;
}

/** 一覧と、ページを読み込んだあとに届いた最後のもの。 */
function useExternalItems(connection: number | null) {
  const [state, setState] = useState<{
    items: ExternalItem[];
    /** まだ 1 度も読めていなければ null。 */
    known: ReadonlySet<string> | null;
    arrived: string | null;
  }>({ items: [], known: null, arrived: null });
  useEffect(() => {
    if (connection === null) return;
    // 遅れて届いた古い応答で、新しい一覧を上書きしない
    let latest = 0;
    const load = async () => {
      const request = ++latest;
      try {
        const { items } = await rpcCall("external.list", {});
        if (request !== latest) return;
        setState(({ known, arrived }) => ({
          items,
          known: new Set(items.map(({ id }) => id)),
          arrived:
            (known && items.findLast(({ id }) => !known.has(id))?.id) ||
            arrived,
        }));
      } catch {}
    };
    void load();
    const off = onServerEvent((event) => {
      if (event.type === "external") void load();
    });
    return () => {
      latest = -1;
      off();
    };
  }, [connection]);
  return state;
}

/**
 * 外の Claude が出したもの。届いたら、チャットの欄を開いて見せる。
 * 画面の全体に重なる欄は、利用者が見ているものを隠すので開かず、ボタンで知らせる。
 */
export function useExternalFeed({
  connection,
  open,
  overlay,
  setOpen,
}: {
  connection: number | null;
  /** チャットの欄を開いている。 */
  open: boolean;
  /** 開いた欄は、画面の全体に重なる。 */
  overlay: boolean;
  setOpen: ChatActions["setOpen"];
}): ExternalFeedState {
  const { items, arrived } = useExternalItems(connection);
  const [seen, setSeen] = useState<string | null>(null);
  const [quiet, setQuiet] = useState(false);
  useEffect(() => {
    if (arrived === seen) return;
    if (!open) {
      if (overlay) return;
      setQuiet(true);
      setOpen(true);
    }
    setSeen(arrived);
  }, [arrived, seen, open, overlay, setOpen]);
  useEffect(() => {
    if (!open) setQuiet(false);
  }, [open]);
  return {
    items,
    waiting: items.filter(
      ({ content }) =>
        content.kind === "questions" && content.state === "waiting",
    ).length,
    unseen: arrived !== seen,
    quiet,
  };
}
