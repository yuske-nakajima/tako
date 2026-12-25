/**
 * 公開するパッケージ。並びは公開の順番で、依存される側を先に置く。
 * component はタグの接頭辞で、release-please-config.json の設定と一致する。
 */
export const PACKAGES = [
  {
    directory: "packages/tako-plugin-kit",
    name: "@yuske-nakajima/tako-plugin-kit",
    component: "tako-plugin-kit",
    required: [
      "bin/tako-plugin-check.js",
      "dist/check.js",
      "dist/index.js",
      "dist/index.d.ts",
    ],
    // リポジトリの「最新の Release」には tako を表示する
    makeLatest: "false",
  },
  {
    directory: "packages/tako",
    name: "@yuske-nakajima/tako",
    component: "tako",
    required: [
      "bin/tako.js",
      "dist/cli/index.js",
      "dist/server/main.js",
      "dist/web/index.html",
    ],
    makeLatest: "legacy",
  },
];

/** `pnpm pack` が付ける tarball のファイル名。 */
export function tarballName(name, version) {
  return `${name.replace(/^@/, "").replace("/", "-")}-${version}.tgz`;
}
