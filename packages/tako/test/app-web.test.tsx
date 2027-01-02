// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/web/App.js";

class FakeSocket extends EventTarget {
  static readonly OPEN = 1;
  static latest: FakeSocket;
  static count = 0;
  readyState = FakeSocket.OPEN;

  constructor() {
    super();
    FakeSocket.latest = this;
    FakeSocket.count += 1;
  }

  close() {
    this.readyState = 3;
    this.dispatchEvent(new Event("close"));
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.count = 0;
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("fetch", async (_url: string, init: { body: string }) =>
    Response.json({
      jsonrpc: "2.0",
      id: JSON.parse(init.body).id,
      result: {
        name: "tako",
        version: "1.2.3",
        instanceId: "test-instance",
        protocolVersion: 1,
      },
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("接続の状態を表示し、切れたらつなぎ直す", async () => {
  render(<App />);
  const status = screen.getByRole("status");
  expect(status.textContent).toBe("Connecting…");

  async function open() {
    await act(async () => {
      FakeSocket.latest.dispatchEvent(new Event("open"));
      await vi.advanceTimersByTimeAsync(0);
    });
  }
  await open();
  expect(status.textContent).toBe("Connected to tako v1.2.3");

  act(() => FakeSocket.latest.close());
  expect(status.textContent).toContain("Disconnected");

  await act(() => vi.advanceTimersByTimeAsync(2_000));
  expect(FakeSocket.count).toBe(2);
  await open();
  expect(status.textContent).toBe("Connected again");
  await act(() => vi.advanceTimersByTimeAsync(2_000));
  expect(status.textContent).toBe("Connected to tako v1.2.3");
});
