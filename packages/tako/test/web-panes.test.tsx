// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/web/App.js";
import { installFakeServer } from "../src/web/catalog/fakeServer.js";
import { appHandlers, samplePermission } from "../src/web/catalog/samples.js";
import { dockSpace } from "../src/web/PluginDock.js";
import { parseHidden } from "../src/web/panes.js";

let server: ReturnType<typeof installFakeServer>;

beforeEach(() => {
  window.localStorage.clear();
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
const main = () => document.querySelector("main") as HTMLElement;
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const press = (key: string, init: KeyboardEventInit = { ctrlKey: true }) =>
  fireEvent.keyDown(window, { key, ...init });

it("左の欄をボタンとキーで隠し、焦点と様子を残す", async () => {
  render(<App />);
  await screen.findByLabelText("Search sessions");
  fireEvent.click(button("Hide sidebar"));
  expect(sidebar().hidden).toBe(true);
  expect(document.activeElement).toBe(button("Show sidebar"));

  cleanup();
  render(<App />);
  expect(sidebar().hidden).toBe(true);
  press("b");
  expect(sidebar().hidden).toBe(false);
  press("b", { ctrlKey: true, shiftKey: true });
  expect(sidebar().hidden).toBe(false);
});

it("隠した一覧の検索に移ると、左の欄を出す", async () => {
  render(<App />);
  const search = await screen.findByLabelText("Search sessions");
  press("b");
  press("k");
  expect(sidebar().hidden).toBe(false);
  expect(document.activeElement).toBe(search);
});

it("プラグインの画面だけにし、元の様子に戻す", async () => {
  openNotes();
  render(<App />);
  await screen.findByLabelText("Search sessions");
  const panel = document.querySelector(".dock-panel");
  fireEvent.click(button("Show only the plugin pane"));
  expect(sidebar().hidden).toBe(true);
  expect(main().hasAttribute("inert")).toBe(true);
  expect(screen.queryByRole("separator", { name: /plugin/ })).toBeNull();
  // 画面を作り直すと、プラグインの iframe が読み直される
  expect(document.querySelector(".dock-panel")).toBe(panel);

  cleanup();
  render(<App />);
  expect(main().hasAttribute("inert")).toBe(true);
  fireEvent.click(button("Show the conversation again"));
  expect(sidebar().hidden).toBe(false);
  expect(main().hasAttribute("inert")).toBe(false);
});

it("広げる前に隠していた左の欄は、戻しても隠したままにする", async () => {
  openNotes();
  render(<App />);
  await screen.findByLabelText("Search sessions");
  press("b");
  fireEvent.click(button("Show only the plugin pane"));
  fireEvent.click(button("Show the conversation again"));
  expect(sidebar().hidden).toBe(true);
  // 広げたあとに出した左の欄は、戻しても出したままにする
  fireEvent.click(button("Show only the plugin pane"));
  press("b");
  expect(main().hasAttribute("inert")).toBe(true);
  fireEvent.click(button("Show the conversation again"));
  expect(sidebar().hidden).toBe(false);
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

it("会話の URL を新しく開いたときは、隠していた会話を出す", async () => {
  openNotes();
  window.localStorage.setItem(
    "tako.hiddenPanes",
    JSON.stringify({ sidebar: true, main: true, sidebarBefore: false }),
  );
  window.history.replaceState(null, "", "/sessions/s1");
  performance.getEntriesByType ??= () => [];
  const entries = vi.spyOn(performance, "getEntriesByType");
  entries.mockReturnValue([{ type: "navigate" }] as never);
  render(<App />);
  expect(main().hasAttribute("inert")).toBe(false);
  cleanup();
  entries.mockReturnValue([{ type: "reload" }] as never);
  render(<App />);
  expect(main().hasAttribute("inert")).toBe(true);
});

it("左の欄を隠すと、その幅を右のペインに使える", () => {
  expect(dockSpace(1200, null)).toBe(1200 - 480 - 44);
});

it("読めない記録は、すべて出した様子にする", () => {
  const shown = { sidebar: false, main: false, sidebarBefore: false };
  expect(parseHidden(null)).toEqual(shown);
  expect(parseHidden("{")).toEqual(shown);
  expect(parseHidden('{"main":1}')).toEqual(shown);
});
