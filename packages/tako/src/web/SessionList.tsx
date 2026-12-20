import { type ReactNode, useEffect, useRef, useState } from "react";
import type { PastSession, SessionSummary } from "../shared/rpc-contract.js";
import { type Activity, activityOf } from "./activity.js";
import { type MessageKey, useT } from "./i18n.js";
import { RenameField } from "./RenameField.js";
import type { ClosedSession } from "./recent.js";
import { isPlainClick } from "./router.js";

const ACTIVITY_LABEL = {
  working: "session.running",
  waiting: "session.waiting",
  done: "session.done",
  idle: "session.idle",
  stopped: "session.stopped",
} as const satisfies Record<Activity, MessageKey>;

/** まとまりの丸に出す、急ぐ順。 */
const URGENCY: Activity[] = ["waiting", "working", "done", "idle", "stopped"];

/** tako で開いていないセッション。最近閉じた会話と、ターミナルなどで始めたもの。 */
export interface IdleSession {
  id: string;
  title: string;
  cwd: string | null;
}

/** 同じ cwd のセッションのまとまり。 */
export interface SessionGroup {
  /** cwd。cwd のわからない過去のセッションは空文字にまとめる。 */
  key: string;
  cwd: string | null;
  branch: string | null;
  open: SessionSummary[];
  idle: IdleSession[];
  /** 開いているセッションのうち、いちばん急ぐ様子。開いているものがなければ null。 */
  activity: Activity | null;
}

function baseName(cwd: string): string {
  return cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? cwd;
}

/**
 * セッションを cwd ごとにまとめる。開いているセッションのあるまとまりを、一覧の順のまま先に並べ、
 * ほかは最近閉じた会話、過去のセッションの新しい順に並べる。
 * filter は ID、題名、パス、ブランチに含まれる文字で絞り、当てはまるもののないまとまりは出さない。
 */
export function groupSessions({
  open,
  past,
  recent = [],
  branches = {},
  unread = new Set(),
  filter = "",
}: {
  open: SessionSummary[];
  past: PastSession[];
  recent?: ClosedSession[];
  branches?: Record<string, string | null>;
  unread?: Set<string>;
  filter?: string;
}): SessionGroup[] {
  const needle = filter.trim().toLowerCase();
  const matches = (session: {
    id: string;
    title: string;
    cwd: string | null;
  }) => {
    if (!needle) return true;
    const branch = session.cwd ? (branches[session.cwd] ?? "") : "";
    return [session.id, session.title, session.cwd ?? "", branch].some((text) =>
      text.toLowerCase().includes(needle),
    );
  };
  const groups = new Map<string, SessionGroup & { rank: number }>();
  const groupOf = (cwd: string | null, rank: number) => {
    const key = cwd ?? "";
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        cwd,
        branch: cwd ? (branches[cwd] ?? null) : null,
        open: [],
        idle: [],
        activity: null,
        rank,
      };
      groups.set(key, group);
    }
    group.rank = Math.max(group.rank, rank);
    return group;
  };
  const seen = new Set<string>();
  // 開いているまとまりは一覧の順で先に、ほかは新しい順に並べる
  open.forEach((session, index) => {
    seen.add(session.id);
    if (!matches(session)) return;
    const group = groupOf(session.cwd, Number.MAX_SAFE_INTEGER - index);
    group.open.push(session);
    const activity = activityOf(session, unread.has(session.id));
    if (
      group.activity === null ||
      URGENCY.indexOf(activity) < URGENCY.indexOf(group.activity)
    )
      group.activity = activity;
  });
  // 最近閉じた会話は時刻を持たないので、過去のセッションより新しいものとして並べる
  const idle = [
    ...recent.map((session, index) => ({
      session,
      rank: Number.MAX_SAFE_INTEGER / 2 - index,
    })),
    ...past.map((session) => ({ session, rank: session.lastModified })),
  ];
  for (const { session, rank } of idle) {
    if (seen.has(session.id)) continue;
    seen.add(session.id);
    if (!matches(session)) continue;
    groupOf(session.cwd, rank).idle.push({
      id: session.id,
      title: session.title,
      cwd: session.cwd,
    });
  }
  return [...groups.values()]
    .sort((a, b) => b.rank - a.rank)
    .map(({ rank: _rank, ...group }) => group);
}

/** 開いているセッションと開いていないセッションを、cwd ごとのたためるまとまりで並べる。 */
export function SessionList({
  open,
  past,
  recent = [],
  branches = {},
  starred = [],
  unread = new Set(),
  selected,
  onSelect,
  onResume,
  onRename,
  onStar,
  onNew,
  filter: controlledFilter,
  filterResync,
  onFilterChange,
  hrefFor,
}: {
  open: SessionSummary[];
  past: PastSession[];
  /** ブラウザーに覚えた、最近閉じた会話。新しい順。 */
  recent?: ClosedSession[];
  /** cwd ごとの git のブランチ。 */
  branches?: Record<string, string | null>;
  /** ★ を付けたセッションの id。付けた順。 */
  starred?: string[];
  /** 開いていない間に動き終えたセッション。 */
  unread?: Set<string>;
  selected: string | null;
  onSelect: (sessionId: string) => void;
  /** 開いていないセッションを、tako で続ける。 */
  onResume: (sessionId: string) => void;
  onRename?: (sessionId: string, title: string) => Promise<void> | void;
  onStar?: (sessionId: string, starred: boolean) => Promise<void> | void;
  /** そのディレクトリーで新しいセッションを始める。 */
  onNew?: (cwd: string) => void;
  /** 検索の欄の文字。渡すと、開いたときと、この値が外から変わったときに欄へ入れる。 */
  filter?: string;
  /** 変わるたびに、検索の欄を filter にそろえる。戻る・進むで、書く前の文字を捨てたときに使う。 */
  filterResync?: number;
  /** 検索の欄の文字が変わるたびに呼ぶ。 */
  onFilterChange?: (filter: string) => void;
  /** セッションの画面の URL。渡すと行をリンクにし、新しいタブでも開ける。 */
  hrefFor?: (sessionId: string) => string;
}) {
  const t = useT();
  // 欄の文字はここで持ち、持ち主へは知らせるだけにする。持ち主が URL に書くのを待たずに打てる
  const [filter, setOwnFilter] = useState(controlledFilter ?? "");
  const sent = useRef(controlledFilter ?? "");
  const setFilter = (next: string) => {
    setOwnFilter(next);
    sent.current = next;
    onFilterChange?.(next);
  };
  // 戻る・進むなど、ここで打った文字でない値が届いたら、欄をそれに合わせる
  const resynced = useRef(filterResync);
  useEffect(() => {
    if (controlledFilter === undefined) return;
    const forced = resynced.current !== filterResync;
    resynced.current = filterResync;
    if (!forced && controlledFilter === sent.current) return;
    sent.current = controlledFilter;
    setOwnFilter(controlledFilter);
  }, [controlledFilter, filterResync]);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [starError, setStarError] = useState<string | null>(null);
  // 押して開け閉めしたまとまり。ほかは、開いている会話のまとまりだけを開く
  const [toggled, setToggled] = useState<Map<string, boolean>>(new Map());
  const search = useRef<HTMLInputElement>(null);
  const selectedKey =
    open.find((session) => session.id === selected)?.cwd ?? null;
  const searching = filter.trim() !== "";
  const starredSet = new Set(starred);
  const groups = groupSessions({
    open,
    past,
    recent,
    branches,
    unread,
    filter,
  });
  const rows = new Map<string, RowSession>();
  for (const group of groups) {
    for (const session of group.open)
      rows.set(session.id, { kind: "open", session });
    for (const session of group.idle)
      rows.set(session.id, { kind: "idle", session });
  }
  // 絞り込みに当たらない ★ は出さない。どの一覧にもない ★ は、外せるよう見つからないものとして出す
  const known = new Set([
    ...open.map((session) => session.id),
    ...past.map((session) => session.id),
    ...recent.map((session) => session.id),
  ]);
  const starredRows = starred.flatMap((id) => {
    const row = rows.get(id);
    return row ? [row] : [];
  });
  const lostStars = searching ? [] : starred.filter((id) => !known.has(id));

  // 別の会話を開いたら、そのまとまりは閉じていても開く
  useEffect(() => {
    if (selectedKey === null) return;
    setToggled((current) => {
      if (!current.has(selectedKey)) return current;
      const next = new Map(current);
      next.delete(selectedKey);
      return next;
    });
  }, [selectedKey]);

  useEffect(() => {
    // macOS の Ctrl+K は入力欄で行末まで消す操作なので、Mac では ⌘K だけを受ける
    const mac = isMac();
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.key.toLowerCase() !== "k") return;
      if (
        mac ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey
      )
        return;
      if (event.altKey || event.shiftKey) return;
      event.preventDefault();
      search.current?.focus();
      search.current?.select();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // 会話を開いていないときは、開いているセッションのあるまとまりを開く
  const isExpanded = (group: SessionGroup) =>
    searching ||
    (toggled.get(group.key) ??
      (selectedKey === null
        ? group.open.length > 0
        : group.key === selectedKey));

  const unstarLost = async (id: string) => {
    setStarError(null);
    try {
      await onStar?.(id, false);
    } catch (reason) {
      setStarError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const row = (item: RowSession, place: "starred" | "group") => (
    <SessionRow
      key={`${place}:${item.session.id}`}
      item={item}
      compact={place === "starred"}
      unread={unread.has(item.session.id)}
      current={item.session.id === selected}
      starred={starredSet.has(item.session.id)}
      renaming={place === "group" && renaming === item.session.id}
      href={hrefFor?.(item.session.id)}
      onOpen={() =>
        item.kind === "open"
          ? onSelect(item.session.id)
          : onResume(item.session.id)
      }
      onRename={
        onRename &&
        item.kind === "open" &&
        place === "group" &&
        ((next) => onRename(item.session.id, next))
      }
      onRenaming={(value) => setRenaming(value ? item.session.id : null)}
      onStar={
        onStar &&
        (async (value) => {
          setStarError(null);
          try {
            await onStar(item.session.id, value);
          } catch (reason) {
            setStarError(
              reason instanceof Error ? reason.message : String(reason),
            );
          }
        })
      }
    />
  );

  return (
    <div className="session-list">
      <h2>{t("sessions.title")}</h2>
      <div className="session-search">
        <input
          ref={search}
          type="search"
          aria-label={t("sessions.search")}
          value={filter}
          placeholder={t("sessions.searchHint")}
          onChange={(event) => setFilter(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") setFilter("");
          }}
        />
        <span className="shortcut" aria-hidden="true">
          {shortcutLabel()}
        </span>
      </div>
      {starError && (
        <p className="error" role="alert">
          {starError}
        </p>
      )}
      {starredRows.length + lostStars.length > 0 && (
        <section className="starred" aria-labelledby="sessions-starred">
          <h3 id="sessions-starred">★ {t("sessions.starred")}</h3>
          <ul>
            {starredRows.map((item) => row(item, "starred"))}
            {lostStars.map((id) => (
              <li key={`lost:${id}`} className="session-entry starred-entry">
                <span className="starred-item session-idle">
                  <span className="status-dot" aria-hidden="true" />
                  <span className="starred-title">{id}</span>
                  <span className="starred-cwd">
                    {t("sessions.starMissing")}
                  </span>
                </span>
                {onStar && (
                  <span className="session-actions">
                    <StarButton
                      title={id}
                      starred={true}
                      onStar={() => unstarLost(id)}
                    />
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {groups.length === 0 ? (
        <p className="muted">
          {searching ? t("sessions.noMatch") : t("sessions.none")}
        </p>
      ) : (
        <ul className="session-groups">
          {groups.map((group) => {
            const name = group.cwd
              ? baseName(group.cwd)
              : t("sessions.unknownCwd");
            const expanded = isExpanded(group);
            const count = group.open.length + group.idle.length;
            const countLabel =
              count === 1
                ? t("sessions.groupCountOne")
                : t("sessions.groupCount", { count });
            const listId = `session-group-${encodeURIComponent(group.key)}`;
            return (
              <li key={group.key} className="session-group">
                <div className="group-head">
                  <button
                    type="button"
                    className="group-header"
                    aria-expanded={expanded}
                    aria-controls={listId}
                    aria-label={[name, group.branch, countLabel]
                      .filter(Boolean)
                      .join(", ")}
                    data-activity={group.activity ?? undefined}
                    data-current={group.key === selectedKey || undefined}
                    title={group.cwd ?? undefined}
                    onClick={() => {
                      // 探している間はすべて開いて見せるので、開け閉めを覚えない
                      if (searching) return;
                      setToggled((current) =>
                        new Map(current).set(group.key, !expanded),
                      );
                    }}
                  >
                    <span className="group-line">
                      <span className="status-dot" aria-hidden="true" />
                      <span className="group-name">{name}</span>
                      <span className="group-count">{countLabel}</span>
                    </span>
                    {group.branch && (
                      <span className="group-branch">{group.branch}</span>
                    )}
                  </button>
                  {onNew && group.cwd && (
                    <button
                      type="button"
                      className="small group-new"
                      aria-label={t("newSession.inDirectory", { name })}
                      title={t("newSession.inDirectory", { name })}
                      onClick={() => group.cwd && onNew(group.cwd)}
                    >
                      ＋
                    </button>
                  )}
                </div>
                {expanded && (
                  <ul id={listId} aria-label={name}>
                    {group.open.map((session) =>
                      row({ kind: "open", session }, "group"),
                    )}
                    {group.idle.map((session) =>
                      row({ kind: "idle", session }, "group"),
                    )}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function isMac(): boolean {
  const platform =
    typeof navigator === "undefined" ? "" : navigator.platform || "";
  return /Mac|iPhone|iPad/.test(platform);
}

function shortcutLabel(): string {
  return isMac() ? "⌘K" : "Ctrl+K";
}

type RowSession =
  | { kind: "open"; session: SessionSummary }
  | { kind: "idle"; session: IdleSession };

function SessionRow({
  item,
  compact,
  unread,
  current,
  starred,
  renaming,
  href,
  onOpen,
  onRename,
  onRenaming,
  onStar,
}: {
  item: RowSession;
  href?: string;
  /**
   * ★ の欄の近道。1 行にまとめ、どのディレクトリーかを添える。
   * 選んでいる枠はまとまりの中の行にだけ付け、ここでは名前の色で示す。
   */
  compact: boolean;
  unread: boolean;
  current: boolean;
  starred: boolean;
  renaming: boolean;
  onOpen: () => void;
  onRename?: false | ((title: string) => Promise<void> | void);
  onRenaming: (renaming: boolean) => void;
  onStar?: (starred: boolean) => Promise<void> | void;
}) {
  const t = useT();
  const { session } = item;
  const title = session.title || t("session.untitled");
  if (renaming && onRename)
    return (
      <li className="session-entry">
        <RenameField
          title={session.title}
          onRename={onRename}
          onDone={() => onRenaming(false)}
        />
      </li>
    );
  const activity =
    item.kind === "open" ? activityOf(item.session, unread) : null;
  const meta = [
    activity ? t(ACTIVITY_LABEL[activity]) : t("sessions.notOpen"),
    item.kind === "open" && item.session.forkOf ? t("session.branch") : null,
  ]
    .filter(Boolean)
    .join(" · ");
  if (compact)
    return (
      <li className="session-entry starred-entry">
        <RowLink
          className={`starred-item${activity ? "" : " session-idle"}`}
          href={href}
          disabled={!session.cwd}
          activity={activity}
          dataCurrent={current}
          title={session.cwd ?? undefined}
          onOpen={onOpen}
        >
          <span className="status-dot" aria-hidden="true" />
          <span className="starred-title">{title}</span>
          {session.cwd && (
            <span className="starred-cwd">{baseName(session.cwd)}</span>
          )}
          <span className="visually-hidden">{meta}</span>
        </RowLink>
        {onStar && (
          <span className="session-actions">
            <StarButton title={title} starred={starred} onStar={onStar} />
          </span>
        )}
      </li>
    );
  return (
    <li className="session-entry" data-starred={starred || undefined}>
      <RowLink
        className={`session-item${activity ? "" : " session-idle"}`}
        href={href}
        disabled={!session.cwd}
        activity={activity}
        ariaCurrent={current}
        onOpen={onOpen}
      >
        <span className="session-title">
          {activity && <span className="status-dot" aria-hidden="true" />}
          {title}
        </span>
        <span className="session-meta">{meta}</span>
      </RowLink>
      <span className="session-actions">
        {onStar && (
          <StarButton title={title} starred={starred} onStar={onStar} />
        )}
        {onRename && (
          <button
            type="button"
            className="small session-action rename-button"
            aria-label={t("session.renameNamed", { title })}
            title={t("session.rename")}
            onClick={() => onRenaming(true)}
          >
            ✎
          </button>
        )}
      </span>
    </li>
  );
}

function StarButton({
  title,
  starred,
  onStar,
}: {
  title: string;
  starred: boolean;
  onStar: (starred: boolean) => Promise<void> | void;
}) {
  const t = useT();
  return (
    <button
      type="button"
      className="small session-action star-button"
      aria-pressed={starred}
      aria-label={t(starred ? "sessions.unstar" : "sessions.star", { title })}
      onClick={() => void onStar(!starred)}
    >
      {starred ? "★" : "☆"}
    </button>
  );
}

/**
 * セッションの行の押せる部分。href があればリンクにし、修飾キー付きの押下はブラウザーに任せて
 * 新しいタブなどで開かせる。href がなければボタンにする。
 */
function RowLink({
  className,
  href,
  disabled,
  activity,
  ariaCurrent = false,
  dataCurrent = false,
  title,
  onOpen,
  children,
}: {
  className: string;
  href: string | undefined;
  disabled: boolean;
  activity: string | null;
  ariaCurrent?: boolean;
  dataCurrent?: boolean;
  title?: string;
  onOpen: () => void;
  children: ReactNode;
}) {
  const shared = {
    className,
    title,
    "aria-current": ariaCurrent ? ("page" as const) : undefined,
    "data-activity": activity ?? undefined,
    "data-current": dataCurrent || undefined,
  };
  if (href === undefined || disabled)
    return (
      <button type="button" {...shared} disabled={disabled} onClick={onOpen}>
        {children}
      </button>
    );
  return (
    <a
      {...shared}
      href={href}
      onClick={(event) => {
        if (!isPlainClick(event)) return;
        event.preventDefault();
        onOpen();
      }}
    >
      {children}
    </a>
  );
}
