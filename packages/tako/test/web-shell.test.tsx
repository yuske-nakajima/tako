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
import type { ServerEvent } from "../src/shared/rpc-contract.js";
import { Composer, shellCommandOf } from "../src/web/Composer.js";
import { installFakeServer } from "../src/web/catalog/fakeServer.js";
import type { CallRecord } from "../src/web/catalog/messages.js";
import { sampleSnapshot } from "../src/web/catalog/samples.js";
import { SessionPane } from "../src/web/SessionPane.js";
import {
  connectionLost,
  dispatchServerEvent,
} from "../src/web/server-events.js";
import { callWithPageToken, forgetPageToken } from "../src/web/shell-auth.js";
import {
  type CreateTerminalView,
  TerminalPanel,
  type TerminalView,
} from "../src/web/TerminalPanel.js";
import { chooseTheme } from "../src/web/theme.js";

const TOKEN = ["page", "token", "for", "tests"].join("-");

const emit = (event: ServerEvent) => dispatchServerEvent(JSON.stringify(event));

let calls: CallRecord[];
let server: ReturnType<typeof installFakeServer>;

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const meta = document.createElement("meta");
  meta.name = "tako-page-token";
  meta.content = TOKEN;
  document.head.append(meta);
  calls = [];
  server = installFakeServer((call) => calls.push(call));
  forgetPageToken();
  emit({ type: "connection", connectionId: "c1" });
});

afterEach(() => {
  cleanup();
  server.uninstall();
  vi.unstubAllGlobals();
  document.head.querySelector('meta[name="tako-page-token"]')?.remove();
});

describe("! コマンド", () => {
  it.each([
    ["!git status", "git status"],
    ["  ! ls -la ", "ls -la"],
    ["!", null],
    ["hello !world", null],
  ])("%j は %j を動かす", (text, command) => {
    expect(shellCommandOf(text)).toBe(command);
  });

  it("止まっている間は ! だけを受け付ける", () => {
    const onSend = vi.fn();
    const onShell = vi.fn();
    render(
      <Composer
        running={false}
        stopped
        permissionMode="default"
        terminal={false}
        onSend={onSend}
        onShell={onShell}
        onInterrupt={() => {}}
        onModeChange={() => {}}
        onModelChange={() => {}}
        onResume={() => {}}
        onOpenTerminal={() => {}}
      />,
    );
    const input = screen.getByRole("textbox", { name: "Message" });
    fireEvent.change(input, { target: { value: "hello" } });
    expect(screen.getByRole("button", { name: "Send" })).toHaveProperty(
      "disabled",
      true,
    );
    fireEvent.change(input, { target: { value: "!pwd" } });
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    expect(onShell).toHaveBeenCalledWith("pwd");
    expect(onSend).not.toHaveBeenCalled();
  });

  it("応答を待つ間に送り直しても、同じコマンドを 2 度動かさない", async () => {
    let finish: () => void = () => {};
    const onShell = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    render(
      <Composer
        running={false}
        stopped={false}
        permissionMode="default"
        terminal={false}
        onSend={() => {}}
        onShell={onShell}
        onInterrupt={() => {}}
        onModeChange={() => {}}
        onModelChange={() => {}}
        onResume={() => {}}
        onOpenTerminal={() => {}}
      />,
    );
    const input = screen.getByRole("textbox", { name: "Message" });
    fireEvent.change(input, { target: { value: "!git push" } });
    fireEvent.keyDown(input, { key: "Enter", metaKey: true });
    fireEvent.keyDown(input, { key: "Enter", metaKey: true });
    fireEvent.keyDown(input, { key: "Enter", metaKey: true, repeat: true });
    expect(onShell).toHaveBeenCalledTimes(1);
    await act(async () => finish());
  });

  it("画面のトークンを添えて動かし、止められる", async () => {
    server.use({
      "session.get": () => ({
        ...sampleSnapshot({ status: "idle" }),
        entries: [
          {
            kind: "shell",
            id: "r1",
            command: "sleep 9",
            stdout: "",
            stderr: "",
            status: "running",
            exitCode: null,
            sent: false,
          },
        ],
      }),
      "session.branches": () => ({ points: [] }),
      "shell.run": () => ({ runId: "r2" }),
      "shell.stop": () => ({ ok: true }),
    });
    render(
      <SessionPane
        sessionId="s1"
        connection={1}
        terminal={false}
        onNavigate={() => {}}
      />,
    );
    fireEvent.change(await screen.findByRole("textbox", { name: "Message" }), {
      target: { value: "!git status" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() =>
      expect(calls.map((call) => call.method)).toContain("shell.stop"),
    );
    expect(calls.find((call) => call.method === "shell.run")?.params).toEqual({
      sessionId: "s1",
      command: "git status",
      token: TOKEN,
    });
    expect(calls.find((call) => call.method === "shell.stop")?.params).toEqual({
      sessionId: "s1",
      runId: "r1",
      token: TOKEN,
    });
  });
});

class FakeView implements TerminalView {
  readonly cols = 80;
  readonly rows = 24;
  written: string[] = [];
  disposed = false;
  themed = 0;
  #data: ((data: string) => void) | null = null;

  write(data: string) {
    this.written.push(data);
  }
  onData(listener: (data: string) => void) {
    this.#data = listener;
  }
  fit() {}
  applyTheme() {
    this.themed += 1;
  }
  onResize() {}
  focus() {}
  dispose() {
    this.disposed = true;
  }
  type(data: string) {
    this.#data?.(data);
  }
}

describe("ターミナル", () => {
  it("開いて入出力をつなぎ、閉じるとサーバーのシェルも閉じる", async () => {
    const view = new FakeView();
    const createView: CreateTerminalView = async () => view;
    server.use({
      "terminal.open": () => {
        // 開く要求の応答より先に届く出力も、取りこぼさない
        emit({
          type: "terminal",
          terminalId: "t1",
          data: "$ ",
          exitCode: null,
        });
        return { terminalId: "t1" };
      },
      "terminal.write": () => ({ ok: true }),
      "terminal.close": () => ({ ok: true }),
    });
    const { unmount } = render(
      <TerminalPanel
        sessionId="s1"
        onClose={() => {}}
        createView={createView}
      />,
    );
    await screen.findByText("Terminal");
    expect(
      calls.find((call) => call.method === "terminal.open")?.params,
    ).toEqual({
      sessionId: "s1",
      connectionId: "c1",
      cols: 80,
      rows: 24,
      token: TOKEN,
    });
    act(() => {
      emit({
        type: "terminal",
        terminalId: "other",
        data: "x",
        exitCode: null,
      });
      emit({
        type: "terminal",
        terminalId: "t1",
        data: "ok",
        exitCode: null,
      });
    });
    view.type("ls\r");
    await waitFor(() =>
      expect(calls.map((call) => call.method)).toContain("terminal.write"),
    );
    expect(view.written).toEqual(["$ ", "ok"]);
    unmount();
    await waitFor(() =>
      expect(calls.map((call) => call.method)).toContain("terminal.close"),
    );
    expect(view.disposed).toBe(true);
  });

  it("明暗が変わったら、ターミナルの色を読み直す", async () => {
    const view = new FakeView();
    server.use({
      "terminal.open": () => ({ terminalId: "t1" }),
      "terminal.close": () => ({ ok: true }),
    });
    render(
      <TerminalPanel
        sessionId="s1"
        onClose={() => {}}
        createView={async () => view}
      />,
    );
    await waitFor(() =>
      expect(calls.map((call) => call.method)).toContain("terminal.open"),
    );
    const before = view.themed;
    act(() => chooseTheme("dark"));
    await waitFor(() => expect(view.themed).toBe(before + 1));
    delete document.documentElement.dataset.takoTheme;
  });

  it("シェルが終わったことを示す", async () => {
    server.use({
      "terminal.open": () => ({ terminalId: "t1" }),
      "terminal.close": () => ({ ok: true }),
    });
    render(
      <TerminalPanel
        sessionId="s1"
        onClose={() => {}}
        createView={async () => new FakeView()}
      />,
    );
    await screen.findByText("Terminal");
    act(() =>
      emit({
        type: "terminal",
        terminalId: "t1",
        data: "",
        exitCode: 0,
      }),
    );
    await screen.findByText("The shell exited.");
  });

  it("前の書き込みが終わるまで次を送らず、その間の入力をまとめて順に送る", async () => {
    const view = new FakeView();
    const received: string[] = [];
    let release: () => void = () => {};
    let held = true;
    server.use({
      "terminal.open": () => ({ terminalId: "t1" }),
      "terminal.write": ({ data }) => {
        received.push(data);
        return { ok: true };
      },
      "terminal.close": () => ({ ok: true }),
    });
    const fakeFetch = globalThis.fetch;
    // 最初の書き込みの応答だけを遅らせる
    globalThis.fetch = async (input, init) => {
      if (held && String(init?.body).includes("terminal.write")) {
        held = false;
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }
      return fakeFetch(input, init);
    };
    render(
      <TerminalPanel
        sessionId="s1"
        onClose={() => {}}
        createView={async () => view}
      />,
    );
    await screen.findByText("Terminal");
    view.type("l");
    view.type("s");
    view.type(" -la\r");
    await new Promise((resolve) => setTimeout(resolve, 10));
    release();
    await waitFor(() => expect(received.join("")).toBe("ls -la\r"));
    expect(received).toEqual(["l", "s -la\r"]);
  });
});

describe("ターミナルと接続", () => {
  it("画面の接続が切れたら、シェルが終わったことを示す", async () => {
    server.use({
      "terminal.open": () => ({ terminalId: "t1" }),
      "terminal.close": () => ({ ok: true }),
    });
    render(
      <TerminalPanel
        sessionId="s1"
        onClose={() => {}}
        createView={async () => new FakeView()}
      />,
    );
    await screen.findByText("Terminal");
    act(() => connectionLost());
    await screen.findByText("The shell exited.");
  });

  it("開く応答を待つ間に接続が変わったら、閉じて終わったことを示す", async () => {
    server.use({
      "terminal.open": () => {
        emit({ type: "connection", connectionId: "c2" });
        return { terminalId: "t1" };
      },
      "terminal.close": () => ({ ok: true }),
    });
    render(
      <TerminalPanel
        sessionId="s1"
        onClose={() => {}}
        createView={async () => new FakeView()}
      />,
    );
    await screen.findByText("The shell exited.");
    expect(calls.map((call) => call.method)).toContain("terminal.close");
  });

  it("書き込みにターミナルがないと返ったら、シェルが終わったことを示す", async () => {
    const view = new FakeView();
    server.use({
      "terminal.open": () => ({ terminalId: "t1" }),
      "terminal.write": () => {
        throw new Error("Terminal not found");
      },
      "terminal.close": () => ({ ok: true }),
    });
    const fakeFetch = globalThis.fetch;
    // 偽のサーバーは失敗を conflict の番号で返すので、見つからないの番号に置き換える
    globalThis.fetch = async (input, init) => {
      const response = await fakeFetch(input, init);
      const body = await response.json();
      if (body.error) body.error.code = -32002;
      return new Response(JSON.stringify(body));
    };
    render(
      <TerminalPanel
        sessionId="s1"
        onClose={() => {}}
        createView={async () => view}
      />,
    );
    await screen.findByText("Terminal");
    view.type("x");
    await screen.findByText("The shell exited.");
  });
});

describe("起動ごとのトークン", () => {
  it("tako を起動し直してトークンが違うと返ったら、取り直して送り直す", async () => {
    const fresh = ["fresh", "token"].join("-");
    server.use({
      "shell.run": (params) => {
        if (params.token !== fresh) throw new Error("Invalid page token");
        return { runId: "r1" };
      },
    });
    const fakeFetch = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      if (new URL(String(input), location.href).pathname === "/")
        return new Response(
          `<html><head><meta name="tako-page-token" content="${fresh}" /></head></html>`,
        );
      // 偽のサーバーは失敗を conflict の番号で返すので、トークンの失敗の番号に置き換える
      const response = await fakeFetch(input, init);
      const body = await response.json();
      if (body.error) body.error.code = -32004;
      return new Response(JSON.stringify(body));
    };
    await expect(
      callWithPageToken("shell.run", { sessionId: "s1", command: "ls" }),
    ).resolves.toEqual({ runId: "r1" });
    expect(calls.map((call) => call.params)).toEqual([
      { sessionId: "s1", command: "ls", token: TOKEN },
      { sessionId: "s1", command: "ls", token: fresh },
    ]);
  });
});
