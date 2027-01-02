// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PluginSummary } from "../src/shared/rpc-contract.js";
import { PluginPanels } from "../src/web/PluginPanels.js";
import { SESSIONS_TAB, TabBar } from "../src/web/TabBar.js";
import { moved, swapStep } from "../src/web/tabDrag.js";
import { parseTabs, reorder, tabsOf, useTabs } from "../src/web/useTabs.js";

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
  initial = null,
}: {
  plugins: PluginSummary[] | null;
  initial?: string | null;
}) {
  const [active, setActive] = useState<string | null>(initial);
  const { tabs, panels, move, setShown } = useTabs(plugins, active);
  return (
    <>
      <TabBar
        tabs={[
          { key: SESSIONS_TAB, title: "Sessions", plugin: null },
          ...tabs.map(({ key, title, plugin }) => ({ key, title, plugin })),
        ]}
        active={active ?? SESSIONS_TAB}
        onSelect={(key) => setActive(key === SESSIONS_TAB ? null : key)}
        onMove={move}
      />
      <button type="button" onClick={() => setShown("notes", false)}>
        hide notes
      </button>
      <PluginPanels
        plugins={plugins}
        panels={panels}
        active={active}
        sessionId={null}
      />
    </>
  );
}

const tabs = () =>
  screen.queryAllByRole("tab").map((tab) => tab.textContent?.trim());
const tab = (name: string) => screen.getByRole("tab", { name });
const selected = () =>
  screen.queryByRole("tab", { selected: true })?.textContent?.trim();
const frames = () => [...document.querySelectorAll("iframe")];

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** jsdom は配置を計算しないので、幅 100 のタブが隙間なく並ぶとみなす。 */
function layOutTabs(): HTMLElement {
  const row = screen.getByRole("tablist");
  row.setPointerCapture = () => {};
  for (const item of screen.getAllByRole("tab"))
    Object.defineProperties(item, {
      offsetWidth: { configurable: true, get: () => 100 },
      offsetLeft: {
        configurable: true,
        get: () => screen.getAllByRole("tab").indexOf(item) * 100,
      },
    });
  return row;
}

describe("タブ列", () => {
  it("プラグインの画面をすべて並べ、選んだことのある画面だけを読み込む", () => {
    render(<Harness plugins={[plugin()]} />);
    expect(tabs()).toEqual(["Sessions", "List", "Edit"]);
    expect(selected()).toBe("Sessions");
    expect(frames()).toEqual([]);
    fireEvent.click(tab("Edit"));
    expect(selected()).toBe("Edit");
    const [edit] = frames();
    fireEvent.click(tab("List"));
    expect(frames()).toHaveLength(2);
    // 裏に回した画面も、読み込んだまま残す
    expect(frames()).toContain(edit);
    expect(screen.getAllByRole("tabpanel")).toHaveLength(1);
  });

  it("Alt と左右の矢印で並べ替え、保存する。画面の iframe は動かさない", () => {
    render(<Harness plugins={[plugin()]} />);
    fireEvent.click(tab("List"));
    fireEvent.click(tab("Edit"));
    const before = frames();
    tab("Edit").focus();
    fireEvent.keyDown(tab("Edit"), { key: "ArrowLeft", altKey: true });
    expect(tabs()).toEqual(["Sessions", "Edit", "List"]);
    expect(document.activeElement).toBe(tab("Edit"));
    expect(frames()).toEqual(before);
    // 会話の画面は先頭から動かさず、その前にも入れない
    fireEvent.keyDown(tab("Edit"), { key: "ArrowLeft", altKey: true });
    fireEvent.keyDown(tab("Sessions"), { key: "ArrowRight", altKey: true });
    expect(tabs()).toEqual(["Sessions", "Edit", "List"]);

    cleanup();
    render(<Harness plugins={[plugin()]} />);
    expect(tabs()).toEqual(["Sessions", "Edit", "List"]);
  });

  it("左右の矢印、Home、End で選ぶタブを移り、Tab キーで止まるのは選んだタブだけにする", () => {
    render(<Harness plugins={[plugin()]} />);
    fireEvent.keyDown(tab("Sessions"), { key: "ArrowRight" });
    expect(selected()).toBe("List");
    expect(document.activeElement).toBe(tab("List"));
    fireEvent.keyDown(tab("List"), { key: "End" });
    expect(selected()).toBe("Edit");
    fireEvent.keyDown(tab("Edit"), { key: "ArrowRight" });
    expect(selected()).toBe("Edit");
    fireEvent.keyDown(tab("Edit"), { key: "Home" });
    expect(selected()).toBe("Sessions");
    expect(
      screen.getAllByRole("tab").filter((item) => item.tabIndex === 0),
    ).toEqual([tab("Sessions")]);
  });

  it("引いて並べ替え、引いた直後の押下ではタブを選ばない", () => {
    render(<Harness plugins={[plugin()]} />);
    const row = layOutTabs();
    fireEvent.pointerDown(tab("List"), { button: 0, clientX: 150 });
    fireEvent.pointerMove(row, { buttons: 1, clientX: 153 });
    expect(tab("List").dataset.dragging).toBeUndefined();
    fireEvent.pointerMove(row, { buttons: 1, clientX: 190 });
    expect(tab("List").dataset.dragging).toBe("");
    expect(tabs()).toEqual(["Sessions", "List", "Edit"]);
    fireEvent.pointerMove(row, { buttons: 1, clientX: 210 });
    expect(tabs()).toEqual(["Sessions", "Edit", "List"]);
    fireEvent.pointerUp(row);
    expect(tab("List").dataset.dragging).toBeUndefined();
    fireEvent.click(tab("List"));
    expect(selected()).toBe("Sessions");
    fireEvent.click(tab("List"));
    expect(selected()).toBe("List");
  });

  it("引いたあと、キーでの最初の押下でタブを選ぶ", async () => {
    render(<Harness plugins={[plugin()]} />);
    const row = layOutTabs();
    fireEvent.pointerDown(tab("List"), { button: 0, clientX: 150 });
    fireEvent.pointerMove(row, { buttons: 1, clientX: 210 });
    fireEvent.pointerUp(row);
    await new Promise((resolve) => setTimeout(resolve));
    fireEvent.click(tab("List"));
    expect(selected()).toBe("List");
  });

  it("引いている間は、選んだタブへ列を送らない", () => {
    render(<Harness plugins={[plugin()]} />);
    const row = layOutTabs();
    const scrollTo = vi.fn();
    (row.parentElement as HTMLElement).scrollTo = scrollTo;
    fireEvent.pointerDown(tab("List"), { button: 0, clientX: 150 });
    fireEvent.pointerMove(row, { buttons: 1, clientX: 210 });
    expect(tabs()).toEqual(["Sessions", "Edit", "List"]);
    expect(scrollTo).not.toHaveBeenCalled();
    fireEvent.pointerUp(row);
    fireEvent.keyDown(tab("List"), { key: "ArrowLeft", altKey: true });
    // 動かしたタブが見えるところへ送る
    expect(scrollTo.mock.lastCall?.[0]).toMatchObject({ left: 150 });
  });

  it("タブを選んだとき、地を滑らせて移す", () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(private readonly notify: () => void) {}
        // ブラウザーは、監視を始めた直後にも 1 度知らせる
        observe() {
          this.notify();
        }
        disconnect() {}
      },
    );
    render(<Harness plugins={[plugin()]} />);
    const ink = document.querySelector(".tab-ink");
    expect(ink?.hasAttribute("data-still")).toBe(true);
    fireEvent.click(tab("List"));
    expect(ink?.hasAttribute("data-still")).toBe(false);
  });

  it("列の外でボタンを離したあとは、上を通っても並べ替えない", () => {
    render(<Harness plugins={[plugin()]} />);
    fireEvent.pointerDown(tab("List"), { button: 0, clientX: 150 });
    fireEvent.pointerMove(screen.getByRole("tablist"), { clientX: 400 });
    expect(tab("List").dataset.dragging).toBeUndefined();
    expect(tabs()).toEqual(["Sessions", "List", "Edit"]);
  });

  it("出さない設定のプラグインは、前に出している画面だけを残す", () => {
    render(<Harness plugins={[plugin()]} initial="notes/list" />);
    fireEvent.click(screen.getByRole("button", { name: "hide notes" }));
    expect(tabs()).toEqual(["Sessions", "List"]);
    fireEvent.click(tab("Sessions"));
    expect(tabs()).toEqual(["Sessions"]);
    expect(frames()).toEqual([]);
  });
});

it("ほかのブラウザーのタブで変えた並び順と出す設定を、タブを選んでも書き戻さない", () => {
  const saved = () =>
    JSON.parse(window.localStorage.getItem("tako.tabs") ?? "{}");
  render(<Harness plugins={[plugin()]} />);
  const other = { order: ["notes/edit", "notes/list"], hidden: ["db"] };
  window.localStorage.setItem(
    "tako.tabs",
    JSON.stringify({ ...other, active: null }),
  );
  fireEvent.click(tab("List"));
  expect(saved()).toEqual({ ...other, active: "notes/list" });
  fireEvent.click(screen.getByRole("button", { name: "hide notes" }));
  expect(saved().hidden).toEqual(["db", "notes"]);
  expect(saved().order).toEqual(other.order);
});

describe("プラグインの画面の中身", () => {
  it("一覧を読めるまでは、画面がないと言わずに読み込み中と出す", () => {
    const { rerender } = render(
      <Harness plugins={null} initial="notes/list" />,
    );
    expect(screen.getByText("Loading…")).toBeDefined();
    expect(screen.queryByText(/no longer has this view/)).toBe(null);
    rerender(<Harness plugins={[]} initial="notes/list" />);
    expect(
      screen.getByText("The plugin notes no longer has this view."),
    ).toBeDefined();
  });

  it("サーバーが動いていない画面は、iframe の代わりに理由を出す", () => {
    const { rerender } = render(
      <Harness
        plugins={[plugin({ origin: null, server: "starting" })]}
        initial="notes/list"
      />,
    );
    expect(
      screen.getByText("The server of the plugin notes is not running."),
    ).toBeDefined();
    expect(frames()).toEqual([]);
    rerender(
      <Harness
        plugins={[
          plugin({ origin: null, server: "failed", problem: "落ちた" }),
        ]}
        initial="notes/list"
      />,
    );
    expect(screen.getByText("落ちた")).toBeDefined();
  });
});

describe("タブ列の計算", () => {
  it("隣のタブの幅の半分を越えたら入れ替える。動かせないタブとは入れ替えない", () => {
    const widths = [100, 80, 120];
    expect(swapStep(widths, 1, 60, 1)).toBe(0);
    expect(swapStep(widths, 1, 61, 1)).toBe(1);
    expect(swapStep(widths, 1, -500, 1)).toBe(0);
    expect(swapStep(widths, 2, -41, 1)).toBe(-1);
    expect(swapStep(widths, 2, 500, 1)).toBe(0);
    expect(moved(["a", "b", "c"], 2, -1)).toEqual(["a", "c", "b"]);
  });

  it("タブ列に出ていない画面の位置を変えずに並べ替える", () => {
    expect(reorder(["a", "hidden", "b", "c"], ["c", "a", "b"])).toEqual([
      "c",
      "hidden",
      "a",
      "b",
    ]);
  });

  it("保存した順に並べ、初めて見る画面を後ろに足す", () => {
    expect(
      tabsOf(
        [plugin(), plugin({ name: "other" })],
        { order: ["other/edit", "gone/", "notes/edit"], hidden: [] },
        null,
      ).map(({ key }) => key),
    ).toEqual(["other/edit", "notes/edit", "notes/list", "other/list"]);
  });

  it("壊れた保存は捨てる", () => {
    const empty = { order: [], hidden: [], active: null };
    expect(parseTabs(null)).toEqual(empty);
    expect(parseTabs("{")).toEqual(empty);
    expect(parseTabs('{"order":[1,"a/x"],"hidden":3,"active":{}}')).toEqual({
      ...empty,
      order: ["a/x"],
    });
  });

  it("右のペインに開いていた画面の順と、前に出していた画面を引き継ぐ", () => {
    const dock = JSON.stringify({
      open: [{ plugin: "b", path: "/y" }, null, { plugin: "a", path: "/x" }],
      active: "a/x",
      width: 400,
    });
    expect(parseTabs(null, dock)).toEqual({
      order: ["b/y", "a/x"],
      hidden: [],
      active: "a/x",
    });
    expect(parseTabs('{"order":[]}', dock).order).toEqual([]);
  });
});
