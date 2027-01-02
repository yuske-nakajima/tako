// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  Image,
  PermissionRequest,
  SessionSummary,
} from "../src/shared/rpc-contract.js";
import { LanguagePart } from "../src/web/BandParts.js";
import { BranchList, branchTree } from "../src/web/BranchList.js";
import { Composer } from "../src/web/Composer.js";
import { workspaceText } from "../src/web/Conversation.js";
import { ToolCard } from "../src/web/EntryView.js";
import { I18nProvider, LANGUAGES, translator, useT } from "../src/web/i18n.js";
import { PermissionPrompt } from "../src/web/PermissionPrompt.js";
import { useRecentlyClosed } from "../src/web/recent.js";
import { groupSessions, SessionList } from "../src/web/SessionList.js";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

const t = translator("en");

function composer(props: Partial<Parameters<typeof Composer>[0]> = {}) {
  const onSend = vi.fn(async (_text: string, _images: Image[]) => {});
  const onShell = vi.fn(async () => {});
  render(
    <Composer
      running={false}
      stopped={false}
      permissionMode="default"
      terminal={false}
      onSend={onSend}
      onShell={onShell}
      onInterrupt={() => {}}
      onModeChange={() => {}}
      onModelChange={() => {}}
      onResume={() => {}}
      onOpenTerminal={() => {}}
      {...props}
    />,
  );
  return { onSend, onShell, input: screen.getByLabelText("Message") };
}

function imageFile(name: string, type: string, size = 4): File {
  return new File([new Uint8Array(size)], name, { type });
}

describe("入力欄", () => {
  it("Enter は改行のまま、⌘ + Enter で送る", async () => {
    const { onSend, input } = composer();
    fireEvent.change(input, { target: { value: "hello" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(onSend).toHaveBeenCalledWith("hello", []));
  });

  it("確認待ちの間は、送った文で断ることを示す", () => {
    const { input } = composer({ waiting: 2 });
    expect(screen.getByText(t("composer.denyHint"))).toBeDefined();
    fireEvent.change(input, { target: { value: "Do it another way" } });
    expect(screen.getByRole("button", { name: "Deny and send" })).toBeDefined();
    fireEvent.change(input, { target: { value: "!ls" } });
    expect(screen.getByRole("button", { name: "Run" })).toBeDefined();
  });

  it("貼った画像を添え、画像だけでも送れる", async () => {
    const { onSend, input } = composer();
    await act(async () => {
      fireEvent.paste(input, {
        clipboardData: {
          files: [imageFile("shot.png", "image/png")],
          types: ["Files"],
          getData: () => "",
        },
      });
    });
    await waitFor(() =>
      expect(screen.getByAltText("Attached image 1")).toBeDefined(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() =>
      expect(onSend).toHaveBeenCalledWith("", [
        { mediaType: "image/png", data: "AAAAAA==" },
      ]),
    );
    await waitFor(() =>
      expect(screen.queryByAltText("Attached image 1")).toBeNull(),
    );
  });

  it("形式の違う画像と、大きすぎる画像は、理由を示して添えない", async () => {
    const { input } = composer();
    await act(async () => {
      fireEvent.drop(input.closest("form") as HTMLFormElement, {
        dataTransfer: {
          files: [
            imageFile("photo.bmp", "image/bmp"),
            imageFile("huge.png", "image/png", 3.75 * 1024 * 1024 + 1),
          ],
          types: ["Files"],
          getData: () => "",
        },
      });
    });
    const alerts = await screen.findAllByRole("alert");
    expect(alerts.map((alert) => alert.textContent)).toEqual([
      "photo.bmp is not a PNG, JPEG, GIF or WebP image.",
      "huge.png is larger than 3.75 MB.",
    ]);
    expect(screen.queryByAltText("Attached image 1")).toBeNull();
  });

  it("6 枚目の画像は添えない", async () => {
    const { input } = composer();
    await act(async () => {
      fireEvent.paste(input, {
        clipboardData: {
          files: Array.from({ length: 6 }, (_, index) =>
            imageFile(`${index}.png`, "image/png"),
          ),
          types: ["Files"],
          getData: () => "",
        },
      });
    });
    await waitFor(() =>
      expect(screen.getByAltText("Attached image 5")).toBeDefined(),
    );
    expect(screen.queryByAltText("Attached image 6")).toBeNull();
    expect(screen.getByRole("alert").textContent).toBe(
      "You can attach up to 5 images to one message.",
    );
  });

  it("文字を含む貼り付けは、画像として奪わずに文字のまま貼る", async () => {
    const { input } = composer();
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.assign(event, {
      clipboardData: {
        files: [imageFile("cells.png", "image/png")],
        types: ["text/plain", "text/html", "Files"],
        getData: (type: string) =>
          type === "text/plain"
            ? "apple\t120\nmilk\t210"
            : "<table><tr><td>apple</td><td>120</td></tr></table>",
      },
    });
    await act(async () => {
      input.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(false);
    expect(screen.queryByAltText("Attached image 1")).toBeNull();
  });

  it.each([
    [
      "ブラウザーの画像のコピー",
      "",
      '<meta charset="utf-8"><img src="https://example.com/a.png">',
    ],
    ["Finder のファイルのコピー", "shot.png", ""],
  ])(
    "%s は、添えた文字があっても画像として添える",
    async (_name, plain, html) => {
      const { input } = composer();
      await act(async () => {
        fireEvent.paste(input, {
          clipboardData: {
            files: [imageFile("shot.png", "image/png")],
            getData: (type: string) => (type === "text/plain" ? plain : html),
          },
        });
      });
      await waitFor(() =>
        expect(screen.getByAltText("Attached image 1")).toBeDefined(),
      );
    },
  );

  it("読み込みの途中で貼り足しても、先の画像も後の画像も残し、送ったものだけを外す", async () => {
    const { onSend, input } = composer();
    const paste = (name: string) =>
      fireEvent.paste(input, {
        clipboardData: {
          files: [imageFile(name, "image/png")],
          types: ["Files"],
          getData: () => "",
        },
      });
    await act(async () => {
      paste("a.png");
      paste("b.png");
    });
    await waitFor(() =>
      expect(screen.getByAltText("Attached image 2")).toBeDefined(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(onSend).toHaveBeenCalled());
    expect(onSend.mock.calls[0]?.[1]).toHaveLength(2);
    await waitFor(() =>
      expect(screen.queryByAltText("Attached image 1")).toBeNull(),
    );
  });

  it("tako が選べないモードで動いていれば、そのモードと案内を示す", () => {
    composer({ permissionMode: null, unsupportedMode: "bypassPermissions" });
    expect(
      (screen.getByLabelText("Mode") as HTMLSelectElement).selectedOptions[0]
        ?.textContent,
    ).toBe("bypassPermissions");
    expect(screen.getByRole("status").textContent).toContain(
      "bypassPermissions mode from your settings",
    );
  });

  it("claude がまだモードを知らせていなければ、確かめ中と示す", () => {
    composer({ permissionMode: null });
    expect(
      (screen.getByLabelText("Mode") as HTMLSelectElement).selectedOptions[0]
        ?.textContent,
    ).toBe("Checking…");
  });
});

function permission(
  toolName: string,
  input: Record<string, unknown>,
): PermissionRequest {
  return {
    id: "p1",
    toolName,
    toolUseId: "t1",
    input,
    title: null,
    description: null,
    stale: false,
  };
}

describe("許可の確認", () => {
  it("Bash はコマンドと説明を並べる", () => {
    render(
      <PermissionPrompt
        request={permission("Bash", {
          command: "pnpm test",
          description: "Run the tests",
        })}
        onAnswer={() => {}}
      />,
    );
    expect(screen.getByText("pnpm test").className).toBe("permission-value");
    expect(screen.getByText("Run the tests")).toBeDefined();
    expect(screen.queryByText(/"command"/)).toBeNull();
  });

  it("欄に分けなかった引数も、そのほかの入力として示す", () => {
    render(
      <PermissionPrompt
        request={permission("Bash", {
          command: "rm -rf build",
          dangerouslyDisableSandbox: true,
        })}
        onAnswer={() => {}}
      />,
    );
    expect(screen.getByText("Other input")).toBeDefined();
    expect(screen.getByText(/"dangerouslyDisableSandbox": true/)).toBeDefined();
    expect(screen.queryByText(/"command"/)).toBeNull();
  });

  it("Write はパスと内容、Edit はパスと置き換えの前後を並べる", () => {
    const { unmount } = render(
      <PermissionPrompt
        request={permission("Write", { file_path: "a.txt", content: "body" })}
        onAnswer={() => {}}
      />,
    );
    expect(screen.getByText("a.txt")).toBeDefined();
    expect(screen.getByText("body")).toBeDefined();
    unmount();
    render(
      <PermissionPrompt
        request={permission("Edit", {
          file_path: "b.ts",
          old_string: "before",
          new_string: "after",
        })}
        onAnswer={() => {}}
      />,
    );
    for (const text of ["b.ts", "before", "after", "Replace", "With"])
      expect(screen.getByText(text)).toBeDefined();
  });

  it("知らないツールは、整えた JSON で示す", () => {
    render(
      <PermissionPrompt
        request={permission("WebFetch", { url: "https://example.com" })}
        onAnswer={() => {}}
      />,
    );
    expect(screen.getByText(/"url": "https:\/\/example.com"/)).toBeDefined();
  });

  it("入力を直す欄では、⌘ + Enter で直した入力を許可する", () => {
    const onAnswer = vi.fn();
    render(
      <PermissionPrompt
        request={permission("Bash", { command: "ls" })}
        onAnswer={onAnswer}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit input" }));
    const field = screen.getByLabelText("Input (JSON", { exact: false });
    fireEvent.change(field, { target: { value: '{"command":"ls -a"}' } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(onAnswer).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: "Enter", metaKey: true });
    expect(onAnswer).toHaveBeenCalledWith({
      behavior: "allow",
      updatedInput: { command: "ls -a" },
    });
  });
});

describe("ツールの行", () => {
  it("確認を待っている間は、実行中ではなく確認待ちと示し、結果の画像を出す", () => {
    render(
      <ToolCard
        waiting
        entry={{
          kind: "tool",
          id: "t1",
          name: "Read",
          input: { file_path: "a.png" },
          status: "running",
          output: null,
          images: [{ mediaType: "image/png", data: "AAAA" }],
          structuredContent: null,
        }}
      />,
    );
    expect(screen.getByText("Waiting for you")).toBeDefined();
    expect(screen.getByAltText("Image 1").getAttribute("src")).toBe(
      "data:image/png;base64,AAAA",
    );
  });
});

describe("cwd の概要", () => {
  it("読めた項目だけを並べ、読めなければそう示す", () => {
    expect(
      workspaceText(
        { readable: true, branch: "main", readmeTitle: "tako", entryCount: 3 },
        t,
      ),
    ).toBe("git: main · README: tako · 3 items");
    expect(
      workspaceText(
        { readable: true, branch: null, readmeTitle: null, entryCount: 0 },
        t,
      ),
    ).toBe("0 items");
    expect(
      workspaceText(
        {
          readable: false,
          branch: null,
          readmeTitle: null,
          entryCount: null,
        },
        t,
      ),
    ).toBe("This directory cannot be read.");
  });
});

function summary(
  id: string,
  forkOf: string | null,
  title = id,
  cwd = "/srv/a",
): SessionSummary {
  return {
    id,
    cwd,
    title,
    status: "idle",
    waiting: false,
    forkOf: forkOf
      ? { sessionId: forkOf, messageId: "m", localMessageId: null }
      : null,
  };
}

describe("枝の一覧", () => {
  const sessions = [
    summary("root", null),
    summary("b1", "root"),
    summary("b2", "root"),
    summary("b1-1", "b1"),
    summary("other", null),
  ];

  it("どの枝から見ても、根からすべての枝を深さ順に並べる", () => {
    const tree = branchTree(sessions, "b1-1");
    expect(tree.map((node) => [node.session.id, node.depth])).toEqual([
      ["root", 0],
      ["b1", 1],
      ["b1-1", 2],
      ["b2", 1],
    ]);
  });

  it("押した枝に移り、分かれていない会話では出さない", () => {
    const onSwitch = vi.fn();
    const { unmount } = render(
      <BranchList sessions={sessions} current="b2" onSwitch={onSwitch} />,
    );
    const list = screen.getByRole("navigation", {
      name: "Branches of this conversation",
    });
    fireEvent.click(within(list).getByRole("button", { name: "b1-1" }));
    expect(onSwitch).toHaveBeenCalledWith("b1-1");
    expect(
      within(list)
        .getByRole("button", { name: "b2" })
        .getAttribute("aria-current"),
    ).toBe("page");
    unmount();
    render(
      <BranchList sessions={sessions} current="other" onSwitch={onSwitch} />,
    );
    expect(screen.queryByRole("navigation")).toBeNull();
  });
});

describe("セッションの一覧", () => {
  it("cwd ごとにまとめ、開いているまとまりを先に、ほかを新しい順に並べる", () => {
    const groups = groupSessions({
      open: [summary("o1", null, "Open one")],
      past: [
        { id: "1", title: "Fix login", cwd: "/srv/b", lastModified: 3 },
        { id: "2", title: "Docs", cwd: "/srv/c", lastModified: 5 },
        {
          id: "o1",
          title: "Open one",
          cwd: summary("o1", null).cwd,
          lastModified: 9,
        },
        { id: "3", title: "Terminal", cwd: null, lastModified: 1 },
      ],
      recent: [{ id: "r1", title: "Closed", cwd: "/srv/b" }],
      branches: { "/srv/b": "feat/login" },
    });
    expect(
      groups.map((group) => [
        group.key,
        group.branch,
        [...group.open, ...group.idle].map((item) => item.id),
      ]),
    ).toEqual([
      [summary("o1", null).cwd, null, ["o1"]],
      ["/srv/b", "feat/login", ["r1", "1"]],
      ["/srv/c", null, ["2"]],
      ["", null, ["3"]],
    ]);
  });

  it("題名、パス、ブランチで絞り込み、当てはまらないまとまりを出さない", () => {
    const past = [
      { id: "1", title: "Fix login", cwd: "/srv/b", lastModified: 3 },
      { id: "2", title: "Docs", cwd: "/srv/a", lastModified: 2 },
      { id: "3", title: "Login page", cwd: "/srv/a", lastModified: 1 },
    ];
    const ids = (filter: string) =>
      groupSessions({
        open: [],
        past,
        branches: { "/srv/a": "feat/docs" },
        filter,
      }).flatMap((group) => group.idle.map((item) => item.id));
    expect(ids("LOGIN")).toEqual(["1", "3"]);
    expect(ids("srv/b")).toEqual(["1"]);
    expect(ids("feat/docs")).toEqual(["2", "3"]);
  });

  it("開いている会話のまとまりだけを開き、ほかは見出しの丸で様子を示す", () => {
    const onResume = vi.fn();
    render(
      <SessionList
        open={[
          { ...summary("a", null, "Here"), cwd: "/srv/a" },
          { ...summary("b", null, "Asks"), cwd: "/srv/b", waiting: true },
        ]}
        past={[]}
        recent={[{ id: "c", title: "Closed one", cwd: "/srv/a" }]}
        branches={{ "/srv/a": "main", "/srv/b": "feat/x" }}
        selected="a"
        onSelect={() => {}}
        onResume={onResume}
      />,
    );
    const here = screen.getByRole("button", { name: /^a\b/ });
    const other = screen.getByRole("button", { name: /^b\b/ });
    expect(here.getAttribute("aria-expanded")).toBe("true");
    expect(within(here).getByText("main")).toBeDefined();
    expect(other.getAttribute("aria-expanded")).toBe("false");
    expect(other.dataset.activity).toBe("waiting");
    expect(screen.queryByRole("button", { name: /^Asks/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Closed one/ }));
    expect(onResume).toHaveBeenCalledWith("c");
    fireEvent.click(other);
    expect(screen.getByRole("button", { name: /^Asks/ })).toBeDefined();
    fireEvent.click(here);
    expect(screen.queryByRole("button", { name: /^Here/ })).toBeNull();
  });

  it("Ctrl+K で検索の欄に移り、当てはまるまとまりを開き、Esc で戻す", () => {
    render(
      <SessionList
        open={[{ ...summary("a", null, "Here"), cwd: "/srv/a" }]}
        past={[{ id: "p", title: "Migration", cwd: "/srv/b", lastModified: 1 }]}
        selected="a"
        onSelect={() => {}}
        onResume={() => {}}
      />,
    );
    const search = screen.getByLabelText("Search sessions");
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    expect(document.activeElement).not.toBe(search);
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(document.activeElement).toBe(search);
    fireEvent.change(search, { target: { value: "migra" } });
    // 探している間の見出しの押下は、探し終えたあとの開け閉めに残さない
    fireEvent.click(screen.getByRole("button", { name: /^b, / }));
    expect(screen.getByRole("button", { name: /^Migration/ })).toBeDefined();
    expect(screen.queryByRole("button", { name: /^Here/ })).toBeNull();
    fireEvent.change(search, { target: { value: "nothing" } });
    expect(screen.getByText("No sessions match.")).toBeDefined();
    fireEvent.change(search, { target: { value: "srv" } });
    fireEvent.click(screen.getByRole("button", { name: /^a, / }));
    fireEvent.keyDown(search, { key: "Escape" });
    expect(screen.getByRole("button", { name: /^Here/ })).toBeDefined();
  });

  it("セッション ID の一部でも探せる", () => {
    const ids = (filter: string) =>
      groupSessions({
        open: [{ ...summary("0f3a9c1e-open", null, "Here"), cwd: "/srv/a" }],
        past: [
          { id: "7b2d-past", title: "Old", cwd: "/srv/b", lastModified: 1 },
        ],
        filter,
      }).flatMap((group) =>
        [...group.open, ...group.idle].map((item) => item.id),
      );
    expect(ids("0F3A")).toEqual(["0f3a9c1e-open"]);
    expect(ids("7b2d")).toEqual(["7b2d-past"]);
  });

  it("☆ で ★ を付け外しし、★ のセッションを一覧の上に、たたんだまとまりの外でも出す", () => {
    const onStar = vi.fn();
    const onResume = vi.fn();
    const props = {
      open: [{ ...summary("a", null, "Here"), cwd: "/srv/a" }],
      past: [{ id: "p", title: "Migration", cwd: "/srv/b", lastModified: 1 }],
      selected: "a",
      onSelect: () => {},
      onResume,
      onStar,
    };
    const { rerender } = render(<SessionList {...props} starred={[]} />);
    expect(screen.queryByRole("region", { name: /Starred/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Star Here" }));
    expect(onStar).toHaveBeenCalledWith("a", true);
    rerender(<SessionList {...props} starred={["p", "gone"]} />);
    const starred = screen.getByRole("region", { name: /Starred/ });
    expect(
      within(starred)
        .getAllByRole("button", { pressed: true })
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual(["Unstar Migration", "Unstar gone"]);
    // ★ の欄は 1 行の近道で、どのディレクトリーかを添え、選んでいる枠は付けない
    expect(within(starred).getByText("b")).toBeDefined();
    expect(
      within(starred).queryByRole("button", { current: "page" }),
    ).toBeNull();
    fireEvent.click(
      within(starred).getByRole("button", { name: /^Migration/ }),
    );
    expect(onResume).toHaveBeenCalledWith("p");
    fireEvent.click(
      within(starred).getByRole("button", { name: "Unstar Migration" }),
    );
    expect(onStar).toHaveBeenLastCalledWith("p", false);
  });

  it("まとまりの見出しの ＋ で、そのディレクトリーの新しいセッションを始める", () => {
    const onNew = vi.fn();
    render(
      <SessionList
        open={[{ ...summary("a", null, "Here"), cwd: "/srv/a" }]}
        past={[]}
        selected="a"
        onSelect={() => {}}
        onResume={() => {}}
        onNew={onNew}
      />,
    );
    expect(screen.getByText("1 session")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "New session in a" }));
    expect(onNew).toHaveBeenCalledWith("/srv/a");
  });

  it("履歴に見つからない ★ も、外せるように出す", () => {
    const onStar = vi.fn();
    render(
      <SessionList
        open={[]}
        past={[]}
        starred={["lost-id"]}
        selected={null}
        onSelect={() => {}}
        onResume={() => {}}
        onStar={onStar}
      />,
    );
    const starred = screen.getByRole("region", { name: /Starred/ });
    expect(
      within(starred).getByText("Not found in Claude Code's history"),
    ).toBeDefined();
    fireEvent.click(
      within(starred).getByRole("button", { name: "Unstar lost-id" }),
    );
    expect(onStar).toHaveBeenCalledWith("lost-id", false);
  });

  it("★ を付けられなかったら理由を出す", async () => {
    render(
      <SessionList
        open={[{ ...summary("a", null, "Here"), cwd: "/srv/a" }]}
        past={[]}
        selected="a"
        onSelect={() => {}}
        onResume={() => {}}
        onStar={async () => {
          throw new Error("Session not found");
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Star Here" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Session not found",
    );
  });

  it("Mac では ⌘K だけを受け、Ctrl+K は入力欄の操作に残す", () => {
    const platform = vi
      .spyOn(navigator, "platform", "get")
      .mockReturnValue("MacIntel");
    render(
      <SessionList
        open={[]}
        past={[]}
        selected={null}
        onSelect={() => {}}
        onResume={() => {}}
      />,
    );
    const search = screen.getByLabelText("Search sessions");
    const ctrl = fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(ctrl).toBe(true);
    expect(document.activeElement).not.toBe(search);
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    expect(document.activeElement).toBe(search);
    expect(screen.getByText("⌘K")).toBeDefined();
    platform.mockRestore();
  });

  it("閉じた会話は 5 件まで覚え、読み直しても残る", () => {
    function Probe() {
      const [recent, remember] = useRecentlyClosed();
      return (
        <>
          <output>{recent.map((item) => item.id).join(",")}</output>
          <button
            type="button"
            onClick={() => {
              for (const id of ["1", "2", "3", "4", "5", "6", "2"])
                remember({ id, title: id, cwd: "/srv" });
            }}
          >
            close
          </button>
        </>
      );
    }
    const { unmount } = render(<Probe />);
    fireEvent.click(screen.getByRole("button", { name: "close" }));
    expect(screen.getByRole("status").textContent).toBe("2,6,5,4,3");
    unmount();
    render(<Probe />);
    expect(screen.getByRole("status").textContent).toBe("2,6,5,4,3");
  });
});

describe("画面の言語", () => {
  function Label() {
    return <p>{useT()("nav.schedules")}</p>;
  }

  it("ブラウザーの言語によらず英語で始め、選んだ言語を覚える", () => {
    vi.spyOn(navigator, "language", "get").mockReturnValue("ja-JP");
    const { unmount } = render(
      <I18nProvider>
        <LanguagePart />
        <Label />
      </I18nProvider>,
    );
    expect(screen.getByText("Scheduled runs")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Language" }));
    fireEvent.click(screen.getByRole("button", { name: "日本語" }));
    expect(screen.getByText("定期実行")).toBeDefined();
    expect(document.documentElement.lang).toBe("ja");
    expect(window.location.search).toBe("?lang=ja");
    unmount();
    // URL に言語がなくても、ブラウザーに保存した言語で開く
    window.history.replaceState(null, "", "/");
    render(
      <I18nProvider>
        <Label />
      </I18nProvider>,
    );
    expect(screen.getByText("定期実行")).toBeDefined();
    vi.restoreAllMocks();
  });

  it("URL の ?lang= で開いた言語を、保存した言語より先に使う", () => {
    window.localStorage.setItem("tako.language", "en");
    window.history.replaceState(null, "", "/schedules?lang=ja");
    render(
      <I18nProvider>
        <Label />
      </I18nProvider>,
    );
    expect(screen.getByText("定期実行")).toBeDefined();
    expect(window.location.pathname).toBe("/schedules");
    window.history.replaceState(null, "", "/");
  });

  it("言語を渡した見本では、URL を書き換えない", () => {
    window.history.replaceState(null, "", "/?id=x");
    render(
      <I18nProvider language="ja">
        <Label />
      </I18nProvider>,
    );
    expect(window.location.search).toBe("?id=x");
    window.history.replaceState(null, "", "/");
  });

  it("どの言語の辞書も、英語の辞書と同じ鍵を持つ", () => {
    const keys = Object.keys(LANGUAGES.en.messages).sort();
    for (const { messages } of Object.values(LANGUAGES))
      expect(Object.keys(messages).sort()).toEqual(keys);
  });
});
