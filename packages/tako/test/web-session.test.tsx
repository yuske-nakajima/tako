// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionSnapshot } from "../src/shared/rpc-contract.js";
import { installFakeServer } from "../src/web/catalog/fakeServer.js";
import type { CallRecord } from "../src/web/catalog/messages.js";
import {
  samplePermission,
  sampleSnapshot,
} from "../src/web/catalog/samples.js";
import { Markdown } from "../src/web/Markdown.js";
import { NewSessionDialog, NewSessionForm } from "../src/web/NewSessionForm.js";
import { PermissionPrompt } from "../src/web/PermissionPrompt.js";
import { SessionPane } from "../src/web/SessionPane.js";
import { dispatchServerEvent } from "../src/web/server-events.js";
import { useSession } from "../src/web/useSessions.js";

let calls: CallRecord[];
let server: ReturnType<typeof installFakeServer>;

beforeEach(() => {
  calls = [];
  server = installFakeServer((call) => calls.push(call));
});

afterEach(() => {
  cleanup();
  server.uninstall();
});

describe("useSession", () => {
  let snapshot: SessionSnapshot;

  beforeEach(() => {
    snapshot = { ...sampleSnapshot(), entries: [], seq: 3 };
    server.use({
      "session.get": () => snapshot,
      "session.branches": () => ({ points: [] }),
    });
  });

  const event = (seq: number, text: string) =>
    JSON.stringify({
      type: "session",
      sessionId: "s1",
      seq,
      entries: [{ kind: "user", id: `u${seq}`, text, images: [] }],
      state: null,
      reset: false,
    });

  it("続きの番号のイベントを重ね、古い番号は捨てる", async () => {
    const { result } = renderHook(() => useSession("s1", 1));
    await waitFor(() => expect(result.current.snapshot?.seq).toBe(3));
    act(() => dispatchServerEvent(event(3, "old")));
    act(() => dispatchServerEvent(event(4, "new")));
    expect(result.current.snapshot?.entries).toEqual([
      { kind: "user", id: "u4", text: "new", images: [] },
    ]);
    expect(result.current.snapshot?.seq).toBe(4);
  });

  it("番号が飛んだら、全体を読み直す", async () => {
    const { result } = renderHook(() => useSession("s1", 1));
    await waitFor(() => expect(result.current.snapshot?.seq).toBe(3));
    const loads = calls.filter((call) => call.method === "session.get").length;
    snapshot = {
      ...snapshot,
      seq: 9,
      entries: [{ kind: "user", id: "u9", text: "reloaded", images: [] }],
    };
    act(() => dispatchServerEvent(event(6, "skipped")));
    await waitFor(() => expect(result.current.snapshot?.seq).toBe(9));
    expect(calls.filter((call) => call.method === "session.get").length).toBe(
      loads + 1,
    );
    expect(result.current.snapshot?.entries).toEqual(snapshot.entries);
  });

  it("ほかのセッションのイベントは無視する", async () => {
    const { result } = renderHook(() => useSession("s1", 1));
    await waitFor(() => expect(result.current.snapshot?.seq).toBe(3));
    act(() =>
      dispatchServerEvent(
        JSON.stringify({ ...JSON.parse(event(4, "x")), sessionId: "s2" }),
      ),
    );
    expect(result.current.snapshot?.seq).toBe(3);
  });
});

describe("PermissionPrompt", () => {
  it("入力を直して許可すると、直した入力を返し、JSON でない間は押せない", () => {
    const onAnswer = vi.fn();
    render(
      <PermissionPrompt request={samplePermission()} onAnswer={onAnswer} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit input" }));
    const field = screen.getByRole("textbox");
    fireEvent.change(field, { target: { value: "{" } });
    const allow = screen.getByRole("button", { name: "Allow with changes" });
    expect((allow as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(field, { target: { value: '{"command":"ls"}' } });
    fireEvent.click(allow);
    expect(onAnswer).toHaveBeenCalledWith({
      behavior: "allow",
      updatedInput: { command: "ls" },
    });
  });

  it("拒否は理由を付けて返す", () => {
    const onAnswer = vi.fn();
    render(
      <PermissionPrompt request={samplePermission()} onAnswer={onAnswer} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Deny" }));
    expect(onAnswer).toHaveBeenCalledWith({
      behavior: "deny",
      message: expect.any(String),
    });
  });

  it("答えられなくなった確認には、答えるボタンを出さない", () => {
    render(
      <PermissionPrompt
        request={samplePermission({ stale: true })}
        onAnswer={() => {}}
      />,
    );
    expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
    expect(screen.getByText(/Resume the session/)).toBeTruthy();
  });
});

describe("Markdown", () => {
  it("HTML と危険な URL を描かない", () => {
    const { container } = render(
      <Markdown
        text={
          '<img src=x onerror="alert(1)"><script>alert(1)</script>\n\n[bad](javascript:alert(1)) [good](https://example.com)'
        }
      />,
    );
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("script")).toBeNull();
    const links = [...container.querySelectorAll("a")];
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "",
      "https://example.com",
    ]);
    expect(links[1]?.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("表とコードの色分けを描く", () => {
    const { container } = render(
      <Markdown text={"| a |\n| - |\n| 1 |\n\n```ts\nconst x = 1;\n```"} />,
    );
    expect(container.querySelector("table")).not.toBeNull();
    expect(container.querySelector("code.hljs")).not.toBeNull();
  });
});

describe("新しいセッションの欄", () => {
  it("始める途中にもう一度送っても、セッションを 1 つだけ始める", async () => {
    let finish: () => void = () => {};
    const onStart = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    render(<NewSessionForm disabled={false} onStart={onStart} />);
    fireEvent.change(screen.getByLabelText("Directory"), {
      target: { value: "/srv/projects/example" },
    });
    fireEvent.change(screen.getByLabelText("First message", { exact: false }), {
      target: { value: "hello" },
    });
    const form = screen.getByRole("button", { name: "Start" }).closest("form");
    if (!form) throw new Error("form がない");
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Start" })).toHaveProperty(
      "disabled",
      true,
    );
    await act(async () => finish());
    // 最初の発言は省けるので、ディレクトリーが残っていれば次も始められる
    expect(screen.getByRole("button", { name: "Start" })).toHaveProperty(
      "disabled",
      false,
    );
    expect(
      screen.getByLabelText("First message", { exact: false }),
    ).toHaveProperty("value", "");
  });
});

describe("新しいセッションの欄の始め方", () => {
  it("ディレクトリーだけで始められ、⌘ + Enter でも始める", async () => {
    const onStart = vi.fn(async () => {});
    render(<NewSessionForm disabled={false} onStart={onStart} />);
    expect(screen.getByRole("button", { name: "Start" })).toHaveProperty(
      "disabled",
      true,
    );
    fireEvent.change(screen.getByLabelText("Directory"), {
      target: { value: "/srv/projects/example" },
    });
    const prompt = screen.getByLabelText("First message", { exact: false });
    fireEvent.keyDown(prompt, { key: "Enter" });
    expect(onStart).not.toHaveBeenCalled();
    fireEvent.keyDown(prompt, { key: "Enter", metaKey: true });
    await waitFor(() =>
      expect(onStart).toHaveBeenCalledWith("/srv/projects/example", "", null),
    );
  });

  it("選んだモードを渡す", async () => {
    const onStart = vi.fn(async () => {});
    render(<NewSessionForm disabled={false} onStart={onStart} />);
    fireEvent.change(screen.getByLabelText("Directory"), {
      target: { value: "/srv/x" },
    });
    fireEvent.change(screen.getByLabelText("Mode"), {
      target: { value: "acceptEdits" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    await waitFor(() =>
      expect(onStart).toHaveBeenCalledWith("/srv/x", "", "acceptEdits"),
    );
  });
});

describe("新しいセッションのダイアログ", () => {
  it("ディレクトリーを入れて開くと最初の発言の欄から始め、Esc と外側の押下で閉じる", () => {
    const onClose = vi.fn();
    render(
      <NewSessionDialog
        initialCwd="/srv/a"
        disabled={false}
        onStart={() => {}}
        onClose={onClose}
      />,
    );
    const dialog = screen.getByRole("dialog", { name: "New session" });
    expect(
      (within(dialog).getByLabelText("Directory") as HTMLInputElement).value,
    ).toBe("/srv/a");
    expect(document.activeElement).toBe(
      within(dialog).getByLabelText("First message (optional)"),
    );
    fireEvent.pointerDown(dialog);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.pointerDown(dialog.parentElement as HTMLElement);
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("始めている間は、Esc でも閉じない", async () => {
    const onClose = vi.fn();
    let finish = () => {};
    render(
      <NewSessionDialog
        initialCwd="/srv/a"
        disabled={false}
        onStart={() =>
          new Promise<void>((resolve) => {
            finish = resolve;
          })
        }
        onClose={onClose}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => finish());
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("ディレクトリーなしで開くと、ディレクトリーの欄から始める", () => {
    render(
      <NewSessionDialog
        initialCwd=""
        disabled={false}
        onStart={() => {}}
        onClose={() => {}}
      />,
    );
    expect(document.activeElement).toBe(screen.getByLabelText("Directory"));
  });
});

describe("閉じた会話を覚えるか", () => {
  it.each([
    ["発言のある会話は覚える", true],
    ["発言のない会話は、claude が保存せず開き直せないので覚えない", false],
  ])("%s", async (_name, spoken) => {
    const snapshot = sampleSnapshot();
    server.use({
      "session.get": () => ({
        ...snapshot,
        entries: spoken
          ? [{ kind: "user", id: "u1", text: "hello", images: [] }]
          : [],
      }),
      "session.branches": () => ({ points: [] }),
      "session.close": () => ({ ok: true }),
    });
    const onClosed = vi.fn();
    const onNavigate = vi.fn();
    render(
      <SessionPane
        sessionId={snapshot.summary.id}
        connection={1}
        terminal={false}
        onNavigate={onNavigate}
        onClosed={onClosed}
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Close session" }),
    );
    await waitFor(() => expect(onNavigate).toHaveBeenCalledWith(null));
    expect(onClosed).toHaveBeenCalledTimes(spoken ? 1 : 0);
  });
});
