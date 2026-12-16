# 操作の共通化と通信契約

YOU MUST 変更前に `docs/architecture.md` を読み、責務と通信経路を確認すること。
YOU MUST 操作の処理、入力の検証、識別子の照合を Commands（`packages/tako/src/server/commands.ts`）に集約すること。
YOU MUST 操作の名前、引数、結果、エラーの番号を共有契約（`packages/tako/src/shared/rpc-contract.ts`）だけで定義し、入口ごとに重複させないこと。
YOU MUST Web UI、CLI、MCP の内部の呼び出しに、共有の RPC クライアントを使うこと。
YOU MUST HTTP の受付には、JSON-RPC のメッセージの処理と Commands への委譲だけを置くこと。REST の操作ルートを追加しないこと。
YOU MUST すべての HTTP 要求と WebSocket の接続に、Host と Origin の検証を通すこと。検証の前に応答する入口を作らないこと。
YOU MUST 操作を追加するときは、共有契約、Commands、呼び出し元、回帰テストを同じ PR で更新すること。
YOU MUST Issue #1 の決定事項を変えるときは、実装前に作者と合意し、Issue を先に更新すること。
