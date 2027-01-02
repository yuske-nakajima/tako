/** セッションの claude とプラグインの MCP に、tako のセッションの識別子を渡す環境変数。 */
const SESSION_ENV = "TAKO_SESSION_ID";
/** そのセッションが定期実行の回なら "1"、利用者の会話なら "0"。 */
const SCHEDULED_ENV = "TAKO_SCHEDULED";
/** Claude Code が、利用者の作業の場所を MCP のサーバーに渡す環境変数。 */
const PROJECT_ENV = "CLAUDE_PROJECT_DIR";

/** プラグインの MCP を呼ぶ側。プラグインには環境変数で渡す。 */
export interface PluginMcpCaller {
  /** tako のセッションからの呼び出しなら、そのセッション。 */
  session: { id: string; scheduled: boolean } | null;
  /** 呼ぶ側の作業の場所。 */
  cwd: string | null;
}

/** セッションを示す環境変数。 */
export function sessionEnvironment(
  sessionId: string,
  scheduled: boolean,
): Record<string, string> {
  return {
    [SESSION_ENV]: sessionId,
    [SCHEDULED_ENV]: scheduled ? "1" : "0",
  };
}

/**
 * プラグインの MCP のサーバーに渡す環境変数。Claude Code と同じく tako の環境を引き継ぐ。
 * tako を起動した側のセッションと場所は、呼び出し元のものではないので渡さない。
 */
export function pluginEnvironment(
  directory: string,
  caller: PluginMcpCaller | null,
): Record<string, string> {
  const environment: Record<string, string> = {};
  const replaced = [SESSION_ENV, SCHEDULED_ENV, PROJECT_ENV];
  for (const [key, value] of Object.entries(process.env))
    if (value !== undefined && !replaced.includes(key))
      environment[key] = value;
  if (caller?.session)
    Object.assign(
      environment,
      sessionEnvironment(caller.session.id, caller.session.scheduled),
    );
  if (caller?.cwd) environment[PROJECT_ENV] = caller.cwd;
  environment.CLAUDE_PLUGIN_ROOT = directory;
  return environment;
}
