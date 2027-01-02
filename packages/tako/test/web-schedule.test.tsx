// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/web/App.js";
import { installFakeServer } from "../src/web/catalog/fakeServer.js";
import type { CallRecord } from "../src/web/catalog/messages.js";
import {
  appHandlers,
  samplePlugin,
  sampleSchedules,
} from "../src/web/catalog/samples.js";
import { translator } from "../src/web/i18n.js";
import {
  describeFrequency,
  ScheduleForm,
  type ScheduleInput,
} from "../src/web/SchedulePanel.js";

const translate = translator("en");

let calls: CallRecord[];
let server: ReturnType<typeof installFakeServer>;

beforeEach(() => {
  calls = [];
  server = installFakeServer((call) => calls.push(call));
});

afterEach(() => {
  cleanup();
  server.uninstall();
  window.history.replaceState(null, "", "/");
});

describe("定期実行の画面", () => {
  it.each([
    [{ kind: "interval", minutes: 30 }, "Every 30 min"],
    [{ kind: "interval", minutes: 120 }, "Every 2 h"],
    [{ kind: "daily", time: "09:00" }, "Daily at 09:00"],
    [{ kind: "weekly", day: 5, time: "17:30" }, "Friday at 17:30"],
  ] as const)("%j を %s と示す", (frequency, text) => {
    expect(describeFrequency(frequency, translate)).toBe(text);
  });

  it("日本語の辞書では、頻度を日本語で示す", () => {
    expect(
      describeFrequency(
        { kind: "weekly", day: 5, time: "17:30" },
        translator("ja"),
      ),
    ).toBe("毎週金曜日 17:30");
  });

  it("欄の内容から、登録の引数を組み立てる", async () => {
    const onCreate = vi.fn(async (_input: ScheduleInput) => {});
    render(<ScheduleForm disabled={false} onCreate={onCreate} />);
    const field = (name: string) =>
      screen.getByLabelText(name, { exact: false });
    fireEvent.change(field("Name"), { target: { value: "Weekly report" } });
    fireEvent.change(field("Directory"), {
      target: { value: "/srv/projects/example" },
    });
    fireEvent.change(field("Prompt"), { target: { value: "Summarize" } });
    fireEvent.change(field("Frequency"), { target: { value: "weekly" } });
    fireEvent.change(field("Day"), { target: { value: "5" } });
    fireEvent.change(field("Time"), { target: { value: "17:30" } });
    fireEvent.change(field("Tools"), { target: { value: " Read, Grep ,," } });
    fireEvent.change(field("Mode"), { target: { value: "auto" } });
    fireEvent.click(screen.getByRole("button", { name: "Add schedule" }));
    await waitFor(() => expect(onCreate).toHaveBeenCalled());
    expect(onCreate.mock.calls[0]?.[0]).toEqual({
      name: "Weekly report",
      cwd: "/srv/projects/example",
      prompt: "Summarize",
      tools: ["Read", "Grep"],
      frequency: { kind: "weekly", day: 5, time: "17:30" },
      enabled: true,
      permissionMode: "auto",
    });
  });

  it("ツールの欄が空なら、既定のツールで登録する", async () => {
    const onCreate = vi.fn(async (_input: ScheduleInput) => {});
    render(<ScheduleForm disabled={false} onCreate={onCreate} />);
    const field = (name: string) =>
      screen.getByLabelText(name, { exact: false });
    fireEvent.change(field("Name"), { target: { value: "Check" } });
    fireEvent.change(field("Directory"), { target: { value: "/srv/x" } });
    fireEvent.change(field("Prompt"), { target: { value: "Check" } });
    fireEvent.click(screen.getByRole("button", { name: "Add schedule" }));
    await waitFor(() => expect(onCreate).toHaveBeenCalled());
    expect(onCreate.mock.calls[0]?.[0]).toMatchObject({
      tools: null,
      frequency: { kind: "daily", time: "09:00" },
    });
  });

  it("一覧から開き、確認待ちの回のセッションを再開して開く", async () => {
    server.use(appHandlers({ executable: "/usr/local/bin/claude", state: {} }));
    render(<App />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Scheduled runs" }),
    );
    fireEvent.click(
      screen.getByRole("link", { name: "Add or edit scheduled runs" }),
    );
    expect(window.location.pathname).toBe("/schedules");
    expect(await screen.findByText("Morning dependency check")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Answer" }));
    await waitFor(() => expect(window.location.pathname).toBe("/sessions/s1"));
    expect(
      calls.find((call) => call.method === "session.resume")?.params,
    ).toEqual({ sessionId: "s1" });
  });

  it("止める操作と、すぐ動かす操作を送る", async () => {
    server.use(appHandlers({ executable: "/usr/local/bin/claude", state: {} }));
    window.history.replaceState(null, "", "/schedules");
    render(<App />);
    const toggles = await screen.findAllByRole("checkbox", { name: "On" });
    fireEvent.click(toggles[0] as HTMLElement);
    const runButtons = screen.getAllByRole("button", { name: "Run now" });
    // 1 つ目は確認待ちの回があるので押せない
    expect(runButtons[0]).toHaveProperty("disabled", true);
    fireEvent.click(runButtons[1] as HTMLElement);
    await waitFor(() =>
      expect(calls.map((call) => call.method)).toContain("schedule.run"),
    );
    expect(
      calls.find((call) => call.method === "schedule.update")?.params,
    ).toEqual({ scheduleId: "d1", enabled: false });
    expect(
      calls.find((call) => call.method === "schedule.run")?.params,
    ).toEqual({ scheduleId: "d2" });
  });

  it("場所の決まっていない予定は、有効にもすぐ動かすこともできず、場所を選ぶよう示す", async () => {
    const [, planned] = sampleSchedules();
    server.use({
      ...appHandlers({ executable: "/usr/local/bin/claude", state: {} }),
      "schedule.list": () => ({
        schedules: planned ? [{ ...planned, cwd: null }] : [],
      }),
    });
    window.history.replaceState(null, "", "/schedules");
    render(<App />);
    expect(await screen.findByText(/No directory yet/)).toBeDefined();
    expect(screen.getByRole("checkbox", { name: "On" })).toHaveProperty(
      "disabled",
      true,
    );
    expect(screen.getByRole("button", { name: "Run now" })).toHaveProperty(
      "disabled",
      true,
    );
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toHaveProperty("disabled", true);
    const form = within(save.closest("form") as HTMLElement);
    fireEvent.change(form.getByLabelText("Directory"), {
      target: { value: "/srv/projects/reports" },
    });
    expect(save).toHaveProperty("disabled", false);
  });

  it("プラグインの予定は、場所、頻度、モードだけを変えられ、消すボタンを出さない", async () => {
    server.use({
      ...appHandlers({ executable: "/usr/local/bin/claude", state: {} }),
      "plugin.list": () => ({
        plugins: [{ ...samplePlugin(), name: "example-reports" }],
      }),
    });
    window.history.replaceState(null, "", "/schedules");
    render(<App />);
    const change = await screen.findByRole("button", { name: "Change" });
    // 消せるのは、利用者の予定だけ
    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: "Delete" })).toHaveLength(1),
    );
    fireEvent.click(change);
    const form = within(
      screen
        .getByRole("button", { name: "Save" })
        .closest("form") as HTMLElement,
    );
    expect(form.queryByLabelText("Prompt")).toBeNull();
    expect(form.getByLabelText("Day")).toHaveProperty("value", "5");
    fireEvent.change(form.getByLabelText("Directory"), {
      target: { value: " /srv/projects/reports " },
    });
    fireEvent.change(form.getByLabelText("Frequency"), {
      target: { value: "daily" },
    });
    fireEvent.click(form.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Save" })).toBeNull(),
    );
    expect(
      calls.find((call) => call.method === "schedule.update")?.params,
    ).toEqual({
      scheduleId: "d2",
      cwd: "/srv/projects/reports",
      frequency: { kind: "daily", time: "17:30" },
      permissionMode: null,
    });
  });
});
