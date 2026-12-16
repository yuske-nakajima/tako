import { spawnSync } from "node:child_process";

const MAX_BUFFER = 1024 * 1024 * 1024;
const GITLINK_MODE = "160000";
const BLOB_BATCH_SIZE = 200;

/** 検査そのものを実行できない状態。違反の検出とは区別する。 */
export class CheckError extends Error {}

function run(command, args, input) {
  const result = spawnSync(command, args, { input, maxBuffer: MAX_BUFFER });
  if (result.error?.code === "ENOENT")
    throw new CheckError(
      `${command} が見つかりません。リポジトリで \`mise install\` を実行してください`,
    );
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new CheckError(
      `${command} ${args[0]} が失敗しました (終了コード ${result.status})`,
    );
  return result.stdout;
}

export function git(args, input) {
  return run("git", args, input);
}

export function gitText(args) {
  return git(args).toString("utf8");
}

function splitNul(output) {
  return output
    .toString("utf8")
    .split("\0")
    .filter((item) => item !== "");
}

/** `git diff --raw -z` の出力から、残るファイルの場所と中身の識別子を取り出す。 */
function parseRawDiff(output) {
  const fields = splitNul(output);
  const files = [];
  for (let index = 0; index + 1 < fields.length; index += 2) {
    const [, mode, , blob] = fields[index].split(" ");
    if (mode !== GITLINK_MODE) files.push({ path: fields[index + 1], blob });
  }
  return files;
}

const RAW_DIFF_OPTIONS = [
  "--raw",
  "--no-abbrev",
  "--no-renames",
  "--diff-filter=d",
  "-z",
];

export function stagedFiles() {
  return parseRawDiff(git(["diff", "--cached", ...RAW_DIFF_OPTIONS]));
}

export function filesInCommit(commit) {
  return parseRawDiff(
    git([
      "diff-tree",
      "-r",
      "-m",
      "--root",
      "--no-commit-id",
      ...RAW_DIFF_OPTIONS,
      commit,
    ]),
  );
}

export function commitsIn(range) {
  return gitText(["rev-list", ...range])
    .split("\n")
    .filter((line) => line !== "");
}

export function commitMetadata(commit) {
  const [authorName, authorEmail, committerName, committerEmail, message] =
    gitText([
      "show",
      "-s",
      "--no-show-signature",
      "--format=%an%x00%ae%x00%cn%x00%ce%x00%B",
      commit,
    ]).split("\0");
  return { authorName, authorEmail, committerName, committerEmail, message };
}

/** 中身をまとめて読み、識別子ごとの本文を返す。 */
export function readBlobs(blobs) {
  const contents = new Map();
  const unique = [...new Set(blobs)];
  for (let start = 0; start < unique.length; start += BLOB_BATCH_SIZE) {
    const batch = unique.slice(start, start + BLOB_BATCH_SIZE);
    const output = git(["cat-file", "--batch"], `${batch.join("\n")}\n`);
    let offset = 0;
    for (const blob of batch) {
      const headerEnd = output.indexOf(0x0a, offset);
      const header = output.toString("utf8", offset, headerEnd);
      const size = Number(header.split(" ")[2]);
      if (!Number.isInteger(size))
        throw new CheckError(`git のオブジェクトを読めません: ${blob}`);
      const bodyStart = headerEnd + 1;
      contents.set(blob, output.toString("utf8", bodyStart, bodyStart + size));
      offset = bodyStart + size + 1;
    }
  }
  return contents;
}

/**
 * gitleaks を実行し、検出した場所だけを返す。
 * 標準の出力は使わず、値を伏せたレポートから場所と規則の名前を取り出す。
 */
export function gitleaks(args, input) {
  const output = run(
    "gitleaks",
    [
      ...args,
      "--redact",
      "--no-banner",
      "--log-level=error",
      "--report-format=json",
      "--report-path=-",
      // 検出と実行の失敗を区別するため、検出だけのときは成功として終える
      "--exit-code=0",
    ],
    input,
  ).toString("utf8");
  return JSON.parse(output).map((finding) => ({
    commit: finding.Commit,
    path: finding.File,
    line: finding.StartLine,
    kind: `秘密情報 (${finding.RuleID})`,
  }));
}
