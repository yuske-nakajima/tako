// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RPC_ERROR } from "../src/shared/rpc-contract.js";
import { App } from "../src/web/App.js";
import { installFakeServer } from "../src/web/catalog/fakeServer.js";
import { appHandlers, samplePlugin } from "../src/web/catalog/samples.js";
import {
  hrefFor,
  keepOnReturn,
  migrateLegacyHash,
  paneLocation,
  parsePage,
  updateLocation,
  updatePaneLocation,
} from "../src/web/router.js";

let server: ReturnType<typeof installFakeServer>;

beforeEach(() => {
  server = installFakeServer();
  server.use(appHandlers({ executable: "/usr/local/bin/claude", state: {} }));
});

afterEach(() => {
  cleanup();
  server.uninstall();
  window.history.replaceState(null, "", "/");
});

/** 戻る操作。jsdom は popstate を非同期に送る。 */
async function goBack(count = 1) {
  await act(async () => {
    window.history.go(-count);
    await new Promise((resolve) =>
      window.addEventListener("popstate", resolve, { once: true }),
    );
  });
}

describe("画面の場所の URL", () => {
  it("ペインの画面の場所は、画面を移っても残す", () => {
    updateLocation({ params: { "notes/list": "path=/a b.md", new: "" } });
    updateLocation({ page: { view: "schedules" } });
    expect(paneLocation("notes/list")).toBe("path=/a b.md");
    expect(new URLSearchParams(window.location.search).has("new")).toBe(false);
  });

  it("パスと画面を行き来できる", () => {
    expect(parsePage("/")).toEqual({ view: "none" });
    expect(parsePage("/schedules")).toEqual({ view: "schedules" });
    expect(parsePage("/plugins")).toEqual({ view: "plugins" });
    expect(parsePage("/sessions/a%2Fb")).toEqual({
      view: "session",
      sessionId: "a/b",
    });
    expect(parsePage("/sessions/%E0%A4%A")).toEqual({ view: "none" });
    expect(parsePage("/other")).toEqual({ view: "none" });
  });

  it("リンクは言語と検索の文字を引き継ぎ、ダイアログは引き継がない", () => {
    expect(
      hrefFor(
        { view: "session", sessionId: "s1" },
        new URLSearchParams("lang=ja&q=tako&new=%2Fsrv"),
      ),
    ).toBe("/sessions/s1?lang=ja&q=tako");
  });

  it("hash に場所を持つ URL を、パスの URL に置き換える", () => {
    window.history.replaceState(null, "", "/?lang=ja#/session/s%201");
    migrateLegacyHash();
    expect(`${window.location.pathname}${window.location.search}`).toBe(
      "/sessions/s%201?lang=ja",
    );
    expect(window.location.hash).toBe("");
  });

  it("画面の移動は履歴に積み、文字の入力は積まない", () => {
    const before = window.history.length;
    updateLocation({ page: { view: "schedules" } });
    updateLocation({ params: { q: "a" } }, { replace: true });
    expect(window.history.length).toBe(before + 1);
    expect(`${window.location.pathname}${window.location.search}`).toBe(
      "/schedules?q=a",
    );
  });
});

describe("ペインの画面の場所", () => {
  const KEY = "notes/board";
  beforeEach(() => window.localStorage.clear());

  it("URL に入りきらない場所も、画面を移ったあとまで残す", () => {
    updatePaneLocation("other/list", "x".repeat(4000));
    updatePaneLocation(KEY, "y".repeat(4000));
    expect(window.location.search).toContain("other%2Flist=");
    updatePaneLocation(KEY, "z".repeat(4090));
    updatePaneLocation("third/list", "w".repeat(4000));
    updateLocation({ page: { view: "schedules" } });
    expect(window.location.search.length).toBeLessThan(8300);
    expect(window.location.search).toContain("third%2Flist=");
    expect(paneLocation("other/list")).toBe("x".repeat(4000));
    expect(paneLocation(KEY)).toBe("z".repeat(4090));
    updatePaneLocation("third/list", "w");
    expect(window.location.search).toContain("other%2Flist=");
  });

  it("まとめて書き写すときも、URL の長さの上限を守る", () => {
    const names = ["a/1", "b/2", "c/3", "d/4", "e/5"];
    keepOnReturn(
      Object.fromEntries(names.map((name) => [name, name.repeat(1300)])),
      {},
    );
    expect(window.location.search.length).toBeLessThan(8300);
    for (const name of names)
      expect(paneLocation(name)).toBe(name.repeat(1300));
  });

  const selected = () =>
    screen.getByRole("tab", { selected: true }).textContent?.trim();

  it("まとめて戻っても、積んでいない画面の場所は変えず、出していたタブを変えない", async () => {
    render(<App />);
    await screen.findByLabelText("Search sessions");
    act(() => {
      updatePaneLocation(KEY, "a", { replace: true });
      updateLocation({ page: { view: "schedules" } });
      updateLocation({ page: { view: "none" } });
      updatePaneLocation(KEY, "b", { replace: true });
    });
    await goBack(2);
    expect(window.location.pathname).toBe("/");
    expect(paneLocation(KEY)).toBe("b");
    expect(selected()).toBe("Sessions");
    act(() => {
      updatePaneLocation(KEY, "c");
      updatePaneLocation(KEY, "d");
    });
    await goBack(2);
    expect(paneLocation(KEY)).toBe("b");
  });

  it("戻ると、履歴を積んだ画面だけを動かし、そのときのタブを前に出す", async () => {
    render(<App />);
    await screen.findByRole("tab", { name: "Notes" });
    act(() => {
      updatePaneLocation("aaa/list", "x", { replace: true });
      updateLocation({ params: { tab: "notes/" } });
      updatePaneLocation("notes/", "a", { replace: true });
      updatePaneLocation("notes/", "b");
      updateLocation({ params: { tab: null } });
      updatePaneLocation("aaa/list", "y", { replace: true });
    });
    expect(selected()).toBe("Sessions");
    await goBack(2);
    expect(selected()).toBe("Notes");
    expect(paneLocation("notes/")).toBe("a");
    expect(paneLocation("aaa/list")).toBe("y");
  });

  it("画面の中を戻っても、検索の文字を残す", async () => {
    render(<App />);
    const search = (await screen.findByLabelText(
      "Search sessions",
    )) as HTMLInputElement;
    act(() => {
      updatePaneLocation(KEY, "a", { replace: true });
      updatePaneLocation(KEY, "b");
    });
    fireEvent.change(search, { target: { value: "tako" } });
    await goBack();
    expect(paneLocation(KEY)).toBe("a");
    expect(search.value).toBe("tako");
    expect(new URLSearchParams(window.location.search).get("q")).toBe("tako");
  });

  it("tako の画面を戻ったときは、画面の場所を変えない", async () => {
    render(<App />);
    await screen.findByLabelText("Search sessions");
    act(() => {
      updatePaneLocation(KEY, "a", { replace: true });
      updateLocation({ page: { view: "schedules" } });
      updatePaneLocation(KEY, "b", { replace: true });
    });
    await goBack();
    expect(window.location.pathname).toBe("/");
    expect(paneLocation(KEY)).toBe("b");
  });
});

describe("画面が頼んだセッションを開く", () => {
  const ORIGIN = "http://127.0.0.1:62000";

  it("動いているセッションは書きかけの文を残して選び、止まったものは開き直す", async () => {
    vi.stubGlobal("navigator", {
      ...window.navigator,
      language: "en",
      userActivation: { isActive: true },
    });
    const resumed: string[] = [];
    let status: "idle" | "stopped" = "idle";
    const handlers = appHandlers({
      executable: "/usr/local/bin/claude",
      state: {},
    });
    server.use({
      ...handlers,
      "session.list": () => {
        const lists = handlers["session.list"]?.({});
        if (!lists) throw new Error("no sample");
        return { ...lists, open: lists.open.map((s) => ({ ...s, status })) };
      },
      "plugin.list": () => ({
        plugins: [{ ...samplePlugin(), server: "running", origin: ORIGIN }],
      }),
      "session.resume": ({ sessionId }) => {
        resumed.push(sessionId);
        return { sessionId };
      },
    });
    window.history.replaceState(null, "", "/sessions/s1");
    render(<App />);
    const draft = (await screen.findByLabelText(
      /Message/,
    )) as HTMLTextAreaElement;
    fireEvent.change(draft, { target: { value: "half written" } });
    fireEvent.click(await screen.findByRole("tab", { name: "Notes" }));
    const frame = await waitFor(() => {
      const found = document.querySelector("iframe");
      if (!found) throw new Error("no pane");
      return found;
    });
    const open = (sessionId: string) =>
      act(async () => {
        frame.focus();
        window.dispatchEvent(
          new MessageEvent("message", {
            data: { type: "tako:open-session", version: 1, sessionId },
            origin: ORIGIN,
            source: frame.contentWindow,
          }),
        );
      });
    await open("s1");
    expect(draft.isConnected).toBe(true);
    expect(draft.value).toBe("half written");
    expect(resumed).toEqual([]);

    // 止まったセッションを表示しているときも、開き直すだけで画面を作り直さない
    status = "stopped";
    await act(async () => {
      server.emit({ type: "sessions" });
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    fireEvent.click(screen.getByRole("tab", { name: "Notes" }));
    await open("s1");
    await waitFor(() => expect(resumed).toEqual(["s1"]));
    expect(draft.isConnected).toBe(true);
    expect(draft.value).toBe("half written");

    fireEvent.click(screen.getByRole("tab", { name: "Notes" }));
    await open("s2");
    await waitFor(() => expect(window.location.pathname).toBe("/sessions/s2"));
    expect(resumed).toEqual(["s1", "s2"]);
    vi.unstubAllGlobals();
  });
});

it("tako で開いていないと出したセッションが開き直されたら、会話を出す", async () => {
  const handlers = appHandlers({
    executable: "/usr/local/bin/claude",
    state: {},
  });
  let opened = false;
  server.use({
    ...handlers,
    "session.get": (params) => {
      const snapshot = handlers["session.get"]?.(params);
      if (!opened || !snapshot)
        throw Object.assign(new Error("Session not found"), {
          code: RPC_ERROR.notFound,
        });
      return snapshot;
    },
  });
  window.history.replaceState(null, "", "/sessions/s1");
  render(<App />);
  await screen.findByRole("button", { name: /Reopen|Resume|Continue/ });
  expect(screen.queryByLabelText(/Message/)).toBeNull();
  opened = true;
  act(() =>
    server.emit({
      type: "session",
      sessionId: "s1",
      seq: 1,
      entries: [],
      state: null,
      reset: true,
      earlier: null,
    }),
  );
  expect(await screen.findByLabelText(/Message/)).toBeDefined();
});

describe("URL で動く画面", () => {
  it("一覧の行はセッションの URL へのリンクで、戻ると前の画面に戻る", async () => {
    render(<App />);
    const row = await screen.findByRole("link", {
      name: /^Why do the date tests fail/,
    });
    expect(row.getAttribute("href")).toMatch(/^\/sessions\/s1\?lang=en$/);
    fireEvent.click(row);
    expect(window.location.pathname).toBe("/sessions/s1");
    await waitFor(() => expect(document.title).toMatch(/· tako$/));
    await goBack();
    expect(window.location.pathname).toBe("/");
    expect(document.title).toBe("tako");
  });

  it("修飾キーを押したままの押下は、ブラウザーに任せて画面を移らない", async () => {
    render(<App />);
    const row = await screen.findByRole("link", {
      name: /^Why do the date tests fail/,
    });
    fireEvent.click(row, { metaKey: true });
    expect(window.location.pathname).toBe("/");
  });

  it("新しいセッションのダイアログは ?new= で開き、戻ると閉じる", async () => {
    window.history.replaceState(null, "", "/?new=%2Fsrv%2Fa");
    render(<App />);
    const dialog = await screen.findByRole("dialog", { name: "New session" });
    expect((dialog.querySelector("input") as HTMLInputElement).value).toBe(
      "/srv/a",
    );
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(window.location.search).not.toContain("new=");

    await waitFor(() =>
      expect(
        (
          screen.getByRole("button", {
            name: "+ New session",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(false),
    );
    fireEvent.click(screen.getByRole("button", { name: "+ New session" }));
    expect(screen.getByRole("dialog", { name: "New session" })).toBeDefined();
    await goBack();
    expect(screen.queryByRole("dialog")).toBeNull();

    // 積んだダイアログを閉じるボタンで閉じると、履歴からも外れる
    const before = window.history.length;
    fireEvent.click(screen.getByRole("button", { name: "+ New session" }));
    expect(window.history.length).toBe(before);
    await act(async () => {
      const popped = new Promise((resolve) =>
        window.addEventListener("popstate", resolve, { once: true }),
      );
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      await popped;
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(window.location.search).not.toContain("new=");
  });

  it("打ち終える前にダイアログを開いても、検索の文字は閉じたあとに残る", async () => {
    window.history.replaceState(null, "", "/?q=hello");
    render(<App />);
    const search = (await screen.findByLabelText(
      "Search sessions",
    )) as HTMLInputElement;
    const newButton = screen.getByRole("button", { name: "+ New session" });
    await waitFor(() =>
      expect((newButton as HTMLButtonElement).disabled).toBe(false),
    );
    fireEvent.change(search, { target: { value: "tako" } });
    fireEvent.click(newButton);
    expect(new URLSearchParams(window.location.search).get("q")).toBe("tako");
    await act(async () => {
      const popped = new Promise((resolve) =>
        window.addEventListener("popstate", resolve, { once: true }),
      );
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      await popped;
    });
    expect(new URLSearchParams(window.location.search).get("q")).toBe("tako");
    expect(search.value).toBe("tako");
  });

  it("閉じ始めたダイアログへの 2 回目の閉じる操作では、履歴を書き換えない", async () => {
    render(<App />);
    const newButton = await screen.findByRole("button", {
      name: "+ New session",
    });
    await waitFor(() =>
      expect((newButton as HTMLButtonElement).disabled).toBe(false),
    );
    fireEvent.click(newButton);
    await act(async () => {
      const popped = new Promise((resolve) =>
        window.addEventListener("popstate", resolve, { once: true }),
      );
      fireEvent.keyDown(window, { key: "Escape" });
      fireEvent.keyDown(window, { key: "Escape" });
      await popped;
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    // 戻った先から進むと、ダイアログの項目に戻れる。2 回目で置き換えていれば ?new= が消えている
    await act(async () => {
      const popped = new Promise((resolve) =>
        window.addEventListener("popstate", resolve, { once: true }),
      );
      window.history.forward();
      await popped;
    });
    expect(window.location.search).toContain("new=");
  });

  it("打ち終える前に戻ると、検索の欄を戻った先の URL の文字にそろえる", async () => {
    render(<App />);
    const row = await screen.findByRole("link", {
      name: /^Why do the date tests fail/,
    });
    fireEvent.click(row);
    const search = screen.getByLabelText("Search sessions") as HTMLInputElement;
    fireEvent.change(search, { target: { value: "tako" } });
    await goBack();
    expect(window.location.search).not.toContain("q=");
    expect(search.value).toBe("");
  });

  it("ブラウザーが閉じる書き換えを断っても、もう一度閉じられる", async () => {
    window.history.replaceState(null, "", "/?new=");
    render(<App />);
    await screen.findByRole("dialog", { name: "New session" });
    const replace = window.history.replaceState.bind(window.history);
    let refuse = true;
    window.history.replaceState = (...args) => {
      if (refuse) throw new DOMException("too many", "SecurityError");
      replace(...args);
    };
    try {
      fireEvent.keyDown(window, { key: "Escape" });
      expect(screen.getByRole("dialog", { name: "New session" })).toBeDefined();
      refuse = false;
      fireEvent.keyDown(window, { key: "Escape" });
      expect(screen.queryByRole("dialog")).toBeNull();
    } finally {
      window.history.replaceState = replace;
    }
  });

  it("開いていないセッションの URL では、tako で続けるボタンを出す", async () => {
    const calls: string[] = [];
    server.uninstall();
    server = installFakeServer((call) => calls.push(call.method));
    server.use({
      ...appHandlers({ executable: "/usr/local/bin/claude", state: {} }),
      "session.get": () => {
        throw Object.assign(new Error("not found"), {
          code: RPC_ERROR.notFound,
        });
      },
    });
    window.history.replaceState(null, "", "/sessions/s9");
    render(<App />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Continue in tako" }),
    );
    await waitFor(() => expect(calls).toContain("session.resume"));
  });
});
