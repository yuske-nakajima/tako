# tako

<img alt="tako" src="https://raw.githubusercontent.com/yuske-nakajima/tako/main/design/readme/header-light.png" width="640">

[English](./README.md)

Claude のセッションに、生成 UI をプラグインで足すローカルのホストアプリです。

## 使い方

```bash
npx -y @yuske-nakajima/tako
```

`tako` コマンドを入れるには、`npm install -g @yuske-nakajima/tako` を実行します。

サーバーを裏で起動し、ブラウザーで開く URL を表示します。
サーバーは `127.0.0.1` だけで待ち受けます。

| オプション | 説明 |
| --- | --- |
| `--port <port>` | 待ち受けるポート。`0` は空いているポートを使う。省略時は `6300` を使い、使われていれば空いているポートを使う |
| `--stop` | 動いているサーバーを止める |
| `-h`、`--help` | 説明を表示する |
| `-v`、`--version` | 版を表示する |

サーバーは利用者ごとに 1 つです。すでに動いていれば、`tako` はその URL を表示します。

tako は Anthropic の公式製品ではなく、Anthropic の提携製品でもありません。

## ライセンス

[MIT](./LICENSE)
