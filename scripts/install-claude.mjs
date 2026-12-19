// CI で、npm から claude をグローバルに入れる。
// 公開から日の浅い版を避けるため、pnpm-workspace.yaml と同じ基準を npm に渡す。
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { npmReleaseAgeArgs } from "./release/release-age.mjs";

const REPOSITORY = path.resolve(import.meta.dirname, "..");
const args = [
  "install",
  "--global",
  ...npmReleaseAgeArgs(
    await readFile(path.join(REPOSITORY, "pnpm-workspace.yaml"), "utf8"),
  ),
  "@anthropic-ai/claude-code",
];
// Windows の npm は npm.cmd で、shell なしでは起動できない
const result = spawnSync("npm", args, {
  stdio: "inherit",
  shell: process.platform === "win32",
});
process.exit(result.status ?? 1);
