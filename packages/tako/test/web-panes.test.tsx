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
import { dockSpace } from "../src/web/PluginDock.js";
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
  window.localStorage.setItem(
    "tako.pluginDock",
    JSON.stringify({
      open: [{ plugin: "notes", path: "/" }],
      active: "notes/",
      width: 400,
    }),
  );
}

const sidebar = () => document.querySelector("aside.sidebar") as HTMLElement;
const isSidebarShown = () =>
  !sidebar().hidden && !sidebar().hasAttribute("inert");
const main = () => document.querySelector("main") as HTMLElement;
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

it("プラグインの画面だけにし、元の様子に戻す", async () => {
  openNotes();
  render(<App />);
  await screen.findByLabelText("Search sessions");
  const panel = document.querySelector(".dock-panel");
  fireEvent.click(button("Show only the plugin pane"));
  expect(isSidebarShown()).toBe(false);
  expect(main().hasAttribute("inert")).toBe(true);
  expect(screen.queryByRole("separator", { name: /plugin/ })).toBeNull();
  // 画面を作り直すと、プラグインの iframe が読み直される
  expect(document.querySelector(".dock-panel")).toBe(panel);

  cleanup();
  render(<App />);
  expect(main().hasAttribute("inert")).toBe(true);
  fireEvent.click(button("Show the conversation again"));
  expect(isSidebarShown()).toBe(true);
  expect(main().hasAttribute("inert")).toBe(false);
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

it("広げる前に隠していた左の欄は、戻しても隠したままにする", async () => {
  openNotes();
  render(<App />);
  await screen.findByLabelText("Search sessions");
  press("b");
  fireEvent.click(button("Show only the plugin pane"));
  fireEvent.click(button("Show the conversation again"));
  expect(isSidebarShown()).toBe(false);
  // 広げたあとに出した左の欄は、戻しても出したままにする
  fireEvent.click(button("Show only the plugin pane"));
  press("b");
  expect(main().hasAttribute("inert")).toBe(true);
  fireEvent.click(button("Show the conversation again"));
  expect(isSidebarShown()).toBe(true);
});

it("セッションを開くか、ペインを閉じると、会話の画面を戻す", async () => {
  openNotes();
  render(<App />);
  await screen.findByLabelText("Search sessions");
  fireEvent.click(button("Show only the plugin pane"));
  press("b");
  fireEvent.click(await screen.findByRole("link", { name: /Scheduled/ }));
  expect(main().hasAttribute("inert")).toBe(false);

  fireEvent.click(button("Show only the plugin pane"));
  await act(async () => {
    window.history.back();
    await new Promise((resolve) =>
      window.addEventListener("popstate", resolve, { once: true }),
    );
  });
  expect(main().hasAttribute("inert")).toBe(false);

  fireEvent.click(button("Show only the plugin pane"));
  fireEvent.click(button("Close Notes"));
  await waitFor(() => expect(main().hasAttribute("inert")).toBe(false));
});

it("隠した会話が確認を待つと、戻すボタンで示す", async () => {
  openNotes();
  server.use(
    appHandlers({
      executable: "/usr/local/bin/claude",
      state: { status: "running", permissions: [samplePermission()] },
    }),
  );
  window.history.replaceState(null, "", "/sessions/s1");
  render(<App />);
  await screen.findByLabelText("Search sessions");
  fireEvent.click(button("Show only the plugin pane"));
  const restore = await screen.findByRole("button", {
    name: /waiting for you/,
  });
  expect(restore.dataset.alert).toBe("true");
});

it("隠した会話の返答が終わると、一覧に印を付け、戻すと外す", async () => {
  openNotes();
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
  fireEvent.click(button("Show only the plugin pane"));
  status = "idle";
  act(() => server.emit({ type: "sessions" }));
  await waitFor(() => expect(marks("done")).toBeGreaterThan(0));
  fireEvent.click(button("Show the conversation again"));
  await waitFor(() => expect(marks("done")).toBe(0));
});

it("会話の中の画面が確認を求めたときも、戻すボタンで示す", () => {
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

it("claude がないときは、案内の出る左の欄を出す", async () => {
  server.use(appHandlers({ executable: null, state: {} }));
  window.localStorage.setItem(
    "tako.hiddenPanes",
    JSON.stringify({ sidebar: true, main: false, sidebarBefore: false }),
  );
  render(<App />);
  expect(isSidebarShown()).toBe(false);
  await waitFor(() => expect(isSidebarShown()).toBe(true));
});

it.each(["/sessions/s1", "/schedules"])(
  "%s を新しく開いたときは、会話の画面を出し、再読み込みでも保つ",
  async (url) => {
    openNotes();
    window.localStorage.setItem(
      "tako.hiddenPanes",
      JSON.stringify({ sidebar: true, main: true, sidebarBefore: false }),
    );
    window.history.replaceState(null, "", url);
    performance.getEntriesByType ??= () => [];
    const entries = vi.spyOn(performance, "getEntriesByType");
    entries.mockReturnValue([{ type: "navigate" }] as never);
    render(<App />);
    expect(main().hasAttribute("inert")).toBe(false);
    cleanup();
    entries.mockReturnValue([{ type: "reload" }] as never);
    render(<App />);
    expect(main().hasAttribute("inert")).toBe(false);
    // ほかのタブの様子は変えず、何も覚えていないタブでは引き継ぐ
    cleanup();
    window.sessionStorage.clear();
    render(<App />);
    expect(main().hasAttribute("inert")).toBe(true);
  },
);

it("左の欄を隠すと、その幅を右のペインに使える", () => {
  expect(dockSpace(1200, null)).toBe(1200 - 480 - 44);
});

it("読めない記録は、すべて出した様子にする", () => {
  const shown = { sidebar: false, main: false, sidebarBefore: false };
  expect(parseHidden(null)).toEqual(shown);
  expect(parseHidden("{")).toEqual(shown);
  expect(parseHidden('{"main":1}')).toEqual(shown);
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
