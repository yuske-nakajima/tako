const AUTH_DOCS = "https://code.claude.com/docs/en/authentication";

/**
 * claude が見つからないときと、サインインしていないときの案内。
 * tako は認証の情報を扱わないので、ターミナルで claude を設定してもらう。
 */
export function SetupNotice({
  reason,
}: {
  reason: "missing-claude" | "unauthenticated";
}) {
  return (
    <section className="setup-notice" role="alert">
      <p>
        {reason === "missing-claude"
          ? "Claude Code (claude) was not found in PATH."
          : "Claude Code is not signed in."}
      </p>
      <p>
        Set it up in a terminal: install Claude Code, run <code>claude</code>,
        and sign in. tako uses that setup and never reads or stores your
        credentials.
      </p>
      <p>
        <a href={AUTH_DOCS} target="_blank" rel="noopener noreferrer">
          Authentication guide
        </a>
      </p>
    </section>
  );
}
