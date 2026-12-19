# アーキテクチャ

tako は、Claude のセッションを 1 本生かし続け、ターミナルでは表現できない画面をプラグインで足すローカルのホストアプリです。
設計の正本は [Issue #1](https://github.com/yuske-nakajima/tako/issues/1) で、この文書はその要約と、コードの責務の分担を示します。

## 全体の設計

| 部分 | 役割 |
| --- | --- |
| tako | サーバーと画面。セッション、会話の描画、プラグインの起動と終了、定期実行の仕組みを持つ |
| セッション | Agent SDK の streaming input で生かし続ける。利用者が入れた無改変の `claude` を使い、認証はそれに任せる |
| プラグイン | エージェント向けのツール（MCP）と、人向けの画面を一緒に足す。プラグインごとに別のプロセス、別のポートで動く |
| tako-plugin-kit | プラグインが tako と取り決める宣言の型と、画面のテーマのトークンを持つ |

- プラグインの画面は、tako とは別のオリジンの iframe で描きます。画面の操作は、利用者のメッセージとして会話に戻します
- プラグインは Claude Code のプラグイン形式に `.tako-plugin/plugin.json` を並べたもので、ターミナルでも動きます
- 利用者のデータは `~/.tako/` に置きます。プラグインのデータは `~/.tako/data/<name>/` に分け、更新で消しません

セッションは [#5](https://github.com/yuske-nakajima/tako/issues/5)、プラグインは [#6](https://github.com/yuske-nakajima/tako/issues/6) が仕様です。

## リポジトリの構成

| 場所 | 内容 |
| --- | --- |
| `packages/tako/src/shared` | 操作の契約と RPC クライアント。画面、CLI、サーバーが共有する |
| `packages/tako/src/server` | HTTP と WebSocket の入口、Commands、起動と記録 |
| `packages/tako/src/cli` | 引数の解釈、サーバーの起動と停止 |
| `packages/tako/src/web` | React の画面 |
| `packages/tako-plugin-kit` | プラグインの宣言の型と、テーマのトークン |
| `design` | シンボル、ロゴ、プラグインのアイコンの原本と、見た目の指針 |
| `scripts/design` | 原本からアイコンと公開用の画像を書き出す |
| `scripts/public-check` | 公開してはいけない情報の検査 |
| `scripts/verify-package.mjs` | 配布物の検証 |
| `scripts/release` | npm と GitHub Release への公開 |

## 通信の経路

```text
Web UI ─┐
CLI ────┴─ HTTP JSON-RPC 2.0 (/rpc) ─ 入口の検証 ─ RPC の受付 ─ Commands

ブラウザー ─ HTTP ─ 画面とアセット
ブラウザー ─ WebSocket (/ws) ─ サーバーの生死
```

| 層 | 担当すること | 担当しないこと |
| --- | --- | --- |
| 共有契約 | 操作の名前、引数、結果、エラーの番号 | HTTP、画面 |
| RPC クライアント | 送受信、応答と契約の照合 | 操作の処理 |
| 入口の検証 | Host と Origin の照合 | 操作ごとの判断 |
| RPC の受付 | メッセージの形式、標準エラー、notification、batch、Commands への委譲 | 操作の処理 |
| Commands | 入力の検証、識別子の照合、操作の処理 | HTTP の応答の組み立て |
| 画面と CLI | 入力の受け取り、操作の呼び出し、結果の表示 | Commands を通らない状態の変更 |

操作を足すときは、共有契約に引数と結果を定義し、Commands に処理を書き、必要な入口から RPC クライアントで呼びます。

## 入口の検証

サーバーは `127.0.0.1` だけで待ち受けます。すべての HTTP 要求と WebSocket の接続で、次を確かめます。

- Host が、待ち受けているポートの `127.0.0.1` か `localhost` であること。DNS rebinding されたページは、ブラウザーの上では同じオリジンになるため、Host で見分けます
- Origin があるとき、Host と同じオリジンであること。プラグインの画面は同じホスト名の別のポートで動くため、ポートまで照合します

Origin を付けない Node の接続は受け付けます。
`/rpc` は `Content-Type: application/json` を必須にし、別のサイトの画面からの送信に preflight を求めます。

## サーバーの起動と停止

CLI はサーバーを端末から切り離して起動し、待ち受けたポートを受け取って URL を表示します。
サーバーは利用者ごとに 1 つです。動いているサーバーは `~/.tako/server.json` に、識別子、プロセス番号、ポートを記録します。

- 記録を書き換えるのはサーバーだけで、確かめてから書き換えるまでをファイルロックで直列にします。同時に起動したときは、先に記録を置いたサーバーが残ります
- 接続が拒否されるか、別の識別子が返るか、プロセスが終わっていれば、落ちたサーバーの記録として置き換えます
- どれでもないのに応答を確かめられないサーバーの記録は消さず、エラーにします
- 画面のファイルは起動時に読み込みます。動いている間に tako を更新しても、止めるまでは起動時の版で動き、CLI が版の違いを知らせます
- `tako --stop` は、記録の識別子を示して停止を求め、サーバーが終わるまで待ちます。記録にないプロセスは止めません

## 見た目

色、文字、余白、角丸、影、動きの値は、tako-plugin-kit のトークンだけで定義します。
tako の画面とプラグインの画面は、`themeCss()` が作る `--tako-` の CSS 変数を使い、値を直書きしません。
ロゴとアイコンは `design/` の原本の SVG から `pnpm run design:export` で書き出し、テストが原本と揃っていることを確かめます。
指針は [design/README.md](../design/README.md) にあります。

## 配布物の検証

`pnpm run verify:package` は、2 つのパッケージの tarball を作って別のディレクトリーに入れ、CLI の起動、画面の応答、`--stop` と、kit の型を確かめます。
tarball の中身も展開し、余分なファイルと、公開してはいけない情報がないことを調べます。
CI も PR と main で同じ検証を行います。公開では、この検証を通った tarball をそのまま npm へ送ります。
公開の流れは [releasing.md](./releasing.md)、版の決め方は [versioning.md](./versioning.md) にあります。
