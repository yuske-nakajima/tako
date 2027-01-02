// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Entry, SessionSnapshot } from "../src/shared/rpc-contract.js";
import { installFakeServer } from "../src/web/catalog/fakeServer.js";
import type { CallRecord } from "../src/web/catalog/messages.js";
import { sampleSnapshot } from "../src/web/catalog/samples.js";
import {
  connectedHistory,
  type HistorySegment,
  joinHistory,
} from "../src/web/history.js";
import { SessionPane } from "../src/web/SessionPane.js";
import { dispatchServerEvent } from "../src/web/server-events.js";
import { groupTurns } from "../src/web/turns.js";
import { useSession } from "../src/web/useSessions.js";

const user = (id: string): Entry => ({
  kind: "user",
  id,
  text: id,
  images: [],
  app: null,
  reference: null,
});
const reply = (id: string): Entry => ({
  kind: "assistant",
  id: `${id}:t0`,
  text: id,
  streaming: false,
  messageId: id,
});
/** 識別子の番号が大きいほど、あとに起きた要約にする。 */
const compaction = (id: string): Entry => ({
  kind: "compaction",
  id,
  text: `summary ${id}`,
  at: `2026-01-01T00:00:0${id.slice(1)}Z`,
});
const shell = (stdout: string): Entry => ({
  kind: "shell",
  id: "s1",
  command: "ls",
  stdout,
  stderr: "",
  status: "running",
  exitCode: null,
  sent: false,
});
const tool = (id: string): Entry => ({
  kind: "tool",
  id,
  name: "Bash",
  input: {},
  status: "success",
  output: "",
  images: [],
  structuredContent: null,
});
const ids = (entries: Entry[] | undefined) => entries?.map((entry) => entry.id);

let calls: CallRecord[];
let server: ReturnType<typeof installFakeServer>;
let snapshot: SessionSnapshot;
let segments: Record<string, HistorySegment>;

beforeEach(() => {
  calls = [];
  server = installFakeServer((call) => calls.push(call));
  snapshot = {
    ...sampleSnapshot(),
    entries: [compaction("c2"), user("u3")],
    earlier: "c2",
    seq: 1,
  };
  segments = {
    c2: { entries: [compaction("c1"), user("u2")], earlier: "c1" },
    c1: { entries: [user("u1"), reply("a1")], earlier: null },
  };
  server.use({
    "session.get": () => snapshot,
    "session.branches": () => ({ points: [] }),
    "session.earlier": ({ before }) => {
      const segment = segments[before];
      if (!segment) throw new Error("missing");
      return segment;
    },
  });
});

const { getBoundingClientRect } = Element.prototype;

afterEach(() => {
  Element.prototype.getBoundingClientRect = getBoundingClientRect;
  cleanup();
  server.uninstall();
});

const requested = () =>
  calls
    .filter((call) => call.method === "session.earlier")
    .map((call) => (call.params as { before: string }).before);

const compacted = (seq: number, earlier: string, entries: Entry[]) =>
  act(() =>
    dispatchServerEvent(
      JSON.stringify({
        type: "session",
        sessionId: "s1",
        seq,
        entries,
        state: null,
        reset: true,
        earlier,
      }),
    ),
  );

describe("前の会話のつなげ方", () => {
  it("読んだ区間を前へたどり、読んでいない所で止める", () => {
    expect(
      connectedHistory(new Map(Object.entries(segments)), "c2"),
    ).toMatchObject({ earlier: null, entries: { length: 4 } });
    expect(
      connectedHistory(new Map([["c1", segments.c1 as HistorySegment]]), "c2"),
    ).toEqual({ entries: [], earlier: "c2" });
  });

  it("ツールの前後に分かれた 1 つの返答を、どちらも出す", () => {
    const split = {
      entries: [
        reply("a1"),
        tool("t1"),
        { ...reply("a1"), id: "a1:t1" } as Entry,
      ],
      earlier: null,
    };
    expect(
      ids(connectedHistory(new Map([["c1", split]]), "c1").entries),
    ).toEqual(["a1:t0", "t1", "a1:t1"]);
  });

  it("要約のあとも残した発言を、前の会話の位置だけに出す", () => {
    expect(
      ids(
        joinHistory(
          [user("u1"), reply("a1")],
          [
            { ...reply("a1"), id: "msg_1:t0" } as Entry,
            compaction("c1"),
            user("u2"),
          ],
        ),
      ),
    ).toEqual(["u1", "a1:t0", "c1", "u2"]);
  });

  it("手順の途中で要約が起きたターンも、手順を 1 行にまとめる", () => {
    const rows = groupTurns(
      [user("u1"), tool("t1"), tool("t2"), compaction("c1"), tool("t3")],
      true,
    );
    expect(rows.map((row) => row.kind)).toEqual([
      "entry",
      "work",
      "entry",
      "entry",
    ]);
  });
});

describe("useSession の前の会話", () => {
  const open = async () => {
    const { result } = renderHook(() => useSession("s1", 1));
    await waitFor(() => expect(result.current.snapshot).not.toBeNull());
    return result;
  };

  it("頼むたびに 1 区間ずつ、最初の発言まで読む", async () => {
    const result = await open();
    expect(result.current.history).toMatchObject({ entries: [], more: true });
    expect(requested()).toEqual([]);
    act(() => {
      result.current.history.load();
      result.current.history.load();
    });
    expect(result.current.history.loading).toBe(true);
    await waitFor(() => expect(result.current.history.loading).toBe(false));
    expect(ids(result.current.history.entries)).toEqual(["c1", "u2"]);
    act(() => result.current.history.load());
    await waitFor(() => expect(result.current.history.more).toBe(false));
    expect(ids(result.current.history.entries)).toEqual([
      "u1",
      "a1:t0",
      "c1",
      "u2",
    ]);
    expect(requested()).toEqual(["c2", "c1"]);
  });

  it("読めなかったときは、いまの会話を残し、もう一度読める", async () => {
    const result = await open();
    const { c2 } = segments;
    delete segments.c2;
    act(() => result.current.history.load());
    await waitFor(() => expect(result.current.history.failed).toBe(true));
    expect(ids(result.current.snapshot?.entries)).toEqual(["c2", "u3"]);
    segments.c2 = c2 as HistorySegment;
    act(() => result.current.history.load());
    await waitFor(() =>
      expect(ids(result.current.history.entries)).toEqual(["c1", "u2"]),
    );
    expect(result.current.history.failed).toBe(false);
  });

  it("開いている間に要約が起きても、見えていた会話と、届いていなかった分を出す", async () => {
    const result = await open();
    segments.c3 = {
      entries: [compaction("c2"), user("u3"), reply("a3")],
      earlier: "c2",
    };
    compacted(2, "c3", [compaction("c3"), user("u4")]);
    // 記録を読み終える前から、見えていた会話を残す
    expect(ids(result.current.history.entries)).toEqual(["c2", "u3"]);
    await waitFor(() =>
      expect(ids(result.current.history.entries)).toEqual([
        "c2",
        "u3",
        "a3:t0",
      ]),
    );
    expect(result.current.history.more).toBe(true);
    expect(requested()).toEqual(["c3"]);
  });

  it("要約が続けて起きたときは、間の会話も読む", async () => {
    const result = await open();
    segments.c4 = { entries: [compaction("c3"), user("u4")], earlier: "c3" };
    segments.c3 = { entries: [compaction("c2"), user("u3")], earlier: "c2" };
    compacted(2, "c4", [compaction("c4"), user("u5")]);
    await waitFor(() =>
      expect(ids(result.current.history.entries)).toEqual([
        "c2",
        "u3",
        "c3",
        "u4",
      ]),
    );
  });

  it("要約の手前を読めなくても、見えていた会話を消さず、もう一度読める", async () => {
    const result = await open();
    segments.c4 = { entries: [compaction("c3"), user("u4")], earlier: "c3" };
    compacted(2, "c4", [compaction("c4")]);
    await waitFor(() => expect(result.current.history.failed).toBe(true));
    expect(ids(result.current.history.entries)).toEqual([
      "c2",
      "u3",
      "c3",
      "u4",
    ]);
    expect(result.current.history.more).toBe(true);
    segments.c3 = {
      entries: [compaction("c2"), user("u3"), reply("a3")],
      earlier: "c2",
    };
    act(() => result.current.history.load());
    await waitFor(() =>
      expect(ids(result.current.history.entries)).toEqual([
        "c2",
        "u3",
        "a3:t0",
        "c3",
        "u4",
      ]),
    );
    expect(result.current.history.failed).toBe(false);
    expect(requested()).toEqual(["c4", "c3", "c3"]);
  });

  it("前の要約まで巻き戻したときは、消えた会話を前の会話に出さない", async () => {
    const result = await open();
    compacted(2, "c1", [compaction("c1"), user("u2")]);
    await act(async () => {});
    expect(result.current.history.entries).toEqual([]);
    expect(requested()).toEqual([]);
  });

  it("巻き戻してから要約されたときは、巻き戻した先より前を頼まれるまで読まない", async () => {
    const result = await open();
    segments.c3 = { entries: [compaction("c1"), user("u2")], earlier: "c1" };
    compacted(2, "c3", [compaction("c3")]);
    await waitFor(() =>
      expect(ids(result.current.history.entries)).toEqual(["c1", "u2"]),
    );
    expect(requested()).toEqual(["c3"]);
  });

  it("要約のあとも残した発言が前後の区間にあっても、1 つだけ出す", async () => {
    snapshot.entries = [reply("a1"), compaction("c1"), user("u2")];
    snapshot.earlier = "c1";
    const result = await open();
    act(() => result.current.history.load());
    await waitFor(() => expect(result.current.history.more).toBe(false));
    compacted(2, "c2", [compaction("c2")]);
    await waitFor(() =>
      expect(ids(result.current.history.entries)).toEqual([
        "u1",
        "a1:t0",
        "c1",
        "u2",
      ]),
    );
  });

  it("前の要約のあとも残した発言が見えていたら、次の要約のあとも残す", async () => {
    snapshot.entries = [reply("a2"), compaction("c2"), user("u3")];
    const result = await open();
    segments.c3 = {
      entries: [compaction("c2"), user("u3"), reply("a3")],
      earlier: "c2",
    };
    segments.c2 = { entries: [user("u2"), reply("a2")], earlier: null };
    compacted(2, "c3", [compaction("c3")]);
    await waitFor(() =>
      expect(ids(result.current.history.entries)).toEqual([
        "a2:t0",
        "c2",
        "u3",
        "a3:t0",
      ]),
    );
    act(() => result.current.history.load());
    await waitFor(() =>
      expect(ids(result.current.history.entries)).toEqual([
        "u2",
        "a2:t0",
        "c2",
        "u3",
        "a3:t0",
      ]),
    );
  });

  it("動いている ! は、要約のあとも変わり続けるほうを出す", async () => {
    snapshot.entries = [compaction("c2"), shell("one")];
    const result = await open();
    compacted(2, "c3", [compaction("c3"), shell("two")]);
    expect(ids(result.current.history.entries)).toEqual(["c2"]);
    await act(async () => {});
  });
});

describe("会話の画面", () => {
  const openPane = async () => {
    const { container } = render(
      <SessionPane
        sessionId="s1"
        connection={1}
        terminal={false}
        onNavigate={() => {}}
      />,
    );
    await screen.findByText("u3");
    const scroller = container.querySelector(
      ".conversation-scroll",
    ) as HTMLElement;
    // jsdom は配置を計算しないので、項目 1 つを 1000px とみなす
    Object.defineProperty(scroller, "scrollHeight", {
      get: () => scroller.querySelectorAll(".entry-row").length * 1000,
    });
    Object.defineProperty(scroller, "clientHeight", { value: 500 });
    return scroller;
  };

  it("先頭の近くまで遡ると前の会話を読み、読んでいる位置を動かさない", async () => {
    const scroller = await openPane();
    scroller.scrollTop = 100;
    fireEvent.scroll(scroller);
    await screen.findByText("u2");
    // 前に 2 項目が増えた分だけ、下へずらす
    expect(scroller.scrollTop).toBe(2100);
    expect(requested()).toEqual(["c2"]);
  });

  it("読んだ区間が短く、先頭の近くのままなら、続けて前の区間を読む", async () => {
    segments.c2 = { entries: [], earlier: "c1" };
    const scroller = await openPane();
    scroller.scrollTop = 100;
    fireEvent.scroll(scroller);
    await screen.findByText("u1");
    expect(requested()).toEqual(["c2", "c1"]);
  });

  it("上のほうを読んでいる間に要約が起きても、読んでいる行を動かさない", async () => {
    snapshot = {
      ...snapshot,
      entries: [user("u2"), user("u3")],
      earlier: null,
    };
    segments.c3 = {
      entries: [user("u2"), user("u3"), user("u4")],
      earlier: null,
    };
    const scroller = await openPane();
    // 行の高さを 1000px として、画面での位置を返す
    Element.prototype.getBoundingClientRect = function (this: Element) {
      const index = [...scroller.children].indexOf(this);
      const top = index < 0 ? 0 : index * 1000 - scroller.scrollTop;
      return { top, bottom: top + 1000 } as DOMRect;
    };
    scroller.scrollTop = 500;
    fireEvent.scroll(scroller);
    compacted(2, "c3", [compaction("c3"), user("u5")]);
    await screen.findByText("u4");
    expect(scroller.scrollTop).toBe(500);
  });

  it("要約は区切りとして出し、要約の文はたたむ。前の返答からは枝分かれさせない", async () => {
    await openPane();
    const divider = screen.getByText("The conversation was summarized here");
    expect(divider.closest("details")?.open).toBe(false);
    fireEvent.click(
      screen.getByRole("button", { name: "Load earlier conversation" }),
    );
    await screen.findByText("u2");
    fireEvent.click(
      screen.getByRole("button", { name: "Load earlier conversation" }),
    );
    await screen.findByText("a1");
    expect(
      screen.queryByRole("button", { name: /Start a new session/ }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Load earlier conversation" }),
    ).toBeNull();
  });

  it("読めなかったときは理由とボタンを出し、スクロールだけでは読み直さない", async () => {
    const scroller = await openPane();
    delete segments.c2;
    scroller.scrollTop = 0;
    fireEvent.scroll(scroller);
    await screen.findByText("Could not load the earlier conversation.");
    fireEvent.scroll(scroller);
    expect(requested()).toEqual(["c2"]);
    expect(screen.getByText("u3")).toBeTruthy();
  });
});
