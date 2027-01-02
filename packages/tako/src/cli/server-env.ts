const OAUTH_TOKEN = "CLAUDE_CODE_OAUTH_TOKEN";
/** Claude を組み込んだアプリが、認証を自分で更新することを示す変数。 */
const HOST_AUTH = "CLAUDE_CODE_SDK_HAS_HOST_AUTH_REFRESH";

/** 利用者が Claude の接続先、認証、動き方を選ぶ変数。セッションごとには変わらない。 */
const KEPT = [
  /^CLAUDE_CONFIG_DIR$/,
  /^CLAUDE_CODE_USE_/,
  /^CLAUDE_CODE_SKIP_.*_AUTH$/,
  /^CLAUDE_CODE_OAUTH_TOKEN$/,
  /^CLAUDE_CODE_CLIENT_(CERT|KEY|KEY_PASSPHRASE)$/,
  /^CLAUDE_CODE_API_KEY_HELPER_TTL_MS$/,
  /^CLAUDE_CODE_MAX_OUTPUT_TOKENS$/,
  /^MCP_TIMEOUT$/,
  /^MCP_TOOL_TIMEOUT$/,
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
 * アプリが更新する認証も、更新を受け取れず期限が切れるので引き継がない。
 */
export function withoutClaudeSession(
  environment: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  const hosted = Boolean(environment[HOST_AUTH]);
  return Object.fromEntries(
    Object.entries(environment).filter(
      ([name]) =>
        !(hosted && name === OAUTH_TOKEN) &&
        (KEPT.some((pattern) => pattern.test(name)) ||
          !SESSION_SCOPED.some((pattern) => pattern.test(name))),
    ),
  );
}
