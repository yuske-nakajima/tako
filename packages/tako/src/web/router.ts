import { useEffect, useState } from "react";

/**
 * 画面の場所は URL だけに持つ。
 * - パス: 開いている画面。`/`、`/sessions/<ID>`、`/schedules`、`/plugins`
 * - ?lang=: 言語。?q=: セッションの一覧の検索の文字。画面を移っても残す
 * - 名前に / を含むもの: 右のペインに開いた画面の場所。名前は viewKey、値は画面が決めた文字。画面を移っても残す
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
  options: { replace?: boolean } = {},
): boolean {
  const now = currentPlace();
  const params = change.page
    ? new URLSearchParams(hrefFor(change.page, now.params).split("?")[1])
    : new URLSearchParams(now.params);
  for (const [name, value] of Object.entries(change.params ?? {}))
    if (value === null) params.delete(name);
    else params.set(name, value);
  const next = urlOf(pagePath(change.page ?? now.page), params);
  const before = `${window.location.pathname}${window.location.search}`;
  if (next === before && !window.location.hash) return false;
  const push = !options.replace && next !== before;
  try {
    if (push) window.history.pushState(null, "", next);
    else window.history.replaceState(null, "", next);
  } catch {
    // Safari は短い間に履歴を操作しすぎると SecurityError を投げる。URL を変えずに今の画面を続ける
    return false;
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
  return push;
}

/** 今の URL に書かれた、ペインの画面の場所。 */
export function paneLocation(viewKey: string): string | null {
  return currentPlace().params.get(viewKey);
}

/** URL の検索の部分の長さの上限。Node.js の HTTP のヘッダーは、既定で 16 KB まで。 */
const SEARCH_LIMIT = 8192;

/** ペインの画面の場所を書く。URL が長くなりすぎるときは、ほかの画面の場所を消す。 */
export function updatePaneLocation(
  viewKey: string,
  location: string,
  options: { replace?: boolean } = {},
): void {
  const { params } = currentPlace();
  params.set(viewKey, location);
  const others: Record<string, null> = {};
  if (params.toString().length > SEARCH_LIMIT)
    for (const name of params.keys())
      if (name.includes("/") && name !== viewKey) others[name] = null;
  updateLocation({ params: { ...others, [viewKey]: location } }, options);
}

/** 移る前と後で、ペインの画面の場所だけが違うときの、違う画面の鍵。画面やダイアログも違えば空。 */
export function changedPanes(from: Place, to: Place): string[] {
  if (
    pagePath(from.page) !== pagePath(to.page) ||
    from.params.get("new") !== to.params.get("new")
  )
    return [];
  const names = new Set([...from.params.keys(), ...to.params.keys()]);
  return [...names].filter(
    (name) =>
      name.includes("/") && from.params.get(name) !== to.params.get(name),
  );
}

/**
 * 戻る・進むのたびに、移る前と後の場所を渡す。
 * 画面が描き直される前に URL を整えられるよう、usePlace より先に呼ぶ。
 */
export function listenReturn(
  callback: (from: Place, to: Place) => void,
): () => void {
  let last = currentPlace();
  const onChange = () => {
    last = currentPlace();
  };
  const onPopState = () => {
    const from = last;
    last = currentPlace();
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
