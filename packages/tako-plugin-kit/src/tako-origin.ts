/** tako:init が届いたオリジン。tako のポートは変わるので、届くまでわからない。 */
let known: string | null = null;
const listeners = new Set<() => void>();

export const takoOrigin = (): string | null => known;

/** tako からの知らせが届くたびに呼ぶ。tako は読み込み直した画面の前の内容を捨てるので、そのたびに送り直せる。 */
export function onTakoOrigin(listener: () => void): void {
  listeners.add(listener);
}

export function rememberTakoOrigin(origin: string): void {
  known = origin;
  for (const listener of listeners) listener();
}
