# リポジトリ内での tako の起動

`packages/tako` の中では、`npx @yuske-nakajima/tako` がレジストリではなく手元のパッケージを指し、`tako: command not found` で失敗する。リポジトリの外では起きない。

YOU MUST この失敗を、認証や公開状態の問題と判断しないこと。
YOU MUST 開発中の CLI は、`pnpm run build` の後に `node packages/tako/bin/tako.js` で起動すること。
YOU MUST 利用者が使っているサーバーに触れないよう、開発中の起動では環境変数 `TAKO_RUNTIME_FILE` に別の場所を指定し、`--port 0` を付けること。止めるときも同じ `TAKO_RUNTIME_FILE` を指定すること。
YOU MUST 公開版を試すときは、リポジトリの外で実行すること。
