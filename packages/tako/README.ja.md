# tako

<img alt="tako" src="https://raw.githubusercontent.com/yuske-nakajima/tako/main/design/readme/header-light.png" width="640">

[English](./README.md)

Claude のセッションに、生成 UI をプラグインで足すローカルのホストアプリです。

## 必要なもの

tako は、利用者が入れた Claude Code の CLI（`claude`）を起動し、そのサインインを使います。
セッションを始める前に、Claude Code を入れ、ターミナルでサインインしてください。
tako にはサインインの画面がなく、認証情報を読み取りも保存もしません。
`claude` の設定は[認証のドキュメント](https://code.claude.com/docs/en/authentication)にあります。

tako は [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview) を使います。
Anthropic は、事前の承認なしに、Agent SDK で作った他者の製品が claude.ai のログインやその利用枠を提供することを認めておらず、API キーによる認証を使うよう求めています。
Agent SDK の利用には [Anthropic の Commercial Terms of Service](https://www.anthropic.com/legal/commercial-terms) が適用されます。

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

ブラウザーでは、ディレクトリーを入れてセッションを始めるか、一覧のセッションを続けます。ターミナルで始めたセッションも一覧に出ます。
始めるときは「＋ 新しいセッション」を押すか、Option + N（Alt + N）を押します。まとまりの見出しの ＋ を押すと、そのディレクトリーで始められます。
最初の文は省けます。許可のモードを選ばなければ、Claude Code は設定の `permissions.defaultMode` で始め、画面は Claude Code が知らせたモードを示します。`bypassPermissions` のように tako で選べないモードも示します。
画面を閉じても、セッションは続きます。
一覧はセッションをディレクトリーごとにまとめ、git のブランチを示します。開いている会話のまとまりだけを開き、ほかは見出しを押すと開け閉めできます。
名前の前の丸は、Claude が作業中か、確認待ちか、最後に開いてから終わったか、待機中か、止まっているかを示します。たたんだまとまりの見出しは、そのうちいちばん急ぐものを示します。
一覧の上の検索の欄（⌘K か Ctrl+K）で、最近閉じた会話とターミナルで始めたものも含めて、題名、パス、ブランチ、セッションの ID でセッションを探せます。
セッションの ☆ を押すとスターが付き、まとまりの上に 1 行の近道として並びます。スターは tako が `~/.tako/` に保存します。
セッションの名前は、一覧か会話の見出しから変えられます。発言のあるセッションは、`claude --resume` に出る名前も変わります。
会話の見出しから、そのセッションをターミナルで続けるコマンドをコピーできます。`/status` と打つか「状態」を押すと、モデル、モード、アカウントとそのコマンドを見られます。

Enter は改行で、⌘ + Enter（Ctrl + Enter）で送ります。
入力欄に PNG、JPEG、GIF、WebP の画像を貼るか落とすと、1 枚 3.75 MB まで（Claude の API の上限の、base64 で 5 MB）、5 枚まで添えられます。Claude が読んだ画像は会話に出ます。
許可の確認を待っている間に送った文は、確認を断り、その理由として Claude に伝わります。
`/` と打つと、Claude Code のスラッシュコマンドを説明付きで並べます。矢印キーで選び、Tab か Enter で入れます。
返答が終わると、そのターンのツールの実行は 1 行にたたまれます。押すと開きます。
図や画像は押すと広げて見られます。コードとツールの出力は、隅のボタンで画面いっぱいに広げられます。
画面は英語で始まります。左の欄の上で言語を選ぶと、ブラウザーが覚えます。

`!` で始まる文は、Claude Code の CLI と同じく、Claude に送らずにセッションのディレクトリーで利用者のシェルが動かします。
出力は、次に送るメッセージと一緒に Claude に渡します。
`vim` や `ssh` のように入力の要るコマンドは、入力欄からターミナルを開いて使います。
ターミナルには、optionalDependencies の [node-pty](https://github.com/microsoft/node-pty) が要ります。入れられない環境では、ターミナルなしで動きます。

**Scheduled runs** では、ディレクトリーで動かす文を、N 分ごと、毎日、毎週のいずれかで登録し、使える組み込みのツールと許可のモードを選べます。
時刻が来るとセッションを始め、最後の返答を記録します。tako は許可の確認に答えません。auto モードでは Claude Code が判断し、それ以外ではそのセッションで答えるまで待ちます。
時刻に tako が動いている必要があります。止まっていた間の回は、あとから動かしません。

tako は Anthropic の公式製品ではなく、Anthropic の提携製品でもありません。

## ライセンス

[MIT](./LICENSE)
