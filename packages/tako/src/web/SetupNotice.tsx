import { useT } from "./i18n.js";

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
  const t = useT();
  return (
    <section className="setup-notice" role="alert">
      <p>
        {reason === "missing-claude"
          ? t("setup.missingClaude")
          : t("setup.unauthenticated")}
      </p>
      <p>{t("setup.howTo")}</p>
      <p>
        <a href={AUTH_DOCS} target="_blank" rel="noopener noreferrer">
          {t("setup.guide")}
        </a>
      </p>
    </section>
  );
}
