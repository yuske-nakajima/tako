// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const draw = vi.fn(async (id: string, _source: string) => ({
  svg: `<svg id="${id}"></svg>`,
}));
vi.mock("mermaid", () => ({
  default: { initialize: () => {}, render: draw },
}));

const { Markdown } = await import("../src/web/Markdown.js");
const { chooseTheme } = await import("../src/web/theme.js");

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  delete document.documentElement.dataset.takoTheme;
});

// mermaid.render は、渡した id と同じ id の要素を画面から消す
it("明暗が変わるたびに、画面に出ている図と違う id で描く", async () => {
  render(<Markdown text={"```mermaid\ngraph TD\n```"} />);
  await waitFor(() => expect(draw).toHaveBeenCalledTimes(1));
  await act(async () => chooseTheme("dark"));
  await waitFor(() => expect(draw).toHaveBeenCalledTimes(2));
  await act(async () => chooseTheme("light"));
  await waitFor(() => expect(draw).toHaveBeenCalledTimes(3));
  expect(new Set(draw.mock.calls.map(([id]) => id)).size).toBe(3);
});
