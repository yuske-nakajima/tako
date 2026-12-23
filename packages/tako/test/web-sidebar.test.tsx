// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SIDEBAR_WIDTH,
  SidebarResizer,
  useSidebarWidth,
} from "../src/web/SidebarResizer.js";

function Harness() {
  const [width, setWidth] = useSidebarWidth();
  return (
    <>
      <output>{width}</output>
      <SidebarResizer width={width} onResize={setWidth} />
    </>
  );
}

const shown = () => Number(screen.getByRole("status").textContent);
const separator = () =>
  screen.getByRole("separator", { name: "Resize sidebar" });

beforeEach(() => {
  // jsdom 31.3 は実在しないポインターの捕捉で例外を投げる。ここでは捕捉の動きを見ない
  vi.spyOn(Element.prototype, "setPointerCapture").mockImplementation(() => {});
  window.localStorage.clear();
  window.innerWidth = 1600;
});
afterEach(cleanup);

describe("左の欄の幅", () => {
  it("ドラッグで幅を変え、範囲に収め、ブラウザーに保存する", () => {
    render(<Harness />);
    expect(shown()).toBe(SIDEBAR_WIDTH.initial);
    fireEvent.pointerDown(separator(), { button: 0, clientX: 300 });
    fireEvent.pointerMove(separator(), { clientX: 400 });
    expect(shown()).toBe(SIDEBAR_WIDTH.initial + 100);
    fireEvent.pointerMove(separator(), { clientX: 5000 });
    expect(shown()).toBe(SIDEBAR_WIDTH.max);
    fireEvent.pointerUp(separator());
    fireEvent.pointerMove(separator(), { clientX: 0 });
    expect(shown()).toBe(SIDEBAR_WIDTH.max);
    cleanup();
    render(<Harness />);
    expect(shown()).toBe(SIDEBAR_WIDTH.max);
  });

  it("矢印キーで幅を変え、ダブルクリックで元の幅に戻す", () => {
    render(<Harness />);
    fireEvent.keyDown(separator(), { key: "ArrowLeft" });
    expect(shown()).toBe(SIDEBAR_WIDTH.initial - 16);
    expect(separator().getAttribute("aria-valuenow")).toBe(
      String(SIDEBAR_WIDTH.initial - 16),
    );
    fireEvent.doubleClick(separator());
    expect(shown()).toBe(SIDEBAR_WIDTH.initial);
  });

  it("窓が狭いときは、会話の画面に幅を残すところまでしか広げない", () => {
    window.innerWidth = 900;
    render(<Harness />);
    fireEvent.pointerDown(separator(), { button: 0, clientX: 300 });
    fireEvent.pointerMove(separator(), { clientX: 5000 });
    expect(shown()).toBe(900 - 480);
    expect(separator().getAttribute("aria-valuenow")).toBe(String(900 - 480));
  });

  it("保存した値が読めないときは、元の幅で開く", () => {
    window.localStorage.setItem("tako.sidebarWidth", "wide");
    render(<Harness />);
    expect(shown()).toBe(SIDEBAR_WIDTH.initial);
  });
});
