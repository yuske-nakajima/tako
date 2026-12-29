// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import {
  isTakoConverseRequest,
  isTakoConverseResult,
  isTakoMessageRequest,
  isTakoMessageResult,
  isTakoOpenSessionMessage,
  listenTakoInit,
  openTakoSession,
  sendTakoConversation,
  sendTakoMessage,
  TAKO_CONVERSE_RESULT,
  TAKO_MESSAGE_RESULT,
  type TakoConverseRequest,
  type TakoMessageRequest,
  takoInitMessage,
} from "../src/index.js";

const TAKO = "http://127.0.0.1:6200";

function receive(data: unknown, origin = TAKO, source = window.parent) {
  window.dispatchEvent(new MessageEvent("message", { data, source, origin }));
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("tako:init が届いた tako にだけ送り、同じ識別子の答えを返す", async () => {
  const post = vi.spyOn(window, "postMessage").mockImplementation(() => {});
  expect(await sendTakoMessage("early")).toBe(false);
  expect(post).not.toHaveBeenCalled();

  const stop = listenTakoInit(() => {});
  receive(
    takoInitMessage({ theme: "light", reducedMotion: false, sessionId: "s" }),
  );
  const sent = sendTakoMessage("hello");
  const [request, target] = post.mock.calls.at(-1) as unknown as [
    TakoMessageRequest,
    string,
  ];
  expect(target).toBe(TAKO);
  expect(isTakoMessageRequest(request)).toBe(true);
  expect(request.text).toBe("hello");
  const answer = (id: string, value: boolean) => ({
    type: TAKO_MESSAGE_RESULT,
    version: 1,
    id,
    sent: value,
  });
  receive(answer(request.id, false), "https://evil.example");
  receive(answer("other", false));
  receive(answer(request.id, true));
  expect(await sent).toBe(true);

  vi.useFakeTimers();
  const silent = sendTakoMessage("no answer");
  await vi.runAllTimersAsync();
  expect(await silent).toBe(false);
  stop();
});

it("鍵ごとの会話へ送り、送ったセッションを返し、tako で開かせる", async () => {
  const post = vi.spyOn(window, "postMessage").mockImplementation(() => {});
  const stop = listenTakoInit(() => {});
  receive(
    takoInitMessage({ theme: "light", reducedMotion: false, sessionId: null }),
  );
  const conversation = { key: "a.md", cwd: "/work", title: "A" };
  const sent = sendTakoConversation("hello", conversation);
  const [request, target] = post.mock.calls.at(-1) as unknown as [
    TakoConverseRequest,
    string,
  ];
  expect(target).toBe(TAKO);
  expect(isTakoConverseRequest(request)).toBe(true);
  expect(request).toMatchObject({ text: "hello", conversation });
  const answer = {
    type: TAKO_CONVERSE_RESULT,
    version: 1,
    id: request.id,
    sessionId: "s1",
  };
  receive({ ...answer, sessionId: "evil" }, "https://evil.example");
  receive(answer);
  expect(await sent).toBe("s1");

  // tako が受け取ったあとは、会話を開くのに時間がかかっても、送れなかったことにしない
  vi.useFakeTimers();
  const slow = sendTakoConversation("slow", conversation);
  const [late] = post.mock.calls.at(-1) as unknown as [TakoConverseRequest];
  receive({ type: "tako:converse-accepted", version: 1, id: late.id });
  await vi.advanceTimersByTimeAsync(120_000);
  receive({ ...answer, id: late.id });
  expect(await slow).toBe("s1");
  vi.useRealTimers();

  openTakoSession("s1");
  const [open, to] = post.mock.calls.at(-1) as unknown as [unknown, string];
  expect(to).toBe(TAKO);
  expect(isTakoOpenSessionMessage(open)).toBe(true);
  expect(open).toMatchObject({ sessionId: "s1" });

  vi.useFakeTimers();
  const silent = sendTakoConversation("no answer", conversation);
  await vi.runAllTimersAsync();
  expect(await silent).toBeNull();
  stop();
});

it("形の違うものを認めない", () => {
  const request = { type: "tako:message", version: 1, id: "1", text: "a" };
  expect(isTakoMessageRequest(request)).toBe(true);
  expect(isTakoMessageRequest({ ...request, text: 1 })).toBe(false);
  expect(isTakoMessageRequest({ ...request, version: 2 })).toBe(false);
  const result = { type: TAKO_MESSAGE_RESULT, version: 1, id: "1", sent: true };
  expect(isTakoMessageResult(result)).toBe(true);
  expect(isTakoMessageResult({ ...result, sent: "yes" })).toBe(false);
  expect(isTakoMessageResult(null)).toBe(false);

  const converse = {
    type: "tako:converse",
    version: 1,
    id: "1",
    text: "a",
    conversation: { key: "k", cwd: "/work", title: "A" },
  };
  expect(isTakoConverseRequest(converse)).toBe(true);
  expect(isTakoConverseRequest({ ...converse, conversation: null })).toBe(
    false,
  );
  expect(
    isTakoConverseRequest({ ...converse, conversation: { key: "k" } }),
  ).toBe(false);
  const unsent = {
    type: TAKO_CONVERSE_RESULT,
    version: 1,
    id: "1",
    sessionId: null,
  };
  expect(isTakoConverseResult(unsent)).toBe(true);
  expect(isTakoConverseResult({ ...unsent, sessionId: 1 })).toBe(false);
  const open = { type: "tako:open-session", version: 1, sessionId: "s" };
  expect(isTakoOpenSessionMessage(open)).toBe(true);
  expect(isTakoOpenSessionMessage({ ...open, sessionId: null })).toBe(false);
});
