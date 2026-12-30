// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { dispatchServerEvent } from "../src/web/server-events.js";
import { useSessionPlace } from "../src/web/useSessionPlace.js";

const rpcCall = vi.hoisted(() => vi.fn());
vi.mock("../src/shared/rpc-client.js", () => ({ rpcCall }));

beforeEach(() => {
  rpcCall.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("聞くのに失敗しても不明とせず、間を空けて聞き直す", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  rpcCall
    .mockRejectedValueOnce(new Error("down"))
    .mockResolvedValue({ cwd: "/srv/old" });
  const { result } = renderHook(() => useSessionPlace("old", [], [], 1));
  await waitFor(() => expect(rpcCall).toHaveBeenCalledTimes(1));
  await act(() => vi.advanceTimersByTimeAsync(100));
  expect(result.current).toBe(undefined);
  await act(() => vi.advanceTimersByTimeAsync(5000));
  expect(result.current).toBe("/srv/old");
});

it.each([null, "/srv/a"])(
  "つなぎ直したら聞き直し、答えが届くまで前の値 %s を保つ",
  async (cwd) => {
    rpcCall.mockResolvedValueOnce({ cwd });
    const { result, rerender } = renderHook(
      ({ connection }) => useSessionPlace("old", [], [], connection),
      { initialProps: { connection: 1 } },
    );
    await waitFor(() => expect(result.current).toBe(cwd));
    rpcCall.mockResolvedValueOnce({ cwd: "/srv/b" });
    rerender({ connection: 2 });
    expect(result.current).toBe(cwd);
    await waitFor(() => expect(result.current).toBe("/srv/b"));
  },
);

it("セッションの一覧が変わったら聞き直し、わからなくなっても前の場所を保つ", async () => {
  rpcCall.mockResolvedValueOnce({ cwd: "/srv/a" });
  const { result } = renderHook(() => useSessionPlace("old", [], [], 1));
  await waitFor(() => expect(result.current).toBe("/srv/a"));
  rpcCall.mockResolvedValueOnce({ cwd: "/srv/b" });
  dispatchServerEvent(JSON.stringify({ type: "sessions" }));
  await waitFor(() => expect(result.current).toBe("/srv/b"));
  rpcCall.mockResolvedValueOnce({ cwd: null });
  await act(async () =>
    dispatchServerEvent(JSON.stringify({ type: "sessions" })),
  );
  expect(rpcCall).toHaveBeenCalledTimes(3);
  expect(result.current).toBe("/srv/b");
});

it("閉じたときに覚えた場所は、記録に場所がないときだけ使う", async () => {
  const closed = [{ id: "s", cwd: "/srv/a" }];
  rpcCall.mockResolvedValue({ cwd: "/srv/b" });
  const moved = renderHook(() => useSessionPlace("s", [], closed, 1));
  await waitFor(() => expect(moved.result.current).toBe("/srv/b"));
  rpcCall.mockResolvedValue({ cwd: null });
  const lost = renderHook(() => useSessionPlace("s", [], closed, 1));
  await waitFor(() => expect(lost.result.current).toBe("/srv/a"));
});
