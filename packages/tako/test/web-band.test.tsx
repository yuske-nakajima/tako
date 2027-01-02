// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Schedule } from "../src/shared/rpc-contract.js";
import {
  LanguagePart,
  SchedulesPart,
  ThemePart,
} from "../src/web/BandParts.js";
import { ConnectionPart } from "../src/web/ConnectionPart.js";
import { installFakeServer } from "../src/web/catalog/fakeServer.js";
import { sampleSchedules } from "../src/web/catalog/samples.js";
import { I18nProvider } from "../src/web/i18n.js";

let server: ReturnType<typeof installFakeServer>;

beforeEach(() => {
  window.localStorage.clear();
  server = installFakeServer();
});
afterEach(() => {
  cleanup();
  server.uninstall();
  vi.useRealTimers();
  delete document.documentElement.dataset.takoTheme;
  window.history.replaceState(null, "", "/");
});

it("接続の文字を、切れている間とつながり直したときだけ見せる", () => {
  vi.useFakeTimers();
  const connected = (connection: number) =>
    ({ state: "connected", version: "1.2.3", connection }) as const;
  const { container, rerender } = render(
    <ConnectionPart status={connected(1)} thinking={false} />,
  );
  const state = () =>
    container.querySelector<HTMLElement>(".band-connection")?.dataset.state;
  expect(state()).toBe("connected");
  expect(screen.getByRole("status").textContent).toBe(
    "Connected to tako v1.2.3",
  );
  rerender(
    <ConnectionPart status={{ state: "disconnected" }} thinking={false} />,
  );
  expect(state()).toBe("disconnected");
  expect(screen.getByRole("status").textContent).toMatch(/Disconnected/);
  // 版は、つなぎ直すまでの間も出す
  expect(screen.getByText("v1.2.3")).toBeDefined();
  rerender(<ConnectionPart status={connected(2)} thinking={false} />);
  expect(state()).toBe("back");
  expect(screen.getByRole("status").textContent).toBe("Connected again");
  act(() => vi.advanceTimersByTime(2_000));
  expect(state()).toBe("connected");
});

function renderSchedules(schedules: Schedule[]) {
  const onNavigate = vi.fn();
  render(
    <SchedulesPart
      schedules={schedules}
      disabled={false}
      page={{ view: "none" }}
      params={new URLSearchParams("lang=en&tab=notes%2F")}
      onNavigate={onNavigate}
    />,
  );
  return onNavigate;
}

it("定期実行を小窓からすぐに実行し、詳しい画面へ移る", async () => {
  const run = vi.fn(() => ({ runId: "r9" }));
  server.use({ "schedule.run": run } as never);
  const onNavigate = renderSchedules(
    sampleSchedules()
      .slice(0, 1)
      .map((schedule) => ({ ...schedule, runs: [] })),
  );
  const button = screen.getByRole("button", { name: "Scheduled runs" });
  fireEvent.click(button);
  fireEvent.click(screen.getByRole("button", { name: /^Run now/ }));
  await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1));
  const link = screen.getByRole("link");
  expect(link.getAttribute("href")).toBe("/schedules?lang=en");
  fireEvent.click(link);
  expect(onNavigate).toHaveBeenCalledWith({ view: "schedules" });
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("小窓は、外側を押すか、もう一度押すと閉じる", () => {
  renderSchedules([]);
  const button = screen.getByRole("button", { name: "Scheduled runs" });
  fireEvent.click(button);
  expect(screen.getByRole("dialog")).toBe(document.activeElement);
  fireEvent.click(button);
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(button);
  fireEvent.pointerDown(screen.getByRole("dialog"));
  expect(screen.queryByRole("dialog")).not.toBeNull();
  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("言語を小窓で選ぶ", () => {
  render(
    <I18nProvider>
      <LanguagePart />
    </I18nProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Language" }));
  fireEvent.click(screen.getByRole("button", { name: "日本語" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("button", { name: "言語" })).toBeDefined();
});

it("明暗を切り替え、選んだほうを覚える", async () => {
  render(<ThemePart />);
  fireEvent.click(screen.getByRole("button", { name: "Switch to dark theme" }));
  expect(document.documentElement.dataset.takoTheme).toBe("dark");
  expect(window.localStorage.getItem("tako.theme")).toBe("dark");
  fireEvent.click(
    await screen.findByRole("button", { name: "Switch to light theme" }),
  );
  expect(document.documentElement.dataset.takoTheme).toBe("light");
});
