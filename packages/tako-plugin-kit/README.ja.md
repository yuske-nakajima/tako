# tako-plugin-kit

[English](./README.md)

[tako](https://github.com/yuske-nakajima/tako) のプラグインを作るための型とテーマのトークンです。

```bash
npm install @yuske-nakajima/tako-plugin-kit
```

```ts
import {
  PLUGIN_CONTRACT_VERSION,
  type PluginManifest,
} from "@yuske-nakajima/tako-plugin-kit";

const manifest: PluginManifest = {
  contract: PLUGIN_CONTRACT_VERSION,
  access: "read",
  views: [{ path: "/", title: "Sample" }],
};
```

`PluginManifest` は、`.tako-plugin/plugin.json` の内容を表します。

## テーマ

`themes`、`typography`、`space`、`radius`、`motion` は、tako の画面が使う値です。
`themeCss()` は、それらを `--tako-` で始まる CSS 変数にします。
色は OS の明暗の設定に従います。要素に `data-tako-theme="light"` か `"dark"` を付けると、その値に固定します。
動きを減らす設定では、時間の変数が `0ms` になります。

```ts
import { themeCss } from "@yuske-nakajima/tako-plugin-kit";

const style = document.createElement("style");
style.textContent = themeCss();
document.head.append(style);
```

```css
.card {
  background: var(--tako-color-surface);
  border-radius: var(--tako-radius-md);
  transition: opacity var(--tako-duration-short) var(--tako-easing-standard);
}
```

tako-plugin-kit は Anthropic の公式製品ではなく、Anthropic の提携製品でもありません。

## ライセンス

[MIT](./LICENSE)
