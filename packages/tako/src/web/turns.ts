import type { Entry } from "../shared/rpc-contract.js";

export type ToolEntry = Extract<Entry, { kind: "tool" }>;

/** 会話に並べる 1 行。work は、終わったターンの途中の手順をまとめたもの。 */
export type Row =
  | { kind: "entry"; entry: Entry }
  | { kind: "work"; id: string; entries: Entry[] };

/** ターンの始まりになる項目。要約のあとは、利用者の発言がなくても新しいまとまりにする。 */
function opensTurn(entry: Entry | undefined): boolean {
  return entry?.kind === "user" || entry?.kind === "compaction";
}

/**
 * 終わったターンの、利用者の発言と最後の返答の間にあるツールと途中の返答を 1 行にまとめる。
 * 動いているターンは、手順を積んだまま見せる。
 * @param live 最後のターンがまだ終わっていない
 * @param pinned まとめずに残す項目。前後の手順は、それを挟んで別々にまとめる
 */
export function groupTurns(
  entries: Entry[],
  live: boolean,
  pinned: (entry: Entry) => boolean = () => false,
): Row[] {
  const rows: Row[] = [];
  const turns: Entry[][] = [];
  for (const entry of entries) {
    if (opensTurn(entry) || turns.length === 0) turns.push([]);
    turns.at(-1)?.push(entry);
  }
  turns.forEach((turn, index) => {
    const finished = index < turns.length - 1 || !live;
    const start = opensTurn(turn[0]) ? 1 : 0;
    // 手順の途中で要約が起きたターンは、最後の返答がないので、手順をすべてまとめる
    const cut =
      turns[index + 1]?.[0]?.kind === "compaction" &&
      turn.at(-1)?.kind === "tool";
    // 最後の返答のあとに続くのは、中断などの知らせだけ
    const report = cut
      ? turn.length
      : turn.findLastIndex((entry) => entry.kind === "assistant");
    const middle = turn.slice(start, Math.max(report, start));
    const collapsible =
      finished &&
      report > start &&
      turn.slice(report + 1).every((entry) => entry.kind === "notice") &&
      middle.some((entry) => entry.kind === "tool") &&
      middle.every(
        (entry) => entry.kind === "tool" || entry.kind === "assistant",
      );
    if (!collapsible) {
      for (const entry of turn) rows.push({ kind: "entry", entry });
      return;
    }
    for (const entry of turn.slice(0, start))
      rows.push({ kind: "entry", entry });
    let segment: Entry[] = [];
    const flush = () => {
      if (segment.some((entry) => entry.kind === "tool"))
        rows.push({
          kind: "work",
          id: `work:${segment[0]?.id}`,
          entries: segment,
        });
      else for (const entry of segment) rows.push({ kind: "entry", entry });
      segment = [];
    };
    for (const entry of middle) {
      if (pinned(entry)) {
        flush();
        rows.push({ kind: "entry", entry });
      } else segment.push(entry);
    }
    flush();
    for (const entry of turn.slice(report)) rows.push({ kind: "entry", entry });
  });
  return rows;
}

/** ツールの名前ごとの回数。多い順。 */
export function toolCounts(entries: Entry[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const entry of entries)
    if (entry.kind === "tool") {
      const name = toolLabel(entry.name);
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  return [...counts].sort((a, b) => b[1] - a[1]);
}

/** mcp__server__tool を server · tool にする。 */
export function toolLabel(name: string): string {
  const parts = name.split("__");
  if (parts[0] !== "mcp" || parts.length < 3) return name;
  return `${parts[1]} · ${parts.slice(2).join("__")}`;
}
