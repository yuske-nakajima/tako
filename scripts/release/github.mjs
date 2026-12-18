import { execFileSync } from "node:child_process";
import { parseTag } from "./policy.mjs";

const MAX_TAG_DEPTH = 5;
/** 更新の前後で照合する、Release の項目。 */
const VERIFIED_FIELDS = [
  "id",
  "tag_name",
  "target_commitish",
  "draft",
  "prerelease",
  "body",
];

function gh(args, input) {
  return execFileSync("gh", args, { input, encoding: "utf8" });
}

/** GitHub の REST API を読む。認証は gh に渡した GH_TOKEN を使う。 */
export function github(endpoint) {
  return JSON.parse(gh(["api", endpoint]));
}

/**
 * Release と、そのタグが指すコミットを読む。
 * @returns {{release: object, sha: string}}
 * @throws {Error} Release かタグがないとき、コミットを指さないとき
 */
export function releaseState(repository, tag) {
  parseTag(tag);
  // タグから引く REST API は下書きを返さないため、gh で識別子を調べてから読む
  const { databaseId } = JSON.parse(
    gh(["release", "view", tag, "--repo", repository, "--json", "databaseId"]),
  );
  if (!Number.isSafeInteger(databaseId) || databaseId < 1)
    throw new Error(`${tag}: GitHub Release の識別子が不正です`);
  const release = github(`repos/${repository}/releases/${databaseId}`);
  if (release.tag_name !== tag)
    throw new Error(`${tag}: GitHub Release のタグが違います`);
  let ref = github(`repos/${repository}/git/ref/tags/${tag}`).object;
  for (let depth = 0; ref.type === "tag" && depth < MAX_TAG_DEPTH; depth += 1)
    ref = github(`repos/${repository}/git/tags/${ref.sha}`).object;
  if (ref.type !== "commit")
    throw new Error(`${tag}: タグがコミットを指していません`);
  return { release, sha: ref.sha };
}

/** コミットを対象にした、下書きの Release のタグを返す。 */
export function draftTags(repository, sha) {
  return github(`repos/${repository}/releases?per_page=100`)
    .filter((release) => release.draft && release.target_commitish === sha)
    .map((release) => release.tag_name);
}

function assertUnchanged(actual, expected) {
  for (const field of VERIFIED_FIELDS)
    if (actual[field] !== expected[field])
      throw new Error(`GitHub Release の更新で ${field} が変わりました`);
}

/**
 * タグと対象コミットを変えずに、Release を更新する。
 * @returns {{release: object, sha: string}} 読み直して照合した状態
 * @throws {Error} 応答か、保存後の状態が期待と違うとき
 */
export function updateRelease(repository, release, sha, changes) {
  const expected = { ...release, ...changes };
  const response = JSON.parse(
    gh(
      [
        "api",
        "--method",
        "PATCH",
        `repos/${repository}/releases/${release.id}`,
        "--input",
        "-",
      ],
      // tag_name を省くと、GitHub は下書きとタグの関連付けを外す。
      // target_commitish を送ると、workflow を変更する権限を求められて 403 になる
      JSON.stringify({ ...changes, tag_name: release.tag_name }),
    ),
  );
  assertUnchanged(response, expected);
  const stored = releaseState(repository, release.tag_name);
  if (stored.sha !== sha)
    throw new Error("GitHub Release の更新でタグのコミットが変わりました");
  assertUnchanged(stored.release, expected);
  return stored;
}
