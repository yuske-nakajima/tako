// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { isTakoInitMessage } from "@yuske-nakajima/tako-plugin-kit";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PluginSummary } from "../src/shared/rpc-contract.js";
import { App } from "../src/web/App.js";
import { installFakeServer } from "../src/web/catalog/fakeServer.js";
import {
  appHandlers,
  SAMPLE_CWD,
  samplePermission,
  samplePlugin,
} from "../src/web/catalog/samples.js";
import {
  ConfirmationsContext,
  parseHidden,
  useConfirming,
} from "../src/web/panes.js";

let server: ReturnType<typeof installFakeServer>;

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.innerWidth = 1600;
  server = installFakeServer();
  server.use(appHandlers({ executable: "/usr/local/bin/claude", state: {} }));
});

afterEach(() => {
  cleanup();
  server.uninstall();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

function openNotes() {
  const url = new URL(window.location.href);
  url.searchParams.set("tab", "notes/");
  window.history.replaceState(null, "", url);
}

const sidebar = () => document.querySelector("aside.sidebar") as HTMLElement;
const isSidebarShown = () => !sidebar().hidden;
const tab = (name: string | RegExp) => screen.getByRole("tab", { name });
const isSelected = (name: string | RegExp) =>
  tab(name).getAttribute("aria-selected") === "true";
const goBack = () =>
  act(async () => {
    window.history.back();
    await new Promise((resolve) =>
      window.addEventListener("popstate", resolve, { once: true }),
    );
  });
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const press = (key: string, init: KeyboardEventInit = { ctrlKey: true }) =>
  fireEvent.keyDown(window, { key, ...init });

it("左の欄をボタンとキーで隠し、焦点と様子を残す", async () => {
  render(<App />);
  await screen.findByLabelText("Search sessions");
  fireEvent.click(button("Hide sidebar"));
  expect(isSidebarShown()).toBe(false);
  expect(document.activeElement).toBe(button("Show sidebar"));

  cleanup();
  render(<App />);
  expect(isSidebarShown()).toBe(false);
  press("b");
  expect(isSidebarShown()).toBe(true);
  press("b", { ctrlKey: true, shiftKey: true });
  expect(isSidebarShown()).toBe(true);
});

it("ほかのブラウザーのタブで変えた様子を、開いただけで書き換えない", async () => {
  window.sessionStorage.setItem("tako.hiddenPanes", '{"sidebar":false}');
  window.localStorage.setItem("tako.hiddenPanes", '{"sidebar":true}');
  render(<App />);
  await screen.findByLabelText("Search sessions");
  expect(isSidebarShown()).toBe(true);
  expect(window.localStorage.getItem("tako.hiddenPanes")).toBe(
    '{"sidebar":true}',
  );
});

it("隠した一覧の検索に移ると、左の欄を出す", async () => {
  render(<App />);
  const search = await screen.findByLabelText("Search sessions");
  press("b");
  press("k");
  expect(isSidebarShown()).toBe(true);
  expect(document.activeElement).toBe(search);
});

it("キーで隠すときも、消える欄にあった焦点をボタンに移す", async () => {
  window.history.replaceState(null, "", "/sessions/s1");
  render(<App />);
  await screen.findByLabelText("Search sessions");
  press("k");
  press("b");
  expect(document.activeElement).toBe(button("Show sidebar"));
  press("b");
  expect(document.activeElement).toBe(button("Hide sidebar"));
  // 会話の画面にある焦点は動かさない
  const draft = await screen.findByLabelText(/Message/);
  draft.focus();
  press("b");
  expect(document.activeElement).toBe(draft);
});

it("タブを選ぶと URL に書き、戻ると前のタブに戻る。会話の画面は作り直さない", async () => {
  window.history.replaceState(null, "", "/sessions/s1");
  render(<App />);
  const draft = await screen.findByLabelText(/Message/);
  fireEvent.change(draft, { target: { value: "書きかけ" } });
  fireEvent.click(await screen.findByRole("tab", { name: "Notes" }));
  expect(window.location.pathname).toBe("/sessions/s1");
  expect(new URLSearchParams(window.location.search).get("tab")).toBe("notes/");
  expect(isSelected("Notes")).toBe(true);
  expect(draft.closest("[inert]")).not.toBeNull();
  await goBack();
  expect(isSelected(/Sessions/)).toBe(true);
  expect(draft.isConnected).toBe(true);
  expect(draft).toHaveProperty("value", "書きかけ");
  expect(draft.closest("[inert]")).toBeNull();
});

it("場所を指定せずに開くと最後に見ていたタブを出し、セッションの URL では会話を出す", async () => {
  openNotes();
  render(<App />);
  await screen.findByRole("tab", { name: "Notes" });
  cleanup();
  window.history.replaceState(null, "", "/");
  render(<App />);
  await screen.findByRole("tab", { name: "Notes" });
  expect(isSelected("Notes")).toBe(true);
  cleanup();
  window.history.replaceState(null, "", "/sessions/s1");
  render(<App />);
  await screen.findByRole("tab", { name: "Notes" });
  expect(isSelected(/Sessions/)).toBe(true);
});

it("最後に見ていたタブを出さない設定にするか、そのプラグインを外すと、会話の画面で開く", async () => {
  openNotes();
  render(<App />);
  await screen.findByRole("tab", { name: "Notes" });
  fireEvent.click(button("Plugins"));
  fireEvent.click(screen.getByRole("link", { name: /remove plugins/ }));
  expect(window.location.pathname).toBe("/plugins");
  fireEvent.click(button("Plugins"));
  fireEvent.click(screen.getByRole("switch", { name: /notes/ }));
  cleanup();
  window.history.replaceState(null, "", "/");
  render(<App />);
  await screen.findByLabelText("Search sessions");
  expect(isSelected(/Sessions/)).toBe(true);
  cleanup();

  window.localStorage.setItem(
    "tako.tabs",
    JSON.stringify({ order: [], hidden: [], active: "gone/" }),
  );
  window.history.replaceState(null, "", "/");
  render(<App />);
  await screen.findByRole("tab", { name: "Notes" });
  await waitFor(() => expect(isSelected(/Sessions/)).toBe(true));
  expect(new URLSearchParams(window.location.search).has("tab")).toBe(false);
});

it("プラグインの画面を前に出していても、検索のキーで会話の画面の一覧に移る", async () => {
  openNotes();
  render(<App />);
  const search = await screen.findByLabelText("Search sessions");
  // 裏にある左の欄は、見えないまま変えない
  press("b");
  expect(isSidebarShown()).toBe(true);
  press("k");
  expect(isSelected(/Sessions/)).toBe(true);
  expect(document.activeElement).toBe(search);
});

it("定期実行の画面からタブを選ぶと、前に開いていた会話に戻る", async () => {
  window.history.replaceState(null, "", "/sessions/s1");
  render(<App />);
  fireEvent.click(
    await screen.findByRole("button", { name: "Scheduled runs" }),
  );
  fireEvent.click(screen.getByRole("link", { name: /scheduled runs/ }));
  expect(window.location.pathname).toBe("/schedules");
  expect(screen.queryByRole("tab", { selected: true })).toBeNull();
  fireEvent.click(tab(/Sessions/));
  expect(window.location.pathname).toBe("/sessions/s1");
});

it("定期実行の画面で開いた新しいセッションのダイアログを、後ろでタブが移っても残す", async () => {
  window.history.replaceState(null, "", "/schedules");
  render(<App />);
  await screen.findByRole("tab", { name: "Notes" });
  fireEvent.keyDown(window, { code: "KeyN", altKey: true });
  const prompt = await screen.findByLabelText(/message/i);
  fireEvent.change(prompt, { target: { value: "書きかけ" } });
  press("k");
  expect(window.location.pathname).toBe("/");
  expect(prompt.isConnected).toBe(true);
  expect(prompt).toHaveProperty("value", "書きかけ");
});

it("帯の小窓でプラグインのタブを隠すと、会話の画面に戻る", async () => {
  openNotes();
  render(<App />);
  await screen.findByRole("tab", { name: "Notes" });
  const plugins = button("Plugins");
  fireEvent.click(plugins);
  const shown = screen.getByRole("switch", { name: "Show the tabs of notes" });
  expect(shown.getAttribute("aria-checked")).toBe("true");
  fireEvent.click(shown);
  expect(screen.queryByRole("tab", { name: "Notes" })).toBeNull();
  expect(isSelected(/Sessions/)).toBe(true);
  press("Escape", {});
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(plugins);
});

/** プラグインの画面を開き、届いた tako:init の、セッションと場所の組を返す。 */
async function openPlugin(
  events: PluginSummary["events"],
  handlers: Partial<ReturnType<typeof appHandlers>> = {},
) {
  openNotes();
  server.use({
    ...appHandlers({ executable: "/usr/local/bin/claude", state: {} }),
    "plugin.list": () => ({
      plugins: [{ ...samplePlugin(), events, origin: "http://127.0.0.1:6200" }],
    }),
    ...handlers,
  });
  render(<App />);
  const frame = await waitFor(() => {
    const found = document.querySelector<HTMLIFrameElement>("iframe");
    if (!found?.contentWindow) throw new Error("iframe がありません");
    return found;
  });
  const post = vi.spyOn(frame.contentWindow as Window, "postMessage");
  fireEvent.load(frame);
  return () =>
    post.mock.calls
      .map(([data]) => data)
      .filter(isTakoInitMessage)
      .map(({ sessionId, sessionCwd }) => [sessionId, sessionCwd]);
}

it("閉じたセッションでも、その作業ディレクトリーをプラグインの画面に渡す", async () => {
  window.history.replaceState(null, "", "/sessions/s2");
  const sent = await openPlugin(["session"]);
  await waitFor(() => expect(sent().at(-1)).toEqual(["s2", SAMPLE_CWD]));
});

it("一覧にないセッションの場所はサーバーに聞き、わかるまでは null を送らない", async () => {
  window.history.replaceState(null, "", "/sessions/old");
  const sent = await openPlugin(["session"], {
    "session.place": () => ({ cwd: "/srv/old" }),
  });
  await waitFor(() => expect(sent().at(-1)).toEqual(["old", "/srv/old"]));
  expect(sent().some(([, cwd]) => cwd === null)).toBe(false);
});

it("一覧が場所を持たないセッションも、サーバーに聞く", async () => {
  window.history.replaceState(null, "", "/sessions/s2");
  const sent = await openPlugin(["session"], {
    "session.list": () => ({
      open: [],
      past: [
        {
          id: "s2",
          cwd: null,
          title: "Started in a terminal",
          lastModified: 0,
        },
      ],
      branches: {},
      starred: [],
    }),
    "session.place": () => ({ cwd: "/srv/found" }),
  });
  await waitFor(() => expect(sent().at(-1)).toEqual(["s2", "/srv/found"]));
});

it("session のイベントを宣言していないプラグインには、場所を渡さない", async () => {
  window.history.replaceState(null, "", "/sessions/s2");
  const sent = await openPlugin([]);
  await screen.findAllByText("Started in a terminal");
  expect(sent().at(-1)).toEqual(["s2", undefined]);
  expect(sent().every(([, cwd]) => cwd === undefined)).toBe(true);
});

it("裏に回した会話が確認を待つと、会話のタブで示す", async () => {
  window.history.replaceState(null, "", "/sessions/s1");
  openNotes();
  server.use(
    appHandlers({
      executable: "/usr/local/bin/claude",
      state: { status: "running", permissions: [samplePermission()] },
    }),
  );
  render(<App />);
  const sessions = await screen.findByRole("tab", {
    name: /Sessions.*waiting for your answer/,
  });
  fireEvent.click(sessions);
  expect(sessions.textContent).toBe("Sessions");
});

it("裏に回した会話の返答が終わると、タブと一覧に印を付け、前に出すと外す", async () => {
  const handlers = appHandlers({
    executable: "/usr/local/bin/claude",
    state: {},
  });
  let status: "running" | "idle" = "running";
  server.use({
    ...handlers,
    "session.list": () => {
      const lists = handlers["session.list"]?.({});
      if (!lists) throw new Error("no sample");
      return { ...lists, open: lists.open.map((s) => ({ ...s, status })) };
    },
  });
  window.history.replaceState(null, "", "/sessions/s1");
  render(<App />);
  const marks = (activity: string) =>
    sidebar().querySelectorAll(`[data-activity="${activity}"]`).length;
  await waitFor(() => expect(marks("working")).toBeGreaterThan(0));
  fireEvent.click(await screen.findByRole("tab", { name: "Notes" }));
  status = "idle";
  act(() => server.emit({ type: "sessions" }));
  await waitFor(() => expect(marks("done")).toBeGreaterThan(0));
  fireEvent.click(tab(/Sessions.*finished/));
  await waitFor(() => expect(marks("done")).toBe(0));
});

it("会話の中の画面が確認を求めたことを、画面の外に知らせる", () => {
  const report = vi.fn();
  function Confirming({ confirming }: { confirming: boolean }) {
    useConfirming(confirming);
    return null;
  }
  const view = (confirming: boolean) => (
    <ConfirmationsContext.Provider value={report}>
      <Confirming confirming={confirming} />
    </ConfirmationsContext.Provider>
  );
  const { rerender, unmount } = render(view(false));
  expect(report).not.toHaveBeenCalled();
  rerender(view(true));
  expect(report.mock.calls).toEqual([[1]]);
  unmount();
  expect(report.mock.calls).toEqual([[1], [-1]]);
});

it("claude がないことは、プラグインの画面を前に出していても知らせる", async () => {
  server.use(appHandlers({ executable: null, state: {} }));
  openNotes();
  render(<App />);
  await screen.findByRole("tab", { name: "Notes" });
  const notice = document.querySelector(".app-notices .setup-notice");
  expect(notice).not.toBeNull();
  expect(notice?.closest("[inert]")).toBeNull();
});

it("左の欄を隠した記録を読む。読めない記録では出しておく", () => {
  expect(parseHidden(null)).toBe(false);
  expect(parseHidden("{")).toBe(false);
  expect(parseHidden('{"sidebar":1}')).toBe(false);
  expect(parseHidden('{"sidebar":true}')).toBe(true);
  // プラグインの画面を広げるために隠した左の欄は、広げる前の様子に戻す
  const expanded = { sidebar: true, main: true };
  expect(
    parseHidden(JSON.stringify({ ...expanded, sidebarBefore: false })),
  ).toBe(false);
  expect(
    parseHidden(JSON.stringify({ ...expanded, sidebarBefore: true })),
  ).toBe(true);
});

it("モデルの一覧を読めなければ、間を空けて聞き直す", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    let asked = 0;
    server.use({
      ...appHandlers({ executable: "/usr/local/bin/claude", state: {} }),
      "agent.models": () => {
        asked += 1;
        return {
          models:
            asked === 1
              ? null
              : [{ value: "small", displayName: "Small", description: "" }],
        };
      },
    });
    window.history.replaceState(null, "", "/sessions/s1");
    render(<App />);
    await waitFor(() => expect(asked).toBe(1));
    expect(screen.queryByRole("option", { name: "Small" })).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(await screen.findByRole("option", { name: "Small" })).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(120_000));
    expect(asked).toBe(2);
  } finally {
    vi.useRealTimers();
  }
});
