import { appendFileSync } from "node:fs";
import { releaseState } from "./github.mjs";
import { parseTags } from "./policy.mjs";

// リリースするタグを確かめ、後続のジョブに公開の順番とコミットを渡す
const { GITHUB_REPOSITORY, GITHUB_OUTPUT, RELEASE_TAGS } = process.env;
const targets = parseTags(RELEASE_TAGS);

const released = process.env.RELEASED_PATHS;
if (released) {
  const expected = JSON.parse(released).sort().join(" ");
  const actual = targets.map(({ item }) => item.directory).sort();
  if (actual.join(" ") !== expected)
    throw new Error("release-please が作ったリリースと、タグが一致しません");
}

const commits = new Set(
  targets.map(({ tag }) => releaseState(GITHUB_REPOSITORY, tag).sha),
);
if (commits.size !== 1)
  throw new Error(
    "タグのコミットが違います。コミットごとに分けて実行してください",
  );
const [sha] = commits;
if (process.env.RELEASE_SHA && process.env.RELEASE_SHA !== sha)
  throw new Error("タグが、release-please のコミットと違います");

const tags = targets.map(({ tag }) => tag).join(" ");
appendFileSync(GITHUB_OUTPUT, `tags=${tags}\nsha=${sha}\n`);
