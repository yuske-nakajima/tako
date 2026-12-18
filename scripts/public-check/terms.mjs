import { CheckError, gitText } from "./git.mjs";
import { loadTerms, TERMS_LABEL } from "./rules.mjs";

const MISSING_TERMS = `禁止語の一覧がないため、検査できません: ${TERMS_LABEL}

公開してはいけない語（氏名、メールアドレス、組織名など）を 1 行に 1 語ずつ書いてください。
  mkdir -p ~/.config/tako-dev
  \${EDITOR:-vi} ${TERMS_LABEL}

外部の貢献者は、次の設定で禁止語の検査だけを省けます。
  git config --local tako.privateTerms skip`;

export const SKIPPED_TERMS = "禁止語の検査を省きました";

function termsAreOptional() {
  try {
    return gitText(["config", "--get", "tako.privateTerms"]).trim() === "skip";
  } catch (error) {
    if (error instanceof CheckError) return false;
    throw error;
  }
}

/**
 * 検査に使う禁止語を読む。省く設定があるときは空の配列を返す。
 * @throws {CheckError} 一覧がなく、省く設定もないとき
 */
export function requireTerms() {
  const terms = loadTerms();
  if (terms) return terms;
  if (!termsAreOptional()) throw new CheckError(MISSING_TERMS);
  console.error(SKIPPED_TERMS);
  return [];
}

/**
 * tarball の検査に使う禁止語を読む。一覧を置かない GitHub Actions では省く。
 * @throws {CheckError} 一覧がなく、省く設定もないとき
 */
export function requirePackageTerms() {
  if (process.env.GITHUB_ACTIONS !== "true") return requireTerms();
  console.error(SKIPPED_TERMS);
  return [];
}
