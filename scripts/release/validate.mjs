import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { releaseState, updateRelease } from "./github.mjs";
import { extractReleaseNotes, parseTags, validateRelease } from "./policy.mjs";

const MANIFEST = ".release-please-manifest.json";

function readJson(file) {
  return JSON.parse(readFileSync(file, "utf8"));
}

/**
 * 作業ディレクトリーの配布物が、Release の指すものと一致することを確かめる。
 * @param {ReturnType<typeof parseTags>[number]} target
 * @param {{syncNotes?: boolean}} options syncNotes は、下書きの本文を CHANGELOG.md に合わせる
 * @returns {{release: object, sha: string}}
 * @throws {Error} 版、コミット、変更履歴が食い違うとき、main に含まれないとき
 */
export function validateCheckout({ tag, version, item }, options = {}) {
  const repository = process.env.GITHUB_REPOSITORY;
  const { release, sha } = releaseState(repository, tag);
  const manifest = readJson(path.join(item.directory, "package.json"));
  const notes = extractReleaseNotes(
    readFileSync(path.join(item.directory, "CHANGELOG.md"), "utf8"),
    version,
  );
  const syncs = options.syncNotes && release.draft;
  validateRelease({
    tag,
    sha,
    headSha: execFileSync("git", ["rev-parse", "HEAD"], {
      encoding: "utf8",
    }).trim(),
    targetSha: release.target_commitish,
    packageName: manifest.name,
    version: manifest.version,
    manifestVersion: readJson(MANIFEST)[item.directory],
    releaseTag: release.tag_name,
    prerelease: release.prerelease,
    releaseBody: syncs ? notes : release.body,
    notes,
  });
  execFileSync("git", ["merge-base", "--is-ancestor", sha, "origin/main"]);
  return syncs && release.body?.trim() !== notes
    ? updateRelease(repository, release, sha, { body: notes })
    : { release, sha };
}

if (process.argv[1] && realpathSync(process.argv[1]) === import.meta.filename)
  for (const target of parseTags(process.env.RELEASE_TAGS))
    validateCheckout(target, { syncNotes: true });
