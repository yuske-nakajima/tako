import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { PACKAGES } from "./packages.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const CATALOG_ENTRY = /^ {2}"?([^":]+)"?: (\S+)$/;

function readCatalog() {
  const lines = readFileSync(
    path.join(ROOT, "pnpm-workspace.yaml"),
    "utf8",
  ).split("\n");
  const catalog = new Map();
  for (const line of lines.slice(lines.indexOf("catalog:") + 1)) {
    const match = CATALOG_ENTRY.exec(line);
    if (match) catalog.set(match[1], match[2]);
  }
  return catalog;
}

/**
 * パッケージが使う catalog の版を、記録するファイルごとに返す。
 * release-please はパッケージの中の変更だけを数えるため、catalog の更新を
 * パッケージの中のファイルにも表す。
 * @returns {{file: string, content: string}[]}
 */
export function catalogRecords() {
  const catalog = readCatalog();
  return PACKAGES.flatMap(({ directory }) => {
    const manifest = JSON.parse(
      readFileSync(path.join(ROOT, directory, "package.json"), "utf8"),
    );
    const names = Object.entries({
      ...manifest.dependencies,
      ...manifest.optionalDependencies,
      ...manifest.devDependencies,
    })
      .filter(([, range]) => range === "catalog:")
      .map(([name]) => name)
      .sort();
    if (names.length === 0) return [];
    const versions = names.map((name) => {
      if (!catalog.has(name))
        throw new Error(`pnpm-workspace.yaml の catalog に ${name} がない`);
      return [name, catalog.get(name)];
    });
    return [
      {
        file: path.join(ROOT, directory, "catalog-versions.json"),
        content: `${JSON.stringify(Object.fromEntries(versions), null, 2)}\n`,
      },
    ];
  });
}

if (process.argv[1] && realpathSync(process.argv[1]) === import.meta.filename)
  for (const { file, content } of catalogRecords())
    writeFileSync(file, content);
