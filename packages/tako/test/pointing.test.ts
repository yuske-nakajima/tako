import { afterEach, describe, expect, it, vi } from "vitest";
import type { PluginPointingTarget } from "../src/server/plugins.js";
import {
  describeOutcome,
  PointingHub,
  type PointRequest,
} from "../src/server/pointing.js";
import type { ServerEvent } from "../src/shared/rpc-contract.js";

const READY: PluginPointingTarget = {
  problem: null,
  navigate: { method: "notes.navigate", styles: ["pulse"] },
  highlight: { method: "notes.highlight", styles: ["pulse", "trace"] },
  views: ["/view"],
  origin: "http://127.0.0.1:6200",
};

function hub(
  target: PluginPointingTarget | null,
  timeoutMs = 1000,
  pages = ["c1"],
) {
  const events: ServerEvent[] = [];
  const pointing = new PointingHub({
    plugin: (name) => (name === "notes" ? target : null),
    publish: (event) => {
      events.push(event);
      return pages;
    },
    timeoutMs,
  });
  return { pointing, events };
}

function requestIdOf(events: ServerEvent[]): string {
  const [event] = events;
  if (event?.type !== "point") throw new Error("依頼が届いていない");
  return event.requestId;
}

const REQUEST: PointRequest = {
  plugin: "notes",
  target: "intro",
  style: "trace",
  message: "ここから",
};

afterEach(() => {
  vi.useRealTimers();
});

describe("PointingHub", () => {
  it("画面へ依頼を送り、最初の答えで終える。後の答えは捨てる", async () => {
    const { pointing, events } = hub(READY);
    const outcome = pointing.point("s1", REQUEST);
    expect(events).toEqual([
      {
        type: "point",
        requestId: expect.any(String),
        sessionId: "s1",
        plugin: "notes",
        target: "intro",
        style: "trace",
        message: "ここから",
        navigate: "notes.navigate",
        highlight: "notes.highlight",
      },
    ]);
    const requestId = (events[0] as { requestId: string }).requestId;
    pointing.answer(requestId, "c1", { result: "shown", reason: null });
    pointing.answer(requestId, "c1", { result: "not-found", reason: null });
    await expect(outcome).resolves.toEqual({ result: "shown", reason: null });
  });

  it("ペインを出せない画面があっても、ほかの画面が示せたらそれを使う", async () => {
    const { pointing, events } = hub(READY, 1000, ["c1", "c2", "c3"]);
    const outcome = pointing.point("s1", REQUEST);
    const requestId = requestIdOf(events);
    pointing.answer(requestId, "c1", {
      result: "unavailable",
      reason: "stale list",
    });
    pointing.answer(requestId, "c2", { result: "not-open", reason: null });
    pointing.answer(requestId, "c3", { result: "shown", reason: null });
    await expect(outcome).resolves.toEqual({ result: "shown", reason: null });
  });

  it("すべての画面が示せないと答えたら、待たずに最初の理由で unavailable を返す", async () => {
    const { pointing, events } = hub(READY, 60_000, ["c1", "c2"]);
    const outcome = pointing.point("s1", REQUEST);
    const requestId = requestIdOf(events);
    pointing.answer(requestId, "c1", { result: "not-open", reason: null });
    // 同じ画面の 2 度目の答えと、送っていない画面の答えは数えない
    pointing.answer(requestId, "c1", { result: "not-open", reason: null });
    pointing.answer(requestId, "c9", { result: "not-open", reason: null });
    pointing.answer(requestId, "c2", {
      result: "unavailable",
      reason: "no server",
    });
    await expect(outcome).resolves.toEqual({
      result: "unavailable",
      reason: "no server",
    });
  });

  it("どの画面もセッションを開いていなければ、開いていないと返す", async () => {
    const { pointing, events } = hub(READY, 60_000);
    const outcome = pointing.point("s1", REQUEST);
    pointing.answer(requestIdOf(events), "c1", {
      result: "not-open",
      reason: null,
    });
    await expect(outcome).resolves.toMatchObject({
      result: "unavailable",
      reason: expect.stringMatching(/No tako page has this session open/),
    });
  });

  it("画面がひとつもつながっていなければ、待たずに返す", async () => {
    const { pointing } = hub(READY, 60_000, []);
    await expect(pointing.point("s1", REQUEST)).resolves.toMatchObject({
      result: "unavailable",
      reason: expect.stringMatching(/No tako page/),
    });
  });

  it("答える前に切れた画面は待たない", async () => {
    const { pointing, events } = hub(READY, 60_000, ["c1", "c2"]);
    const outcome = pointing.point("s1", REQUEST);
    pointing.answer(requestIdOf(events), "c1", {
      result: "not-open",
      reason: null,
    });
    pointing.disconnect("c1");
    pointing.disconnect("c2");
    await expect(outcome).resolves.toMatchObject({
      result: "unavailable",
      reason: expect.stringMatching(/No tako page has this session open/),
    });
  });

  it("見せ方を省くか、プラグインが対応しない見せ方なら pulse にする", () => {
    const { pointing, events } = hub(READY);
    void pointing.point("s1", { plugin: "notes", target: "a" });
    void pointing.point("s1", { plugin: "notes", target: "b", style: "zoom" });
    expect(events.map((event) => "style" in event && event.style)).toEqual([
      "pulse",
      "pulse",
    ]);
    pointing.close();
  });

  it("pulse も宣言になければ、宣言の最初の見せ方にする", () => {
    const { pointing, events } = hub({
      ...READY,
      highlight: { method: "notes.highlight", styles: ["zoom", "trace"] },
    });
    void pointing.point("s1", { plugin: "notes", target: "a" });
    void pointing.point("s1", { plugin: "notes", target: "b", style: "trace" });
    expect(events.map((event) => "style" in event && event.style)).toEqual([
      "zoom",
      "trace",
    ]);
    pointing.close();
  });

  it("宣言されていない navigate と highlight は null で送る", () => {
    const { pointing, events } = hub({ ...READY, navigate: null });
    void pointing.point("s1", REQUEST);
    expect(events[0]).toMatchObject({
      navigate: null,
      highlight: "notes.highlight",
    });
    pointing.close();
  });

  it.each([
    ["プラグインがない", null, /no tako plugin/],
    ["読み込めていない", { ...READY, problem: "broken" }, /not loaded: broken/],
    [
      "指し示しを宣言していない",
      { ...READY, navigate: null, highlight: null },
      /does not declare/,
    ],
    ["画面がない", { ...READY, views: [] }, /no view/],
    ["サーバーが動いていない", { ...READY, origin: null }, /not running/],
  ])(
    "%sときは、画面へ送らずに unavailable を返す",
    async (_label, target, reason) => {
      const { pointing, events } = hub(target);
      const outcome = await pointing.point("s1", REQUEST);
      expect(outcome.result).toBe("unavailable");
      expect(outcome.reason).toMatch(reason);
      expect(events).toEqual([]);
    },
  );

  it("画面が答えなければ、時間で unavailable にする", async () => {
    vi.useFakeTimers();
    const { pointing } = hub(READY, 500);
    const outcome = pointing.point("s1", REQUEST);
    vi.advanceTimersByTime(500);
    await expect(outcome).resolves.toMatchObject({
      result: "unavailable",
      reason: expect.stringMatching(/in time/),
    });
  });

  it("止めるときに、待っている依頼を終える", async () => {
    const { pointing } = hub(READY);
    const outcome = pointing.point("s1", REQUEST);
    pointing.close();
    await expect(outcome).resolves.toMatchObject({ result: "unavailable" });
  });
});

describe("describeOutcome", () => {
  it("結果ごとに、Claude に返す文を作る", () => {
    expect(describeOutcome(REQUEST, { result: "shown", reason: null })).toBe(
      'Pointed at "intro" in the notes view.',
    );
    expect(
      describeOutcome(REQUEST, { result: "not-found", reason: null }),
    ).toBe('The notes view has no "intro".');
    expect(
      describeOutcome(REQUEST, { result: "unavailable", reason: "closed." }),
    ).toBe('Could not point at "intro": closed.');
  });
});
