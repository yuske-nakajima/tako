// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ArgField } from "../src/web/catalog/ArgField.js";
import { catalogs } from "../src/web/catalog/catalogs.js";
import { installFakeServer } from "../src/web/catalog/fakeServer.js";
import type { CallRecord } from "../src/web/catalog/messages.js";

let calls: CallRecord[];
let server: ReturnType<typeof installFakeServer>;

beforeEach(() => {
  // jsdom には ResizeObserver がない
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  calls = [];
  server = installFakeServer((call) => calls.push(call));
});

afterEach(() => {
  cleanup();
  server.uninstall();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

function show(id: string, name: string) {
  const catalog = catalogs.find((entry) => entry.id === id);
  const story = catalog?.stories.find((entry) => entry.name === name);
  if (!catalog || !story) throw new Error(`見本がありません: ${id} / ${name}`);
  // iframe に送るときと同じく、JSON で表せる値だけが部品に届く
  const args = JSON.parse(JSON.stringify(story.args));
  expect(args).toEqual(story.args);
  server.use(catalog.server?.(args) ?? {});
  return render(catalog.render(args));
}

describe("カタログの見本", () => {
  for (const { id, stories } of catalogs)
    for (const { name } of stories)
      it(`${id} / ${name} が描ける`, async () => {
        const errors = vi.spyOn(console, "error");
        const { container } = show(id, name);
        await waitFor(() =>
          expect(container.childElementCount).toBeGreaterThan(0),
        );
        // 部品が描いたあとに呼ぶ操作の答えまで待つ
        await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
        expect(calls.filter((call) => call.error)).toEqual([]);
        expect(errors).not.toHaveBeenCalled();
      });

  it("見本の名前は部品の中で重ならない", () => {
    for (const { stories } of catalogs)
      expect(new Set(stories.map(({ name }) => name)).size).toBe(
        stories.length,
      );
  });

  it("画面全体の見本で、一覧からセッションを開いて許可を返せる", async () => {
    show("App", "Session waiting for permission");
    fireEvent.click(
      await screen.findByRole("link", {
        name: /^Why do the date tests fail/,
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Allow" }));
    await waitFor(() =>
      expect(calls.map((call) => call.method)).toContain("permission.respond"),
    );
    expect(
      calls.find((call) => call.method === "permission.respond")?.params,
    ).toEqual({
      sessionId: "s1",
      requestId: "p1",
      decision: { behavior: "allow" },
    });
  });

  it("Option+N で新しいセッションを開く。文字を打つ欄の中では受けない", async () => {
    show("App", "Idle session");
    const composer = await screen.findByLabelText("Message");
    const typed = fireEvent.keyDown(composer, {
      key: "˜",
      code: "KeyN",
      altKey: true,
    });
    expect(typed).toBe(true);
    expect(screen.queryByRole("dialog", { name: "New session" })).toBeNull();
    await waitFor(() =>
      expect(
        (
          screen.getByRole("button", {
            name: "+ New session",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(false),
    );
    fireEvent.keyDown(document.body, { key: "˜", code: "KeyN", altKey: true });
    expect(screen.getByRole("dialog", { name: "New session" })).toBeDefined();
  });

  it("始めている間に閉じて開き直したダイアログは、前の開始の結果で閉じない", async () => {
    show("App", "Nothing open");
    const newButton = await screen.findByRole("button", {
      name: "+ New session",
    });
    await waitFor(() =>
      expect((newButton as HTMLButtonElement).disabled).toBe(false),
    );
    let release = () => {};
    const inner = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      if (JSON.parse(String(init?.body ?? "{}")).method === "session.start")
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      return inner(input, init);
    };
    fireEvent.click(newButton);
    fireEvent.change(screen.getByLabelText("Directory"), {
      target: { value: "/srv/a" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    // 履歴に積んだダイアログは、戻る操作で閉じる。jsdom は popstate を非同期に送る
    await act(async () => {
      const popped = new Promise((resolve) =>
        window.addEventListener("popstate", resolve, { once: true }),
      );
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      await popped;
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(newButton);
    await act(async () => release());
    await waitFor(() =>
      expect(calls.map((call) => call.method)).toContain("session.start"),
    );
    expect(screen.getByRole("dialog", { name: "New session" })).toBeDefined();
    expect(window.location.pathname).toBe("/");
  });

  it("一覧の検索の文字を URL の ?q= から読み、打ち終えてから書く", async () => {
    window.history.replaceState(null, "", "/?q=hello");
    show("App", "Idle session");
    const search = (await screen.findByLabelText(
      "Search sessions",
    )) as HTMLInputElement;
    expect(search.value).toBe("hello");
    const query = () => new URLSearchParams(window.location.search).get("q");
    fireEvent.change(search, { target: { value: "ta" } });
    fireEvent.change(search, { target: { value: "tako" } });
    expect(search.value).toBe("tako");
    expect(query()).toBe("hello");
    await waitFor(() => expect(query()).toBe("tako"));
    expect(search.value).toBe("tako");
    fireEvent.change(search, { target: { value: "" } });
    await waitFor(() => expect(query()).toBeNull());
    window.history.replaceState(null, "", "/");
  });

  it("claude がないときは、案内を出して開始を止める", async () => {
    show("App", "claude not found");
    expect(await screen.findByText(/was not found in PATH/)).toBeTruthy();
    expect(
      (
        screen.getByRole("button", {
          name: "+ New session",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });
});

describe("ArgField", () => {
  it("JSON として読めない間は値を変えず、読めるようになったら渡す", () => {
    const onChange = vi.fn();
    const argField = (value: unknown) => (
      <ArgField
        name="options"
        initial={["a"]}
        value={value}
        onChange={onChange}
      />
    );
    const { rerender } = render(argField(["a"]));
    const field = screen.getByRole("textbox");
    fireEvent.change(field, { target: { value: "[" } });
    expect(screen.getByText("Not valid JSON")).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: '["b"]' } });
    expect(onChange).toHaveBeenLastCalledWith(["b"]);
    expect(screen.queryByText("Not valid JSON")).toBeNull();
    // 型の違う値を打っても、欄は JSON のまま残る
    rerender(argField(5));
    expect(screen.getByRole("textbox")).toBe(field);
  });
});
