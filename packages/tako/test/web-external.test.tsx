// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ExternalItem } from "../src/shared/external.js";
import { App } from "../src/web/App.js";
import { installFakeServer } from "../src/web/catalog/fakeServer.js";
import type { CallRecord } from "../src/web/catalog/messages.js";
import {
  appHandlers,
  sampleExternalQuestions,
  sampleExternalView,
} from "../src/web/catalog/samples.js";
import { dispatchServerEvent } from "../src/web/server-events.js";

let calls: CallRecord[];
let server: ReturnType<typeof installFakeServer>;
let items: ExternalItem[];

function start(layout: object = { open: false }) {
  window.localStorage.setItem("tako.chat", JSON.stringify(layout));
  server.use({
    ...appHandlers({ executable: "/bin/claude", state: { status: "idle" } }),
    "external.list": () => ({ items }),
    "external.respond": () => ({ ok: true as const }),
    "external.dismiss": () => ({ ok: true as const }),
  });
  render(<App />);
}

async function settled() {
  await waitFor(() =>
    expect(calls.some(({ method }) => method === "external.list")).toBe(true),
  );
  await act(async () => {});
}

async function arrive(next: ExternalItem[]) {
  await settled();
  items = next;
  await act(async () =>
    dispatchServerEvent(JSON.stringify({ type: "external" })),
  );
}

const feed = () =>
  screen.findByRole("region", { name: "From Claude outside tako" });
const paramsOf = (method: string) =>
  calls.filter((call) => call.method === method).map((call) => call.params);

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
  calls = [];
  items = [];
  server = installFakeServer((call) => calls.push(call));
});

afterEach(() => {
  cleanup();
  server.uninstall();
  vi.unstubAllGlobals();
});

it("届くとチャットを開いて出し、焦点を移さない", async () => {
  start();
  await arrive([sampleExternalView()]);
  expect(
    within(await feed()).getByRole("table", { hidden: true }),
  ).toBeDefined();
  expect(screen.getByRole("button", { name: "Close chat" })).toBeDefined();
  expect(document.activeElement).toBe(document.body);
});

it("届いて開いた欄では、利用者が続けるまで前の会話を動かさない", async () => {
  const saved = () =>
    JSON.parse(window.localStorage.getItem("tako.chat") ?? "{}").open;
  start({ open: false, sessionId: "s1" });
  await arrive([sampleExternalView()]);
  await feed();
  await act(async () => {});
  expect(paramsOf("chat.open")).toEqual([]);
  // 読み込み直したページでも、会話を動かさない
  expect(saved()).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Continue the chat" }));
  await waitFor(() =>
    expect(paramsOf("chat.open")).toEqual([{ sessionId: "s1" }]),
  );
  expect(saved()).toBe(true);
});

it("使っていた会話は、閉じたあとに届いて開いても残す", async () => {
  start({ open: true, sessionId: "s1" });
  await waitFor(() => expect(paramsOf("chat.open")).toHaveLength(1));
  fireEvent.click(screen.getByRole("button", { name: "Close chat" }));
  await arrive([sampleExternalView()]);
  await screen.findByRole("button", { name: "Close chat" });
  expect(
    screen.queryByRole("button", { name: "Continue the chat" }),
  ).toBeNull();
  expect(paramsOf("chat.open")).toHaveLength(1);
});

it("ページを読み込む前からあるものと、閉じた人には、開き直さない", async () => {
  items = [sampleExternalView()];
  start();
  await settled();
  expect(screen.getByRole("button", { name: "Open chat" })).toBeDefined();
  cleanup();
  calls = [];
  items = [];
  start();
  await arrive([sampleExternalView()]);
  fireEvent.click(await screen.findByRole("button", { name: "Close chat" }));
  await arrive([sampleExternalView()]);
  expect(screen.getByRole("button", { name: "Open chat" })).toBeDefined();
});

it("全体に重ねる窓では開かず、ボタンで知らせる", async () => {
  vi.stubGlobal("innerWidth", 375);
  start();
  await arrive([sampleExternalView()]);
  const button = await screen.findByRole("button", {
    name: "Open chat (something new to see)",
  });
  fireEvent.click(button);
  fireEvent.click(screen.getByRole("button", { name: "Close chat" }));
  expect(screen.getByRole("button", { name: "Open chat" })).toBeDefined();
  await arrive([sampleExternalView(), sampleExternalQuestions()]);
  await screen.findByRole("button", {
    name: "Open chat (1 waiting for your answer)",
  });
});

it("質問が待っているときにチャットを開いても、焦点は会話の入力欄に移す", async () => {
  items = [sampleExternalQuestions()];
  start();
  await settled();
  fireEvent.click(await screen.findByRole("button", { name: /Open chat/ }));
  await waitFor(() =>
    expect(document.activeElement).toBe(
      document.querySelector(".chat-body textarea"),
    ),
  );
});

it("質問に答える", async () => {
  start();
  await arrive([sampleExternalQuestions()]);
  const region = within(await feed());
  fireEvent.click(region.getByRole("radio", { name: /Blue/ }));
  fireEvent.click(region.getByRole("button", { name: "Answer" }));
  await waitFor(() =>
    expect(paramsOf("external.respond")).toEqual([
      { itemId: "e2", answers: { "Which color should I use?": "Blue" } },
    ]),
  );
});

it("答えない、消すを、サーバーに伝える", async () => {
  start();
  await arrive([sampleExternalQuestions()]);
  const region = within(await feed());
  fireEvent.click(region.getByRole("button", { name: "Do not answer" }));
  await waitFor(() =>
    expect(paramsOf("external.respond")).toEqual([
      { itemId: "e2", answers: null },
    ]),
  );
  fireEvent.click(region.getByRole("button", { name: "Dismiss" }));
  await waitFor(() =>
    expect(paramsOf("external.dismiss")).toEqual([{ itemId: "e2" }]),
  );
});

it("終わった質問は、答えか終わり方だけを出す", async () => {
  start();
  await arrive([
    sampleExternalQuestions({
      state: "answered",
      answers: { "Which color should I use?": "Blue" },
    }),
  ]);
  const region = within(await feed());
  expect(region.getByText("Blue")).toBeDefined();
  expect(region.queryByRole("button", { name: "Answer" })).toBeNull();
  await arrive([sampleExternalQuestions({ state: "canceled" })]);
  expect(region.getByText(/stopped waiting/)).toBeDefined();
});
