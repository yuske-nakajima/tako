# 版と変更の種別

公開の仕組みの仕様は Issue #3、手順は `docs/releasing.md`、版の決め方は `docs/versioning.md` にある。

YOU MUST `packages/*/package.json` の `version` を、それぞれの配布物の版の正本として扱うこと。
YOU MUST 通常の PR では `version` を変えないこと。
YOU MUST 版の値を、ソース、テスト、検証のスクリプトに書き写さないこと。
YOU MUST PR のタイトルに Conventional Commits を使い、公開契約の非互換変更には `!` を付けること。
YOU MUST GitHub のマージの設定を、squash だけ、コミットのタイトルは PR のタイトル、本文は空のまま保つこと。
YOU MUST 公開済みの版とタグを付け直さないこと。
YOU MUST パッケージを足すときは、`scripts/release/packages.mjs`、`release-please-config.json`、`.release-please-manifest.json`、`release.yml` を同じ PR で更新すること。
YOU MUST 依存の版は `pnpm-workspace.yaml` の `catalog` に `^` を付けずに書き、`package.json` からは `catalog:` で参照すること。依存チェックは `catalog` だけを調べる。
YOU MUST `catalog` を変えたら `pnpm run sync:catalog` を実行し、`packages/*/catalog-versions.json` を同じコミットに入れること。
YOU MUST `packages/tako-plugin-kit/src` か `design/symbol/symbol.svg` を変えたら `pnpm run sync:bundled` を実行し、`packages/tako/bundled-sources.json` を同じコミットに入れること。
YOU MUST ビルド用のスクリプトを動かす依存は、`pnpm-workspace.yaml` の `allowBuilds` に書くこと。
YOU MUST `pnpm-workspace.yaml` の `minimumReleaseAge` と `minimumReleaseAgeStrict` を下げたり外したりしないこと。公開から 7 日経っていない版は、推移的な依存を含めてロックファイルに入れない。
YOU MUST `minimumReleaseAgeExclude` は、作者と合意してから足すこと。対話式の install で追記を聞かれても承認しないこと。
YOU MUST `pnpm audit --fix` には `--no-add-release-age-exclusions` を付けること。付けないと `minimumReleaseAgeExclude` に自動で追記される。
YOU MUST `scripts/verify-package.mjs` の npm の呼び出しに、`npmReleaseAgeArgs` の引数を渡し続けること。npm は pnpm の設定を読まない。
YOU MUST `minimumReleaseAgeExclude` は、1 行に 1 項目の `- ` の形で書くこと。ほかの形は `npmReleaseAgeArgs` が読めずに失敗する。
