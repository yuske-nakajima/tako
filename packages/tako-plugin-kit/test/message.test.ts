// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import {
  isTakoMessageRequest,
  isTakoMessageResult,
  listenTakoInit,
  sendTakoMessage,
  TAKO_MESSAGE_RESULT,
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

it("形の違うものを認めない", () => {
  const request = { type: "tako:message", version: 1, id: "1", text: "a" };
  expect(isTakoMessageRequest(request)).toBe(true);
  expect(isTakoMessageRequest({ ...request, text: 1 })).toBe(false);
  expect(isTakoMessageRequest({ ...request, version: 2 })).toBe(false);
  const result = { type: TAKO_MESSAGE_RESULT, version: 1, id: "1", sent: true };
  expect(isTakoMessageResult(result)).toBe(true);
  expect(isTakoMessageResult({ ...result, sent: "yes" })).toBe(false);
  expect(isTakoMessageResult(null)).toBe(false);
});
