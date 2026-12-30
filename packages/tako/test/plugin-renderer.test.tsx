// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import {
  isTakoInitMessage,
  isTakoRenderMessage,
} from "@yuske-nakajima/tako-plugin-kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  commandName,
  findRenderer,
  renderSubject,
} from "../src/shared/plugin-renderer.js";
import type { Entry, PluginSummary } from "../src/shared/rpc-contract.js";
import {
  Conversation,
  type ConversationActions,
} from "../src/web/Conversation.js";
import { sampleSnapshot } from "../src/web/catalog/samples.js";
import {
  PluginsContext,
  RendererFrame,
  rendererFor,
} from "../src/web/RendererFrame.js";

type ToolEntry = Extract<Entry, { kind: "tool" }>;
type ShellEntry = Extract<Entry, { kind: "shell" }>;

const ORIGIN = "http://127.0.0.1:4300";

function plugin(overrides: Partial<PluginSummary> = {}): PluginSummary {
  return {
    source: { kind: "link" },
    mcp: [],
    automatic: [],
    name: "logs",
    path: "/srv/plugins/logs",
    command: ["node", "server.mjs"],
    access: "read",
    events: [],
    server: "running",
    problem: null,
    views: [],
    origin: ORIGIN,
    renderers: [{ tool: "Bash", command: "git", path: "/git" }],
    schedules: [],
    ...overrides,
  };
}

function bash(command: string, overrides: Partial<ToolEntry> = {}): ToolEntry {
  return {
    kind: "tool",
    id: "t1",
    name: "Bash",
    input: { command },
    status: "success",
    output: "commit 1",
    images: [],
    structuredContent: null,
    ...overrides,
  };
}

function shell(overrides: Partial<ShellEntry> = {}): ShellEntry {
  return {
    kind: "shell",
    id: "s1",
    command: "git log",
    stdout: "commit 1\n",
    stderr: "",
    status: "exited",
    exitCode: 0,
    sent: false,
    ...overrides,
  };
}

beforeEach(() => {
  // jsdom は iframe の行き先を変えると窓を作り直す。ブラウザーでは窓は同じなので、行き先を記録するだけにする
  vi.spyOn(HTMLIFrameElement.prototype, "src", "set").mockImplementation(
    function (this: HTMLIFrameElement, value: string) {
      this.dataset.src = value;
    },
  );
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("出力を描くプラグインの選び方", () => {
  it("コマンドの最初の語の名前を取り出す", () => {
    expect(commandName("git log --oneline")).toBe("git");
    expect(commandName("  LANG=C TZ=UTC /usr/bin/git status")).toBe("git");
    // 引用符は語の境目を変えるので、解かずに断る
    expect(commandName('"git" log')).toBeNull();
    expect(commandName('GIT_X="a git" cat secret')).toBeNull();
    expect(commandName("A='x y' git log")).toBeNull();
    expect(commandName("git\\ log")).toBeNull();
    expect(commandName("FOO=1")).toBeNull();
    // つないだコマンドは、最初の名前で決めない
    for (const chained of [
      "git log; cat secret",
      "git log && cat secret",
      "git log | tee out",
      "git log\ncat secret",
      "git log `cat secret`",
      "git log $(cat secret)",
      "git diff --no-index <(cat secret) /dev/null",
      "git log >(cat)",
    ])
      expect(commandName(chained)).toBeNull();
    expect(commandName("   ")).toBeNull();
  });

  it("Bash はコマンドを、ほかのツールは名前だけを対象にする", () => {
    expect(renderSubject(bash("git log"))).toEqual({
      tool: "Bash",
      command: "git log",
    });
    expect(renderSubject(shell())).toEqual({
      tool: "Bash",
      command: "git log",
    });
    expect(
      renderSubject(bash("x", { name: "Read", input: { command: "git" } })),
    ).toEqual({ tool: "Read", command: null });
    expect(
      renderSubject({
        kind: "notice",
        id: "n1",
        level: "info",
        text: "x",
      }),
    ).toBeNull();
  });

  it("サーバーが動いているプラグインのうち、一覧の順で最初に当てはまる宣言を使う", () => {
    const plugins = [
      plugin({ name: "stopped", origin: null }),
      plugin({
        name: "any",
        origin: "http://127.0.0.1:4400",
        renderers: [
          { tool: "Bash", command: "npm", path: "/npm" },
          { tool: "Bash", command: null, path: "/all" },
        ],
      }),
      plugin(),
    ];
    expect(
      findRenderer(plugins, { tool: "Bash", command: "npm test" }),
    ).toEqual({ plugin: "any", origin: "http://127.0.0.1:4400", path: "/npm" });
    expect(findRenderer(plugins, { tool: "Bash", command: "git log" })).toEqual(
      { plugin: "any", origin: "http://127.0.0.1:4400", path: "/all" },
    );
    expect(
      findRenderer([plugin()], { tool: "Bash", command: "gitk" }),
    ).toBeNull();
    expect(
      findRenderer([plugin()], { tool: "Bash", command: "git log && ls" }),
    ).toBeNull();
    // command を書いていない宣言は、つないだコマンドも描く
    expect(
      findRenderer(
        [
          plugin({
            renderers: [{ tool: "Bash", command: null, path: "/all" }],
          }),
        ],
        { tool: "Bash", command: "git log && ls" },
      ),
    ).toMatchObject({ path: "/all" });
    expect(
      findRenderer([plugin()], { tool: "Read", command: null }),
    ).toBeNull();
    expect(
      findRenderer([plugin({ origin: null })], {
        tool: "Bash",
        command: "git log",
      }),
    ).toBeNull();
  });

  it("拒まれたツールと、許可を待っているツールは描かない", () => {
    expect(rendererFor([plugin()], bash("git log"), false)).not.toBeNull();
    expect(rendererFor([plugin()], bash("git log"), true)).toBeNull();
    expect(
      rendererFor([plugin()], bash("git log", { status: "denied" }), false),
    ).toBeNull();
    expect(rendererFor(null, bash("git log"), false)).toBeNull();
  });
});

describe("RendererFrame", () => {
  function frameOf(): HTMLIFrameElement {
    return screen.getByTitle("Output drawn by logs") as HTMLIFrameElement;
  }

  function fromView(
    frame: HTMLIFrameElement,
    data: unknown,
    origin: string = ORIGIN,
  ) {
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data,
          source: frame.contentWindow,
          origin,
        }),
      );
    });
  }

  it("テーマと出力を、プラグインのオリジンだけに送り、出力が変わるたびに送り直す", () => {
    const target = { plugin: "logs", origin: ORIGIN, path: "/git" };
    const { rerender } = render(
      <RendererFrame
        entry={shell({ status: "running", exitCode: null, stdout: "a" })}
        target={target}
        sessionId="s1"
        sessionCwd="/srv/app"
      />,
    );
    const frame = frameOf();
    expect(frame.getAttribute("src")).toBe(`${ORIGIN}/git`);
    expect(frame.getAttribute("sandbox")).toBe(
      "allow-scripts allow-same-origin allow-forms",
    );
    const post = vi.spyOn(frame.contentWindow as Window, "postMessage");
    fromView(frame, { type: "tako:ready" });
    const sent = post.mock.calls.map(([data, to]) => ({ data, to }));
    expect(sent.every((call) => (call.to as unknown) === ORIGIN)).toBe(true);
    expect(sent.some((call) => isTakoInitMessage(call.data))).toBe(true);
    const render1 = sent.find((call) => isTakoRenderMessage(call.data));
    expect(render1?.data).toMatchObject({
      tool: "Bash",
      source: "user",
      command: "git log",
      status: "running",
      output: "a",
      exitCode: null,
    });

    post.mockClear();
    rerender(
      <RendererFrame
        entry={shell({ status: "exited", exitCode: 1, stdout: "ab" })}
        target={target}
        sessionId="s1"
        sessionCwd="/srv/app"
      />,
    );
    const render2 = post.mock.calls.find(([data]) => isTakoRenderMessage(data));
    expect(render2?.[0]).toMatchObject({
      status: "error",
      output: "ab",
      exitCode: 1,
    });
  });

  it("会話を開き直した ! は終了コードがないので、成否のわからない done として送る", () => {
    render(
      <RendererFrame
        entry={shell({ status: "exited", exitCode: null })}
        target={{ plugin: "logs", origin: ORIGIN, path: "/git" }}
        sessionId="s1"
        sessionCwd="/srv/app"
      />,
    );
    const frame = frameOf();
    const post = vi.spyOn(frame.contentWindow as Window, "postMessage");
    fromView(frame, { type: "tako:ready" });
    const sent = post.mock.calls.find(([data]) => isTakoRenderMessage(data));
    expect(sent?.[0]).toMatchObject({ status: "done", exitCode: null });
  });

  it("画面が知らせた高さに合わせ、範囲の外は収め、ほかのオリジンからの知らせは捨てる", () => {
    render(
      <RendererFrame
        entry={bash("git log")}
        target={{ plugin: "logs", origin: ORIGIN, path: "/git" }}
        sessionId="s1"
        sessionCwd="/srv/app"
      />,
    );
    const frame = frameOf();
    fromView(frame, { type: "tako:size", height: 300 });
    expect(frame.style.height).toBe("300px");
    fromView(frame, { type: "tako:size", height: 5000 });
    expect(frame.style.height).toBe("720px");
    fromView(frame, { type: "tako:size", height: 10 });
    expect(frame.style.height).toBe("48px");
    fromView(frame, { type: "tako:size", height: 200 }, "http://127.0.0.1:9");
    expect(frame.style.height).toBe("48px");
  });
});

describe("会話の中の描画", () => {
  const noop = () => {};
  const actions = {
    onSend: noop,
    onShell: noop,
    onStopShell: noop,
    onInterrupt: noop,
    onModeChange: noop,
    onResume: noop,
    onAnswer: noop,
    onFork: noop,
    onStopTask: noop,
    onSwitch: noop,
    onClose: noop,
    onRename: noop,
    onLoadStatus: async () => {
      throw new Error("unused");
    },
    onLoadCommands: async () => [],
  } as unknown as ConversationActions;

  function view(entries: Entry[]) {
    const snapshot = { ...sampleSnapshot({ status: "idle" }), entries };
    return render(
      <PluginsContext.Provider value={[plugin()]}>
        <Conversation snapshot={snapshot} branches={[]} actions={actions} />
      </PluginsContext.Provider>,
    );
  }

  it("終わったターンでも、描いた出力はまとめた行に入れずに見せる", () => {
    view([
      { kind: "user", id: "u1", text: "log", images: [], app: null },
      bash("ls", { id: "t0" }),
      bash("git log"),
      {
        kind: "assistant",
        id: "a1",
        text: "done",
        streaming: false,
        messageId: "m1",
      },
    ]);
    expect(screen.getAllByTitle("Output drawn by logs")).toHaveLength(1);
    expect(screen.getByText(/Tool calls: 1/)).toBeDefined();
  });

  it("! の出力を描くときは、元の出力をたたんで残す", () => {
    view([shell(), shell({ id: "s2", command: "ls", stdout: "file\n" })]);
    expect(screen.getAllByTitle("Output drawn by logs")).toHaveLength(1);
    const original = screen.getByText("Original output");
    expect(original.closest("details")?.open).toBe(false);
    expect(screen.getByText("file").closest("details")).toBeNull();
  });

  it("拒まれた Bash は、描かずに元の表示にする", () => {
    view([bash("git log", { status: "denied", output: null })]);
    expect(screen.queryByTitle("Output drawn by logs")).toBeNull();
  });
});
