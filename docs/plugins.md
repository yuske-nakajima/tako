# プラグインの作り方

プラグインは、エージェント向けのツール（MCP）と、人向けの画面を tako に足します。
仕様の正本は [Issue #6](https://github.com/yuske-nakajima/tako/issues/6) です。この文書は、全体の形、宣言の仕様、作ってから公開するまでの流れを示します。
項目ごとの使い方とコードの例は [tako-plugin-kit の README](../packages/tako-plugin-kit/README.ja.md)、tako の側の動きは [architecture.md](./architecture.md#プラグイン) にあります。

## 形

Claude Code のプラグインに、tako 用の宣言を並べます。tako の宣言を読まないターミナルの Claude Code でも、MCP のツール、スキル、hooks が動きます。

| 場所 | 内容 | 要るか |
| --- | --- | --- |
| `.claude-plugin/plugin.json` | Claude Code のプラグインの宣言。`name` がプラグインの名前になる | 必須 |
| `.tako-plugin/plugin.json` | tako 用の宣言 | 必須 |
| `.mcp.json` | MCP のサーバー。キーは `tako-<name>` にする | ツールを足すとき |
| `skills/`、`hooks/` | Claude Code のスキルと hooks | 使うとき |
| サーバー | 画面を返し、イベントを受け取る HTTP のサーバー | 画面かイベントを使うとき |

- `name` は、英小文字、数字、ハイフンの 64 文字までで、英小文字か数字から始めます
- 動く最小の例は [minimal-plugin](../packages/tako/test/fixtures/minimal-plugin) です。tako のテストが使うもので、サーバーはこのリポジトリの kit のソースを直接読みます。別のリポジトリでは `@yuske-nakajima/tako-plugin-kit/runtime` を読んでください

## 宣言の仕様

`.tako-plugin/plugin.json` の項目です。型は kit の `PluginManifest`、検証は `validateManifest()` です。表にない項目を書くと、誤りとして読み込みません。

| 項目 | 形 | 内容 |
| --- | --- | --- |
| `contract` | `1` | 必須。宣言の形式の版 |
| `access` | `"read"` か `"write"` | 必須。`write` では、画面から書き込みのツールを呼ぶ前に、tako が利用者に確かめる |
| `server` | `{ command, args? }` | サーバーを起動するコマンド。shell は通さない |
| `views` | `{ path, title }[]` | 画面の上端のタブに出すページ。`path` は `/` から始める |
| `navigate`、`highlight` | `{ method, styles }` | 指し示しを受ける処理の名前と、対応する見せ方（`pulse`、`trace`、`zoom`） |
| `renderers` | `{ tool, command?, path }[]` | ツールとコマンドの出力を描くページ。`command` は `tool` が `Bash` のときだけ書ける |
| `events` | 種類の配列 | 受け取るセッションのイベント（`session`、`turn`、`tool`、`tool-input`、`message`）。`server` が要る。`session` を書くと、`views` の画面にも開いているセッションの作業ディレクトリーを渡す |
| `schedules` | `{ name, prompt, tools }[]` | 定期実行の指示と、使える組み込みのツール |
| `data` | 真偽値 | `~/.tako/data/<name>/` を使う。サーバーに環境変数 `TAKO_PLUGIN_DATA` で渡す |

- `views` と `renderers` は、動いている `server` のページを開きます
- コマンド、引数、ツールの名前には、制御文字、幅のない文字、文字の向きを変える文字を書けません。`schedules` の `prompt` の改行とタブは書けます
- 起動するコマンド、書き込み、MCP のサーバー、自動で動くもの、イベントの種類、描く出力、定期実行は、追加の前に利用者が確認します。更新でこれらを広げると、確認し直すまで前の版のまま動きます

## 呼び出し元を見分ける

MCP のサーバーは、だれが呼んでいるかを環境変数で見分けられます。

| 環境変数 | 内容 |
| --- | --- |
| `TAKO_SESSION_ID` | 呼び出し元の tako のセッションの識別子。tako の外の Claude からの呼び出しにはない |
| `TAKO_SCHEDULED` | `TAKO_SESSION_ID` があるとき、定期実行の回なら `1`、利用者の会話なら `0` |
| `CLAUDE_PROJECT_DIR` | 呼び出し元の作業ディレクトリー |

- 枝分かれさせた会話は、もとが定期実行の回でも、利用者の会話として扱います。予定の履歴から外れた回は、回とその枝を合わせて新しい 1,000 件まで見分けます
- 利用者だけが決める操作は、`TAKO_SCHEDULED` が `1` のときに断ります
- Claude がツールを呼ぶサーバーのプロセスは、呼び出し元ごとに分かれます。環境変数は起動のときに 1 度読めば足ります
- ツールの一覧を読むときと、MCP Apps の画面からツールを呼ぶときは、tako が共有する 1 つのプロセスを使います。このプロセスには、3 つとも渡りません
- tako の外の Claude は、`tako mcp` を通してツールを呼びます。ツールの名前は `<プラグインの名前>_<ツールの名前>` になり、スキルと hooks は渡りません。ツールの説明だけで使えるように書きます

## 作る流れ

1. 2 つの宣言と `.mcp.json` を書く
2. サーバーを kit の `createPluginRuntime()` で作る。起動の引数、起動情報、トークン、停止の約束事は kit が受け持つ
3. 画面で kit の `listenTakoInit()` を呼び、明暗と開いているセッションを受け取る。`reportTakoViewing()` で、見ているディレクトリーと選んだ内容をチャットに渡せるようにする
4. `tako plugin link <パス>` で手元のディレクトリーを差し、tako の画面で確かめる
5. `npx -p @yuske-nakajima/tako-plugin-kit tako-plugin-check .` と `claude plugin validate .` を、手元と CI で動かす
6. `1.2.0` か `v1.2.0` の形のタグを付けて公開する。利用者は `tako plugin add <git の URL>` で入れる

## 守ること

- 秘密と残したいものは `TAKO_PLUGIN_DATA` に置きます。ポートは起動のたびに変わり、cookie はほかのプラグインの画面からも見えます
- サーバーは `127.0.0.1` だけで待ち受けます。サーバーのページと処理には、tako を通らない手元のプロセスやほかのサイトからの要求も届きます。書き込む処理は、Origin かトークンを確かめてください
- 画面からほかのオリジンの親へ送るメッセージに、秘密を入れません
- `.mcp.json` のサーバーは、Claude Code と tako が別々に起動します。両方で使う状態は、プロセスの中に持ちません
