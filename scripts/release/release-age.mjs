const MINUTES_PER_DAY = 1440;
const EXCLUDE_KEY = "minimumReleaseAgeExclude:";
const LIST_ITEM = /^ {2}- (["']?)(.+)\1$/;

/** `name@range` から名前だけを取り出す。スコープの先頭の @ は名前に含める */
function packageName(entry) {
  const at = entry.indexOf("@", 1);
  return at === -1 ? entry : entry.slice(0, at);
}

/**
 * pnpm-workspace.yaml の公開からの待機の設定を、npm install の引数にする。
 * npm は pnpm の設定を読まないため、同じ基準を引数で渡す。
 * npm の min-release-age は日数で、min-release-age-exclude は名前だけを受け付ける。
 * @param {string} text pnpm-workspace.yaml の内容
 * @returns {string[]}
 */
export function npmReleaseAgeArgs(text) {
  const age = /^minimumReleaseAge: (\d+)$/m.exec(text);
  if (!age) throw new Error("pnpm-workspace.yaml に minimumReleaseAge がない");
  const args = [
    `--min-release-age=${Math.ceil(Number(age[1]) / MINUTES_PER_DAY)}`,
  ];
  const lines = text.split("\n");
  const start = lines.findIndex((line) => line.startsWith(EXCLUDE_KEY));
  if (start === -1) return args;
  if (lines[start] !== EXCLUDE_KEY)
    throw new Error(
      "minimumReleaseAgeExclude は 1 行に 1 項目の「- 」の形で書く",
    );
  for (const line of lines.slice(start + 1)) {
    const item = LIST_ITEM.exec(line);
    if (!item) break;
    args.push(`--min-release-age-exclude=${packageName(item[2])}`);
  }
  return args;
}
