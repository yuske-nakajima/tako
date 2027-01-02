import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../..");

/** tako の画面のビルドが、パッケージの外から取り込むファイルとディレクトリー。 */
const BUNDLED = [
  "packages/tako-plugin-kit/src",
  "design/plugin-icons",
  "design/symbol/symbol.svg",
];

const RECORD = "packages/tako/bundled-sources.json";

/** .gitignore で外したファイル（.DS_Store など）は、手元にあっても数えない。 */
function files() {
  return execFileSync(
    "git",
    [
      "ls-files",
      "-z",
      "--cached",
      "--others",
      "--exclude-standard",
      "--",
      ...BUNDLED,
    ],
    { cwd: ROOT, encoding: "utf8" },
  )
    .split("\0")
    .filter(Boolean);
}

/**
 * tako の画面に同梱する、パッケージの外のファイルの sha256 を返す。
 * release-please はパッケージの中の変更だけを数えるため、同梱元の変更を
 * tako の中のファイルにも表す。
 * @returns {{file: string, content: string}}
 */
export function bundledRecord() {
  const hashes = files()
    .sort()
    .map((file) => [
      file,
      createHash("sha256")
        .update(readFileSync(path.join(ROOT, file)))
        .digest("hex"),
    ]);
  return {
    file: path.join(ROOT, RECORD),
    content: `${JSON.stringify(Object.fromEntries(hashes), null, 2)}\n`,
  };
}

if (process.argv[1] && realpathSync(process.argv[1]) === import.meta.filename) {
  const { file, content } = bundledRecord();
  writeFileSync(file, content);
}
