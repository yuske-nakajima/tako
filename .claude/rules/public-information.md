# 公開してよい情報

このリポジトリは公開されている。push したコミットと投稿した本文は、後から消しても残りうる。

## 書いてよいもの

- このリポジトリと、作者の公開リポジトリの内容
- GitHub のユーザー名 `yuske-nakajima` と、`users.noreply.github.com` のメール
- 架空の名前とパス。メールとホスト名には `.example` を使う

## 書かないもの

- 個人情報（氏名、`noreply` でないメールアドレスなど）と、勤務先や取引先の組織名
- ローカルの絶対パス。ホームディレクトリは `~` で書く
- 非公開リポジトリの名前と中身
- 鍵、トークン、認証情報

対象は、コード、テストデータ、コミット、ブランチ名、Issue、PR、コメント、画像のすべて。

## 検査

YOU MUST 作業の前に `pnpm install` を実行し、検査のフックを有効にすること（`git config core.hooksPath` が `.githooks` になる）。
YOU MUST 最初のコミットの前に、`git var GIT_AUTHOR_IDENT` と `git var GIT_COMMITTER_IDENT` のメールが noreply であることを確かめること。
YOU MUST Issue、PR、コメントを投稿する前に、タイトルと本文をファイルに書き、`pnpm run check:public <file>` で調べること。
YOU MUST 画像は自動では調べられないため、投稿の前に目で確かめること。
YOU MUST `--no-verify` などで検査を飛ばさないこと。
YOU MUST 検出した語と、禁止語の一覧の中身を、会話や公開する場所に出さないこと。

禁止語の一覧は `~/.config/tako-dev/private-terms.txt` に 1 行 1 語で書く。リポジトリには置かない。
一覧がないと検査は失敗する。外部の貢献者は `git config --local tako.privateTerms skip` で禁止語の検査だけを省ける。
YOU MUST 作者の環境で作業するエージェントは、この設定を使わないこと。

検査に使う値をテストに書くときは、完成した形をソースに残さず、実行時に組み立てること。
