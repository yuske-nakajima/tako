/** 利用者が Claude の接続先と設定の場所を選ぶ変数。セッションごとには変わらない。 */
const KEPT = [
  /^CLAUDE_CONFIG_DIR$/,
  /^CLAUDE_CODE_USE_/,
  /^CLAUDE_CODE_SKIP_.*_AUTH$/,
];
const SESSION_SCOPED = [
  /^CLAUDE/,
  /^MCP_/,
  /^AI_AGENT$/,
  /^TAKO_SESSION/,
  /^TAKO_SCHEDULED$/,
];

/**
 * Claude のセッションから起動するサーバーに渡す環境変数。
 * サーバーはそのセッションより長く動き、自分でも claude を起動するので、起動元のセッションの値を引き継がない。
 */
export function withoutClaudeSession(
  environment: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(environment).filter(
      ([name]) =>
        KEPT.some((pattern) => pattern.test(name)) ||
        !SESSION_SCOPED.some((pattern) => pattern.test(name)),
    ),
  );
}
