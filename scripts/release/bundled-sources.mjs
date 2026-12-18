import { createHash } from "node:crypto";
import {
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../..");

/** tako の画面のビルドが、パッケージの外から取り込むファイルとディレクトリー。 */
const BUNDLED = ["packages/tako-plugin-kit/src", "design/symbol/symbol.svg"];

const RECORD = "packages/tako/bundled-sources.json";

function files(entry) {
  const target = path.join(ROOT, entry);
  try {
    return readdirSync(target, { recursive: true, withFileTypes: true })
      .filter((item) => item.isFile())
      .map((item) =>
        path
          .relative(ROOT, path.join(item.parentPath, item.name))
          .split(path.sep)
          .join("/"),
      );
  } catch (error) {
    if (error.code === "ENOTDIR") return [entry];
    throw error;
  }
}

/**
 * tako の画面に同梱する、パッケージの外のファイルの sha256 を返す。
 * release-please はパッケージの中の変更だけを数えるため、同梱元の変更を
 * tako の中のファイルにも表す。
 * @returns {{file: string, content: string}}
 */
export function bundledRecord() {
  const hashes = BUNDLED.flatMap(files)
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
