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

## プラグインの画面

宣言の `views` に書いたパスは、プラグインのサーバーのページです。tako は、それを右のペインの iframe で開きます。
ページでは `listenTakoInit()` で、tako からの `tako:init` を受け取ります。明暗、動きを減らす設定、`--tako-` の CSS 変数、tako で開いているセッションの識別子（開いていなければ `null`）が届きます。
親の窓から tako のオリジン（`http://127.0.0.1:<port>` か `http://localhost:<port>`）で届いたものだけを受け、変数を `:root` に書き、受け取る準備ができたことを `tako:ready` で tako に知らせます。
ポートまでは照合しないため、ほかのプラグインのページや、手元で動いているほかのサーバーのページが枠に入れて送ったものは受けます。
プラグインのサーバーはどれも `127.0.0.1` で待ち受け、cookie はポートで分かれないので、どのプラグインのページにも同じ cookie が見えます。ポートは起動のたびに変わるので、`localStorage` などのページのオリジンごとの保存は、サーバーを起動し直すと消え、同じポートを後から受け取った別のプラグインに見えます。秘密と残したいものは、サーバーのデータの場所に置いてください。
tako は、別のセッションを開いたときと、明暗が変わったときに、`tako:init` を送り直します。

```ts
import { listenTakoInit } from "@yuske-nakajima/tako-plugin-kit";

listenTakoInit(({ sessionId }) => {
  document.querySelector("#session")!.textContent = sessionId ?? "none";
});
```

## 会話の中の画面

プラグインの MCP のサーバーのツールは、[MCP Apps](https://github.com/modelcontextprotocol/ext-apps) の画面を持てます。tako は、会話のツールの呼び出しの下に画面を出します。
tako は、プラグインの `.mcp.json` の `tako-<name>` という名前の stdio のサーバーのツールを読みます。Claude Code が起動するものとは別に、tako も同じサーバーを起動するので、両方で使う状態はプロセスの中に持たず、ファイルなどに置いてください。どちらにも `TAKO_PLUGIN_DATA` は渡りません。

- ツールの `_meta.ui.resourceUri` に、MIME 型が `text/html;profile=mcp-app` の `ui://` のリソースを書きます
- 画面から呼べるのは、`_meta.ui.visibility` に `app` を含むツールだけです。`visibility` のないツールは、Claude からも画面からも呼べます
- `access: "write"` を宣言したプラグインでは、`annotations.readOnlyHint: true` のないツールを画面が呼ぶ前に、tako が利用者に確かめます。Claude Code の許可の設定（`permissions.allow` と `deny`）は、画面からの呼び出しには効きません
- tako は、Claude のそのツールの呼び出しを利用者が許してから、画面を開きます
- 画面は別のポートの枠の中で、オリジンを持たずに動くので、cookie と `localStorage` を使えません。画面からの `fetch` や画像などの要求が届くのは、リソースの `_meta.ui.csp` に書いたドメインだけで、フォームは送れません。画面が自分の枠をほかのページへ移すことは止められず、tako はそのあと画面にメッセージを渡しません。カメラ、マイク、位置の権限は渡しません
- tako はサーバーに自分の環境変数を渡し、`.mcp.json` の `${VAR}` と `${VAR:-default}` を、Claude Code と同じく展開します
- tako は画面に、ツールの入力と結果、明暗、MCP Apps の標準の CSS 変数（`--color-background-primary` など）を渡します
- 画面の `ui/message` は、`<tako-app plugin="<name>" tool="<tool>">` に続けた文として Claude に届きます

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
