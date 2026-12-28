/** tako:init が届いたオリジン。tako のポートは変わるので、届くまでわからない。 */
let known: string | null = null;

export const takoOrigin = (): string | null => known;

export function rememberTakoOrigin(origin: string): void {
  known = origin;
}
