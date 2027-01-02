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
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  Entry,
  SessionSummary,
  SlashCommand,
} from "../src/shared/rpc-contract.js";
import { activityOf, useUnread } from "../src/web/activity.js";
import { Composer } from "../src/web/Composer.js";
import {
  Conversation,
  type ConversationActions,
} from "../src/web/Conversation.js";
import {
  sampleEntries,
  sampleSnapshot,
  sampleSummary,
} from "../src/web/catalog/samples.js";
import { EntryView } from "../src/web/EntryView.js";
import { Markdown } from "../src/web/Markdown.js";
import { SessionList } from "../src/web/SessionList.js";
import { resumeCommand } from "../src/web/SessionStatusPanel.js";
import { rankCommands, slashQuery } from "../src/web/slash.js";
import { groupTurns, toolCounts, toolLabel } from "../src/web/turns.js";

afterEach(() => {
  cleanup();
});

const COMMANDS: SlashCommand[] = [
  {
    name: "compact",
    description: "Compact the conversation",
    argumentHint: "",
  },
  { name: "context", description: "Show context usage", argumentHint: "" },
  { name: "general:commit", description: "Commit changes", argumentHint: "" },
];

function tool(id: string, name = "Bash"): Entry {
  return {
    kind: "tool",
    id,
    name,
    input: { command: "ls" },
    status: "success",
    output: "",
    images: [],
    structuredContent: null,
  };
}

function actions(
  overrides: Partial<ConversationActions> = {},
): ConversationActions {
  const noop = () => {};
  return {
    onSend: vi.fn(),
    onShell: noop,
    onStopShell: noop,
    onInterrupt: noop,
    onModeChange: noop,
    onModelChange: noop,
    onResume: noop,
    onAnswer: noop,
    onFork: noop,
    onStopTask: noop,
    onSwitch: noop,
    onClose: noop,
    onRename: vi.fn(),
    onLoadStatus: async () => ({
      model: "claude-opus-5-5",
      claudeCodeVersion: "3.1.0",
      account: {
        email: "someone@example.com",
        organization: null,
        subscriptionType: "max",
        apiProvider: "firstParty",
      },
    }),
    onLoadCommands: async () => COMMANDS,
    ...overrides,
  };
}

describe("終わったターンの手順", () => {
  const entries: Entry[] = [
    {
      kind: "user",
      id: "u1",
      text: "first",
      images: [],
      app: null,
      reference: null,
    },
    tool("t1"),
    {
      kind: "assistant",
      id: "a0",
      text: "checking",
      streaming: false,
      messageId: null,
    },
    tool("t2", "mcp__general__hud"),
    {
      kind: "assistant",
      id: "a1",
      text: "done",
      streaming: false,
      messageId: "m1",
    },
    {
      kind: "user",
      id: "u2",
      text: "second",
      images: [],
      app: null,
      reference: null,
    },
    tool("t3"),
  ];

  it("終わったターンは、発言と最後の返答の間を 1 行にまとめ、動いているターンは積んだまま見せる", () => {
    const rows = groupTurns(entries, true);
    expect(
      rows.map((row) =>
        row.kind === "entry"
          ? row.entry.id
          : `work(${row.entries.map((entry) => entry.id).join(",")})`,
      ),
    ).toEqual(["u1", "work(t1,a0,t2)", "a1", "u2", "t3"]);
  });

  it("残すと決めた項目はまとめず、その前後を別々にまとめる", () => {
    const rows = groupTurns(entries, true, (entry) => entry.id === "a0");
    expect(
      rows.map((row) =>
        row.kind === "entry"
          ? row.entry.id
          : `work(${row.entries.map((entry) => entry.id).join(",")})`,
      ),
    ).toEqual(["u1", "work(t1)", "a0", "work(t2)", "a1", "u2", "t3"]);
    // 残した項目のほかにツールがなければ、まとめない
    const only = groupTurns(entries, true, (entry) => entry.kind === "tool");
    expect(only.every((row) => row.kind === "entry")).toBe(true);
  });

  it("返答のあとに知らせが続いても、まとめる", () => {
    const rows = groupTurns(sampleEntries(), false);
    expect(rows.map((row) => row.kind)).toEqual([
      "entry",
      "work",
      "entry",
      "entry",
    ]);
  });

  it("ツールの名前を数え、MCP の名前を短くする", () => {
    expect(toolLabel("mcp__general__hud")).toBe("general · hud");
    expect(toolLabel("Bash")).toBe("Bash");
    expect(toolCounts(entries.slice(0, 5))).toEqual([
      ["Bash", 1],
      ["general · hud", 1],
    ]);
  });

  it("まとめた手順は閉じて出し、▶ を押すと開く", () => {
    render(
      <Conversation
        snapshot={{ ...sampleSnapshot(), entries }}
        branches={[]}
        actions={actions()}
      />,
    );
    const group = screen.getByText("Tool calls: 2").closest("details");
    expect(group?.open).toBe(false);
    expect(
      within(group as HTMLElement).getByText("Bash 1 · general · hud 1"),
    ).toBeDefined();
    fireEvent.click(screen.getByText("Tool calls: 2"));
    expect(group?.open).toBe(true);
  });
});

describe("スラッシュコマンドの候補", () => {
  it("/ のあとの 1 語だけを候補の対象にし、頭が合うものを先に並べる", () => {
    expect(slashQuery("/co")).toBe("co");
    expect(slashQuery("/")).toBe("");
    expect(slashQuery("/compact now")).toBeNull();
    expect(slashQuery("hi /co")).toBeNull();
    expect(rankCommands(COMMANDS, "com").map(({ name }) => name)).toEqual([
      "compact",
      "general:commit",
    ]);
  });

  async function typed(value: string) {
    const loadCommands = vi.fn(async () => COMMANDS);
    render(
      <Composer
        running={false}
        stopped={false}
        permissionMode="default"
        terminal={false}
        onSend={() => {}}
        onShell={() => {}}
        onInterrupt={() => {}}
        onModeChange={() => {}}
        onModelChange={() => {}}
        onResume={() => {}}
        onOpenTerminal={() => {}}
        loadCommands={loadCommands}
      />,
    );
    const input = screen.getByLabelText("Message") as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value } });
    await waitFor(() => expect(loadCommands).toHaveBeenCalled());
    return input;
  }

  it("/ を打つと説明付きで並べ、↓ と Tab で選んだコマンドを入れる", async () => {
    const input = await typed("/co");
    const menu = await screen.findByRole("listbox", { name: "Commands" });
    expect(
      within(menu)
        .getAllByRole("option")
        .map((option) => option.querySelector(".command-name")?.textContent),
    ).toEqual(["/compact", "/context", "/general:commit"]);
    expect(within(menu).getByText("Compact the conversation")).toBeDefined();
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Tab" });
    expect(input.value).toBe("/context ");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("tako が受ける /status も候補に出し、Esc で候補を閉じる", async () => {
    const input = await typed("/st");
    expect(
      await screen.findByRole("option", { name: /^\/status/ }),
    ).toBeDefined();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
  });
});

describe("会話の見出し", () => {
  it("/status を送ると、claude に送らずに状態の欄を開く", async () => {
    const onSend = vi.fn();
    render(
      <Conversation
        snapshot={sampleSnapshot()}
        branches={[]}
        actions={actions({ onSend })}
      />,
    );
    const input = screen.getByLabelText("Message");
    fireEvent.change(input, { target: { value: "/status" } });
    fireEvent.keyDown(input, { key: "Enter", metaKey: true });
    const panel = await screen.findByRole("region", { name: "Session status" });
    expect(onSend).not.toHaveBeenCalled();
    expect(await within(panel).findByText("claude-opus-5-5")).toBeDefined();
    expect(within(panel).getByText("someone@example.com · max")).toBeDefined();
    expect(
      within(panel).getByText(resumeCommand(sampleSummary().cwd, "s1")),
    ).toBeDefined();
  });

  it("resume のコマンドをコピーする。パスは要るときだけ引用符で囲む", async () => {
    expect(resumeCommand("/srv/app", "abc")).toBe(
      "cd /srv/app && claude --resume abc",
    );
    expect(resumeCommand("/srv/my app's", "abc")).toBe(
      "cd '/srv/my app'\\''s' && claude --resume abc",
    );
    const writeText = vi.fn(async () => {});
    Object.assign(navigator, { clipboard: { writeText } });
    render(
      <Conversation
        snapshot={sampleSnapshot()}
        branches={[]}
        actions={actions()}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Copy resume command" }),
    );
    await screen.findByRole("button", { name: "Copied" });
    expect(writeText).toHaveBeenCalledWith(
      resumeCommand(sampleSummary().cwd, "s1"),
    );
  });

  it("見出しから名前を変え、Esc では変えない", async () => {
    const onRename = vi.fn();
    render(
      <Conversation
        snapshot={sampleSnapshot()}
        branches={[]}
        actions={actions({ onRename })}
      />,
    );
    const rename = () =>
      fireEvent.click(
        screen.getByRole("button", {
          name: "Rename Why do the date tests fail?",
        }),
      );
    rename();
    fireEvent.keyDown(screen.getByLabelText("Session name"), {
      key: "Escape",
    });
    expect(onRename).not.toHaveBeenCalled();
    rename();
    const field = screen.getByLabelText("Session name");
    fireEvent.change(field, { target: { value: "Date parsing" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(onRename).toHaveBeenCalledWith("Date parsing"));
  });
});

describe("一覧の様子の印", () => {
  const summary = (overrides: Partial<SessionSummary>) =>
    sampleSummary({ id: "a", ...overrides });

  it("確認待ち、作業中、止まった、開いていない間に終わった、待機中を見分ける", () => {
    expect(
      activityOf(summary({ waiting: true, status: "running" }), false),
    ).toBe("waiting");
    expect(activityOf(summary({ status: "running" }), false)).toBe("working");
    expect(activityOf(summary({ status: "stopped" }), true)).toBe("stopped");
    expect(activityOf(summary({ status: "idle" }), true)).toBe("done");
    expect(activityOf(summary({ status: "idle" }), false)).toBe("idle");
  });

  it("開いていない間に動き終えたセッションを覚え、開くと外す", () => {
    const { result, rerender } = renderHook(
      ({ sessions, selected }) => useUnread(sessions, selected),
      {
        initialProps: {
          sessions: [summary({ status: "running" })],
          selected: null as string | null,
        },
      },
    );
    rerender({ sessions: [summary({ status: "idle" })], selected: null });
    expect([...result.current]).toEqual(["a"]);
    rerender({ sessions: [summary({ status: "idle" })], selected: "a" });
    expect([...result.current]).toEqual([]);
  });

  it("一覧の行に印を付け、名前を変えられる", async () => {
    const onRename = vi.fn();
    render(
      <SessionList
        open={[summary({ status: "running", title: "Build" })]}
        past={[]}
        selected={null}
        onSelect={() => {}}
        onResume={() => {}}
        onRename={onRename}
      />,
    );
    const item = screen.getByRole("button", { name: /^Build/ });
    expect(item.dataset.activity).toBe("working");
    expect(within(item).getByText("Running")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Rename Build" }));
    const field = screen.getByLabelText("Session name");
    fireEvent.change(field, { target: { value: "Release build" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() =>
      expect(onRename).toHaveBeenCalledWith("a", "Release build"),
    );
  });
});

describe("拡大表示", () => {
  it("画像を押すと画面いっぱいに広げ、拡大でき、Esc で閉じる", () => {
    render(
      <EntryView
        entry={{
          kind: "user",
          id: "u1",
          text: "",
          images: [{ mediaType: "image/png", data: "aW1n" }],
          app: null,
          reference: null,
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Enlarge Image 1" }));
    const dialog = screen.getByRole("dialog", { name: "Image 1" });
    expect(within(dialog).getByText("100%")).toBeDefined();
    fireEvent.click(within(dialog).getByRole("button", { name: "Zoom in" }));
    expect(within(dialog).getByText("125%")).toBeDefined();
    act(() => {
      fireEvent.keyDown(window, { key: "Escape" });
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("コードのかたまりは隅のボタンで広げる", () => {
    render(<Markdown text={"```ts\nconst a = 1;\n```"} />);
    fireEvent.click(screen.getByRole("button", { name: "Enlarge Code" }));
    expect(screen.getByRole("dialog", { name: "Code" }).textContent).toContain(
      "const a = 1;",
    );
  });
});

describe("レビューで直した画面の動き", () => {
  it("名前の変更に失敗したら、欄を開いたまま理由を出す", async () => {
    const onRename = vi.fn(async () => {
      throw new Error("Server is unreachable");
    });
    render(
      <Conversation
        snapshot={sampleSnapshot()}
        branches={[]}
        actions={actions({ onRename })}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "Rename Why do the date tests fail?",
      }),
    );
    const field = screen.getByLabelText("Session name");
    fireEvent.change(field, { target: { value: "Dates" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Server is unreachable",
    );
    expect(screen.getByLabelText("Session name")).toBeDefined();
  });

  it("止まっている間に読んだ空のコマンドは、再開したあとに読み直す", async () => {
    const loadCommands = vi.fn(async () => [] as SlashCommand[]);
    const props = {
      running: false,
      permissionMode: "default" as const,
      terminal: false,
      onSend: () => {},
      onShell: () => {},
      onInterrupt: () => {},
      onModeChange: () => {},
      onModelChange: () => {},
      onResume: () => {},
      onOpenTerminal: () => {},
      loadCommands,
    };
    const { rerender } = render(<Composer {...props} stopped />);
    const input = screen.getByLabelText("Message");
    fireEvent.change(input, { target: { value: "/" } });
    await waitFor(() => expect(loadCommands).toHaveBeenCalledTimes(1));
    fireEvent.change(input, { target: { value: "" } });
    loadCommands.mockResolvedValue(COMMANDS);
    rerender(<Composer {...props} stopped={false} />);
    fireEvent.change(input, { target: { value: "/comp" } });
    expect(
      await screen.findByRole("option", { name: /^\/compact/ }),
    ).toBeDefined();
    expect(loadCommands).toHaveBeenCalledTimes(2);
  });

  it("広げた表示の中の焦点は、親が描き直しても動かない", () => {
    const image = { mediaType: "image/png" as const, data: "aW1n" };
    const view = (text: string) => (
      <EntryView
        entry={{
          kind: "user",
          id: "u1",
          text,
          images: [image],
          app: null,
          reference: null,
        }}
      />
    );
    const { rerender } = render(view("a"));
    fireEvent.click(screen.getByRole("button", { name: "Enlarge Image 1" }));
    const zoomIn = screen.getByRole("button", { name: "Zoom in" });
    zoomIn.focus();
    rerender(view("b"));
    expect(document.activeElement).toBe(zoomIn);
  });
});
