# 公開の手順

リリース PR のマージを、公開の承認として扱います。通常の PR をマージしても公開されません。
仕様は [Issue #3](https://github.com/yuske-nakajima/tako/issues/3)、版の決め方は [versioning.md](./versioning.md) にあります。

```text
通常の PR を main へ squash マージ
  → リリース PR の作成・更新
  → リリース PR の CI を承認し、成功を待つ
  → リリース PR をマージ
  → GitHub Release の下書きとタグを、パッケージごとに作成
  → タグのコミットで検証し、tarball を作る
  → kit、tako の順に、npm へ公開して GitHub Release を公開
```

## 通常の公開

1. リリース PR の版と `CHANGELOG.md` を確かめます。1 つのリリース PR に、版が上がるパッケージがすべて入ります
2. 文章を直すときは、リリース PR のブランチの `CHANGELOG.md` を直します。GitHub Release の本文はこのファイルから作ります。main に別の変更が入るとリリース PR は作り直されるため、マージの直前に直します
3. リリース PR のマージ欄で「Approve workflows to run」を押し、CI の成功を待ちます。リリース PR は `GITHUB_TOKEN` で作られるため、その CI は承認されるまで動きません
4. CI の成功を確かめて、リリース PR をマージします
5. Actions の Release の成功、npm の版、GitHub Release の公開を確かめます

CI の承認は、run ごとに要ります。release-please がリリース PR に新しいコミットを積んだときは、マージの前に最新のコミットの CI を承認し直します。
承認した CI が失敗したときは、run を再実行するか、原因を直す通常の PR を main にマージします。後者では release-please がリリース PR を更新するので、新しいコミットの CI を承認します。

npm への公開では、次のことを確かめてから進みます。

- タグ、Release、`package.json`、`CHANGELOG.md` が同じ版とコミットを指し、コミットが main に含まれること
- tarball に、余分なファイル、source map、ローカルの絶対パス、メールアドレス、秘密情報がなく、`workspace:` と `catalog:` が実際の版になっていること
- tarball が依存するこのリポジトリのパッケージを、npm から取得できること

公開したあとは、npm から取得できるまで、パッケージごとに 15 分まで待ちます。取得できなければ失敗にし、GitHub Release は下書きのまま残します。

## 失敗したとき

失敗したパッケージの GitHub Release は、下書きのまま残ります。
原因を直してから、残っているタグを指定して再開します。

```bash
gh workflow run release.yml --ref main -f tags="tako-plugin-kit-v1.2.3 tako-v1.2.3"
```

- 片方だけ残っているときは、そのタグだけを指定します。両方を指定しても、公開済みの版は省きます
- 2 つのタグのコミットが違うときは、1 つずつ実行します
- リリース PR をマージした run が一時的な原因で失敗したときは、その run のやり直しでも再開できます。マージしたコミットを指す下書きを探して、公開します
- 公開用のスクリプトと workflow を直したときは、main にマージしてから上のコマンドを使います。失敗した run のやり直しは、直す前のものを使います
- 配布物のコードに原因があるときは、次の版で直します。公開済みの版とタグは付け直しません
- npm の版と tarball の内容が違うときは止まります。同じ版に別の内容は公開できません

## 最初の公開

npm の Trusted Publisher は、公開済みのパッケージにだけ登録できます。最初の版は、手元から公開します。

1. main の最新のコミットで、検証した tarball を作ります。禁止語の一覧がないと失敗します

   ```bash
   TAKO_RELEASE_DIRECTORY=/tmp/tako-release pnpm run verify:package
   ```

2. リポジトリの外で、kit、tako の順に公開します

   ```bash
   cd /tmp/tako-release
   npm login
   npm publish ./yuske-nakajima-tako-plugin-kit-0.1.0.tgz --access public
   npm publish ./yuske-nakajima-tako-0.1.0.tgz --access public
   ```

3. tarball を作ったコミットに、`tako-plugin-kit-v0.1.0` と `tako-v0.1.0` のタグを付けて push します。次の版の変更履歴の起点になります

## GitHub と npm の設定

GitHub の Settings → Actions → General で「Allow GitHub Actions to create and approve pull requests」を有効にします。
release-please が `GITHUB_TOKEN` でリリース PR を作るのに使います。CI の承認には使いません。

npm では、2 つのパッケージの Settings → Trusted Publisher に、それぞれ次を登録します。

| 項目 | 値 |
| --- | --- |
| Publisher | GitHub Actions |
| Organization or user | `yuske-nakajima` |
| Repository | `tako` |
| Workflow filename | `release.yml` |
| Environment | 空欄 |
| Allowed actions | `npm publish` |

登録は、そのパッケージを含むリリース PR をマージする直前に行います。登録から 2 日以内に公開が成功しないと、登録は失効します。失効したら、削除して登録し直します。
公開は OIDC で認証します。npm の長期トークンと、GitHub の個人用アクセストークンは使いません。
