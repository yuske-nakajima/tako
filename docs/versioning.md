# 版の決め方

2 つのパッケージは、別々の版を持ちます。
版と変更履歴は [release-please](https://github.com/googleapis/release-please) が、main のコミットから作ります。公開の手順は [releasing.md](./releasing.md) にあります。

| パッケージ | 版の正本 | タグ |
| --- | --- | --- |
| `@yuske-nakajima/tako` | `packages/tako/package.json` | `tako-v1.2.3` |
| `@yuske-nakajima/tako-plugin-kit` | `packages/tako-plugin-kit/package.json` | `tako-plugin-kit-v1.2.3` |

`version`、`CHANGELOG.md`、`.release-please-manifest.json` は、リリース PR だけが変えます。

## 変更の種別と版

PR のタイトルが squash のコミットになり、次の版を決めます。

| タイトル | 1.0.0 以降 | 0.x |
| --- | --- | --- |
| `feat!:` など `!` 付き | major | minor |
| `feat:` | minor | minor |
| `fix:`、`perf:`、`refactor:`、`docs:`、`deps:` | patch | patch |
| `ci:`、`test:`、`chore:`、`build:`、`style:`、`revert:` | 上がらない | 上がらない |

版が上がる種別のコミットが 1 つでもあると、リリース PR が作られます。
版が上がらない種別は、変更履歴にも載りません。

`1.0.0` にするときは、コミットの本文に `Release-As: 1.0.0` が要ります。
マージの設定で squash の本文は空になるため、マージの画面で本文に書きます。

## どちらの版が上がるか

release-please は、変わったファイルの場所で、コミットをパッケージに割り当てます。

- `packages/tako/` の変更は tako、`packages/tako-plugin-kit/` の変更は kit に数えます
- 両方を変えた 1 つのコミットは、両方に同じ種別で数えます。種別が違うときは PR を分けます
- パッケージの外だけを変えたコミットは、どちらにも数えません

依存の版は `pnpm-workspace.yaml` の `catalog` にあり、パッケージの外です。
`catalog` を変えたら `pnpm run sync:catalog` を実行し、`packages/*/catalog-versions.json` を一緒にコミットします。
このファイルの変更で、依存の更新がパッケージのコミットとして数えられます。
依存の更新を公開するときは、タイトルを `fix(deps):` にします。`chore(deps):` では版が上がらず、次の公開に一緒に入ります。記録が古いと `pnpm run test` が失敗します。

tako の画面は、kit のソース（`packages/tako-plugin-kit/src`）と `design/symbol/symbol.svg` を同梱します。
これらを変えたら `pnpm run sync:bundled` を実行し、`packages/tako/bundled-sources.json` を一緒にコミットします。
このファイルの変更で、同梱元の変更が tako のコミットとしても数えられます。記録が古いと `pnpm run test` が失敗します。

`pnpm-workspace.yaml` の `minimumReleaseAge` により、pnpm は公開から 7 日経った版だけを解決に使います。推移的な依存も対象です。
ロックファイルに 7 日経っていない版があると、`pnpm install` は `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION` で失敗します。手元でも CI でも同じです。
共有の依存チェックも、公開から 7 日経っていない版を提案しません。
`pnpm run verify:package` は tarball を npm で入れるため、`pnpm-workspace.yaml` の設定を npm の `--min-release-age` と `--min-release-age-exclude` に直して渡します。
npm の例外は名前だけで決まるため、`<名前>@<版>` の項目も、npm ではその名前のすべての版が例外になります。

脆弱性の修正版が出て 7 日を待てないときは、作者と合意してから、その版だけを `minimumReleaseAgeExclude` に `<名前>@<版>` の形で足します。
公開から 7 日経ったら、その項目を消します。`pnpm audit --fix` には `--no-add-release-age-exclusions` を付け、自動で足されないようにします。

## 非互換の変更

次の変更には `!` を付けます。

- tako: CLI のオプションと出力、利用者のデータの形式、動作に要る Node.js の版
- kit: プラグインの宣言の型と `PLUGIN_CONTRACT_VERSION`
