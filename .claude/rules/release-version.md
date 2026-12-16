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
YOU MUST ビルド用のスクリプトを動かす依存は、`pnpm-workspace.yaml` の `allowBuilds` に書くこと。
