import { readFileSync } from "node:fs";
import path from "node:path";
import {
  CheckError,
  commitMetadata,
  commitsIn,
  filesInCommit,
  git,
  gitleaks,
  gitText,
  readBlobs,
  stagedFiles,
} from "./git.mjs";
import {
  displayPath,
  isNoreplyEmail,
  loadTerms,
  TERMS_LABEL,
  violationsInText,
} from "./rules.mjs";

const USAGE = `使い方: node scripts/public-check/cli.mjs <検査>

  pre-commit             staged の内容と作者のメールを調べる
  commit-msg <file>      コミットメッセージを調べる
  pre-push <remote>      標準入力で受けた、送る範囲の全コミットを調べる
  file <file...>         Issue・PR・コメントの本文を調べる
  ci [commit]            commit までの全履歴を調べる。禁止語の検査は省く`;

const MISSING_TERMS = `禁止語の一覧がないため、検査できません: ${TERMS_LABEL}

公開してはいけない語（氏名、メールアドレス、組織名など）を 1 行に 1 語ずつ書いてください。
  mkdir -p ~/.config/tako-dev
  \${EDITOR:-vi} ${TERMS_LABEL}

外部の貢献者は、次の設定で禁止語の検査だけを省けます。
  git config --local tako.privateTerms skip`;

const SKIPPED_TERMS = "禁止語の検査を省きました";
const ZERO_ID = /^0+$/;
/** `git commit --verbose` が、この行より後ろに差分を付ける。 */
const SCISSORS = /^. -+ >8 -+$/m;

function termsAreOptional() {
  try {
    return gitText(["config", "--get", "tako.privateTerms"]).trim() === "skip";
  } catch (error) {
    if (error instanceof CheckError) return false;
    throw error;
  }
}

function requireTerms() {
  const terms = loadTerms();
  if (terms) return terms;
  if (!termsAreOptional()) throw new CheckError(MISSING_TERMS);
  console.error(SKIPPED_TERMS);
  return [];
}

function checkText(label, text, terms) {
  return violationsInText(text, terms).map(
    ({ line, kind }) => `${label}:${line}: ${kind}`,
  );
}

/** ファイルの名前と中身を調べる。 */
function checkFiles(files, terms) {
  const contents = readBlobs(files.map((file) => file.blob));
  return files.flatMap(({ path: file, blob, prefix = "" }) => {
    const label = `${prefix}${displayPath(file, terms)}`;
    return [
      ...violationsInText(file, terms).map(
        ({ kind }) => `${label}: ファイル名に${kind}`,
      ),
      ...checkText(label, contents.get(blob), terms),
    ];
  });
}

function checkPerson(label, role, name, email, terms) {
  return [
    ...(isNoreplyEmail(email)
      ? []
      : [`${label}: ${role}のメールが GitHub の noreply ではない`]),
    ...violationsInText(name, terms).map(
      ({ kind }) => `${label}: ${role}の名前に${kind}`,
    ),
  ];
}

function checkLeaks(findings, terms) {
  return findings.map(({ commit, path: file, line, kind }) => {
    const prefix = commit ? `${commit.slice(0, 12)} ` : "";
    return `${prefix}${displayPath(file, terms)}:${line}: ${kind}`;
  });
}

/** gitleaks は差分だけを調べるため、メッセージなどの本文はまとめて別に渡す。 */
function checkMessageLeaks(messages) {
  const lines = messages.flatMap(({ label, text }) =>
    text.split("\n").map((_line, index) => `${label}:${index + 1}`),
  );
  if (lines.length === 0) return [];
  const joined = messages.map(({ text }) => text).join("\n");
  return gitleaks(["stdin"], joined).map(
    ({ line, kind }) => `${lines[line - 1]}: ${kind}`,
  );
}

function checkMessage(label, text, terms) {
  return [
    ...checkText(label, text, terms),
    ...checkMessageLeaks([{ label, text }]),
  ];
}

/** -m を付けて、マージコミットで入った変更も親ごとに調べる。 */
function checkDiffLeaks(range, terms) {
  const findings = gitleaks(["git", `--log-opts=-m ${range.join(" ")}`]);
  return [...new Set(checkLeaks(findings, terms))];
}

function checkCommits(commits, terms) {
  const seen = new Set();
  const files = [];
  const problems = [];
  const messages = [];
  for (const commit of commits) {
    const label = commit.slice(0, 12);
    const data = commitMetadata(commit);
    problems.push(
      ...checkPerson(label, "作者", data.authorName, data.authorEmail, terms),
      ...checkPerson(
        label,
        "コミッター",
        data.committerName,
        data.committerEmail,
        terms,
      ),
      ...checkText(`${label} コミットメッセージ`, data.message, terms),
    );
    messages.push({
      label: `${label} コミットメッセージ`,
      text: data.message,
    });
    for (const file of filesInCommit(commit)) {
      const key = `${file.blob} ${file.path}`;
      if (seen.has(key)) continue;
      seen.add(key);
      files.push({ ...file, prefix: `${label} ` });
    }
  }
  return [
    ...problems,
    ...checkMessageLeaks(messages),
    ...checkFiles(files, terms),
  ];
}

/** 注釈付きタグは、コミットとは別に作成者のメールと本文を持つ。 */
function checkTag(id, terms) {
  if (gitText(["cat-file", "-t", id]).trim() !== "tag") return [];
  const body = gitText(["cat-file", "tag", id]);
  const label = `タグ ${id.slice(0, 12)}`;
  const tagger = /^tagger (.*) <(.*)> \d+ [+-]\d+$/m.exec(body);
  return [
    ...(tagger
      ? checkPerson(label, "作成者", tagger[1], tagger[2], terms)
      : []),
    ...checkMessage(label, body, terms),
  ];
}

function preCommit() {
  const terms = requireTerms();
  const people = [
    ["作者", "GIT_AUTHOR_IDENT"],
    ["コミッター", "GIT_COMMITTER_IDENT"],
  ].flatMap(([role, variable]) => {
    const ident = /^(.*) <(.*)> \d+ [+-]\d+$/.exec(
      gitText(["var", variable]).trim(),
    );
    return checkPerson("git の設定", role, ident[1], ident[2], terms);
  });
  return [
    ...people,
    ...checkFiles(stagedFiles(), terms),
    ...checkLeaks(gitleaks(["git", "--pre-commit", "--staged"]), terms),
  ];
}

function commitMessage([file]) {
  const text = readFileSync(file, "utf8");
  const scissors = SCISSORS.exec(text);
  return checkMessage(
    "コミットメッセージ",
    scissors ? text.slice(0, scissors.index) : text,
    requireTerms(),
  );
}

function prePush([remote]) {
  const terms = requireTerms();
  const updates = readFileSync(0, "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => line.split(" "));
  return updates.flatMap(([, localId, remoteRef]) => {
    if (ZERO_ID.test(localId)) return [];
    const range = [localId, "--not", `--remotes=${remote}`];
    const commits = commitsIn(range);
    return [
      ...checkText("送り先の ref の名前", remoteRef, terms),
      ...checkTag(localId, terms),
      ...checkCommits(commits, terms),
      // 範囲が空のときに全履歴を調べさせない
      ...(commits.length > 0 ? checkDiffLeaks(range, terms) : []),
    ];
  });
}

function publicText(files) {
  if (files.length === 0) throw new CheckError(USAGE);
  const terms = requireTerms();
  return files.flatMap((file) => {
    // pnpm run はパッケージの場所で動くため、呼び出し元の場所を基準に読む
    const text = readFileSync(
      path.resolve(process.env.INIT_CWD ?? process.cwd(), file),
      "utf8",
    );
    const label = displayPath(file, terms);
    return checkMessage(label, text, terms);
  });
}

function ci([head = "HEAD"]) {
  if (gitText(["rev-parse", "--is-shallow-repository"]).trim() === "true")
    throw new CheckError(
      "全履歴が要ります。checkout の fetch-depth を 0 にしてください",
    );
  console.error(SKIPPED_TERMS);
  const commit = gitText(["rev-parse", "--verify", `${head}^{commit}`]).trim();
  return [
    ...checkCommits(commitsIn([commit]), []),
    ...checkDiffLeaks([commit], []),
  ];
}

const CHECKS = {
  "pre-commit": preCommit,
  "commit-msg": commitMessage,
  "pre-push": prePush,
  file: publicText,
  ci,
};

function main([name, ...args]) {
  const check = Object.hasOwn(CHECKS, name ?? "") ? CHECKS[name] : null;
  if (!check) {
    console.error(USAGE);
    return 2;
  }
  try {
    if (name !== "file")
      process.chdir(
        git(["rev-parse", "--show-toplevel"]).toString("utf8").trimEnd(),
      );
    const problems = check(args);
    if (problems.length === 0) {
      console.error("公開前の検査に通りました");
      return 0;
    }
    console.error("公開してはいけない情報を見つけました");
    for (const problem of problems) console.error(`  ${problem}`);
    return 1;
  } catch (error) {
    if (!(error instanceof CheckError) && error?.code !== "ENOENT") throw error;
    console.error(
      error instanceof CheckError
        ? error.message
        : "検査するファイルを読めません",
    );
    return 2;
  }
}

process.exitCode = main(process.argv.slice(2));
