# tako-plugin-kit

[English](./README.md)

[tako](https://github.com/yuske-nakajima/tako) のプラグインを作るための型、宣言の検証、サーバーの起動の約束事、テーマのトークンです。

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
`validateManifest()` は宣言を確かめ、誤っているときは理由を返します。tako はプラグインを追加する前にこれを使います。

## プラグインのサーバー

`@yuske-nakajima/tako-plugin-kit/runtime` は、プラグインのサーバーを tako の約束事に沿って動かします（Node.js だけ）。

```ts
import { createServer } from "node:http";
import { createPluginRuntime } from "@yuske-nakajima/tako-plugin-kit/runtime";

const runtime = createPluginRuntime({ version: "1.0.0" });
const server = createServer((request, response) => {
  if (runtime.handleHealth(request, response)) return;
  response.end("hello");
});
await runtime.listen(server);
```

tako は、サーバーを `--port 0 --runtime-file <file> --instance-id <id>` で起動します。
`listen()` は `127.0.0.1` で待ち受け、版、インスタンスの識別子、プロセス番号、ポート、起動ごとのトークンを、本人だけが読める起動情報ファイルに書きます。
tako は、このファイルの出現と、トークン付きの `/.tako/health` が識別子を返すことを待ちます。
SIGTERM と SIGINT を受けると、ファイルを消してサーバーを閉じます。
宣言で `data: true` にしたプラグインには、データを置くディレクトリーを環境変数 `TAKO_PLUGIN_DATA` で渡します。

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
