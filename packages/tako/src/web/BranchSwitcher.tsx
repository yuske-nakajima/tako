import { useT } from "./i18n.js";

/** 同じ返答から分かれたセッションを「‹ 1 / 2 ›」で切り替える。 */
export function BranchSwitcher({
  sessionIds,
  current,
  onSwitch,
}: {
  sessionIds: string[];
  current: string;
  onSwitch: (sessionId: string) => void;
}) {
  const t = useT();
  const index = sessionIds.indexOf(current);
  if (index < 0 || sessionIds.length < 2) return null;
  const previous = sessionIds[index - 1];
  const next = sessionIds[index + 1];
  return (
    <nav className="branch-switcher" aria-label={t("branch.switcher")}>
      <button
        type="button"
        className="small"
        aria-label={t("branch.previous")}
        disabled={!previous}
        onClick={() => previous && onSwitch(previous)}
      >
        ‹
      </button>
      <span>
        {index + 1} / {sessionIds.length}
      </span>
      <button
        type="button"
        className="small"
        aria-label={t("branch.next")}
        disabled={!next}
        onClick={() => next && onSwitch(next)}
      >
        ›
      </button>
    </nav>
  );
}
