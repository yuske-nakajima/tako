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
import { TAKO_READY, TAKO_VIEWING } from "@yuske-nakajima/tako-plugin-kit";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type {
  Chat,
  Entry,
  PluginSummary,
  RpcParams,
  SessionState,
} from "../src/shared/rpc-contract.js";
import { SHOW_TOOL } from "../src/shared/show-view.js";
import { App } from "../src/web/App.js";
import {
  type Handlers,
  installFakeServer,
} from "../src/web/catalog/fakeServer.js";
import type { CallRecord } from "../src/web/catalog/messages.js";
import {
  appHandlers,
  sampleExternalView,
  samplePlugin,
  sampleQuestion,
} from "../src/web/catalog/samples.js";
import { dispatchServerEvent } from "../src/web/server-events.js";
import { CHAT_WIDTH, chatPlace, parseChatLayout } from "../src/web/useChat.js";

const ORIGIN = "http://127.0.0.1:4100";
const REPO = "/srv/projects/graph";
const OTHER = "/srv/projects/other";

let calls: CallRecord[];
let server: ReturnType<typeof installFakeServer>;

const chat = (
  id: string,
  repository: string | null,
  waiting = false,
): Chat => ({
  id,
  title: `chat ${id}`,
  cwd: repository ?? "/srv/tako/chat",
  repository,
  status: "idle",
  waiting,
  usedAt: 0,
});
const plugin = (name: string): PluginSummary => ({
  ...samplePlugin(),
  name,
  server: "running",
  origin: ORIGIN,
  views: [{ path: "/", title: name }],
});

function start(
  options: {
    chats?: Chat[];
    state?: Partial<SessionState>;
    entries?: Entry[];
    referenced?: boolean;
    /** 会話のディレクトリーが残っているか。 */
    exists?: boolean;
    layout?: object;
  } = {},
) {
  window.localStorage.setItem(
    "tako.chat",
    JSON.stringify(options.layout ?? { open: true }),
  );
  window.localStorage.setItem(
    "tako.pluginDock",
    JSON.stringify({
      open: ["graph", "files"].map((name) => ({ plugin: name, path: "/" })),
      active: "graph/",
      width: 400,
    }),
  );
  const handlers = appHandlers({
    executable: "/usr/local/bin/claude",
    state: { status: "idle", ...options.state },
  });
  const get = handlers["session.get"];
  const used: Handlers = {
    ...handlers,
    "plugin.list": () => ({ plugins: [plugin("graph"), plugin("files")] }),
    "chat.list": () => ({ chats: options.chats ?? [] }),
    "chat.repository": ({ cwd }) => ({
      repository: options.exists === false ? null : cwd,
    }),
    "session.send": () => ({
      ok: true as const,
      referenced: options.referenced ?? true,
    }),
    ...(options.entries && get
      ? {
          "session.get": (params: RpcParams<"session.get">) => ({
            ...get(params),
            entries: options.entries ?? [],
          }),
        }
      : {}),
  };
  server.use(used);
  render(<App />);
  return used;
}

const paramsOf = (method: string) =>
  calls.filter((call) => call.method === method).map((call) => call.params);

async function post(
  name: string,
  data: object,
  { origin = ORIGIN, outside = false } = {},
) {
  const frame = (await screen.findByTitle(name)) as HTMLIFrameElement;
  act(() => {
    window.dispatchEvent(
      new MessageEvent("message", {
        data,
        origin,
        source: outside ? window : frame.contentWindow,
      }),
    );
  });
}
const viewing = (
  cwd: string | null,
  label: string | null,
  attributes = {},
) => ({
  type: TAKO_VIEWING,
  version: 1,
  cwd,
  selection: label && { label, attributes, text: `text of ${label}` },
});
const chip = (label: string) =>
  screen.queryByRole("button", { name: `Remove selection: ${label}` });

/** チャットの欄の入力欄に打って送る。 */
function say(text: string) {
  const box = screen.getByPlaceholderText("Message Claude");
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: "Enter", metaKey: true, ctrlKey: true });
}

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/");
  calls = [];
  server = installFakeServer((call) => calls.push(call));
});

afterEach(() => {
  cleanup();
  server.uninstall();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("見ている画面のディレクトリーで、選んだ内容を添えて始める", async () => {
  start();
  await post("graph", viewing(REPO, "a.ts", { file: "a.ts" }));
  expect(chip("a.ts")).not.toBeNull();
  await waitFor(() => say("what is this?"));
  await waitFor(() => expect(paramsOf("chat.start")).toHaveLength(1));
  expect(paramsOf("chat.start")[0]).toEqual({
    cwd: REPO,
    text: "what is this?",
    reference: {
      plugin: "graph",
      attributes: { file: "a.ts" },
      text: "text of a.ts",
    },
  });
  await waitFor(() => expect(chip("a.ts")).toBeNull());
});

it("画面がディレクトリーを知らせていなければ、決めずに始める", async () => {
  start();
  await screen.findByPlaceholderText("Message Claude");
  await waitFor(() => expect(paramsOf("chat.list")).not.toHaveLength(0));
  say("!hello");
  await waitFor(() =>
    expect(paramsOf("chat.start")).toEqual([{ cwd: null, text: "!hello" }]),
  );
});

it("外した札は、画面を読み込み直しても、別の場所を選ぶまで出ない", async () => {
  start();
  await post("graph", viewing(REPO, "a.ts"));
  fireEvent.click(chip("a.ts") as HTMLElement);
  expect(chip("a.ts")).toBeNull();
  await post("graph", { type: TAKO_READY });
  await post("graph", viewing(REPO, "a.ts"));
  expect(chip("a.ts")).toBeNull();
  await post("graph", viewing(REPO, "b.ts"));
  expect(chip("b.ts")).not.toBeNull();
  await post("graph", viewing(REPO, null));
  expect(chip("b.ts")).toBeNull();
  await post("graph", viewing(REPO, "b.ts"));
  expect(chip("b.ts")).not.toBeNull();
});

it("前に出した画面の札に替え、戻るとまた出す", async () => {
  start();
  await post("graph", viewing(REPO, "a.ts"));
  expect(chip("a.ts")).not.toBeNull();
  fireEvent.click(screen.getByRole("tab", { name: "files" }));
  expect(chip("a.ts")).toBeNull();
  await post("files", viewing(OTHER, "b.ts"));
  expect(chip("b.ts")).not.toBeNull();
  fireEvent.click(screen.getByRole("tab", { name: "graph" }));
  expect(chip("a.ts")).not.toBeNull();
});

it("ほかのオリジンと窓、決まりに合わない内容を受け取らない", async () => {
  start();
  await post("graph", viewing(REPO, "a.ts"), {
    origin: "http://other.example",
  });
  await post("graph", viewing(REPO, "a.ts"), { outside: true });
  await post("graph", viewing(REPO, "a.ts", { plugin: "files" }));
  expect(chip("a.ts")).toBeNull();
});

it("会話に添えて送り、渡らなかったときは札を残す", async () => {
  start({
    chats: [chat("s1", REPO)],
    layout: { open: true, sessionId: "s1" },
    referenced: false,
  });
  await post("graph", viewing(REPO, "a.ts"));
  await screen.findByPlaceholderText("Message Claude");
  say("no");
  await waitFor(() => expect(paramsOf("session.send")).toHaveLength(1));
  expect(paramsOf("session.send")[0]).toMatchObject({
    sessionId: "s1",
    text: "no",
    reference: { plugin: "graph" },
  });
  expect(chip("a.ts")).not.toBeNull();
});

it("別のリポジトリを見ると切り替えるボタンを出し、押すまで会話を変えない", async () => {
  start({
    chats: [chat("s1", REPO), chat("s2", OTHER)],
    layout: { open: true, sessionId: "s1" },
  });
  await screen.findByPlaceholderText("Message Claude");
  await post("graph", viewing(REPO, null));
  await waitFor(() => expect(paramsOf("chat.repository")).toHaveLength(1));
  expect(
    screen.queryByRole("button", { name: /^Switch to .* chat$/ }),
  ).toBeNull();
  await post("graph", viewing(OTHER, null));
  const button = await screen.findByRole("button", {
    name: "Switch to the other chat",
  });
  expect(paramsOf("chat.open")).toEqual([{ sessionId: "s1" }]);
  fireEvent.click(button);
  await waitFor(() =>
    expect(paramsOf("chat.open").at(-1)).toEqual({ sessionId: "s2" }),
  );
});

it("閉じている間は、答えを待つ会話の数だけを出し、会話を動かさない", async () => {
  start({
    chats: [chat("s1", REPO, true), chat("s2", null, true), chat("s3", null)],
    layout: { open: false, sessionId: "s1" },
  });
  const button = await screen.findByRole("button", {
    name: "Open chat (2 waiting for your answer)",
  });
  expect(paramsOf("chat.open")).toEqual([]);
  fireEvent.click(button);
  await waitFor(() => expect(paramsOf("chat.open")).toHaveLength(1));
  fireEvent.click(screen.getByRole("button", { name: "Close chat" }));
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: /^Open chat/ }),
  );
});

it("ディレクトリーがなくなった会話は、理由を出して再開させない", async () => {
  start({
    chats: [chat("s1", REPO)],
    state: { status: "stopped" },
    exists: false,
    layout: { open: true, sessionId: "s1" },
  });
  expect(await screen.findByText(/no longer exists/)).toBeDefined();
  expect(screen.queryByRole("button", { name: "Resume" })).toBeNull();
});

const buttons = (id: string): Entry => ({
  kind: "tool",
  id,
  name: SHOW_TOOL,
  input: {
    view: {
      kind: "actions",
      actions: [{ label: `Go ${id}`, message: `go ${id}` }],
    },
  },
  status: "success",
  output: "Shown to the user.",
  images: [],
  structuredContent: null,
});
const said = (id: string): Entry => ({
  kind: "user",
  id,
  text: id,
  images: [],
  app: null,
  reference: null,
});

it("会話が先に進んだあとのボタンは押せず、最後のボタンは文だけを送る", async () => {
  start({
    chats: [chat("s1", REPO)],
    entries: [said("u1"), buttons("t1"), said("u2"), buttons("t2")],
    layout: { open: true, sessionId: "s1" },
  });
  await post("graph", viewing(REPO, "a.ts"));
  const old = await screen.findByRole("button", { name: "Go t1" });
  expect((old as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Go t2" }));
  await waitFor(() =>
    expect(paramsOf("session.send")).toEqual([
      { sessionId: "s1", text: "go t2" },
    ]),
  );
});

it("Claude の質問に、チャットの中で答える", async () => {
  start({
    chats: [chat("s1", REPO, true)],
    state: { permissions: [sampleQuestion()] },
    layout: { open: true, sessionId: "s1" },
  });
  const panel = within(
    await screen.findByRole("complementary", { name: "Chat" }),
  );
  fireEvent.click(await panel.findByRole("radio", { name: /Temporal/ }));
  fireEvent.click(panel.getByRole("checkbox", { name: /ISO 8601/ }));
  fireEvent.click(panel.getByRole("button", { name: "Answer" }));
  await waitFor(() =>
    expect(paramsOf("permission.respond")).toMatchObject([
      {
        sessionId: "s1",
        decision: {
          behavior: "allow",
          updatedInput: {
            answers: {
              "Which date library should I use?": "Temporal",
              "Which formats should the parser accept?": "ISO 8601",
            },
          },
        },
      },
    ]),
  );
});

it("返答の途中は、ボタンを押せない", async () => {
  start({
    chats: [chat("s1", REPO)],
    state: { status: "running" },
    entries: [said("u1"), buttons("t1")],
    layout: { open: true, sessionId: "s1" },
  });
  const button = await screen.findByRole("button", { name: "Go t1" });
  expect((button as HTMLButtonElement).disabled).toBe(true);
});

const pointAtGraph = () =>
  act(() =>
    dispatchServerEvent(
      JSON.stringify({
        type: "point",
        requestId: "r1",
        sessionId: "s1",
        plugin: "graph",
        target: "1",
        style: "pulse",
        message: null,
        navigate: null,
        highlight: "graph.highlight",
      }),
    ),
  );

it("指し示しが届くと、全体に広げたチャットを元の幅に戻す", async () => {
  start({
    chats: [chat("s1", REPO)],
    layout: { open: true, maximized: true, sessionId: "s1" },
  });
  await screen.findByRole("button", { name: "Restore chat width" });
  await screen.findByTitle("graph");
  pointAtGraph();
  expect(
    await screen.findByRole("button", {
      name: "Expand chat to the whole window",
    }),
  ).toBeDefined();
});

it("狭い窓では広げるボタンを出さず、指し示しが届くと欄を閉じる", async () => {
  vi.stubGlobal("innerWidth", 375);
  start({
    chats: [chat("s1", REPO)],
    layout: { open: true, sessionId: "s1" },
  });
  await screen.findByRole("button", { name: "Close chat" });
  expect(
    screen.queryByRole("button", { name: "Expand chat to the whole window" }),
  ).toBeNull();
  await screen.findByTitle("graph");
  pointAtGraph();
  fireEvent.click(await screen.findByRole("button", { name: "Open chat" }));
  expect(screen.getByRole("button", { name: "Close chat" })).toBeDefined();
});

it("閉じたチャットの会話へ画面が文を送ると、欄を開く", async () => {
  vi.stubGlobal("navigator", {
    ...window.navigator,
    userActivation: { isActive: true },
  });
  start({
    chats: [chat("s1", REPO)],
    layout: { open: false, sessionId: "s1" },
  });
  (await screen.findByTitle("graph")).focus();
  await post("graph", {
    type: "tako:message",
    version: 1,
    id: "1",
    text: "hi",
  });
  expect(
    await screen.findByRole("button", { name: "Close chat" }),
  ).toBeDefined();
  await waitFor(() =>
    expect(paramsOf("session.appMessage")).toEqual([
      { sessionId: "s1", plugin: "graph", tool: null, text: "hi" },
    ]),
  );
  // 止まった会話に送って断られないよう、先に開き直す
  const methods = calls.map(({ method }) => method);
  expect(methods.indexOf("chat.open")).toBeGreaterThan(-1);
  expect(methods.indexOf("chat.open")).toBeLessThan(
    methods.indexOf("session.appMessage"),
  );
});

it("会話の画面へ移るのは、プラグインの画面の文が会話に届いてからにする", async () => {
  vi.stubGlobal("navigator", {
    ...window.navigator,
    userActivation: { isActive: true },
  });
  window.history.replaceState(null, "", "/sessions/s1?tab=graph%2F");
  const handlers = start({ layout: { open: false } });
  let stopped = true;
  server.use({
    ...handlers,
    "session.appMessage": () => {
      if (stopped) throw new Error("The session is stopped");
      return { ok: true as const };
    },
  });
  const frame = (await screen.findByTitle("graph")) as HTMLIFrameElement;
  const answers = vi.spyOn(frame.contentWindow as Window, "postMessage");
  const isInFront = () =>
    screen.getByRole("tab", { name: "graph" }).getAttribute("aria-selected") ===
    "true";
  const message = { type: "tako:message", version: 1, text: "hi" };
  frame.focus();
  await post("graph", { ...message, id: "1" });
  await waitFor(() =>
    expect(answers).toHaveBeenCalledWith(
      expect.objectContaining({ id: "1", sent: false }),
      ORIGIN,
    ),
  );
  expect(isInFront()).toBe(true);
  stopped = false;
  await post("graph", { ...message, id: "2" });
  await waitFor(() => expect(isInFront()).toBe(false));
  expect(answers).toHaveBeenCalledWith(
    expect.objectContaining({ id: "2", sent: true }),
    ORIGIN,
  );
  expect(window.location.pathname).toBe("/sessions/s1");
});

it("出さない設定のプラグインは、指し示しの間だけタブを出す", async () => {
  window.localStorage.setItem(
    "tako.tabs",
    JSON.stringify({ order: [], hidden: ["graph"], active: "files/" }),
  );
  start({
    chats: [chat("s1", REPO)],
    layout: { open: true, sessionId: "s1" },
  });
  await screen.findByTitle("files");
  expect(screen.queryByRole("tab", { name: "graph" })).toBeNull();
  pointAtGraph();
  await screen.findByRole("tab", { name: /^graph/, selected: true });
  fireEvent.click(screen.getByRole("tab", { name: "files" }));
  expect(screen.queryByRole("tab", { name: /^graph/ })).toBeNull();
  expect(
    JSON.parse(window.localStorage.getItem("tako.tabs") ?? "{}").hidden,
  ).toEqual(["graph"]);
});

it("外から届いて開いた欄では、まだ出していない会話の確認待ちをタブで示す", async () => {
  window.history.replaceState(null, "", "/sessions/s1?tab=graph%2F");
  start({
    chats: [chat("s1", REPO, true)],
    state: { permissions: [sampleQuestion()] },
    layout: { open: false, sessionId: "s1" },
  });
  await screen.findByRole("button", { name: /1 waiting for your answer/ });
  server.use({ "external.list": () => ({ items: [sampleExternalView()] }) });
  await act(async () =>
    dispatchServerEvent(JSON.stringify({ type: "external" })),
  );
  await screen.findByRole("button", { name: "Continue the chat" });
  await screen.findByRole("tab", { name: /Sessions.*waiting for your answer/ });
});

it("別の会話を開いたチャットの裏で待つ会話は、会話のタブで示す", async () => {
  window.history.replaceState(null, "", "/sessions/s1?tab=graph%2F");
  const options = {
    chats: [chat("s1", REPO, true), chat("s2", OTHER)],
    state: { permissions: [sampleQuestion()] },
  };
  start({ ...options, layout: { open: true, sessionId: "s2" } });
  await screen.findByRole("tab", { name: /Sessions.*waiting for your answer/ });
  cleanup();
  // 開いている会話はチャットの欄に、閉じているチャットの会話はボタンに出る
  for (const layout of [
    { open: true, sessionId: "s1" },
    { open: false, sessionId: "s2" },
  ]) {
    window.history.replaceState(null, "", "/sessions/s1?tab=graph%2F");
    start({ ...options, layout });
    await screen.findByTitle("graph");
    await waitFor(() =>
      expect(screen.getByRole("tab", { name: /Sessions/ }).textContent).toBe(
        "Sessions",
      ),
    );
    cleanup();
  }
});

it("境目の矢印キーで、窓に収まる幅まで広げ、狭くもできる", async () => {
  start({ chats: [chat("s1", REPO)], layout: { open: true, sessionId: "s1" } });
  const edge = await screen.findByRole("separator", {
    name: "Resize chat",
  });
  const now = () => Number(edge.getAttribute("aria-valuenow"));
  const initial = now();
  fireEvent.keyDown(edge, { key: "ArrowLeft" });
  expect(now()).toBeGreaterThan(initial);
  for (let i = 0; i < 100; i++) fireEvent.keyDown(edge, { key: "ArrowLeft" });
  expect(now()).toBe(chatPlace(parseChatLayout(null), window.innerWidth).limit);
  for (let i = 0; i < 100; i++) fireEvent.keyDown(edge, { key: "ArrowRight" });
  expect(now()).toBe(CHAT_WIDTH.min);
});

it("利用者が開いた欄は入力欄に焦点を移し、読み込んだときから開いていた欄は移さない", async () => {
  start({ layout: { open: false } });
  fireEvent.click(await screen.findByRole("button", { name: "Open chat" }));
  expect(document.activeElement?.tagName).toBe("TEXTAREA");
  cleanup();
  start({ layout: { open: true } });
  await screen.findByRole("button", { name: "Close chat" });
  expect(document.activeElement).toBe(document.body);
});

it("狭い窓では重ね、広い窓では会話の画面に幅を残す", () => {
  const layout = parseChatLayout(JSON.stringify({ open: true, width: 700 }));
  expect(chatPlace(layout, 700)).toMatchObject({ overlay: true, column: 0 });
  expect(chatPlace(layout, 1000)).toMatchObject({
    overlay: false,
    column: 520,
  });
  expect(chatPlace({ ...layout, maximized: true }, 1600).overlay).toBe(true);
  expect(chatPlace({ ...layout, open: false }, 1600).column).toBe(0);
  expect(parseChatLayout("broken")).toMatchObject({
    open: false,
    sessionId: null,
  });
});
