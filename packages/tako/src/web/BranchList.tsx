import type { SessionSummary } from "../shared/rpc-contract.js";
import { useT } from "./i18n.js";

interface BranchNode {
  session: SessionSummary;
  depth: number;
}

/**
 * current と同じ会話から分かれた、開いているセッションを、根から深さ順に並べる。
 * 根が閉じていれば、開いているいちばん上のセッションを根にする。
 */
export function branchTree(
  sessions: SessionSummary[],
  current: string,
): BranchNode[] {
  const byId = new Map(sessions.map((session) => [session.id, session]));
  let root = byId.get(current);
  const seen = new Set<string>();
  while (root?.forkOf && byId.has(root.forkOf.sessionId)) {
    if (seen.has(root.id)) break;
    seen.add(root.id);
    root = byId.get(root.forkOf.sessionId);
  }
  if (!root) return [];
  const nodes: BranchNode[] = [];
  const visit = (session: SessionSummary, depth: number) => {
    if (nodes.some((node) => node.session.id === session.id)) return;
    nodes.push({ session, depth });
    for (const child of sessions)
      if (child.forkOf?.sessionId === session.id) visit(child, depth + 1);
  };
  visit(root, 0);
  return nodes;
}

/** 同じ会話の、根と枝の一覧。押すとその枝に移る。 */
export function BranchList({
  sessions,
  current,
  onSwitch,
}: {
  sessions: SessionSummary[];
  current: string;
  onSwitch: (sessionId: string) => void;
}) {
  const t = useT();
  const nodes = branchTree(sessions, current);
  if (nodes.length < 2) return null;
  return (
    <nav className="branch-list" aria-label={t("branch.list")}>
      <ul>
        {nodes.map(({ session, depth }) => (
          <li key={session.id} style={{ paddingInlineStart: `${depth}rem` }}>
            <button
              type="button"
              className="small"
              aria-current={session.id === current ? "page" : undefined}
              onClick={() => onSwitch(session.id)}
            >
              {depth === 0
                ? t("branch.root")
                : session.title || t("session.untitled")}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}
