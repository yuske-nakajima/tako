<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./design/readme/header-dark.png">
    <img alt="tako" src="./design/readme/header-light.png" width="640">
  </picture>
</h1>

[English](./README.md)

Claude のセッションに、生成 UI をプラグインで足すローカルのホストアプリです。

tako は Claude のセッションを生かし続け、ターミナルでは表現できない画面を出します。
Claude Code の CLI を置き換えず、その横で動きます。

tako は Anthropic の公式製品ではなく、Anthropic の提携製品でもありません。

tako は開発中です。設計は [Issue #1](https://github.com/yuske-nakajima/tako/issues/1) にあります。

## 使い方

```bash
npx -y @yuske-nakajima/tako
```

tako には、入れてサインインした Claude Code の CLI（`claude`）が要ります。必要なものとオプションは [packages/tako](./packages/tako/README.ja.md) にあります。

ターミナルの Claude Code から tako のプラグインのツールを使うには、tako の MCP サーバーを足します。手順は「[Claude Code から使う](./packages/tako/README.ja.md#claude-code-から使う)」にあります。

## パッケージ

| パッケージ | 内容 |
| --- | --- |
| [`@yuske-nakajima/tako`](./packages/tako) | ホストアプリと CLI |
| [`@yuske-nakajima/tako-plugin-kit`](./packages/tako-plugin-kit) | プラグインを作るための型、宣言の検証、プラグインの検査、サーバーの起動の約束事、画面の受け取り、テーマのトークン |

## 開発

[mise](https://mise.jdx.dev/) で、版を固定した Node.js、pnpm、gitleaks を入れます。

```bash
mise install
pnpm install
pnpm run build
node packages/tako/bin/tako.js
```

`pnpm install` は、`.githooks` の Git フックを有効にします。
フックは、秘密情報かホームディレクトリの絶対パスを含むコミットと push、作者かコミッターのメールが GitHub の noreply でないコミットと push を止めます。
作者の手元にある禁止語の一覧とも照合します。この照合だけを省くには、次を実行してください。

```bash
git config --local tako.privateTerms skip
```

| コマンド | 内容 |
| --- | --- |
| `pnpm run check` | 整形と静的検査 |
| `pnpm run typecheck` | 型検査 |
| `pnpm run test` | テスト |
| `pnpm run verify:package` | ビルドし、tarball を別の場所に入れて CLI を起動する |
| `pnpm run dev:catalog` | 部品のカタログを `http://127.0.0.1:6400` で開く。部品ごとの見本は、隣の `*.catalog.tsx` にある。言語は URL の `lang` で選ぶ |
| `pnpm run sync:catalog` | `pnpm-workspace.yaml` の `catalog` を変えたあとに、依存の版を記録する |
| `pnpm run check:public <file>` | Issue や PR に投稿する前に本文を調べる |

設計は [docs/architecture.md](./docs/architecture.md)、プラグインの作り方は [docs/plugins.md](./docs/plugins.md)、公開の手順は [docs/releasing.md](./docs/releasing.md) にあります。

## ライセンス

[MIT](./LICENSE)
