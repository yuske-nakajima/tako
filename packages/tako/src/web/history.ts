import type { Entry, RpcResult } from "../shared/rpc-contract.js";

/** 要約と要約の間の、1 区間の会話。earlier は、さらに前の区間を読むための要約の識別子。 */
export type HistorySegment = RpcResult<"session.earlier">;

/** すぐ後ろの要約の識別子ごとの、読んだ区間。 */
export type HistorySegments = ReadonlyMap<string, HistorySegment>;

/** 要約が続けて起きたときに、間の会話を埋めるために読む区間の上限。残りは、遡ったときに読む。 */
const FILL_LIMIT = 5;

/**
 * いまの会話から、読んだ区間を前へたどってつなげる。要約のあとも Claude に残した発言は
 * 前後の区間に入っているので、前の区間の位置だけに出す。
 * @returns earlier は、つながった会話のさらに前を読むための要約の識別子
 */
export function connectedHistory(
  segments: HistorySegments,
  earlier: string | null,
): HistorySegment {
  const connected: Entry[][] = [];
  const visited = new Set<string>();
  let cursor = earlier;
  while (cursor !== null && !visited.has(cursor)) {
    const segment = segments.get(cursor);
    if (!segment) break;
    visited.add(cursor);
    connected.unshift(segment.entries);
    cursor = segment.earlier;
  }
  const seen = new Set<string>();
  const entries = connected.flatMap((segment) => {
    // 1 つの返答が複数の項目に分かれるので、同じ区間の中では比べない
    const added = segment.filter((entry) => !seen.has(keyOf(entry)));
    for (const entry of added) seen.add(keyOf(entry));
    return added;
  });
  return { entries, earlier: cursor };
}

/** 動いている間に組み立てた項目と、記録から読んだ項目を照らす識別子。 */
function keyOf(entry: Entry): string {
  return entry.kind === "assistant" ? (entry.messageId ?? entry.id) : entry.id;
}

/** entries から、others にもある項目を除く。 */
function without(entries: Entry[], others: Entry[]): Entry[] {
  if (others.length === 0) return entries;
  const keys = new Set(others.map(keyOf));
  return entries.filter((entry) => !keys.has(keyOf(entry)));
}

/** 前の会話といまの会話をつなげる。両方にある発言は、前の会話の位置だけに出す。 */
export function joinHistory(earlier: Entry[], entries: Entry[]): Entry[] {
  if (earlier.length === 0) return entries;
  return [...earlier, ...without(entries, earlier)];
}

/** 会話を開いている間に起きた要約の、手前の埋める範囲。 */
export interface HistoryGap {
  /** 範囲のすぐ後ろの要約の識別子。 */
  from: string;
  /** 要約の前に画面に出していた会話。 */
  shown: HistorySegment;
  /** 画面に出していた、shown のすぐ前の要約より上の項目。区間を読むと、さらに前の区間に入る。 */
  lead: Entry[];
  /** shown のすぐ前の要約の時刻。 */
  shownAt: string | null;
}

/** 会話のすぐ前の要約の時刻。 */
function compactedAt({ entries, earlier }: HistorySegment): string | null {
  const entry = entries.find((item) => item.id === earlier);
  return entry?.kind === "compaction" ? entry.at : null;
}

const notAfter = (at: string | null, limit: string | null) =>
  at !== null && limit !== null && Date.parse(at) <= Date.parse(limit);

/**
 * 画面の会話が next に置き換わったのが、新しい要約のためなら、手前の埋める範囲を返す。
 * 前の要約まで巻き戻したときは、画面に出していた会話が消えているので null を返す。
 */
export function gapBetween(
  before: HistorySegment,
  next: HistorySegment,
): HistoryGap | null {
  if (next.earlier === null || next.earlier === before.earlier) return null;
  const shownAt = compactedAt(before);
  if (notAfter(compactedAt(next), shownAt)) return null;
  const divider = before.entries.findIndex(
    (entry) => entry.id === before.earlier,
  );
  return {
    from: next.earlier,
    // `!` のように置き換わったあとも残る項目は、変わり続けるので next のほうを出す
    shown: {
      entries: without(before.entries, next.entries),
      earlier: before.earlier,
    },
    lead: before.entries
      .slice(0, Math.max(divider, 0))
      .filter((entry) => entry.kind !== "shell" || entry.sent),
    shownAt,
  };
}

/**
 * 要約の手前の会話を、画面に出していた会話の始まりまで読む。
 * @returns missing は、読めなかった区間のすぐ後ろの要約の識別子
 */
export async function fillHistory(
  read: (before: string) => Promise<HistorySegment>,
  gap: HistoryGap,
): Promise<{ filled: Map<string, HistorySegment>; missing: string | null }> {
  const filled = new Map<string, HistorySegment>();
  let cursor: string | null = gap.from;
  while (cursor !== null && filled.size < FILL_LIMIT) {
    let segment: HistorySegment;
    try {
      segment = await read(cursor);
    } catch {
      return { filled, missing: cursor };
    }
    if (segment.earlier === gap.shown.earlier) {
      filled.set(cursor, {
        ...segment,
        entries: joinHistory(gap.lead, segment.entries),
      });
      break;
    }
    filled.set(cursor, segment);
    // 巻き戻してから要約されると、画面に出していた会話のすぐ前の要約には行き着かない
    if (notAfter(compactedAt(segment), gap.shownAt)) break;
    cursor = segment.earlier;
  }
  return { filled, missing: null };
}
