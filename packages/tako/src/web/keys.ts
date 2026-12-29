import type { KeyboardEvent } from "react";

/** ⌘ + Enter か Ctrl + Enter で action を動かす。Enter だけなら改行のまま。 */
export function onModEnter(action: () => void) {
  return (event: KeyboardEvent) => {
    if (
      event.key === "Enter" &&
      (event.metaKey || event.ctrlKey) &&
      !event.repeat &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      action();
    }
  };
}

export function isMac(): boolean {
  const platform =
    typeof navigator === "undefined" ? "" : navigator.platform || "";
  return /Mac|iPhone|iPad/.test(platform);
}

/**
 * ⌘ + 文字（Mac のほかは Ctrl + 文字）か。
 * macOS の Ctrl と文字の組は、入力欄でカーソルを動かす操作などに使うので、Mac では ⌘ だけを受ける。
 */
export function isModKey(event: globalThis.KeyboardEvent, key: string) {
  if (event.isComposing || event.key.toLowerCase() !== key) return false;
  if (event.altKey || event.shiftKey) return false;
  return isMac()
    ? event.metaKey && !event.ctrlKey
    : event.ctrlKey && !event.metaKey;
}
