import { useCallback, useEffect, useState } from "react";
import { rpcCall } from "../shared/rpc-client.js";
import type { Chat } from "../shared/rpc-contract.js";
import { MAIN_MIN } from "./SidebarResizer.js";
import { onServerEvent } from "./server-events.js";

const STORAGE_KEY = "tako.chat";
export const CHAT_WIDTH = { initial: 400, min: 320, max: 800 } as const;

export interface ChatLayout {
  open: boolean;
  /** 開いたのは、外の Claude が出したもの。利用者が使うまで、焦点を移さず、会話を動かさない。 */
  quiet: boolean;
  /** 画面の全体に広げている。 */
  maximized: boolean;
  width: number;
  /** 開いている会話。null は、新しい会話の入力欄。 */
  sessionId: string | null;
}

const INITIAL: ChatLayout = {
  open: false,
  quiet: false,
  maximized: false,
  width: CHAT_WIDTH.initial,
  sessionId: null,
};

const clampWidth = (width: number) =>
  Math.round(Math.min(CHAT_WIDTH.max, Math.max(CHAT_WIDTH.min, width)));

/** 保存した様子を読む。形の違う項目は、はじめの値にする。 */
export function parseChatLayout(text: string | null): ChatLayout {
  try {
    const value = JSON.parse(text ?? "null") as Record<string, unknown> | null;
    return {
      open: value?.open === true,
      quiet: false,
      maximized: value?.maximized === true,
      width:
        typeof value?.width === "number" && Number.isFinite(value.width)
          ? clampWidth(value.width)
          : INITIAL.width,
      sessionId: typeof value?.sessionId === "string" ? value.sessionId : null,
    };
  } catch {
    return INITIAL;
  }
}

/** 欄の見える幅。overlay なら、ほかの画面を狭めずに全体に重ねる。narrow は、並べて出せない狭い窓。limit は、この窓で広げられる幅。 */
export function chatPlace(
  layout: ChatLayout,
  windowWidth: number,
): {
  overlay: boolean;
  narrow: boolean;
  width: number;
  limit: number;
  column: number;
} {
  const room = windowWidth - MAIN_MIN;
  const narrow = room < CHAT_WIDTH.min;
  const overlay = layout.maximized || narrow;
  const limit = Math.max(room, CHAT_WIDTH.min);
  const width = Math.min(layout.width, limit);
  return {
    overlay,
    narrow,
    width,
    limit,
    column: layout.open && !overlay ? width : 0,
  };
}

export interface ChatActions {
  /** 会話を開く。null は、新しい会話の入力欄を開く。 */
  select: (sessionId: string | null) => void;
  setOpen: (open: boolean) => void;
  /** 外の Claude が出したものを見せるために開く。 */
  openQuietly: () => void;
  toggleMaximized: () => void;
  resize: (width: number) => void;
  /** 全体に重ねた欄を退けて、下の画面を見せる。 */
  uncover: (narrow: boolean) => void;
}

/** 利用者が開いたのではない欄を、次に開いたページで開かない。 */
function savedLayout({ quiet, open, ...layout }: ChatLayout): string {
  return JSON.stringify({ ...layout, open: open && !quiet });
}

/** チャットの欄の様子。ブラウザーに保存し、開き直しても同じ様子で開く。 */
export function useChatLayout(): [ChatLayout, ChatActions] {
  const [layout, setLayout] = useState(() => {
    try {
      return parseChatLayout(window.localStorage.getItem(STORAGE_KEY));
    } catch {
      return INITIAL;
    }
  });
  const update = useCallback((change: Partial<ChatLayout>) => {
    setLayout((current) => ({ ...current, ...change }));
  }, []);
  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, savedLayout(layout));
    } catch {}
  }, [layout]);
  const [actions] = useState<ChatActions>(() => ({
    select: (sessionId) => update({ sessionId, quiet: false }),
    setOpen: (open) => update({ open, quiet: false }),
    openQuietly: () => update({ open: true, quiet: true }),
    toggleMaximized: () =>
      setLayout((current) => ({ ...current, maximized: !current.maximized })),
    resize: (width) => update({ width: clampWidth(width) }),
    uncover: (narrow) =>
      update({
        maximized: false,
        ...(narrow ? { open: false, quiet: false } : {}),
      }),
  }));
  return [layout, actions];
}

/** チャットで始めた会話。最後に使った順。まだ読めていなければ null。 */
export function useChats(connection: number | null): Chat[] | null {
  const [chats, setChats] = useState<Chat[] | null>(null);
  useEffect(() => {
    if (connection === null) return;
    // 遅れて届いた古い応答で、新しい一覧を上書きしない
    let latest = 0;
    const load = async () => {
      const request = ++latest;
      try {
        const result = await rpcCall("chat.list", {});
        if (request === latest) setChats(result.chats);
      } catch {}
    };
    void load();
    const off = onServerEvent((event) => {
      if (event.type === "sessions") void load();
    });
    return () => {
      latest = -1;
      off();
    };
  }, [connection]);
  return chats;
}

/** ディレクトリーがまとまるリポジトリ。ないディレクトリーは null、調べている間は undefined。 */
export function useRepository(
  cwd: string | null,
  connection: number | null,
): string | null | undefined {
  const [found, setFound] = useState<{
    cwd: string;
    repository: string | null;
  } | null>(null);
  useEffect(() => {
    if (cwd === null || connection === null) return;
    let disposed = false;
    rpcCall("chat.repository", { cwd }).then(
      ({ repository }) => {
        if (!disposed) setFound({ cwd, repository });
      },
      () => {},
    );
    return () => {
      disposed = true;
    };
  }, [cwd, connection]);
  return found?.cwd === cwd ? found.repository : undefined;
}

/** パスの最後の名前。 */
export function baseName(target: string): string {
  return target.split(/[\\/]/).filter(Boolean).at(-1) ?? target;
}
