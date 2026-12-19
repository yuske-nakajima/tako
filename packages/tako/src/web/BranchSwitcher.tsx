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
  const index = sessionIds.indexOf(current);
  if (index < 0 || sessionIds.length < 2) return null;
  const previous = sessionIds[index - 1];
  const next = sessionIds[index + 1];
  return (
    <nav className="branch-switcher" aria-label="Branches">
      <button
        type="button"
        className="small"
        aria-label="Previous branch"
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
        aria-label="Next branch"
        disabled={!next}
        onClick={() => next && onSwitch(next)}
      >
        ›
      </button>
    </nav>
  );
}
