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
