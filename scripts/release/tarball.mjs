import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { gitleaks } from "../public-check/git.mjs";
import {
  displayPath,
  isNoreplyEmail,
  violationsInText,
} from "../public-check/rules.mjs";
import { requirePackageTerms } from "../public-check/terms.mjs";
import { PACKAGES } from "./packages.mjs";

const AUTHOR = "yuske-nakajima";
const COMMON_FILES = ["LICENSE", "README.md", "README.ja.md", "package.json"];
const ALLOWED_FILE =
  /^(?:LICENSE|README\.md|README\.ja\.md|package\.json|bin\/.+|dist\/.+)$/;
const DEPENDENCY_FIELDS = [
  "dependencies",
  "optionalDependencies",
  "peerDependencies",
  "devDependencies",
];
const LOCAL_RANGE = /^(?:workspace|catalog|link|file):/;
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[A-Za-z]{2,}/g;
const INLINE_SOURCE_MAP = /sourceMappingURL=data:/;
const GITLEAKS_CONFIG = path.join(import.meta.dirname, "gitleaks.toml");

/** tarball の中の package.json を読む。 */
export function readManifest(tarball) {
  return JSON.parse(
    execFileSync("tar", ["-xzOf", tarball, "package/package.json"], {
      encoding: "utf8",
    }),
  );
}

/** 依存のうち、このリポジトリで公開するものと、その版を返す。 */
export function internalDependencies(manifest) {
  return Object.entries(manifest.dependencies ?? {})
    .filter(([name]) => PACKAGES.some((item) => item.name === name))
    .map(([name, range]) => ({ name, version: range.replace(/^[~^]/, "") }));
}

function manifestProblems(manifest) {
  const problems = [];
  if (manifest.author !== AUTHOR)
    problems.push(`package.json: author が ${AUTHOR} ではない`);
  for (const field of DEPENDENCY_FIELDS)
    for (const [name, range] of Object.entries(manifest[field] ?? {}))
      if (LOCAL_RANGE.test(range))
        problems.push(
          `package.json: ${field} の ${name} が実際の版になっていない`,
        );
  // npm は、先頭に ./ が付く bin を公開時に取り除く
  for (const target of Object.values(manifest.bin ?? {}))
    if (target.startsWith("."))
      problems.push("package.json: bin が . で始まっている");
  return problems;
}

/** ファイルの名前と中身を調べる。 */
function contentProblems(file, text, terms) {
  const label = displayPath(file, terms);
  const emails = (text.match(EMAIL) ?? []).filter(
    (email) => !isNoreplyEmail(email) && !email.endsWith(".example"),
  );
  return [
    ...violationsInText(file, terms).map(
      ({ kind }) => `${label}: ファイル名に${kind}`,
    ),
    ...violationsInText(text, terms).map(
      ({ line, kind }) => `${label}:${line}: ${kind}`,
    ),
    ...(INLINE_SOURCE_MAP.test(text) ? [`${label}: source map を含む`] : []),
    ...(emails.length > 0 ? [`${label}: メールアドレスを含む`] : []),
  ];
}

/**
 * 公開する tarball を展開し、足りないファイル、余分なファイル、公開してはいけない情報を調べる。
 * @param {string[]} terms 禁止語
 * @returns {string[]} 見つけた問題。検出した値は含めない
 */
export function inspectTarball(tarball, terms) {
  const manifest = readManifest(tarball);
  const item = PACKAGES.find(({ name }) => name === manifest.name);
  if (!item) return ["package.json: 公開するパッケージではない"];
  const directory = mkdtempSync(path.join(os.tmpdir(), "tako-tarball-"));
  try {
    execFileSync("tar", ["-xzf", tarball, "-C", directory]);
    const root = path.join(directory, "package");
    const files = readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((entry) => !entry.isDirectory())
      .map((entry) =>
        path.relative(root, path.join(entry.parentPath, entry.name)),
      );
    return [
      ...manifestProblems(manifest),
      ...[...COMMON_FILES, ...item.required]
        .filter((file) => !files.includes(file))
        .map((file) => `${file}: tarball にない`),
      ...files
        .filter((file) => !ALLOWED_FILE.test(file) || file.endsWith(".map"))
        .map((file) => `${displayPath(file, terms)}: 公開の対象ではない`),
      ...files.flatMap((file) =>
        contentProblems(
          file,
          readFileSync(path.join(root, file), "utf8"),
          terms,
        ),
      ),
      ...gitleaks(["dir", root, "--config", GITLEAKS_CONFIG]).map(
        ({ path: file, line, kind }) =>
          `${displayPath(path.relative(root, file), terms)}:${line}: ${kind}`,
      ),
    ];
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === import.meta.filename) {
  const tarballs = process.argv.slice(2);
  if (tarballs.length === 0)
    throw new Error("使い方: node scripts/release/tarball.mjs <tarball...>");
  const terms = requirePackageTerms();
  for (const tarball of tarballs) {
    const problems = inspectTarball(tarball, terms);
    console.log(`${path.basename(tarball)}: 問題 ${problems.length} 件`);
    for (const problem of problems) console.log(`  ${problem}`);
    if (problems.length > 0) process.exitCode = 1;
  }
}
