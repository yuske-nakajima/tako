import type { ThemeName } from "@yuske-nakajima/tako-plugin-kit";
import { useSyncExternalStore } from "react";

const STORAGE_KEY = "tako.theme";
const DARK_QUERY = "(prefers-color-scheme: dark)";

function isThemeName(value: unknown): value is ThemeName {
  return value === "light" || value === "dark";
}

/** 画面に出ている明暗。`data-tako-theme` があればその値、なければ OS の設定。 */
export function currentTheme(): ThemeName {
  const fixed = document.documentElement.dataset.takoTheme;
  if (isThemeName(fixed)) return fixed;
  return window.matchMedia?.(DARK_QUERY).matches ? "dark" : "light";
}

/** 前に選んだ明暗を画面に付ける。違う明暗が一瞬見えないよう、最初の描画の前に呼ぶ。 */
export function restoreTheme(): void {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (isThemeName(saved)) document.documentElement.dataset.takoTheme = saved;
  } catch {
    // 保存した値を読めなければ、OS の設定に従う
  }
}

/** 明暗を選ぶ。次に開いたときも、OS の設定より優先する。 */
export function chooseTheme(theme: ThemeName): void {
  document.documentElement.dataset.takoTheme = theme;
  try {
    window.localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // 保存できなくても、この画面では選んだ明暗を使う
  }
}

function subscribe(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributeFilter: ["data-tako-theme"],
  });
  const query = window.matchMedia?.(DARK_QUERY);
  query?.addEventListener("change", onChange);
  return () => {
    observer.disconnect();
    query?.removeEventListener("change", onChange);
  };
}

/** 画面に出ている明暗。変わるたびに描き直させる。 */
export function useTheme(): ThemeName {
  return useSyncExternalStore(subscribe, currentTheme);
}
