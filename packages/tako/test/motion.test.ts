// @vitest-environment jsdom
import { motion } from "@yuske-nakajima/tako-plugin-kit";
import { beforeEach, describe, expect, it, vi } from "vitest";

const revert = vi.fn();
const animate = vi.fn((..._args: unknown[]) => ({ revert }));
const createDrawable = vi.fn(
  (targets: unknown, ..._range: number[]) => targets,
);

vi.mock("animejs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("animejs")>()),
  animate,
  svg: { createDrawable },
}));

const {
  playClock,
  playDraw,
  playHighlight,
  playSlide,
  playStartup,
  playWaiting,
  prefersReducedMotion,
} = await import("../src/web/motion.js");

function mark(): Element {
  const container = document.createElement("div");
  container.innerHTML =
    '<svg><circle r="1"/><path d="M0 0"/><path d="M0 0"/><path d="M0 0"/></svg>';
  return container.firstElementChild as Element;
}

const plays = {
  playStartup,
  playWaiting,
  playHighlight,
  playDraw,
  playClock,
  playSlide: (element: Element, reduced: boolean) =>
    playSlide(element, 40, reduced),
};

beforeEach(() => {
  animate.mockClear();
  revert.mockClear();
});

describe.each(Object.entries(plays))("%s", (_name, play) => {
  it("動きを減らす設定では、アニメーションを作らない", () => {
    play(mark(), true)();
    expect(animate).not.toHaveBeenCalled();
  });

  it("トークンの時間で動かし、止めると元に戻す", () => {
    const stop = play(mark(), false);
    const durations = new Set<number>(Object.values(motion.duration));
    for (const [, params] of animate.mock.calls) {
      const { duration } = params as { duration: number };
      expect(
        durations.has(duration) ||
          durations.has(duration / 2) ||
          durations.has(duration * 2),
      ).toBe(true);
    }
    expect(animate).toHaveBeenCalled();
    stop();
    expect(revert).toHaveBeenCalledTimes(animate.mock.calls.length);
  });
});

it("起動の動きの足は描き終えた状態で作り、止めたときに足が消えない", () => {
  playStartup(mark(), false);
  expect(createDrawable).toHaveBeenCalledWith(expect.any(Array), 0, 1);
});

it("ずれていないときは滑らせない", () => {
  playSlide(mark(), 0, false)();
  expect(animate).not.toHaveBeenCalled();
});

it("滑っている途中でもう一度滑らせると、前の動きを元に戻してから始める", () => {
  const element = mark();
  playSlide(element, 40, false);
  expect(revert).not.toHaveBeenCalled();
  playSlide(element, -40, false);
  expect(revert).toHaveBeenCalledTimes(1);
  playSlide(mark(), 40, false);
  expect(revert).toHaveBeenCalledTimes(1);
});

it("OS の動きを減らす設定を読む", () => {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === "(prefers-reduced-motion: reduce)",
  }));
  expect(prefersReducedMotion()).toBe(true);
  vi.unstubAllGlobals();
  expect(prefersReducedMotion()).toBe(false);
});
