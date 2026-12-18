#!/usr/bin/env node
// design/ の原本の SVG から、ロゴ、アイコン、公開用の画像を書き出す。
// --check では書き出さずに、書き出し済みのファイルが原本と揃っているかだけを調べる。
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  buildAssets,
  RASTER_RECORD,
  REPOSITORY,
  rasterSource,
  renderRaster,
  sha256,
} from "./assets.mjs";

async function readOrNull(file, encoding) {
  try {
    return await readFile(path.join(REPOSITORY, file), encoding);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

async function write(file, content) {
  const target = path.join(REPOSITORY, file);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, content);
}

/** @returns 原本と揃っていないファイルのパス */
export async function staleFiles() {
  const { svg, raster } = await buildAssets();
  const stale = [];
  for (const [file, content] of svg)
    if ((await readOrNull(file, "utf8")) !== content) stale.push(file);

  const recorded = JSON.parse(
    (await readOrNull(RASTER_RECORD, "utf8")) ?? "{}",
  );
  for (const item of raster)
    if (
      recorded[item.path] !== sha256(rasterSource(item)) ||
      (await readOrNull(item.path)) === null
    )
      stale.push(item.path);
  return stale;
}

async function exportAll() {
  const { svg, raster } = await buildAssets();
  for (const [file, content] of svg) await write(file, content);
  const record = {};
  for (const item of raster) {
    await write(item.path, renderRaster(item));
    record[item.path] = sha256(rasterSource(item));
  }
  await write(RASTER_RECORD, `${JSON.stringify(record, null, 2)}\n`);
  console.log(`${svg.size + raster.length} 個のファイルを書き出しました`);
}

if (import.meta.main) {
  if (process.argv.includes("--check")) {
    const stale = await staleFiles();
    if (stale.length > 0) {
      console.error(
        `原本と揃っていないファイルがあります。pnpm run design:export を実行してください\n${stale.join("\n")}`,
      );
      process.exitCode = 1;
    } else console.log("書き出したファイルは原本と揃っています");
  } else await exportAll();
}
