// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isTakoPointMessage,
  isTakoPointResultMessage,
  listenTakoPoint,
  showTakoHighlight,
  TAKO_POINT,
  TAKO_POINT_RESULT,
  type TakoPointMessage,
} from "../src/index.js";

const TAKO = "http://127.0.0.1:6200";

function pointMessage(
  overrides: Partial<TakoPointMessage> = {},
): TakoPointMessage {
  return {
    type: TAKO_POINT,
    version: 1,
    id: "r1:highlight",
    method: "notes.highlight",
    kind: "highlight",
    target: "intro",
    style: "trace",
    message: "ここから読む",
    ...overrides,
  };
}

function send(data: unknown, source: Window | null, origin: string) {
  window.dispatchEvent(new MessageEvent("message", { data, source, origin }));
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe("tako:point", () => {
  it("形の違うものを tako:point と認めない", () => {
    expect(isTakoPointMessage(pointMessage())).toBe(true);
    for (const value of [
      null,
      pointMessage({ version: 2 as 1 }),
      pointMessage({ kind: "scroll" as "navigate" }),
      pointMessage({ style: "spin" as "pulse" }),
      pointMessage({ message: 1 as unknown as string }),
      { ...pointMessage(), id: undefined },
    ])
      expect(isTakoPointMessage(value)).toBe(false);
  });

  it("形の違うものを tako:point-result と認めない", () => {
    const valid = {
      type: TAKO_POINT_RESULT,
      version: 1,
      id: "r1",
      found: null,
    };
    expect(isTakoPointResultMessage(valid)).toBe(true);
    for (const value of [
      { ...valid, found: "yes" },
      { ...valid, version: 2 },
      { ...valid, id: 1 },
    ])
      expect(isTakoPointResultMessage(value)).toBe(false);
  });
});

describe("listenTakoPoint", () => {
  it("親の窓から tako のオリジンで届いた依頼だけを、method の処理に渡し、結果を届いたオリジンへ返す", async () => {
    const post = vi.spyOn(window, "postMessage").mockImplementation(() => {});
    const highlight = vi.fn(() => true);
    const stop = listenTakoPoint({ "notes.highlight": highlight });
    send(pointMessage(), null, TAKO);
    send(pointMessage(), window.parent, "https://evil.example");
    expect(highlight).not.toHaveBeenCalled();
    send(pointMessage(), window.parent, TAKO);
    await vi.waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        {
          type: TAKO_POINT_RESULT,
          version: 1,
          id: "r1:highlight",
          found: true,
        },
        TAKO,
      ),
    );
    expect(highlight).toHaveBeenCalledWith({
      kind: "highlight",
      target: "intro",
      style: "trace",
      message: "ここから読む",
    });
    stop();
  });

  it("同じ依頼が 2 度届いても、処理は 1 度だけ呼び、同じ結果を返す", async () => {
    const post = vi.spyOn(window, "postMessage").mockImplementation(() => {});
    const highlight = vi.fn(async () => false);
    const stop = listenTakoPoint({ "notes.highlight": highlight });
    send(pointMessage(), window.parent, TAKO);
    send(pointMessage(), window.parent, TAKO);
    await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(highlight).toHaveBeenCalledTimes(1);
    expect(post.mock.calls.map(([data]) => data)).toEqual([
      expect.objectContaining({ found: false }),
      expect.objectContaining({ found: false }),
    ]);
    stop();
  });

  it("method を受け持つ処理がないとき、処理が失敗したとき、真偽値を返さないときは found を null にする", async () => {
    const post = vi.spyOn(window, "postMessage").mockImplementation(() => {});
    const stop = listenTakoPoint({
      "notes.navigate": () => {
        throw new Error("broken");
      },
      // JavaScript で書いた処理が何も返さないとき
      "notes.highlight": (() => undefined) as unknown as () => boolean,
      // Object の既定のプロパティを処理と取り違えない
    });
    send(pointMessage({ id: "a", method: "toString" }), window.parent, TAKO);
    send(
      pointMessage({ id: "b", method: "notes.navigate", kind: "navigate" }),
      window.parent,
      TAKO,
    );
    send(pointMessage({ id: "c" }), window.parent, TAKO);
    await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(3));
    for (const [data] of post.mock.calls)
      expect(data).toEqual(expect.objectContaining({ found: null }));
    stop();
  });
});

describe("showTakoHighlight", () => {
  it("枠と説明の吹き出しを出し、時間が過ぎると消す", () => {
    vi.useFakeTimers();
    const target = document.createElement("section");
    target.scrollIntoView = vi.fn();
    document.body.append(target);
    showTakoHighlight(target, {
      style: "zoom",
      message: "ここから読む",
      duration: 1000,
    });
    expect(target.scrollIntoView).toHaveBeenCalled();
    const overlay = document.querySelector("[data-tako-highlight]");
    expect(overlay?.getAttribute("data-tako-highlight")).toBe("zoom");
    expect(overlay?.querySelector("rect")).not.toBeNull();
    expect(overlay?.querySelector('[role="status"]')?.textContent).toBe(
      "ここから読む",
    );
    vi.advanceTimersByTime(1000);
    expect(document.querySelector("[data-tako-highlight]")).toBeNull();
  });

  it("説明がなければ吹き出しを出さず、返す関数で時間を待たずに消す", () => {
    const target = document.createElement("section");
    document.body.append(target);
    const remove = showTakoHighlight(target, {
      style: "pulse",
      reducedMotion: true,
      duration: 0,
    });
    const overlay = document.querySelector("[data-tako-highlight]");
    expect(overlay?.querySelector('[role="status"]')).toBeNull();
    remove();
    expect(document.querySelector("[data-tako-highlight]")).toBeNull();
  });
});
