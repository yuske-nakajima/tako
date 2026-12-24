/** 利用者に示す版。版のタグがなければ、コミットの先頭の 12 文字にする。 */
export function versionLabel(source: {
  version: string | null;
  commit: string;
}): string {
  return source.version ?? source.commit.slice(0, 12);
}
