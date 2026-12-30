// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { isTakoInitMessage } from "@yuske-nakajima/tako-plugin-kit";
import { useState } from "react";
import { flushSync } from "react-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PluginSummary } from "../src/shared/rpc-contract.js";
import { Conversation } from "../src/web/Conversation.js";
import { sampleSnapshot } from "../src/web/catalog/samples.js";
import {
  DOCK_WIDTH,
  dockShownWidth,
  dockSpace,
  PluginDock,
  PluginFrame,
  PluginViewsNav,
  parseLayout,
  useDockLayout,
} from "../src/web/PluginDock.js";
import { updateLocation } from "../src/web/router.js";

const ORIGIN = "http://127.0.0.1:4100";

function plugin(overrides: Partial<PluginSummary> = {}): PluginSummary {
  return {
    source: { kind: "link" },
    mcp: [],
    automatic: [],
    name: "notes",
    path: "/srv/plugins/notes",
    command: ["node", "server.mjs"],
    access: "read",
    events: [],
    server: "running",
    problem: null,
    views: [
      { path: "/list", title: "List" },
      { path: "/edit", title: "Edit" },
    ],
    origin: ORIGIN,
    renderers: [],
    schedules: [],
    ...overrides,
  };
}

function Harness({
  plugins,
  sessionId = null,
  space = 800,
}: {
  plugins: PluginSummary[] | null;
  sessionId?: string | null;
  space?: number;
}) {
  const [layout, actions] = useDockLayout();
  return (
    <>
      <PluginViewsNav
        plugins={plugins}
        layout={layout}
        onToggle={actions.toggle}
      />
      <PluginDock
        plugins={plugins}
        layout={layout}
        actions={actions}
        sessionId={sessionId}
        space={space}
      />
    </>
  );
}

const tabs = () =>
  screen.queryAllByRole("tab").map((tab) => tab.textContent ?? "");

beforeEach(() => {
  window.localStorage.clear();
  window.innerWidth = 1600;
});
afterEach(cleanup);

describe("プラグインの画面のペイン", () => {
  it("左の欄から開閉し、タブを並べ替え、配置をブラウザーに保存する", () => {
    render(<Harness plugins={[plugin()]} />);
    expect(screen.queryByRole("complementary", { name: "Plugin pane" })).toBe(
      null,
    );
    fireEvent.click(screen.getByRole("button", { name: /List/ }));
    fireEvent.click(screen.getByRole("button", { name: /Edit/ }));
    expect(tabs()).toEqual(["List", "Edit"]);
    expect(
      screen.getByRole("tab", { name: "Edit" }).getAttribute("aria-selected"),
    ).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Move Edit left" }));
    expect(tabs()).toEqual(["Edit", "List"]);

    cleanup();
    render(<Harness plugins={[plugin()]} />);
    expect(tabs()).toEqual(["Edit", "List"]);
    expect(
      screen
        .getByRole("button", { name: /List/, pressed: true })
        .getAttribute("aria-pressed"),
    ).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Close Edit" }));
    expect(tabs()).toEqual(["List"]);
    expect(
      screen.getByRole("tab", { name: "List" }).getAttribute("aria-selected"),
    ).toBe("true");
    fireEvent.click(
      screen.getByRole("button", { name: /List/, pressed: true }),
    );
    expect(tabs()).toEqual([]);
  });

  it("左端の境目を左へ動かすほど広げ、範囲に収める", () => {
    render(<Harness plugins={[plugin()]} />);
    fireEvent.click(screen.getByRole("button", { name: /List/ }));
    const separator = screen.getByRole("separator", {
      name: "Resize plugin pane",
    });
    fireEvent.pointerDown(separator, { button: 0, clientX: 1000 });
    fireEvent.pointerMove(separator, { clientX: 900 });
    expect(separator.getAttribute("aria-valuenow")).toBe(
      String(DOCK_WIDTH.initial + 100),
    );
    // 使える幅（800）より広くは描かない
    fireEvent.pointerMove(separator, { clientX: -5000 });
    expect(separator.getAttribute("aria-valuenow")).toBe("800");
    fireEvent.pointerUp(separator);
    fireEvent.keyDown(separator, { key: "ArrowRight" });
    expect(separator.getAttribute("aria-valuenow")).toBe("784");
  });

  it("右に収まらないときは、幅を変える境目を出さない", () => {
    render(<Harness plugins={[plugin()]} space={DOCK_WIDTH.min - 1} />);
    fireEvent.click(screen.getByRole("button", { name: /List/ }));
    expect(screen.queryByRole("separator")).toBe(null);
  });

  it("左の欄と会話の画面を残した幅を、右のペインに使う", () => {
    // 窓 1200、左の欄 288、会話の画面 480 を残すと、432
    expect(dockSpace(1200, 288)).toBe(432);
    expect(dockShownWidth(900, dockSpace(1200, 288))).toBe(432);
    expect(dockShownWidth(300, dockSpace(1200, 288))).toBe(300);
    // 狭い窓では、左の欄も縮んだ幅で数える
    expect(dockSpace(900, 560)).toBe(900 - 480 - 420);
  });

  it("タブを並べ替えても、画面の iframe を動かさない", () => {
    render(<Harness plugins={[plugin()]} />);
    fireEvent.click(screen.getByRole("button", { name: /List/ }));
    fireEvent.click(screen.getByRole("button", { name: /Edit/ }));
    const before = [...document.querySelectorAll("iframe")];
    fireEvent.click(screen.getByRole("button", { name: "Move Edit left" }));
    const after = [...document.querySelectorAll("iframe")];
    expect(after).toEqual(before);
    expect(tabs()).toEqual(["Edit", "List"]);
  });

  it("一覧を読めるまでは、画面がないと言わずに読み込み中と出す", () => {
    window.localStorage.setItem(
      "tako.pluginDock",
      JSON.stringify({
        open: [{ plugin: "notes", path: "/list" }],
        active: "notes/list",
        width: 400,
      }),
    );
    const { rerender } = render(<Harness plugins={null} />);
    expect(screen.getByText("Loading…")).toBeDefined();
    expect(screen.queryByText(/no longer has this view/)).toBe(null);
    rerender(<Harness plugins={[]} />);
    expect(
      screen.getByText("The plugin notes no longer has this view."),
    ).toBeDefined();
  });

  it("サーバーが動いていない画面と、宣言から消えた画面は、iframe の代わりに理由を出す", () => {
    window.localStorage.setItem(
      "tako.pluginDock",
      JSON.stringify({
        open: [
          { plugin: "notes", path: "/list" },
          { plugin: "gone", path: "/" },
        ],
        active: "notes/list",
        width: 400,
      }),
    );
    const { rerender } = render(
      <Harness plugins={[plugin({ origin: null, server: "starting" })]} />,
    );
    expect(
      screen.getByText("The server of the plugin notes is not running."),
    ).toBeDefined();
    expect(document.querySelector("iframe")).toBe(null);
    fireEvent.click(screen.getByRole("tab", { name: "/" }));
    expect(
      screen.getByText("The plugin gone no longer has this view."),
    ).toBeDefined();
    rerender(
      <Harness
        plugins={[
          plugin({ origin: null, server: "failed", problem: "落ちた" }),
        ]}
      />,
    );
    fireEvent.click(screen.getByRole("tab", { name: "List" }));
    expect(screen.getByText("落ちた")).toBeDefined();
  });

  it("壊れた保存は捨てて、空から始める", () => {
    expect(parseLayout("{")).toEqual({
      open: [],
      active: null,
      width: DOCK_WIDTH.initial,
    });
    expect(
      parseLayout(
        JSON.stringify({
          open: [{ plugin: "a", path: "/x" }, { plugin: 1 }],
          active: "missing",
          width: 99999,
        }),
      ),
    ).toEqual({
      open: [{ plugin: "a", path: "/x" }],
      active: "a/x",
      width: DOCK_WIDTH.max,
    });
  });
});

describe("プラグインの画面への tako:init", () => {
  function frameWindow() {
    const frame = document.querySelector("iframe");
    if (!frame?.contentWindow) throw new Error("iframe がありません");
    return { frame, window: frame.contentWindow };
  }

  it("プラグインのオリジンへ送り、オリジンと送り元の窓が合う tako:ready にだけ答える", () => {
    render(
      <PluginFrame
        plugin="notes"
        origin={ORIGIN}
        path="/list"
        title="List"
        sessionId="s1"
        hidden={false}
      />,
    );
    const { frame, window: child } = frameWindow();
    expect(frame.getAttribute("src")).toBe(`${ORIGIN}/list`);
    expect(frame.getAttribute("sandbox")).toBe(
      "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox",
    );
    const post = vi.spyOn(child, "postMessage");
    fireEvent.load(frame);
    expect(post).toHaveBeenCalledTimes(1);
    const [message, target] = post.mock.calls[0] as [unknown, string];
    // 画面がほかのサイトへ移ったら、ブラウザーが届けない
    expect(target).toBe(ORIGIN);
    expect(isTakoInitMessage(message)).toBe(true);
    expect(message).toMatchObject({ sessionId: "s1", theme: "light" });

    post.mockClear();
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { type: "tako:ready" },
          origin: "https://evil.example",
          source: child,
        }),
      );
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { type: "tako:ready" },
          origin: ORIGIN,
          source: window,
        }),
      );
    });
    expect(post).not.toHaveBeenCalled();
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { type: "tako:ready" },
          origin: ORIGIN,
          source: child,
        }),
      );
    });
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("開いているセッションが変わると、送り直す", () => {
    const { rerender } = render(
      <PluginFrame
        plugin="notes"
        origin={ORIGIN}
        path="/list"
        title="List"
        sessionId="s1"
        sessionCwd="/srv/a"
        hidden={false}
      />,
    );
    const post = vi.spyOn(frameWindow().window, "postMessage");
    rerender(
      <PluginFrame
        plugin="notes"
        origin={ORIGIN}
        path="/list"
        title="List"
        sessionId="s2"
        sessionCwd="/srv/b"
        hidden={false}
      />,
    );
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0]?.[0]).toMatchObject({
      sessionId: "s2",
      sessionCwd: "/srv/b",
    });
  });
});

describe("プラグインの画面の場所", () => {
  const KEY = "notes/list";
  afterEach(() => window.history.replaceState(null, "", "/"));

  // 本物の popstate では、受け取り口を 1 つ呼ぶたびに React が描き直す
  let redraw = () => {};
  const onPopState = () => redraw();
  beforeEach(() => window.addEventListener("popstate", onPopState));
  afterEach(() => window.removeEventListener("popstate", onPopState));

  function setUp(hidden = false) {
    const onLocate = vi.fn((location: string, replace: boolean) => {
      updateLocation({ params: { [KEY]: location } }, { replace });
    });
    function Host() {
      const [, setCount] = useState(0);
      redraw = () => flushSync(() => setCount((count) => count + 1));
      return (
        <PluginFrame
          plugin="notes"
          origin={ORIGIN}
          path="/list"
          title="List"
          sessionId={null}
          hidden={hidden}
          onLocate={(location, replace) => onLocate(location, replace)}
        />
      );
    }
    render(<Host />);
    const child = document.querySelector("iframe")?.contentWindow;
    if (!child) throw new Error("iframe がありません");
    const post = vi.spyOn(child, "postMessage");
    const receive = (data: object, origin = ORIGIN) =>
      act(() => {
        window.dispatchEvent(
          new MessageEvent("message", { data, origin, source: child }),
        );
      });
    const locate = (location: string, replace = false) =>
      receive({ type: "tako:locate", version: 1, location, replace });
    const back = () =>
      act(async () => {
        window.history.back();
        await new Promise((resolve) =>
          window.addEventListener("popstate", resolve, { once: true }),
        );
      });
    return { onLocate, post, receive, locate, back };
  }

  it("尋ねた画面に、URL に書かれた場所をプラグインのオリジンへ渡す", () => {
    window.history.replaceState(null, "", "/?notes%2Flist=path%3Da");
    const { post, receive } = setUp();
    receive({ type: "tako:location-request" }, "https://evil.example");
    expect(post).not.toHaveBeenCalled();
    receive({ type: "tako:location-request" });
    expect(post.mock.calls).toEqual([
      [{ type: "tako:location", version: 1, location: "path=a" }, ORIGIN],
    ]);
  });

  it("戻ると、前の場所を渡す。画面が書いた場所は渡し返さない", async () => {
    const { post, locate, back } = setUp();
    locate("path=a", true);
    locate("path=b");
    expect(post).not.toHaveBeenCalled();
    updateLocation({ page: { view: "schedules" } });
    await back();
    expect(post).not.toHaveBeenCalled();
    await back();
    expect(post.mock.calls).toEqual([
      [{ type: "tako:location", version: 1, location: "path=a" }, ORIGIN],
    ]);
  });

  it("裏にある画面には履歴を増やさせず、長すぎる場所は捨てる", () => {
    const { onLocate, locate } = setUp(true);
    locate("path=b");
    expect(onLocate.mock.calls).toEqual([["path=b", true]]);
    locate("あ".repeat(500));
    locate("'".repeat(1400));
    expect(onLocate).toHaveBeenCalledTimes(1);
  });
});

describe("プラグインの画面からの文", () => {
  afterEach(() => vi.unstubAllGlobals());

  async function sendFrom(options: {
    /** 送る文。省くと、開いているセッションへの文。 */
    message?: { type: string } & Record<string, unknown>;
    result?: unknown;
    onOpenSession?: (sessionId: string) => void;
    sessionId: string | null;
    active: boolean;
    focused?: boolean;
    hidden?: boolean;
    status?: "ok" | "error";
  }) {
    const requests: unknown[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      const request = JSON.parse(String(init.body));
      requests.push({ method: request.method, params: request.params });
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: request.id,
          ...(options.status === "error"
            ? { error: { code: -32000, message: "stopped" } }
            : { result: options.result ?? { ok: true } }),
        }),
        { headers: { "content-type": "application/json" } },
      );
    });
    Object.defineProperty(navigator, "userActivation", {
      value: { isActive: options.active },
      configurable: true,
    });
    render(
      <PluginFrame
        plugin="notes"
        origin={ORIGIN}
        path="/list"
        title="List"
        sessionId={options.sessionId}
        hidden={options.hidden ?? false}
        onOpenSession={options.onOpenSession}
      />,
    );
    const frame = document.querySelector("iframe");
    if (options.focused ?? true) frame?.focus();
    const child = frame?.contentWindow;
    if (!child) throw new Error("iframe がありません");
    const post = vi.spyOn(child, "postMessage");
    const message = options.message ?? { type: "tako:message", text: "hi" };
    window.dispatchEvent(
      new MessageEvent("message", {
        data: { version: 1, id: "1", ...message },
        origin: ORIGIN,
        source: child,
      }),
    );
    if (options.onOpenSession) return { requests };
    await vi.waitFor(() =>
      expect(post).toHaveBeenLastCalledWith(
        expect.objectContaining({ type: `${message.type}-result`, id: "1" }),
        ORIGIN,
      ),
    );
    const [answer] = post.mock.calls.at(-1) as unknown as [
      { sent?: boolean; sessionId?: string | null },
    ];
    const { sent, sessionId } = answer;
    return sent === undefined ? { sessionId, requests } : { sent, requests };
  }

  it("利用者が操作した直後の文を、開いているセッションへ送る", async () => {
    expect(await sendFrom({ sessionId: "s1", active: true })).toEqual({
      sent: true,
      requests: [
        {
          method: "session.appMessage",
          params: { sessionId: "s1", plugin: "notes", tool: null, text: "hi" },
        },
      ],
    });
  });

  it("操作のない文と、セッションのないときの文は送らない", async () => {
    expect(await sendFrom({ sessionId: "s1", active: false })).toEqual({
      sent: false,
      requests: [],
    });
    cleanup();
    expect(await sendFrom({ sessionId: null, active: true })).toEqual({
      sent: false,
      requests: [],
    });
  });

  it("ほかの場所を操作しているときと、裏にある画面からの文は送らない", async () => {
    const unsent = { sent: false, requests: [] };
    expect(
      await sendFrom({ sessionId: "s1", active: true, focused: false }),
    ).toEqual(unsent);
    cleanup();
    expect(
      await sendFrom({ sessionId: "s1", active: true, hidden: true }),
    ).toEqual(unsent);
  });

  const CONVERSE = {
    type: "tako:converse",
    text: "hi",
    conversation: { key: "a.md", cwd: "/work", title: "A" },
  };

  it("鍵ごとの会話への文は、セッションを開いていなくても送り、送った先を答える", async () => {
    expect(
      await sendFrom({
        message: CONVERSE,
        result: { sessionId: "s9" },
        sessionId: null,
        active: true,
      }),
    ).toEqual({
      sessionId: "s9",
      requests: [
        {
          method: "session.converse",
          params: {
            plugin: "notes",
            key: "a.md",
            cwd: "/work",
            title: "A",
            text: "hi",
          },
        },
      ],
    });
  });

  it("鍵ごとの会話への文も、操作のないときは送らず、断られたら送れなかったと答える", async () => {
    expect(
      await sendFrom({ message: CONVERSE, sessionId: "s1", active: false }),
    ).toEqual({ sessionId: null, requests: [] });
    cleanup();
    expect(
      await sendFrom({
        message: CONVERSE,
        sessionId: "s1",
        active: true,
        status: "error",
      }),
    ).toMatchObject({ sessionId: null });
  });

  it("利用者が操作した直後だけ、画面が頼んだセッションを開く", async () => {
    const onOpenSession = vi.fn();
    const open = {
      message: { type: "tako:open-session", sessionId: "s9" },
      sessionId: null,
      onOpenSession,
    };
    await sendFrom({ ...open, active: false });
    expect(onOpenSession).not.toHaveBeenCalled();
    cleanup();
    await sendFrom({ ...open, active: true });
    expect(onOpenSession.mock.calls).toEqual([["s9"]]);
  });

  it("セッションが断ったら、送れなかったと答える", async () => {
    const { sent } = await sendFrom({
      sessionId: "s1",
      active: true,
      status: "error",
    });
    expect(sent).toBe(false);
  });
});

describe("読み込めなかったプラグイン", () => {
  it("セッションの状態の pluginErrors を、会話の上に出す", () => {
    const noop = () => {};
    render(
      <Conversation
        snapshot={sampleSnapshot({
          pluginErrors: [{ path: "/srv/plugins/x", message: "broken" }],
        })}
        branches={[]}
        actions={{
          onSend: noop,
          onShell: noop,
          onStopShell: noop,
          onInterrupt: noop,
          onModeChange: noop,
          onModelChange: noop,
          onResume: noop,
          onAnswer: noop,
          onFork: noop,
          onStopTask: noop,
          onSwitch: noop,
          onClose: noop,
          onRename: noop,
          onLoadStatus: async () => ({
            model: null,
            claudeCodeVersion: null,
            account: null,
          }),
          onLoadCommands: async () => [],
        }}
      />,
    );
    expect(
      screen.getByText(
        "A plugin could not be loaded in this session: /srv/plugins/x (broken)",
      ),
    ).toBeDefined();
  });
});
