import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildAssets, REPOSITORY } from "./assets.mjs";
import { staleFiles } from "./export.mjs";

const { svg, raster } = await buildAssets();

/** PNG のチャンクの種類を順に返す。 */
function pngChunks(buffer) {
  expect(buffer.subarray(0, 8)).toEqual(
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  );
  const chunks = [];
  for (let offset = 8; offset < buffer.length; ) {
    const length = buffer.readUInt32BE(offset);
    chunks.push(buffer.toString("ascii", offset + 4, offset + 8));
    offset += 12 + length;
  }
  return chunks;
}

function pngSize(buffer) {
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

/** ICO に埋め込んだ PNG を返す。 */
function icoImages(buffer) {
  const count = buffer.readUInt16LE(4);
  return Array.from({ length: count }, (_, index) => {
    const entry = 6 + index * 16;
    const size = buffer.readUInt32LE(entry + 8);
    const offset = buffer.readUInt32LE(entry + 12);
    return buffer.subarray(offset, offset + size);
  });
}

const read = (file) => readFile(path.join(REPOSITORY, file));

it("書き出したファイルが、原本の SVG と揃っている", async () => {
  expect(await staleFiles()).toEqual([]);
});

describe.each(raster.map((item) => [item.path, item]))("%s", (file, item) => {
  it("画像の寸法が指定どおりで、メタデータのチャンクを持たない", async () => {
    const buffer = await read(file);
    const images = item.ico ? icoImages(buffer) : [buffer];
    const expected = item.ico
      ? item.ico.map((entry) => entry.width)
      : [item.width];
    expect(images.map((image) => pngSize(image).width)).toEqual(expected);
    for (const image of images)
      expect(new Set(pngChunks(image))).toEqual(
        new Set(["IHDR", "IDAT", "IEND"]),
      );
  });
});

it("書き出す SVG に、作者やパスを示すメタデータがない", () => {
  for (const [file, content] of svg) {
    expect(content, file).not.toMatch(/<metadata|<title|sodipodi|inkscape|~\//);
    expect(content, file).not.toContain(REPOSITORY);
  }
});

it("favicon の SVG は、OS の明暗に合わせて色を変える", () => {
  const favicon = svg.get("packages/tako/src/web/public/favicon.svg");
  expect(favicon).toContain("@media (prefers-color-scheme:dark)");
});
