import { useEffect, useRef, useState } from "react";
import { RpcClientError } from "../shared/rpc-client.js";
import { RPC_ERROR, type ServerEvent } from "../shared/rpc-contract.js";
import { useT } from "./i18n.js";
import {
  currentConnectionId,
  onConnectionChange,
  onServerEvent,
} from "./server-events.js";
import { callWithPageToken } from "./shell-auth.js";
import { useTheme } from "./theme.js";

type TerminalEvent = Extract<ServerEvent, { type: "terminal" }>;

/** 画面に出すターミナルの、tako が使う部分。テストで差し替える。 */
export interface TerminalView {
  readonly cols: number;
  readonly rows: number;
  write(data: string): void;
  onData(listener: (data: string) => void): void;
  /** 囲みの大きさに合わせる。変わったら onResize を呼ぶ。 */
  fit(): void;
  onResize(listener: (size: { cols: number; rows: number }) => void): void;
  /** 画面に出ている明暗の色に合わせる。 */
  applyTheme(): void;
  focus(): void;
  dispose(): void;
}

export type CreateTerminalView = (
  element: HTMLElement,
) => Promise<TerminalView>;

/** xterm.js は大きいので、ターミナルを開いたときに読み込む。 */
export const createXtermView: CreateTerminalView = async (element) => {
  const [{ Terminal }, { FitAddon }] = await Promise.all([
    import("@xterm/xterm"),
    import("@xterm/addon-fit"),
    import("@xterm/xterm/css/xterm.css"),
  ]);
  const style = getComputedStyle(element);
  const colors = () => ({
    background: style.getPropertyValue("--tako-color-surface") || undefined,
    foreground: style.getPropertyValue("--tako-color-text") || undefined,
  });
  const terminal = new Terminal({
    cursorBlink: true,
    fontFamily: style.getPropertyValue("--tako-font-mono") || "monospace",
    theme: colors(),
  });
  const fit = new FitAddon();
  terminal.loadAddon(fit);
  terminal.open(element);
  fit.fit();
  return {
    get cols() {
      return terminal.cols;
    },
    get rows() {
      return terminal.rows;
    },
    write: (data) => terminal.write(data),
    onData: (listener) => {
      terminal.onData(listener);
    },
    fit: () => fit.fit(),
    onResize: (listener) => {
      terminal.onResize(listener);
    },
    applyTheme: () => {
      terminal.options.theme = colors();
    },
    focus: () => terminal.focus(),
    dispose: () => terminal.dispose(),
  };
};

/**
 * セッションの cwd で開くターミナル。vim や ssh のように対話の要るコマンドに使う。
 * 閉じると、サーバーのシェルも終わる。
 */
export function TerminalPanel({
  sessionId,
  onClose,
  createView = createXtermView,
}: {
  sessionId: string;
  onClose: () => void;
  createView?: CreateTerminalView;
}) {
  const t = useT();
  const theme = useTheme();
  const container = useRef<HTMLDivElement>(null);
  const shown = useRef<TerminalView | null>(null);
  const [status, setStatus] = useState<"opening" | "open" | "exited">(
    "opening",
  );
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    const element = container.current;
    if (!element) return;
    let disposed = false;
    let view: TerminalView | null = null;
    let terminalId: string | null = null;
    let opened = false;
    // 開く要求の応答より先に届いた出力を、識別子が分かるまで溜める
    const early: TerminalEvent[] = [];
    // 要求を並べて送るとサーバーで順序が入れ替わるので、1 つずつ送り、送る間の入力はまとめる
    let pending = "";
    let writing = false;
    const flush = async () => {
      if (writing) return;
      writing = true;
      while (pending && terminalId) {
        const data = pending;
        pending = "";
        await callWithPageToken("terminal.write", { terminalId, data }).catch(
          (error) => {
            if (
              error instanceof RpcClientError &&
              error.code === RPC_ERROR.notFound
            )
              lost();
          },
        );
      }
      writing = false;
    };

    const receive = (event: TerminalEvent) => {
      if (event.data) view?.write(event.data);
      if (event.exitCode !== null) {
        terminalId = null;
        setStatus("exited");
      }
    };
    const off = onServerEvent((event) => {
      if (event.type !== "terminal") return;
      if (!opened) early.push(event);
      else if (event.terminalId === terminalId) receive(event);
    });
    let ownConnection: string | null = null;
    // 接続が切れるか変わると、サーバーはこのターミナルを閉じている。終わりのイベントは届かない
    const lost = () => {
      if (!terminalId) return;
      terminalId = null;
      setStatus("exited");
    };
    const offConnection = onConnectionChange((id) => {
      if (ownConnection !== null && id !== ownConnection) lost();
    });
    const observer = new ResizeObserver(() => view?.fit());

    (async () => {
      try {
        const created = await createView(element);
        if (disposed) {
          created.dispose();
          return;
        }
        view = created;
        shown.current = created;
        const connectionId = currentConnectionId();
        if (!connectionId) throw new Error("Not connected to tako");
        ownConnection = connectionId;
        const result = await callWithPageToken("terminal.open", {
          sessionId,
          connectionId,
          cols: view.cols,
          rows: view.rows,
        });
        // 応答を待つ間に接続が変わっていたら、サーバーはもうこのターミナルを閉じている
        const reconnected = currentConnectionId() !== ownConnection;
        if (disposed || reconnected) {
          await callWithPageToken("terminal.close", {
            terminalId: result.terminalId,
          }).catch(() => {});
          if (!disposed) setStatus("exited");
          return;
        }
        terminalId = result.terminalId;
        opened = true;
        for (const event of early.splice(0))
          if (event.terminalId === result.terminalId) receive(event);
        view.onData((data) => {
          pending += data;
          void flush();
        });
        view.onResize(({ cols, rows }) => {
          if (terminalId)
            callWithPageToken("terminal.resize", {
              terminalId,
              cols,
              rows,
            }).catch(() => {});
        });
        observer.observe(element);
        if (terminalId) setStatus("open");
        view.focus();
      } catch (reason) {
        if (!disposed)
          setFailure(reason instanceof Error ? reason.message : String(reason));
      }
    })();

    return () => {
      disposed = true;
      off();
      offConnection();
      observer.disconnect();
      if (terminalId)
        callWithPageToken("terminal.close", { terminalId }).catch(() => {});
      view?.dispose();
      shown.current = null;
    };
  }, [sessionId, createView]);

  useEffect(() => {
    if (theme) shown.current?.applyTheme();
  }, [theme]);

  return (
    <section className="terminal-panel" aria-label={t("terminal.title")}>
      <div className="actions">
        <span className="muted">
          {failure ??
            (status === "opening"
              ? t("terminal.opening")
              : status === "exited"
                ? t("terminal.exited")
                : t("terminal.title"))}
        </span>
        <button type="button" className="small" onClick={onClose}>
          {t("terminal.close")}
        </button>
      </div>
      <div ref={container} className="terminal-view" />
    </section>
  );
}
