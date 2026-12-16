import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/** 禁止語の一覧の場所。内容が漏えい元になるため、リポジトリの外に置く。 */
export const TERMS_LABEL = "~/.config/tako-dev/private-terms.txt";

const HOME_PATH_PATTERNS = [
  /\/Users\/[^\s/\\"'`<>$*{}()[\]|,;:]+/,
  // URL の途中の /home/ を除くため、直前がホスト名やパスの文字でないときだけ一致させる
  /(?<![\w.-])\/home\/[^\s/\\"'`<>$*{}()[\]|,;:]+/,
  /[A-Za-z]:\\{1,2}Users\\{1,2}[^\s/\\"'`<>$*{}()[\]|,;:]+/,
];

const NOREPLY_PATTERN =
  /^(?:\d+\+)?[A-Za-z0-9-]+(?:\[bot\])?@users\.noreply\.github\.com$/;
/** GitHub の画面や API で作ったコミットのコミッターに付くアドレス。 */
const GITHUB_WEB_FLOW_EMAIL = "noreply@github.com";

/** macOS のファイル名は濁点が分かれた形になるため、照合の前に文字の表し方をそろえる。 */
function normalize(text) {
  return text.normalize("NFKC").toLowerCase();
}

/**
 * 禁止語の一覧を読む。
 * @returns 正規化した語の配列。一覧がないか空のときは null
 */
export function loadTerms(
  file = path.join(os.homedir(), ".config", "tako-dev", "private-terms.txt"),
) {
  if (!existsSync(file)) return null;
  const terms = readFileSync(file, "utf8")
    .split(/\r?\n/)
    .map((line) => normalize(line.trim()))
    .filter((line) => line !== "");
  return terms.length > 0 ? terms : null;
}

export function isNoreplyEmail(email) {
  return NOREPLY_PATTERN.test(email) || email === GITHUB_WEB_FLOW_EMAIL;
}

/** 1 行に含まれる違反の種類を返す。検出した語は返さない。 */
export function violationsInLine(line, terms) {
  const kinds = [];
  if (terms.length > 0) {
    const normalized = normalize(line);
    if (terms.some((term) => normalized.includes(term))) kinds.push("禁止語");
  }
  if (HOME_PATH_PATTERNS.some((pattern) => pattern.test(line)))
    kinds.push("ホームディレクトリの絶対パス");
  return kinds;
}

/** 本文を行ごとに調べ、行番号と違反の種類の組を返す。 */
export function violationsInText(text, terms) {
  return text
    .split("\n")
    .flatMap((line, index) =>
      violationsInLine(line, terms).map((kind) => ({ line: index + 1, kind })),
    );
}

/** ファイル名そのものが違反を含むときは、名前を伏せる。 */
export function displayPath(file, terms) {
  return violationsInLine(file, terms).length > 0
    ? "(名前を伏せたファイル)"
    : file;
}
