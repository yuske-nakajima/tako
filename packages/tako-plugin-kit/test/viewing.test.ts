// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import {
  listenTakoInit,
  readTakoViewing,
  reportTakoViewing,
  TAKO_REFERENCE_LIMIT,
  TAKO_VIEWING,
  takoInitMessage,
} from "../src/index.js";

const TAKO = "http://127.0.0.1:6200";
const selection = {
  label: "api.ts 42-50",
  attributes: { file: "src/api.ts" },
  text: "body",
};
const message = { type: TAKO_VIEWING, version: 1, cwd: "/work", selection };

afterEach(() => {
  vi.restoreAllMocks();
});

it("tako がわかるまで待ち、わかったら最後の内容だけを tako に送る", () => {
  const post = vi.spyOn(window, "postMessage").mockImplementation(() => {});
  const sent = () =>
    post.mock.calls.filter(
      ([data]) => (data as { type?: string }).type === TAKO_VIEWING,
    );
  reportTakoViewing({ cwd: "/old", selection: null });
  reportTakoViewing({ cwd: "/work", selection });
  expect(sent()).toHaveLength(0);

  const stop = listenTakoInit(() => {});
  window.dispatchEvent(
    new MessageEvent("message", {
      data: takoInitMessage({
        theme: "light",
        reducedMotion: false,
        sessionId: null,
      }),
      source: window.parent,
      origin: TAKO,
    }),
  );
  expect(sent()).toEqual([[message, TAKO]]);

  reportTakoViewing({ cwd: "/work", selection: null });
  expect(sent().at(-1)).toEqual([{ ...message, selection: null }, TAKO]);
  stop();
});

it("決まりに合わない選んだ内容は、全体を受け取らない", () => {
  expect(readTakoViewing(message)).toEqual({ cwd: "/work", selection });
  for (const broken of [
    { ...selection, label: "x".repeat(TAKO_REFERENCE_LIMIT.label + 1) },
    { ...selection, label: " " },
    { ...selection, attributes: { plugin: "other" } },
    { ...selection, attributes: { file: 1 } },
    { ...selection, text: null },
  ])
    expect(readTakoViewing({ ...message, selection: broken })).toEqual({
      cwd: "/work",
      selection: null,
    });
  expect(readTakoViewing({ ...message, version: 2 })).toBeNull();
  expect(readTakoViewing({ ...message, type: "tako:init" })).toBeNull();
  expect(readTakoViewing(null)).toBeNull();
});

it("長い本文は切って受け取る", () => {
  const read = readTakoViewing({
    ...message,
    selection: { ...selection, text: "x".repeat(30_000) },
  });
  expect(read?.selection?.text).toHaveLength(TAKO_REFERENCE_LIMIT.text);
  expect(read?.selection?.text.endsWith("[truncated]")).toBe(true);
});
