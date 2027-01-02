import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Resvg } from "@resvg/resvg-js";
import { themes } from "../../packages/tako-plugin-kit/src/theme.ts";

export const REPOSITORY = path.resolve(import.meta.dirname, "../..");

/** 書き出した画像の元の SVG の sha256 を記録するファイル。 */
export const RASTER_RECORD = "design/exports.json";

const WEB_PUBLIC = "packages/tako/src/web/public";
export const PLUGIN_ICONS = [
  "markdown",
  "todo",
  "git-graph",
  "db",
  "terminal",
  "editor",
];

const { light, dark } = themes;

/** 原本の SVG を、位置と大きさと色を付けた入れ子の svg 要素にする。 */
function place(source, { x = 0, y = 0, width, height, color, className }) {
  const attributes = [
    `x="${x}"`,
    `y="${y}"`,
    `width="${width}"`,
    `height="${height}"`,
  ];
  if (color) attributes.push(`color="${color}"`);
  if (className) attributes.push(`class="${className}"`);
  return source
    .trim()
    .replace(' xmlns="http://www.w3.org/2000/svg"', "")
    .replace("<svg ", `<svg ${attributes.join(" ")} `);
}

function document(width, height, body, extra = "") {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">\n${extra}${body}\n</svg>\n`;
}

function rect(width, height, fill, radius = 0) {
  return `<rect width="${width}" height="${height}" rx="${radius}" fill="${fill}"/>\n`;
}

/** 原本の寸法。 */
const WORDMARK_RATIO = 59 / 29;

function horizontalLogo(sources, symbolColor, textColor, height = 32) {
  const unit = height / 32;
  const textHeight = 26 * unit;
  const textWidth = textHeight * WORDMARK_RATIO;
  const gap = 6 * unit;
  const width = height + gap + textWidth;
  const body = [
    place(sources.symbol, { width: height, height, color: symbolColor }),
    place(sources.wordmark, {
      x: height + gap,
      y: (height - textHeight) / 2,
      width: textWidth,
      height: textHeight,
      color: textColor,
    }),
  ].join("\n");
  return { width, height, body };
}

function verticalLogo(sources, symbolColor, textColor) {
  const symbolSize = 48;
  const textWidth = 64;
  const textHeight = textWidth / WORDMARK_RATIO;
  const width = textWidth;
  const height = symbolSize + 4 + textHeight;
  const body = [
    place(sources.symbol, {
      x: (width - symbolSize) / 2,
      width: symbolSize,
      height: symbolSize,
      color: symbolColor,
    }),
    place(sources.wordmark, {
      y: symbolSize + 4,
      width: textWidth,
      height: textHeight,
      color: textColor,
    }),
  ].join("\n");
  return { width, height, body };
}

/** 地の色の上に、シンボルを中央に置いた正方形。 */
function tile(sources, size, { radius = 0, scale }) {
  const symbol = size * scale;
  return document(
    size,
    size,
    rect(size, size, light.color.brand, radius) +
      place(sources.symbol, {
        x: (size - symbol) / 2,
        y: (size - symbol) / 2,
        width: symbol,
        height: symbol,
        color: light.color.onBrand,
      }),
  );
}

/** 横組みのロゴを中央に置いた横長の画像。 */
function banner(sources, width, height, theme, logoHeight) {
  const logo = horizontalLogo(
    sources,
    theme.color.brand,
    theme.color.text,
    logoHeight,
  );
  const offsetX = (width - logo.width) / 2;
  const offsetY = (height - logo.height) / 2;
  return document(
    width,
    height,
    `${rect(width, height, theme.color.background)}<g transform="translate(${offsetX} ${offsetY})">\n${logo.body}\n</g>`,
  );
}

async function readSources() {
  const read = (file) =>
    readFile(path.join(REPOSITORY, "design", file), "utf8");
  const plugins = {};
  for (const name of PLUGIN_ICONS)
    plugins[name] = await read(`plugin-icons/${name}.svg`);
  return {
    symbol: await read("symbol/symbol.svg"),
    wordmark: await read("logo/wordmark.svg"),
    frame: await read("plugin-icons/frame.svg"),
    plugins,
  };
}

/**
 * 書き出す SVG と、PNG と ICO の元になる SVG を組み立てる。
 * @returns `svg` はそのまま書き出すファイル、`raster` は画像にするファイル
 */
export async function buildAssets() {
  const sources = await readSources();
  const svg = new Map();
  const raster = [];

  for (const [name, color] of [
    ["light", light.color.brand],
    ["dark", dark.color.brand],
    ["black", light.color.text],
    ["white", dark.color.text],
  ])
    svg.set(
      `design/symbol/symbol-${name}.svg`,
      document(32, 32, place(sources.symbol, { width: 32, height: 32, color })),
    );

  for (const [name, theme] of [
    ["light", light],
    ["dark", dark],
  ]) {
    for (const [kind, layout] of [
      ["horizontal", horizontalLogo],
      ["vertical", verticalLogo],
    ]) {
      const logo = layout(sources, theme.color.brand, theme.color.text);
      svg.set(
        `design/logo/logo-${kind}-${name}.svg`,
        document(logo.width, logo.height, logo.body),
      );
    }
    raster.push({
      path: `design/readme/header-${name}.png`,
      width: 1280,
      svg: banner(sources, 1280, 320, theme, 112),
    });
  }

  raster.push({
    path: "design/social/social-preview.png",
    width: 1280,
    svg: banner(sources, 1280, 640, dark, 160),
  });

  svg.set(
    `${WEB_PUBLIC}/favicon.svg`,
    document(
      32,
      32,
      place(sources.symbol, { width: 32, height: 32, className: "s" }),
      `<style>.s{color:${light.color.brand}}@media (prefers-color-scheme:dark){.s{color:${dark.color.brand}}}</style>\n`,
    ),
  );

  const iconTile = (size) =>
    tile(sources, size, { radius: size * 0.22, scale: 0.68 });
  raster.push(
    {
      path: `${WEB_PUBLIC}/favicon.ico`,
      ico: [16, 32, 48].map((size) => ({ width: size, svg: iconTile(size) })),
    },
    {
      path: `${WEB_PUBLIC}/apple-touch-icon.png`,
      width: 180,
      svg: tile(sources, 180, { scale: 0.62 }),
    },
    { path: `${WEB_PUBLIC}/icon-192.png`, width: 192, svg: iconTile(192) },
    { path: `${WEB_PUBLIC}/icon-512.png`, width: 512, svg: iconTile(512) },
    {
      path: `${WEB_PUBLIC}/icon-maskable-512.png`,
      width: 512,
      // maskable は中央の直径 80% の円だけが必ず見える
      svg: tile(sources, 512, { scale: 0.5 }),
    },
  );

  svg.set(
    `${WEB_PUBLIC}/manifest.webmanifest`,
    `${JSON.stringify(
      {
        name: "tako",
        short_name: "tako",
        start_url: "/",
        display: "standalone",
        background_color: light.color.background,
        theme_color: light.color.brand,
        icons: [
          { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
          {
            src: "/icon-maskable-512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
      },
      null,
      2,
    )}\n`,
  );

  for (const name of PLUGIN_ICONS)
    svg.set(
      `${WEB_PUBLIC}/plugin-icons/${name}.svg`,
      document(
        32,
        32,
        [
          place(sources.frame, { width: 32, height: 32 }),
          place(sources.plugins[name], { x: 4, y: 4, width: 24, height: 24 }),
        ].join("\n"),
      ),
    );

  return { svg, raster };
}

export function sha256(text) {
  return createHash("sha256").update(text).digest("hex");
}

/** 画像の元になった SVG の指紋。ICO は大きさごとの SVG をつなげて数える。 */
export function rasterSource(item) {
  return item.ico ? item.ico.map((entry) => entry.svg).join("\n") : item.svg;
}

function renderPng(svg, width) {
  return new Resvg(svg, {
    fitTo: { mode: "width", value: width },
    font: { loadSystemFonts: false },
  })
    .render()
    .asPng();
}

/** PNG を埋め込んだ ICO を作る。 */
function encodeIco(images) {
  const header = Buffer.alloc(6 + images.length * 16);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ width, png }, index) => {
    const entry = 6 + index * 16;
    header.writeUInt8(width >= 256 ? 0 : width, entry);
    header.writeUInt8(width >= 256 ? 0 : width, entry + 1);
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(png.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += png.length;
  });
  return Buffer.concat([header, ...images.map((image) => image.png)]);
}

/** PNG か ICO のバイト列を作る。 */
export function renderRaster(item) {
  if (item.ico)
    return encodeIco(
      item.ico.map((entry) => ({
        width: entry.width,
        png: renderPng(entry.svg, entry.width),
      })),
    );
  return renderPng(item.svg, item.width);
}
