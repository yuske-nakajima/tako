import { appendFileSync } from "node:fs";
import { draftTags, releaseState } from "./github.mjs";
import { parseTags } from "./policy.mjs";

// リリースするタグを確かめ、後続のジョブに公開の順番とコミットを渡す
const { GITHUB_REPOSITORY, GITHUB_OUTPUT, RELEASE_SHA } = process.env;

function resolve(tags) {
  const targets = parseTags(tags.join(" "));
  const directories = targets.map(({ item }) => item.directory);
  const released = JSON.parse(process.env.RELEASED_PATHS || "[]");
  if (!released.every((directory) => directories.includes(directory)))
    throw new Error("release-please が作ったリリースに、タグがありません");

  const commits = new Set(
    targets.map(({ tag }) => releaseState(GITHUB_REPOSITORY, tag).sha),
  );
  if (commits.size !== 1)
    throw new Error(
      "タグのコミットが違います。コミットごとに分けて実行してください",
    );
  const [sha] = commits;
  if (RELEASE_SHA && RELEASE_SHA !== sha)
    throw new Error("タグが、リリースしたコミットと違います");
  const ordered = targets.map(({ tag }) => tag).join(" ");
  appendFileSync(GITHUB_OUTPUT, `tags=${ordered}\nsha=${sha}\n`);
}

const named = (process.env.RELEASE_TAGS ?? "").split(/\s+/).filter(Boolean);
const drafts = RELEASE_SHA ? draftTags(GITHUB_REPOSITORY, RELEASE_SHA) : [];
const tags = [...new Set([...named, ...drafts])];
if (tags.length > 0 || !RELEASE_SHA) resolve(tags);
else console.log("公開するリリースはありません");
