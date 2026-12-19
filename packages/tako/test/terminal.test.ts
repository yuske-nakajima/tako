import { afterEach, describe, expect, it } from "vitest";
import {
  loadNodePty,
  type Pty,
  type PtyModule,
  TerminalManager,
} from "../src/server/terminal.js";
import type { ServerEvent } from "../src/shared/rpc-contract.js";

class FakePty implements Pty {
  written: string[] = [];
  size: [number, number];
  killed = false;
  #data: ((data: string) => void) | null = null;
  #exit: ((event: { exitCode: number }) => void) | null = null;

  constructor(cols: number, rows: number) {
    this.size = [cols, rows];
  }
  onData(listener: (data: string) => void) {
    this.#data = listener;
  }
  onExit(listener: (event: { exitCode: number }) => void) {
    this.#exit = listener;
  }
  write(data: string) {
    this.written.push(data);
  }
  resize(cols: number, rows: number) {
    this.size = [cols, rows];
  }
  kill() {
    this.killed = true;
  }
  output(data: string) {
    this.#data?.(data);
  }
  exit(exitCode: number) {
    this.#exit?.({ exitCode });
  }
}

function setup() {
  const ptys: { pty: FakePty; cwd: string }[] = [];
  const events: ServerEvent[] = [];
  const sent: string[] = [];
  const module: PtyModule = {
    spawn: (_file, _args, options) => {
      const pty = new FakePty(options.cols, options.rows);
      ptys.push({ pty, cwd: options.cwd });
      return pty;
    },
  };
  const terminals = new TerminalManager({
    load: async () => module,
    send: (connectionId, event) => {
      sent.push(connectionId);
      events.push(event);
    },
  });
  return { ptys, events, sent, terminals };
}

let manager: TerminalManager | null = null;
afterEach(() => manager?.closeAll());

describe("TerminalManager", () => {
  it("セッションの cwd で開き、入出力と大きさの変更を PTY に伝える", async () => {
    const { ptys, events, terminals } = setup();
    manager = terminals;
    expect(await terminals.available()).toBe(true);
    const id = await terminals.open(
      { sessionId: "s1", connectionId: "c-s1" },
      "/srv/work",
      { cols: 80, rows: 24 },
    );
    const pty = ptys[0]?.pty as FakePty;
    expect(ptys[0]?.cwd).toBe("/srv/work");
    terminals.write(id, "ls\r");
    terminals.resize(id, 120, 40);
    pty.output("file.txt\r\n");
    pty.exit(0);
    expect(pty.written).toEqual(["ls\r"]);
    expect(pty.size).toEqual([120, 40]);
    expect(events).toEqual([
      {
        type: "terminal",
        terminalId: id,
        data: "file.txt\r\n",
        exitCode: null,
      },
      { type: "terminal", terminalId: id, data: "", exitCode: 0 },
    ]);
    expect(() => terminals.write(id, "x")).toThrow(/not found/);
  });

  it("セッションを閉じると、そのセッションのターミナルだけを閉じる", async () => {
    const { ptys, terminals } = setup();
    manager = terminals;
    await terminals.open({ sessionId: "s1", connectionId: "c-s1" }, "/a", {
      cols: 80,
      rows: 24,
    });
    const other = await terminals.open(
      { sessionId: "s2", connectionId: "c-s2" },
      "/b",
      { cols: 80, rows: 24 },
    );
    terminals.closeFor("s1");
    expect(ptys.map(({ pty }) => pty.killed)).toEqual([true, false]);
    terminals.close(other);
    expect(ptys[1]?.pty.killed).toBe(true);
  });

  it("PTY を読み込めないときは、開けないことを返す", async () => {
    const terminals = new TerminalManager({
      load: async () => null,
      send: () => {},
    });
    expect(await terminals.available()).toBe(false);
    await expect(
      terminals.open({ sessionId: "s1", connectionId: "c-s1" }, "/a", {
        cols: 80,
        rows: 24,
      }),
    ).rejects.toThrow(/not available/);
  });

  it("入れた node-pty で、実際にシェルを動かせる", async () => {
    const module = await loadNodePty();
    if (!module) return;
    const events: ServerEvent[] = [];
    const terminals = new TerminalManager({
      load: async () => module,
      send: (_connectionId, event) => events.push(event),
    });
    manager = terminals;
    const id = await terminals.open(
      { sessionId: "s1", connectionId: "c-s1" },
      process.cwd(),
      {
        cols: 80,
        rows: 24,
      },
    );
    terminals.write(id, "echo tako-pty-$((1+1))\rexit\r");
    await expect
      .poll(
        () =>
          events.some(
            (event) => event.type === "terminal" && event.exitCode !== null,
          ),
        {
          timeout: 10_000,
        },
      )
      .toBe(true);
    const output = events
      .map((event) => (event.type === "terminal" ? event.data : ""))
      .join("");
    expect(output).toContain("tako-pty-2");
  });

  it("画面の接続が切れると、その画面が開いたターミナルだけを閉じる", async () => {
    const { ptys, terminals } = setup();
    manager = terminals;
    await terminals.open({ sessionId: "s1", connectionId: "a" }, "/a", {
      cols: 80,
      rows: 24,
    });
    await terminals.open({ sessionId: "s1", connectionId: "b" }, "/a", {
      cols: 80,
      rows: 24,
    });
    terminals.closeForConnection("a");
    expect(ptys.map(({ pty }) => pty.killed)).toEqual([true, false]);
  });

  it("出力は、開いた画面の接続にだけ送る", async () => {
    const { ptys, sent, terminals } = setup();
    manager = terminals;
    await terminals.open({ sessionId: "s1", connectionId: "a" }, "/a", {
      cols: 80,
      rows: 24,
    });
    ptys[0]?.pty.output("secret");
    expect(sent).toEqual(["a"]);
  });

  it("読み込みを待つ間に画面かセッションが閉じたら、開かない", async () => {
    const { ptys, terminals } = setup();
    manager = terminals;
    await expect(
      terminals.open(
        { sessionId: "s1", connectionId: "a" },
        "/a",
        { cols: 80, rows: 24 },
        () => false,
      ),
    ).rejects.toThrow(/closed/);
    expect(ptys).toEqual([]);
  });
});
