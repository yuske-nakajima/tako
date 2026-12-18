import { execFileSync } from "node:child_process";
import { github } from "./github.mjs";
import { releasePullRequest } from "./policy.mjs";

// GITHUB_TOKEN で作った PR は CI を起動しないため、コミットを指定して起動する
const repository = process.env.GITHUB_REPOSITORY;
for (const { number } of JSON.parse(process.env.RELEASE_PRS ?? "[]")) {
  if (!Number.isSafeInteger(number) || number < 1)
    throw new Error("リリース PR の番号が不正です");
  const { branch, sha } = releasePullRequest(
    github(`repos/${repository}/pulls/${number}`),
    repository,
  );
  execFileSync(
    "gh",
    [
      "workflow",
      "run",
      "ci.yml",
      "--repo",
      repository,
      "--ref",
      branch,
      "-f",
      `expected_sha=${sha}`,
    ],
    { stdio: "inherit" },
  );
}
