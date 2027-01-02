// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { TAKO_POINT_RESULT } from "@yuske-nakajima/tako-plugin-kit";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PluginSummary } from "../src/shared/rpc-contract.js";
import { POINT_STEP_TIMEOUT_MS } from "../src/web/PluginFrame.js";
import { PluginPanels } from "../src/web/PluginPanels.js";
import { viewKey } from "../src/web/plugins.js";
import { dispatchServerEvent } from "../src/web/server-events.js";
import { pointView, usePointing } from "../src/web/usePointing.js";
import { useTabs } from "../src/web/useTabs.js";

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
  sessionId = "s1",
  chatSessionId = null,
}: {
  plugins: PluginSummary[];
  sessionId?: string;
  chatSessionId?: string | null;
}) {
  const [active, setActive] = useState<string | null>(null);
  const tabs = useTabs(plugins, active);
  const pointing = usePointing({
    sessionId,
    chatSessionId,
    plugins,
    views: { open: tabs.tabs, active },
    show: (view) => {
      tabs.setShown(view.plugin, true);
      setActive(viewKey(view));
    },
  });
  return (
    <>
      <output>{active}</output>
      <button type="button" onClick={() => setActive(null)}>
        leave
      </button>
      <PluginPanels
        plugins={plugins}
        panels={tabs.panels}
        active={active}
        sessionId={sessionId}
        point={pointing.pending}
        onPointed={pointing.finish}
      />
    </>
  );
}

function pointEvent(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    type: "point",
    requestId: "r1",
    sessionId: "s1",
    plugin: "notes",
    target: "intro",
    style: "trace",
    message: "ここから",
    navigate: "notes.navigate",
    highlight: "notes.highlight",
    ...overrides,
  });
}

let answers: unknown[];

beforeEach(() => {
  window.localStorage.clear();
  answers = [];
  vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
    const request = JSON.parse(init.body) as {
      id: number;
      method: string;
      params: unknown;
    };
    if (request.method === "plugin.pointed") {
      const { connectionId, ...answer } = request.params as {
        connectionId: string;
      };
      answers.push(connectionId === "c1" ? answer : { connectionId });
    }
    return Response.json({
      jsonrpc: "2.0",
      id: request.id,
      result: { ok: true },
    });
  });
  dispatchServerEvent(
    JSON.stringify({ type: "connection", connectionId: "c1" }),
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function frame(): { element: HTMLIFrameElement; window: Window } {
  const element = document.querySelector("iframe");
  if (!element?.contentWindow) throw new Error("iframe がありません");
  return { element, window: element.contentWindow };
}

function reply(source: Window, id: string, found: boolean | null) {
  act(() => {
    window.dispatchEvent(
      new MessageEvent("message", {
        data: { type: TAKO_POINT_RESULT, version: 1, id, found },
        origin: ORIGIN,
        source,
      }),
    );
  });
}

describe("pointView", () => {
  it("前に出している画面、なければタブ列で最初の画面、タブがなければ宣言の最初の画面を選ぶ", () => {
    const notes = plugin();
    expect(pointView(notes, { open: [], active: null })).toEqual({
      plugin: "notes",
      path: "/list",
    });
    expect(
      pointView(notes, {
        open: [
          { plugin: "notes", path: "/list" },
          { plugin: "notes", path: "/edit" },
        ],
        active: "notes/edit",
      }),
    ).toEqual({ plugin: "notes", path: "/edit" });
    expect(
      pointView(notes, {
        open: [
          { plugin: "notes", path: "/edit" },
          { plugin: "notes", path: "/list" },
        ],
        active: null,
      }),
    ).toEqual({ plugin: "notes", path: "/edit" });
    expect(
      pointView(plugin({ views: [] }), { open: [], active: null }),
    ).toBeNull();
  });
});

describe("指し示し", () => {
  it("裏にある画面を前に出し、navigate と highlight の順に画面へ頼んで、shown と答える", async () => {
    render(<Harness plugins={[plugin()]} />);
    expect(screen.getByRole("status").textContent).toBe("");
    act(() => dispatchServerEvent(pointEvent()));
    expect(screen.getByRole("status").textContent).toBe("notes/list");
    const { element, window: child } = frame();
    const post = vi.spyOn(child, "postMessage");
    act(() => {
      element.dispatchEvent(new Event("load"));
    });
    const sent = () =>
      post.mock.calls
        .map(([data]) => data as { type: string })
        .filter((data) => data.type === "tako:point");
    expect(sent()).toEqual([
      {
        type: "tako:point",
        version: 1,
        id: "r1:navigate",
        method: "notes.navigate",
        kind: "navigate",
        target: "intro",
        style: "trace",
        message: "ここから",
      },
    ]);
    expect(
      post.mock.calls.every(([, target]) => (target as unknown) === ORIGIN),
    ).toBe(true);
    // ほかの窓からの答えは受けない
    reply(window, "r1:navigate", true);
    expect(sent()).toHaveLength(1);
    reply(child, "r1:navigate", true);
    await vi.waitFor(() =>
      expect(sent().at(-1)).toMatchObject({
        id: "r1:highlight",
        method: "notes.highlight",
        kind: "highlight",
      }),
    );
    reply(child, "r1:highlight", true);
    await vi.waitFor(() =>
      expect(answers).toEqual([
        { requestId: "r1", result: "shown", reason: null },
      ]),
    );
  });

  it("チャットの会話からの依頼も受ける", async () => {
    render(<Harness plugins={[plugin()]} sessionId="s2" chatSessionId="s1" />);
    act(() => dispatchServerEvent(pointEvent({ navigate: null })));
    reply(frame().window, "r1:highlight", true);
    await vi.waitFor(() =>
      expect(answers).toEqual([
        { requestId: "r1", result: "shown", reason: null },
      ]),
    );
  });

  it("対象がなければ not-found、method を受け持たなければ unavailable と答える", async () => {
    render(<Harness plugins={[plugin()]} />);
    act(() => dispatchServerEvent(pointEvent({ navigate: null })));
    reply(frame().window, "r1:highlight", false);
    await vi.waitFor(() =>
      expect(answers).toEqual([
        { requestId: "r1", result: "not-found", reason: null },
      ]),
    );
    act(() =>
      dispatchServerEvent(pointEvent({ requestId: "r2", navigate: null })),
    );
    reply(frame().window, "r2:highlight", null);
    await vi.waitFor(() =>
      expect(answers.at(-1)).toMatchObject({
        requestId: "r2",
        result: "unavailable",
        reason: expect.stringContaining("notes.highlight"),
      }),
    );
  });

  it("画面が答えなければ、時間で unavailable と答える", async () => {
    vi.useFakeTimers();
    render(<Harness plugins={[plugin()]} />);
    act(() => dispatchServerEvent(pointEvent({ navigate: null })));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POINT_STEP_TIMEOUT_MS);
    });
    expect(answers).toEqual([
      {
        requestId: "r1",
        result: "unavailable",
        reason: expect.stringContaining("did not answer"),
      },
    ]);
  });

  it("ほかのセッションへの依頼には開いていないと答え、サーバーが動いていないプラグインには画面へ頼まずに答える", async () => {
    render(<Harness plugins={[plugin({ origin: null, server: "failed" })]} />);
    act(() => dispatchServerEvent(pointEvent({ sessionId: "other" })));
    act(() => dispatchServerEvent(pointEvent({ requestId: "r2" })));
    await vi.waitFor(() =>
      expect(answers).toEqual([
        { requestId: "r1", result: "not-open", reason: null },
        {
          requestId: "r2",
          result: "unavailable",
          reason: expect.stringContaining("not running"),
        },
      ]),
    );
    expect(document.querySelector("iframe")).toBeNull();
  });

  it("答える前に別のタブを開いたら、unavailable と答える", async () => {
    render(<Harness plugins={[plugin()]} />);
    act(() => dispatchServerEvent(pointEvent()));
    act(() => {
      screen.getByRole("button", { name: "leave" }).click();
    });
    await vi.waitFor(() =>
      expect(answers).toEqual([
        {
          requestId: "r1",
          result: "unavailable",
          reason: expect.stringContaining("moved away"),
        },
      ]),
    );
  });

  it("答える前に別のセッションを開いたら、unavailable と答える", async () => {
    const plugins = [plugin()];
    const { rerender } = render(<Harness plugins={plugins} />);
    act(() => dispatchServerEvent(pointEvent()));
    rerender(<Harness plugins={plugins} sessionId="s2" />);
    await vi.waitFor(() =>
      expect(answers).toEqual([
        {
          requestId: "r1",
          result: "unavailable",
          reason: expect.stringContaining("moved away"),
        },
      ]),
    );
  });

  it("新しい依頼が届いたら、前の依頼は unavailable と答えて終える", async () => {
    render(<Harness plugins={[plugin()]} />);
    act(() => dispatchServerEvent(pointEvent()));
    act(() => dispatchServerEvent(pointEvent({ requestId: "r2" })));
    await vi.waitFor(() =>
      expect(answers).toEqual([
        {
          requestId: "r1",
          result: "unavailable",
          reason: expect.stringContaining("newer"),
        },
      ]),
    );
  });
});
