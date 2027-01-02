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

## プラグインの公開

`tako plugin add <git の URL>` は、リポジトリを取得し、宣言が求める内容を示して、利用者の確認のあとに入れます。

- 版には `1.2.0` か `v1.2.0` の形のタグを付けてください。tako はいちばん新しい版を入れ、更新でも選びます。プレリリースは選ばず、この形のタグがなければ既定のブランチを使います
- サーバーとすべての MCP のサーバーが npm の公開版を `npx` で動かすなら、tako は最初の起動の前にパッケージを取得するだけです。`npx -y <package>@1.2.0` のように版を決めて書いてください。コマンドが変わると、利用者が確認し直します。`npx` が手元のものを選ばないよう、tako はプラグイン自身のパッケージをプラグインのディレクトリーの外で動かします。`./config.json` のような引数は絶対パスにし、プラグインのディレクトリーを `CLAUDE_PLUGIN_ROOT` で渡します。ほかのコマンドは、プラグインのディレクトリーで動かします
- tako は、hooks、LSP のサーバー、監視など Claude Code が自動で動かすものも示します。`.mcpb` のように中身を示せない宣言は断ります
- そのほかで `package.json` があるときは、`pnpm-lock.yaml` があれば `pnpm install --frozen-lockfile`、`package-lock.json` か `npm-shrinkwrap.json` があれば `npm ci`、どちらもなければ `npm install` を動かします。続けて、`build` のスクリプトがあれば動かします
- ビルドで、宣言が求める内容を変えないでください

## プラグインの検査

`tako-plugin-check` は、プラグインを tako と同じように起動し、このページの約束事に沿っているかを確かめます。先にビルドを済ませてください。宣言のコマンドを動かすので、信用できるプラグインにだけ使ってください。

```bash
npx -p @yuske-nakajima/tako-plugin-kit tako-plugin-check .
```

| 検査 | 確かめること |
| --- | --- |
| 宣言 | `.tako-plugin/plugin.json` と、`.claude-plugin/plugin.json` の名前。MCP のサーバー、hooks、LSP のサーバー、監視を tako が読めるか |
| サーバーの起動 | 起動情報ファイルと `/.tako/health` が 10 秒以内にそろい、ファイルを本人だけが読める |
| 要求の検証 | 正しいトークンのない `/.tako/health` を断り、`127.0.0.1` だけで待ち受ける |
| 画面 | `views` と `renderers` のページが、iframe に出せる HTML を返す。CSP に `frame-ancestors` を書くときは、`http://127.0.0.1:*` と `http://localhost:*` の両方を許す |
| イベント | `events` の種類ごとの見本を受け取り、正しいトークンのないイベントを断る |
| サーバーの停止 | SIGTERM のあと 5 秒以内にすべてのプロセスが終わり、起動情報ファイルが消える。Windows では飛ばす |
| MCP | `.mcp.json` の `tako-<name>` がツールの一覧を返し、ツールの `ui://` の画面を読める。ツールは呼ばない |

- 終了コードは、すべて通ると `0`、通らないものがあると `1`、引数の誤りでは `2` です。プラグインが宣言していないものは飛ばします
- `TAKO_PLUGIN_DATA` には一時的なディレクトリーを渡し、終わったら消します
- プラグイン自身のパッケージを `npx` で動かす宣言では、公開版ではなく、`package.json` の `bin` の手元のファイルを動かします。公開の前に確かめられます
- `@yuske-nakajima/tako-plugin-kit/check` の `checkPlugin()` は、同じ結果を返します。プラグインのテストで使えます
- 宣言が `npx` で動かす公開版のパッケージは、tako が追加のときに行うのと同じく、起動の前に取得します
- プラグインの `node_modules/.bin` のコマンドは、tako から起動したときと同じく、`PATH` に入れません。宣言が自分のパッケージを `npx` で動かすときは、npx と同じく入れます
- Claude Code の側の形は、`claude plugin validate` で確かめてください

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

## セッションのイベント

宣言の `events` に種類を書くと、tako が動かすセッションの出来事を、プラグインのサーバーで受け取れます。`server` が要ります。

```json
{ "events": ["session", "turn", "tool"] }
```

| 種類 | 届くもの |
| --- | --- |
| `session` | 開始（`started`）、再開（`resumed`）、終了（`ended`）、作業ディレクトリー、枝分かれの元の識別子（わからなければ `null`）、定期実行の回か |
| `turn` | ターンの開始と終了、考えと返答の区間の時刻（`section`） |
| `tool` | ツールの名前、呼び出しの識別子、開始、許可か答えの待ち（`waiting`）、許可か答えのあとの再開（`allowed`）、終了と結果（`success`、`error`、`denied`） |
| `tool-input` | ツールの引数と、`tool` と同じ呼び出しの識別子 |
| `message` | 利用者の文と、書き終えた Claude の返答。画像は枚数だけ |

- 届くのは、宣言して、利用者が追加の前に確認した種類だけです。`!` のコマンドと出力、サブエージェントの中の文とツールは届きません
- tako は `/.tako/events` に、トークン付きの JSON-RPC の notification を 1 つずつ送ります。`handleEvents()` は、トークンを確かめ、答えを返してから処理を呼びます。処理が Promise を返すと、サーバーを止めるときに 3 秒までその終わりを待ちます
- どのイベントにも、tako の起動の識別子（`takoInstanceId`）、セッションの識別子、番号（`seq`）、時刻（`at`）が付きます。番号は、セッションごとに、このプラグインに渡すイベントだけを 1 から数えます。tako を起動し直すと 1 に戻り、前のイベントは読み直せません
- 会話はプラグインを待ちません。サーバーが止まっている間のイベントは、起動し直したあとに続きから届きます。10 秒答えないイベントと、答えずに接続が切れることが 3 回続いたイベントは飛ばします。同じ番号が 2 度届くことがあります
- 番号が飛んだら、`readEvents()` で、受け取った最後の番号より後を読み直せます。tako はセッションごとに新しい 1000 件を残し、終わったセッションの分は新しい 50 件のセッションまで残します。求めた範囲にもう残っていないイベントがあると、`missed` が `true` になります。イベントのあとに tako を起動し直していたときは、空の一覧と `missed: true` が返ります
- 閉じた枝は、tako を起動し直したあとに開き直すと、枝分かれの元がなくなります。定期実行の回の印は、回とその枝を合わせて新しい 1,000 件まで残ります
- 会話の途中で追加したプラグインには、追加したあとのイベントだけが届きます

重なりを捨て、飛んだ分を読み直して、ファイルに記録する例です。起動し直したあとに同じイベントを 2 度記録しないよう、受け取った番号も記録から読みます。宣言に `data: true` が要ります。`PluginEvent` は `@yuske-nakajima/tako-plugin-kit` の型です。

```ts
const file = path.join(process.env.TAKO_PLUGIN_DATA!, "events.jsonl");
const keyOf = (event: PluginEvent) =>
  `${event.takoInstanceId}:${event.sessionId}`;
const last = new Map<string, number>();
if (existsSync(file))
  for (const line of readFileSync(file, "utf8").split("\n").filter(Boolean)) {
    const event: PluginEvent = JSON.parse(line);
    last.set(keyOf(event), event.seq);
  }
let queue = Promise.resolve();

async function receive(event: PluginEvent) {
  const seen = last.get(keyOf(event)) ?? 0;
  if (event.seq <= seen) return;
  let events = [event];
  if (event.seq > seen + 1) {
    const backlog = await runtime.readEvents(event, seen);
    if (backlog.events.length > 0) events = backlog.events;
  }
  await appendFile(
    file,
    events.map((item) => `${JSON.stringify(item)}\n`).join(""),
  );
  last.set(keyOf(event), events.at(-1)!.seq);
}

const server = createServer((request, response) => {
  if (runtime.handleHealth(request, response)) return;
  const received = runtime.handleEvents(request, response, (event) => {
    queue = queue.then(() => receive(event)).catch(console.error);
    return queue;
  });
  if (!received) response.writeHead(404).end();
});
```

## プラグインの画面

宣言の `views` に書いたパスは、プラグインのサーバーのページです。tako は、それぞれを画面の上端のタブに並べ、iframe で出します。
ページでは `listenTakoInit()` で、tako からの `tako:init` を受け取ります。明暗、動きを減らす設定、`--tako-` の CSS 変数、tako で開いているセッションの識別子（`sessionId`。会話の画面で開いているもの、なければチャットの会話。どちらもなければ `null`）が届きます。宣言の `events` に `session` があるプラグインの `views` の画面には、そのセッションの作業ディレクトリー（`sessionCwd`）も届きます。わからなければ `null`、tako が調べている間と、渡さない版の tako では `undefined` です。`renderers` の画面には届きません。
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

`sendTakoMessage()` は、`sessionId` のセッションの Claude に、利用者の発言として文を送ります。先に `listenTakoInit()` を呼んでください。文は `tako:init` が届いた tako にだけ送ります。

- 利用者がページを操作した直後の数秒だけ送れます。クリックや送信の処理の中で呼びます
- 文は `<tako-app plugin="<name>">` に続けて Claude に届き、会話には送り元のプラグインを示します。Claude がツールの許可を待っている間は、利用者が答えてから届きます
- 送れたら `true` を返します。セッションを開いていないか、止まっているとき、この仕組みのない版の tako では `false` を返します

```ts
import { sendTakoMessage } from "@yuske-nakajima/tako-plugin-kit";

button.addEventListener("click", async () => {
  if (!(await sendTakoMessage("Summarize this note."))) showNotSent();
});
```

`sendTakoConversation()` は、ノートごとなど、プラグインが `key` ごとに持つ会話へ文を送ります。tako でどのセッションを開いているかは関係しません。最初の文で tako が会話を始め、止まっているか閉じていれば続きから開きます。Claude Code の会話の記録か、会話を始めたディレクトリーがなくなっていれば、新しく始めます。

- `cwd`（絶対パス）と `title`（200 文字で切ります）は、会話を始めるときだけ使います。会話は利用者の既定の許可のモードで始まり、セッションの一覧に並びます
- セッションの識別子を返します。送れなければ `null` を返します。ほかの決まりは `sendTakoMessage()` と同じです
- 利用者がプラグインを外すと、tako は `key` と会話の対応を消します。セッションは一覧に残ります
- 途中の様子と返答をページに出すには、`events` を宣言し、この識別子のイベントを選びます
- `openTakoSession()` は、セッションを tako の会話の画面で開きます。Claude がツールの許可を待っているときなどに使います。これも、利用者が操作した直後だけ動きます

```ts
import {
  openTakoSession,
  sendTakoConversation,
} from "@yuske-nakajima/tako-plugin-kit";

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const sessionId = await sendTakoConversation(input.value, {
    key: note.path,
    cwd: note.directory,
    title: note.title,
  });
  if (sessionId === null) showNotSent();
  else openButton.onclick = () => openTakoSession(sessionId);
});
```

`reportTakoViewing()` は、ページが見ているディレクトリーと、利用者が選んだ内容を tako へ知らせます。tako は、新しいチャットをそのディレクトリーで始め、選んだ内容をチャットの入力欄の上に札で出します。Claude に渡るのは、利用者が札の付いた文を送ったときだけです。`listenTakoInit()` か `listenTakoLocation()` も呼び、変わるたびに、いまの全体を渡してください。

- `cwd` は絶対パスか `null` です。何も選んでいなければ、`selection` を `null` にします
- `label` は札に出す名前で、200 文字までです。`attributes` は、コミット、ファイル、行など、選んだ場所を示します。20 個まで、値は 1 つ 1,000 文字までです。名前は英小文字で始め、英小文字、数字、`-` だけを使い、`plugin` にはできません。札の名前か属性が 1 つでも合わなければ、tako は選んだ内容の全体を受け取りません
- `text` は 20,000 文字で切り、切ったことを示します。上限は `TAKO_REFERENCE_LIMIT` にあります
- `copyTakoReference()` は、選んだ内容を、tako が Claude に渡すのと同じ形でコピーします。利用者は、どの Claude のセッションにも貼れます。クリックの処理の中で呼びます。`formatTakoReference()` はその文を返し、`splitTakoReference()` は文から読み戻します。`copyTakoReference()` と `formatTakoReference()` は、プラグインの名前か属性が合わないと例外を投げます
- チャットのない版の tako は、`reportTakoViewing()` を無視します。コピーは使えます

```ts
import {
  copyTakoReference,
  reportTakoViewing,
} from "@yuske-nakajima/tako-plugin-kit";

const attributes = { file: "notes/today.md", lines: "3-5" };
reportTakoViewing({
  cwd: "/srv/projects/example",
  selection: { label: "today.md 3-5", attributes, text: selectedText },
});
copyButton.addEventListener("click", () =>
  copyTakoReference({ plugin: "notes", attributes, text: selectedText }),
);
```

```text
<tako plugin="notes" file="notes/today.md" lines="3-5">
選んだ内容
</tako>
```

ページは、利用者が押したリンクを新しいタブで開けます。

`setTakoLocation()` は、開いているノートなど、ページの中の場所を tako の URL に書きます。ブラウザーの戻る・進むで場所を行き来でき、tako を読み直しても最後の場所に戻れます。ページの中で `history` を使わないでください。tako を読み直すと、積んだ履歴が効かなくなります。

- `listenTakoLocation()` は、URL に書かれた場所を最初に 1 回（なければ `null`）、そのあとは利用者が戻る・進むを押すたびに渡します
- 文字の形は自由です。URL に書いて 4096 文字を超えるものは、tako が捨てます
- `{ replace: true }` を付けると、履歴を増やさずに今の場所を書き換えます。利用者の操作でない変化に使います
- ほかのサイトも、好きな場所を書いた tako の URL を開かせられます。届いた文字は、確かめてから使ってください

```ts
import {
  listenTakoLocation,
  setTakoLocation,
} from "@yuske-nakajima/tako-plugin-kit";

listenTakoLocation((location) => showNote(location));
link.addEventListener("click", () => {
  showNote("note-2");
  setTakoLocation("note-2");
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

## ツールとコマンドの出力の描画

宣言の `renderers` に書くと、Claude のツールの出力と、利用者が `!` で打ったコマンドの出力を、プラグインのサーバーのページで描けます。tako は、会話のその呼び出しの下に、ページを iframe で出します。

```json
{ "renderers": [{ "tool": "Bash", "command": "git", "path": "/render/git" }] }
```

- `tool` はツールの名前です。`!` のコマンドは `Bash` として扱います
- `command` は `tool` が `Bash` のときだけ書け、`git` のようにプログラムの名前だけを書きます。書くと、コマンドの最初の語の名前が同じときだけ描きます。前に置いた `NAME=value` は飛ばし、`/usr/bin/git` は `git` として比べます。`;`、`&`、`|`、改行、`` ` ``、`$(`、`<(`、`>(` を含むコマンドと、名前までに引用符か `\` があるコマンドは、`command` を書いた宣言では描きません
- 当てはまるプラグインが複数あるときは、tako のプラグインの一覧で先のものを使います。サーバーが動いていないとき、ツールが拒まれたときと許可を待っているときは、tako がいつもの表示で出します
- ページでは `listenTakoRender()` で、`tako:render` を受け取ります。ツールの名前、Claude か利用者か（`source`）、入力、コマンド、状態（`running`、`success`、`error`。会話を開き直した `!` のように成否がわからないものは `done`）、出力、標準エラー、終了コードが届きます。出力が増えるたびに、同じ形で送り直します。受け取る条件と `tako:ready` の知らせは `listenTakoInit()` と同じで、両方を使えます
- `reportTakoSize()` を呼ぶと、ページの高さを変わるたびに tako へ知らせ、tako は枠を 48 から 720 px の間でその高さにします。呼ばないときは 160 px です
- ツールの元の出力は、ツールの行を開くと見られます。`!` の元の出力は、tako がたたんで残します
- tako は、追加の前の確認で `renderers` のツールとコマンドを示します。確認したあとに増やすと、確認し直すまでプラグインを読み込みません

```ts
import {
  listenTakoInit,
  listenTakoRender,
  reportTakoSize,
} from "@yuske-nakajima/tako-plugin-kit";

listenTakoInit(() => {});
listenTakoRender(({ output, status }) => {
  document.querySelector("#log")!.textContent = `${status}: ${output}`;
});
reportTakoSize();
```

## 定期実行

宣言の `schedules` に書くと、tako の「定期実行」に予定を足せます。

```json
{
  "schedules": [
    {
      "name": "Morning review",
      "prompt": "Review the open notes and list what needs an answer today.",
      "tools": ["Read"]
    }
  ]
}
```

- `name` は 80 文字までで、宣言の中で重ねられません。tako は更新のあとも名前で同じ予定を見分けるので、名前を変えると別の予定になります
- `tools` には、使える組み込みのツールを書きます。空にすると、どれも使えません。プラグインの MCP のサーバーのツールは、書かなくても使え、Claude Code の許可の確認を通ります
- tako は、止めた状態で、毎日 9 時として、場所を決めずに登録します。場所、時刻、許可のモードは利用者が決めて、有効にします。場所を選ぶまでは動きません。更新しても、これらは残ります。同じ名前のプラグインを別のリポジトリかディレクトリーから入れ直すと残らず、止めた状態に戻ります
- tako は、追加の前の確認で名前、指示、ツールを示します。予定を足すか、指示かツールを変えると、利用者が確認し直します
- 宣言から消した予定は消えます。利用者がプラグインを外すと、すべて消えます。tako がプラグインを読み込めない間は、予定の時刻が来ても飛ばします

## 指し示し

Claude は、tako の `mcp__tako__point` のツールで、プラグインの画面の中のものを利用者に指し示せます。プラグインの名前、対象、見せ方（`pulse`、`trace`、`zoom`）と、添える説明を渡します。Claude が何を渡せばよいかわかるよう、対象の形をプラグインのスキルかツールの説明に書いてください。

```json
{
  "navigate": { "method": "notes.navigate", "styles": ["pulse"] },
  "highlight": { "method": "notes.highlight", "styles": ["pulse", "trace", "zoom"] }
}
```

- tako は、プラグインの画面を前に出します。前に出している画面、なければタブ列で最初のもの、タブがなければ `views` の最初の画面を使います
- tako は画面に、`navigate`、`highlight` の順に `tako:point` を送ります。宣言していないほうは飛ばします。`method` は、受け取る処理の名前です
- tako は、`highlight.styles`（`highlight` がなければ `navigate.styles`）に宣言した見せ方だけを送ります。Claude がほかの見せ方を求めたときと、見せ方を省いたときは `pulse`、`pulse` を宣言していなければ最初の見せ方を送ります
- ページでは `listenTakoPoint()` が、`method` の処理を、種類、対象、見せ方、説明を渡して呼びます。対象が見つかれば `true`、見つからなければ `false` を返します。答えは依頼が届いたオリジンにだけ返し、受け取る条件と `tako:ready` の知らせは `listenTakoInit()` と同じです
- `showTakoHighlight()` は、要素を光る枠で囲み、説明を吹き出しに添え、要素が見えるところまでスクロールし、4 秒で消します。`pulse` は明滅し、`trace` は枠をなぞって描き、`zoom` は大きいところから縮んで現れます。動きを減らす設定では、動かさずに出します
- Claude には、対象を示せたか、見つからなかったか、画面を出せなかったかが返ります。画面を出せないのは、tako の会話の画面でもチャットでもそのセッションを開いていないとき、プラグインのサーバーが動いていないとき、画面が 1 つの依頼に 6 秒以内に答えないときです

```ts
import {
  listenTakoPoint,
  showTakoHighlight,
} from "@yuske-nakajima/tako-plugin-kit";

listenTakoPoint({
  "notes.navigate": ({ target }) => openNote(target),
  "notes.highlight": ({ target, style, message }) => {
    const element = document.getElementById(target);
    if (!element) return false;
    showTakoHighlight(element, { style, message });
    return true;
  },
});
```

## テーマ

`themes`、`typography`、`space`、`radius`、`motion` は、tako の画面が使う値です。
`themeCss()` は、それらを `--tako-` で始まる CSS 変数にします。
角丸の `--tako-radius-button` はボタンに使います。tako の画面では、ボタンのほかの部品の角を丸めません。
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
  transition: opacity var(--tako-duration-short) var(--tako-easing-standard);
}

.card button {
  border-radius: var(--tako-radius-button);
}
```

tako-plugin-kit は Anthropic の公式製品ではなく、Anthropic の提携製品でもありません。

## ライセンス

[MIT](./LICENSE)
