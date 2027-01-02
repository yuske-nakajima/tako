/** 起動元の Claude のセッションとプロセスを示す変数。 */
const SESSION_SCOPED = [
  /^CLAUDECODE$/,
  /^AI_AGENT$/,
  /^CLAUDE_(PID|EFFORT|PROJECT_DIR|ENV_FILE)$/,
  /^CLAUDE_(PLUGIN|AGENT_SDK)_/,
  /^CLAUDE_CODE_(ACCOUNT_UUID|ORGANIZATION_UUID|USER_EMAIL)$/,
  /^CLAUDE_CODE_(ENTRYPOINT|EXECPATH|SSE_PORT)$/,
  /^CLAUDE_CODE_(CHILD|HOST|LAUNCHED|MESSAGING|PARENT|REMOTE|SDK|SESSION)_/,
  /^CLAUDE_CODE_REMOTE$/,
  /^TAKO_SESSION/,
  /^TAKO_SCHEDULED$/,
];

/** Claude を組み込んだアプリが、自分の claude を動かしていることを示す変数。 */
const HOSTED = [
  "CLAUDE_CODE_DESKTOP_APP_VERSION",
  "CLAUDE_CODE_SDK_HAS_HOST_AUTH_REFRESH",
];
/** 利用者も選べるが、組み込んだアプリが自分のために付ける変数。 */
const HOST_SET = [/^CLAUDE_CODE_/, /^MCP_/];

/**
 * Claude のセッションから起動するサーバーに渡す環境変数。
 * サーバーはそのセッションより長く動き、自分でも claude を起動するので、起動元のセッションの値を引き継がない。
 * 組み込んだアプリの中では、利用者が選んだ値とアプリが付けた値を見分けられないので、接続先のほかは引き継がない。
 * アプリが付けた認証は、サーバーが更新を受け取れず、期限が切れる。
 */
export function withoutClaudeSession(
  environment: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  const hosted = HOSTED.some((name) => environment[name]);
  const dropped = (name: string) =>
    SESSION_SCOPED.some((pattern) => pattern.test(name)) ||
    (hosted &&
      HOST_SET.some((pattern) => pattern.test(name)) &&
      !/^CLAUDE_CODE_(USE_|SKIP_.*_AUTH$)/.test(name));
  return Object.fromEntries(
    Object.entries(environment).filter(([name]) => !dropped(name)),
  );
}
