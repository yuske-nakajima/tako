import { PACKAGES } from "./packages.mjs";

const VERSION_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const SHA_PATTERN = /^[a-f0-9]{40}$/;
const NOTES_HEADING =
  /^## (?:\[([^\]]+)\]\([^\s)]+\)|(\d\S*)) \(\d{4}-\d{2}-\d{2}\)$/;

/**
 * タグからパッケージと版を決める。ref や API のパスに使う前に必ず通す。
 * @throws {Error} `<component>-v<major>.<minor>.<patch>` の形でないとき
 */
export function parseTag(tag) {
  for (const item of PACKAGES) {
    const prefix = `${item.component}-v`;
    if (typeof tag !== "string" || !tag.startsWith(prefix)) continue;
    const version = tag.slice(prefix.length);
    if (VERSION_PATTERN.test(version)) return { tag, version, item };
  }
  const examples = PACKAGES.map(({ component }) => `${component}-v1.2.3`);
  throw new Error(`タグは ${examples.join(" か ")} の形で指定してください`);
}

/**
 * 空白で区切ったタグを、公開の順番に並べて返す。
 * @throws {Error} タグがないとき、形が違うとき、同じパッケージのタグが重なるとき
 */
export function parseTags(text) {
  const targets = (text ?? "")
    .split(/\s+/)
    .filter((tag) => tag !== "")
    .map(parseTag)
    .sort((a, b) => PACKAGES.indexOf(a.item) - PACKAGES.indexOf(b.item));
  if (targets.length === 0) throw new Error("リリースのタグがありません");
  if (new Set(targets.map(({ item }) => item)).size !== targets.length)
    throw new Error("同じパッケージのタグは 1 つだけ指定してください");
  return targets;
}

/** 版を数として比べる。left が古ければ負、新しければ正、同じなら 0。 */
export function compareVersions(left, right) {
  const [a, b] = [left, right].map((version) => {
    const match = VERSION_PATTERN.exec(version);
    if (!match) throw new Error("版は 1.2.3 の形でなければなりません");
    return match.slice(1).map(Number);
  });
  const index = a.findIndex((value, position) => value !== b[position]);
  return index < 0 ? 0 : a[index] - b[index];
}

/**
 * CHANGELOG.md から、1 つの版の本文を取り出す。
 * @throws {Error} 版の節がないとき、重なるとき、本文が空のとき
 */
export function extractReleaseNotes(markdown, version) {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const headings = lines.flatMap((line, index) => {
    const match = NOTES_HEADING.exec(line);
    return match ? [{ index, version: match[1] ?? match[2] }] : [];
  });
  const found = headings.filter((heading) => heading.version === version);
  if (found.length !== 1)
    throw new Error(
      `CHANGELOG.md に ${version} の節が ${found.length} 個あります`,
    );
  const next = headings[headings.indexOf(found[0]) + 1];
  const notes = lines
    .slice(found[0].index + 1, next?.index)
    .join("\n")
    .trim();
  if (!notes) throw new Error(`CHANGELOG.md の ${version} の節が空です`);
  return notes;
}

/**
 * Release、タグ、チェックアウトした配布物が、同じものを指すことを確かめる。
 * @throws {Error} 版、コミット、承認した変更履歴のどれかが食い違うとき
 */
export function validateRelease(state) {
  const { version, item } = parseTag(state.tag);
  if (
    !SHA_PATTERN.test(state.sha) ||
    state.sha !== state.headSha ||
    state.sha !== state.targetSha
  )
    throw new Error(
      `${state.tag}: タグ、Release の対象、チェックアウトのコミットが違います`,
    );
  if (
    state.packageName !== item.name ||
    state.version !== version ||
    state.manifestVersion !== version
  )
    throw new Error(
      `${state.tag}: タグ、package.json、release-please の記録の版が違います`,
    );
  if (
    state.releaseTag !== state.tag ||
    state.prerelease ||
    !state.notes?.trim() ||
    state.releaseBody?.trim() !== state.notes.trim()
  )
    throw new Error(
      `${state.tag}: GitHub Release が、承認した CHANGELOG.md と違います`,
    );
}

/**
 * 検証した tarball を公開するか、公開済みとして省くかを決める。
 * @param {number} status npm の応答の状態
 * @param {unknown} metadata npm が返した、その版の情報
 * @param {{name: string, version: string, integrity: string}} artifact
 * @returns {"publish" | "skip"}
 * @throws {Error} npm が失敗を返したとき、公開済みの内容が違うとき
 */
export function publicationAction(status, metadata, artifact) {
  if (status === 404) return "publish";
  if (status !== 200) throw new Error(`npm が HTTP ${status} を返しました`);
  if (
    metadata?.name !== artifact.name ||
    metadata.version !== artifact.version ||
    metadata.dist?.integrity !== artifact.integrity
  )
    throw new Error(
      `公開済みの ${artifact.name}@${artifact.version} が、検証した tarball と違います`,
    );
  return "skip";
}

/**
 * CI を起動してよいリリース PR かを確かめ、ブランチとコミットを返す。
 * @throws {Error} このリポジトリの、開いているリリース PR でないとき
 */
export function releasePullRequest(pr, repository) {
  if (
    pr.state !== "open" ||
    pr.base?.ref !== "main" ||
    pr.head?.repo?.full_name !== repository ||
    !SHA_PATTERN.test(pr.head?.sha ?? "") ||
    !pr.head?.ref?.startsWith("release-please--") ||
    !pr.labels?.some((label) => label.name === "autorelease: pending")
  )
    throw new Error("このリポジトリの、開いているリリース PR ではありません");
  return { branch: pr.head.ref, sha: pr.head.sha };
}
