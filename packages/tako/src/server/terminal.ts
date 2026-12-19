import { randomUUID } from "node:crypto";
import type { ServerEvent } from "../shared/rpc-contract.js";
import { RPC_ERROR } from "../shared/rpc-contract.js";
import { CommandError } from "./command-error.js";

/** node-pty のうち、tako が使う部分。 */
export interface Pty {
  onData(listener: (data: string) => void): unknown;
  onExit(listener: (event: { exitCode: number }) => void): unknown;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(): void;
}

export interface PtyModule {
  spawn(
    file: string,
    args: string[],
    options: {
      name: string;
      cols: number;
      rows: number;
      cwd: string;
      env: Record<string, string | undefined>;
    },
  ): Pty;
}

/** node-pty は optionalDependencies なので、入っていない環境では null を返す。 */
export async function loadNodePty(): Promise<PtyModule | null> {
  try {
    const module = await import("node-pty");
    return (module.default ?? module) as unknown as PtyModule;
  } catch {
    return null;
  }
}

function defaultShell(): string {
  if (process.platform === "win32")
    return process.env.COMSPEC || "powershell.exe";
  return process.env.SHELL || "/bin/sh";
}

interface OpenTerminal {
  sessionId: string;
  connectionId: string;
  pty: Pty;
}

/** vim や ssh のように対話の要るコマンドのために、セッションの cwd で PTY を開く。 */
export class TerminalManager {
  readonly #load: () => Promise<PtyModule | null>;
  readonly #send: (connectionId: string, event: ServerEvent) => void;
  readonly #terminals = new Map<string, OpenTerminal>();
  #module: Promise<PtyModule | null> | null = null;

  constructor(options: {
    load?: () => Promise<PtyModule | null>;
    /** ターミナルを開いた画面の接続にだけ送る。ほかの画面には出力を見せない。 */
    send: (connectionId: string, event: ServerEvent) => void;
  }) {
    this.#load = options.load ?? loadNodePty;
    this.#send = options.send;
  }

  #pty(): Promise<PtyModule | null> {
    this.#module ??= this.#load();
    return this.#module;
  }

  async available(): Promise<boolean> {
    return (await this.#pty()) !== null;
  }

  /**
   * @param isAlive node-pty を読み込む間に、画面の接続が切れるかセッションが閉じたかを確かめる
   */
  async open(
    owner: { sessionId: string; connectionId: string },
    cwd: string,
    size: { cols: number; rows: number },
    isAlive: () => boolean = () => true,
  ): Promise<string> {
    const module = await this.#pty();
    if (!module)
      throw new CommandError(
        RPC_ERROR.conflict,
        "The terminal is not available on this system",
      );
    // 読み込みを待つ間に閉じる契機が過ぎていると、開いたターミナルを閉じる手段がなくなる
    if (!isAlive())
      throw new CommandError(
        RPC_ERROR.notFound,
        "Session or connection closed",
      );
    const id = randomUUID();
    const pty = module.spawn(defaultShell(), [], {
      name: "xterm-256color",
      cols: size.cols,
      rows: size.rows,
      cwd,
      env: process.env,
    });
    this.#terminals.set(id, { ...owner, pty });
    const send = (event: ServerEvent) => this.#send(owner.connectionId, event);
    pty.onData((data) =>
      send({ type: "terminal", terminalId: id, data, exitCode: null }),
    );
    pty.onExit(({ exitCode }) => {
      this.#terminals.delete(id);
      send({ type: "terminal", terminalId: id, data: "", exitCode });
    });
    return id;
  }

  #get(terminalId: string): Pty {
    const terminal = this.#terminals.get(terminalId);
    if (!terminal)
      throw new CommandError(RPC_ERROR.notFound, "Terminal not found");
    return terminal.pty;
  }

  write(terminalId: string, data: string): void {
    this.#get(terminalId).write(data);
  }

  resize(terminalId: string, cols: number, rows: number): void {
    this.#get(terminalId).resize(cols, rows);
  }

  close(terminalId: string): void {
    const pty = this.#get(terminalId);
    this.#terminals.delete(terminalId);
    pty.kill();
  }

  /** セッションを閉じたときに、そのセッションのターミナルを閉じる。 */
  closeFor(sessionId: string): void {
    this.#closeWhere((terminal) => terminal.sessionId === sessionId);
  }

  /** 画面の接続が切れたときに、その画面が開いたターミナルを閉じる。 */
  closeForConnection(connectionId: string): void {
    this.#closeWhere((terminal) => terminal.connectionId === connectionId);
  }

  #closeWhere(match: (terminal: OpenTerminal) => boolean): void {
    for (const [id, terminal] of this.#terminals)
      if (match(terminal)) {
        this.#terminals.delete(id);
        terminal.pty.kill();
      }
  }

  closeAll(): void {
    for (const terminal of this.#terminals.values()) terminal.pty.kill();
    this.#terminals.clear();
  }
}
