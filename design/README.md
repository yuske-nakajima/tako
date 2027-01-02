# tako の見た目の指針

仕様は [Issue #4](https://github.com/yuske-nakajima/tako/issues/4) にあります。

## シンボル

丸い頭と、外へ広がって曲がる 3 本の足でできています。
[symbol-candidates.html](./symbol-candidates.html) の 3 つの案から、A を選びました。

- 原本は `symbol/symbol.svg` で、色は `currentColor` です
- 32 × 32 の格子で描き、足の線の太さは 3 です
- 目を付けず、足を曲線にして、四角い体と短い足の形を避けます
- 16px で使うときは、色を付けたシンボルだけを置き、枠や文字を足しません
- 周りには、シンボルの幅の 1/4 以上の余白を取ります

| ファイル | 用途 |
| --- | --- |
| `symbol/symbol-light.svg` | 明るい背景のカラー |
| `symbol/symbol-dark.svg` | 暗い背景のカラー |
| `symbol/symbol-black.svg` | 明るい背景の単色 |
| `symbol/symbol-white.svg` | 暗い背景の単色 |

## ロゴ

シンボルと、`tako` の文字を組み合わせます。
文字は `logo/wordmark.svg` に線で描いてあり、フォントを使いません。

| ファイル | 用途 |
| --- | --- |
| `logo/logo-horizontal-light.svg`、`logo/logo-horizontal-dark.svg` | 横組み |
| `logo/logo-vertical-light.svg`、`logo/logo-vertical-dark.svg` | 縦組み |

## 色と文字

値は `packages/tako-plugin-kit/src/theme.ts` のトークンが正本です。画面の実装では値を直書きせず、`--tako-` の CSS 変数を使います。

- シンボルの色は `color.brand` です。明るい背景では `#0a6aa1`、暗い背景では `#5ec2f0` を使います
- アイコンの地は明るい側の `color.brand`、シンボルは `color.onBrand` です
- 文字と地の組み合わせは、テストで WCAG AA のコントラスト比 4.5 以上を確かめます
- 画面の文字は OS のフォントを使い、フォントのファイルを配布しません
- 画面の文字の大きさは `typography.size.xs`（11px）を下限にします
- 角丸はボタン、入切の切り替え、丸い印だけに使います
- プラグインの色は `packages/tako/src/web/pluginColors.ts` に置き、明るい地と暗い地の 2 色を組にします

## プラグインのアイコン

`markdown`、`todo`、`git-graph`、`db`、`terminal`、`editor` の 6 点と、ほかのプラグインに使う `plugin` があります。新しいアイコンは次の規則で描きます。

- 24 × 24 の格子で描き、上下左右に 2 の余白を残します
- 線の太さは 2 で、端と角を丸めます。塗りは使いません
- 色は `currentColor` だけにします
- 共通の枠 `plugin-icons/frame.svg`（32 × 32、角丸 8、`currentColor` の 14%）の中央に置いて書き出します

## 動き

動きは anime.js で作り、時間と曲線は `motion` のトークンを使います。

| 場面 | 動き |
| --- | --- |
| 起動時 | 頭が大きくなりながら現れ、足が 1 本ずつ伸びる |
| 応答を待つ間 | 足が付け根を軸に、ゆっくり左右に揺れ続ける |
| highlight | シンボル全体が一度だけ弾む |
| タブや帯の部品を選んだとき | アイコンの線を端から描き直す |
| タブを移ったとき | 塗りが、選んだタブまで横に滑る |
| 定期実行の間 | 時計の針が回り続ける |

動きを減らす設定では、どの動きも作らず、止まった形を出します。

## 書き出し

```bash
pnpm run design:export
```

原本から次のファイルを書き出します。原本を変えたら実行し、書き出したファイルも同じコミットに入れます。
テストは、書き出したファイルが原本と揃っていることと、PNG に寸法と画素のほかのメタデータがないことを確かめます。

| 書き出し先 | 内容 |
| --- | --- |
| `symbol/`、`logo/` | 色を付けたシンボルとロゴ |
| `readme/` | README の見出し画像（明暗、1280 × 320） |
| `social/social-preview.png` | GitHub の social preview（1280 × 640） |
| `packages/tako/src/web/public/` | favicon（SVG と ICO）、apple-touch-icon、192px と 512px のアイコン、maskable、manifest、プラグインのアイコン |
| `exports.json` | PNG と ICO の元になった SVG の sha256 |

## 出典

外部の素材とフォントは使っていません。すべての図形は、このリポジトリの SVG に描いたものです。
