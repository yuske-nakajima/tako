// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { chooseTheme, restoreTheme, useTheme } from "../src/web/theme.js";

let dark: boolean;
let listeners: Set<() => void>;

beforeEach(() => {
  dark = false;
  listeners = new Set();
  vi.stubGlobal("matchMedia", (query: string) => ({
    get matches() {
      return query === "(prefers-color-scheme: dark)" && dark;
    },
    addEventListener: (_: string, listener: () => void) =>
      listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) =>
      listeners.delete(listener),
  }));
  window.localStorage.clear();
  delete document.documentElement.dataset.takoTheme;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete document.documentElement.dataset.takoTheme;
});

function Shown() {
  return <p>{useTheme()}</p>;
}

const setOs = (next: boolean) =>
  act(() => {
    dark = next;
    for (const listener of listeners) listener();
  });

it("選ぶまでは OS の設定に従い、OS の変更にも追いつく", () => {
  restoreTheme();
  render(<Shown />);
  expect(screen.getByText("light")).toBeDefined();
  setOs(true);
  expect(screen.getByText("dark")).toBeDefined();
});

it("選んだ明暗は OS の設定より優先し、開き直しても残る", async () => {
  render(<Shown />);
  await act(async () => chooseTheme("dark"));
  expect(screen.getByText("dark")).toBeDefined();
  setOs(true);
  setOs(false);
  expect(screen.getByText("dark")).toBeDefined();
  delete document.documentElement.dataset.takoTheme;
  restoreTheme();
  expect(document.documentElement.dataset.takoTheme).toBe("dark");
});

it("保存した値が読めないときは OS の設定に従う", () => {
  window.localStorage.setItem("tako.theme", "broken");
  restoreTheme();
  expect(document.documentElement.dataset.takoTheme).toBeUndefined();
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new Error("blocked");
  });
  expect(restoreTheme).not.toThrow();
});
