import { useEffect, useState } from "react";

/**
 * 画面の場所は URL だけに持つ。
 * - パス: 開いている画面。`/`、`/sessions/<ID>`、`/schedules`、`/plugins`
 * - ?lang=: 言語。?q=: セッションの一覧の検索の文字。画面を移っても残す
 * - 名前に / を含むもの: プラグインの画面の場所。名前は viewKey、値は画面が決めた文字。画面を移っても残す
 * - ?tab=: 前に出しているプラグインの画面のタブ。値は viewKey。ないときは会話の画面を出す。画面を移ると消える
 * - ?new=: 新しいセッションのダイアログ。値はディレクトリーの欄に入れておく文字。画面を移ると閉じる
 * 画面を移る操作は履歴に積み、戻る・進むで行き来できる。文字の入力と言語は履歴を増やさない。
 */
export type Page =
  | { view: "none" }
  | { view: "session"; sessionId: string }
  | { view: "schedules" }
  | { view: "plugins" };

/** 画面を移っても残す検索の部分。 */
const KEPT_PARAMS = ["lang", "q"];
const isKept = (name: string) =>
  KEPT_PARAMS.includes(name) || name.includes("/");

const SESSION_PATH = /^\/sessions\/([^/]+)\/?$/;
const LEGACY_SESSION_HASH = /^#\/session\/(.+)$/;
const CHANGE_EVENT = "tako:location";

export function pagePath(page: Page): string {
  switch (page.view) {
    case "session":
      return `/sessions/${encodeURIComponent(page.sessionId)}`;
    case "schedules":
      return "/schedules";
    case "plugins":
      return "/plugins";
    case "none":
      return "/";
  }
}

/** パスが表す画面。知らないパスは何も開いていない画面にする。 */
export function parsePage(pathname: string): Page {
  if (pathname === "/schedules" || pathname === "/schedules/")
    return { view: "schedules" };
  if (pathname === "/plugins" || pathname === "/plugins/")
    return { view: "plugins" };
  const match = SESSION_PATH.exec(pathname);
  if (match?.[1]) {
    try {
      return { view: "session", sessionId: decodeURIComponent(match[1]) };
    } catch {
      return { view: "none" };
    }
  }
  return { view: "none" };
}

export interface Place {
  page: Page;
  params: URLSearchParams;
}

function currentPlace(): Place {
  return {
    page: parsePage(window.location.pathname),
    params: new URLSearchParams(window.location.search),
  };
}

/** ペインの画面でなく、tako の画面が積んだことを表す鍵。viewKey は / を含むので重ならない。 */
const TAKO = "tako";

/** 履歴の項目ごとに history.state に持つもの。 */
interface EntryState {
  /** 項目の順番。 */
  index: number;
  /**
   * ペインの画面の鍵ごとの、この項目までで最後に積んだ項目の順番。tako の画面が積んだものは TAKO に持つ。
   * 2 つの項目の間で、どの画面が積んだかを、間の項目を見ずに調べられる。
   */
  pushed: Record<string, number>;
  /** URL に入りきらなかった、ペインの画面の場所。 */
  overflow: Record<string, string>;
}

function entryState(): EntryState | null {
  const state = (window.history.state as { tako?: Partial<EntryState> } | null)
    ?.tako;
  if (typeof state?.index !== "number") return null;
  return {
    index: state.index,
    pushed: state.pushed ?? {},
    overflow: state.overflow ?? {},
  };
}

function urlOf(path: string, params: URLSearchParams): string {
  const search = params.toString();
  return `${path}${search ? `?${search}` : ""}`;
}

/** ほかの画面へのリンク。言語、検索の文字、ペインの画面の場所は引き継ぐ。 */
export function hrefFor(page: Page, from: URLSearchParams): string {
  const params = new URLSearchParams();
  for (const [name, value] of from)
    if (isKept(name) && !params.has(name)) params.set(name, value);
  return urlOf(pagePath(page), params);
}

/**
 * URL を書き換える。page を渡すと画面を移り、引き継がない検索の部分を落とす。
 * params の値が null の名前は消す。replace なら履歴を増やさない。
 * @returns 履歴に積んだら true。置き換えたとき、変わらないとき、ブラウザーが断ったときは false
 */
export function updateLocation(
  change: { page?: Page; params?: Record<string, string | null> },
  options: {
    replace?: boolean;
    pane?: string;
    overflow?: Record<string, string>;
  } = {},
): boolean {
  const now = currentPlace();
  const known = entryState();
  const state = known ?? { index: 0, pushed: {}, overflow: {} };
  const overflow = options.overflow ?? state.overflow;
  const params = change.page
    ? new URLSearchParams(hrefFor(change.page, now.params).split("?")[1])
    : new URLSearchParams(now.params);
  for (const [name, value] of Object.entries(change.params ?? {}))
    if (value === null) params.delete(name);
    else params.set(name, value);
  const next = urlOf(pagePath(change.page ?? now.page), params);
  const before = `${window.location.pathname}${window.location.search}`;
  if (
    next === before &&
    !window.location.hash &&
    JSON.stringify(overflow) === JSON.stringify(state.overflow)
  )
    return false;
  const push = !options.replace && next !== before;
  try {
    if (push) {
      if (!known) window.history.replaceState({ tako: state }, "");
      const index = state.index + 1;
      const pushed = { ...state.pushed, [options.pane ?? TAKO]: index };
      window.history.pushState({ tako: { index, pushed, overflow } }, "", next);
    } else
      window.history.replaceState({ tako: { ...state, overflow } }, "", next);
  } catch {
    // Safari は短い間に履歴を操作しすぎると SecurityError を投げる。URL を変えずに今の画面を続ける
    return false;
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
  return push;
}

/** 今の履歴の項目が持つ、ペインの画面の場所。 */
function paneLocations(): Record<string, string> {
  const locations = { ...entryState()?.overflow };
  for (const [name, value] of currentPlace().params)
    if (name.includes("/")) locations[name] = value;
  return locations;
}

export function paneLocation(viewKey: string): string | null {
  return paneLocations()[viewKey] ?? null;
}

/** URL の検索の部分の長さの上限。Node.js の HTTP のヘッダーは、既定で 16 KB まで。 */
const SEARCH_LIMIT = 8192;

/** ペインの画面の場所を書く。URL に入りきらないものは、history.state に残す。 */
function writePanes(
  locations: Record<string, string>,
  params: Record<string, string | null>,
  options: { replace?: boolean; pane?: string },
): void {
  const search = currentPlace().params;
  for (const [name, value] of Object.entries(params))
    if (value === null) search.delete(name);
    else search.set(name, value);
  const others = paneLocations();
  for (const name of Object.keys(others)) search.delete(name);
  const written: Record<string, string | null> = {};
  const overflow: Record<string, string> = {};
  // 書いたものから URL に入れる
  for (const [name, value] of Object.entries({ ...locations, ...others })) {
    const location = locations[name] ?? value;
    search.set(name, location);
    written[name] = location;
    if (search.toString().length <= SEARCH_LIMIT) continue;
    search.delete(name);
    written[name] = null;
    overflow[name] = location;
  }
  updateLocation(
    { params: { ...params, ...written } },
    { ...options, overflow },
  );
}

/** ペインの画面の場所を書く。履歴に積んだときは、その画面が積んだことを残す。 */
export function updatePaneLocation(
  viewKey: string,
  location: string,
  options: { replace?: boolean } = {},
): void {
  writePanes({ [viewKey]: location }, {}, { ...options, pane: viewKey });
}

/** 戻る・進むの前か後の、履歴の項目。 */
export interface HistoryEntry {
  place: Place;
  panes: Record<string, string>;
  state: EntryState | null;
}

const currentEntry = (): HistoryEntry => ({
  place: currentPlace(),
  panes: paneLocations(),
  state: entryState(),
});

/**
 * 戻る・進むで、場所を移るペインの画面を調べる。
 * 動かすのは、2 つの項目の間で履歴を積んだ画面だけにする。積まずに書き換えた、ほかの画面の場所は kept に入れる。
 * moved は、あとに積んだ画面から並べる。inPanes は、tako の画面を移らず、ペインの中だけを移ったか。
 * tako が積んだものでない項目との間では、どの画面が積んだかわからないので、移った先の場所をそのまま使う。
 */
export function returnedPanes(
  from: HistoryEntry,
  to: HistoryEntry,
): { moved: string[]; kept: Record<string, string>; inPanes: boolean } {
  if (!from.state || !to.state) return { moved: [], kept: {}, inPanes: false };
  const [earlier, later] =
    from.state.index < to.state.index
      ? [from.state, to.state]
      : [to.state, from.state];
  const pushedAt = (name: string) => later.pushed[name] ?? 0;
  const isPushed = (name: string) => pushedAt(name) > earlier.index;
  const changed = Object.keys({ ...from.panes, ...to.panes }).filter(
    (name) => from.panes[name] !== to.panes[name],
  );
  const kept: Record<string, string> = {};
  for (const name of changed) {
    const location = from.panes[name];
    if (!isPushed(name) && location !== undefined) kept[name] = location;
  }
  return {
    moved: changed.filter(isPushed).sort((a, b) => pushedAt(b) - pushedAt(a)),
    kept,
    inPanes: !isPushed(TAKO) && Object.keys(later.pushed).some(isPushed),
  };
}

/** 移った先の項目に、移る前の場所と検索の部分を書き写す。 */
export function keepOnReturn(
  panes: Record<string, string>,
  params: Record<string, string | null>,
): void {
  writePanes(panes, params, { replace: true });
}

/**
 * 戻る・進むのたびに、移る前と後の項目を渡す。
 * 画面が描き直される前に URL を整えられるよう、usePlace より先に呼ぶ。
 */
export function listenReturn(
  callback: (from: HistoryEntry, to: HistoryEntry) => void,
): () => void {
  let last = currentEntry();
  const onChange = () => {
    last = currentEntry();
  };
  const onPopState = () => {
    const from = last;
    last = currentEntry();
    callback(from, last);
  };
  window.addEventListener("popstate", onPopState, { capture: true });
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("popstate", onPopState, { capture: true });
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

/** hash に場所を持っていた URL（#/session/<ID>、#/schedules）を、パスの URL に置き換える。 */
export function migrateLegacyHash() {
  const { hash } = window.location;
  const match = LEGACY_SESSION_HASH.exec(hash);
  let page: Page | null = null;
  if (hash === "#/schedules") page = { view: "schedules" };
  else if (match?.[1]) {
    try {
      page = { view: "session", sessionId: decodeURIComponent(match[1]) };
    } catch {}
  }
  if (!page) return;
  window.history.replaceState(
    null,
    "",
    urlOf(pagePath(page), new URLSearchParams(window.location.search)),
  );
}

/** 今の URL が表す場所。戻る・進むと、updateLocation での書き換えに追いつく。 */
export function usePlace(): Place {
  const [place, setPlace] = useState(currentPlace);
  useEffect(() => {
    const update = () => setPlace(currentPlace());
    window.addEventListener("popstate", update);
    window.addEventListener(CHANGE_EVENT, update);
    return () => {
      window.removeEventListener("popstate", update);
      window.removeEventListener(CHANGE_EVENT, update);
    };
  }, []);
  return place;
}

/**
 * リンクの押下を、ページを読み直さずに画面の移動にするか。
 * 修飾キーや中ボタンでの押下は、ブラウザーに任せて新しいタブや窓で開かせる。
 */
export function isPlainClick(event: {
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  defaultPrevented: boolean;
}): boolean {
  return (
    !event.defaultPrevented &&
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}
