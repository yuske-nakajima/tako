// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isTakoInitMessage,
  isTakoRenderMessage,
  listenTakoInit,
  listenTakoRender,
  motion,
  TAKO_INIT,
  TAKO_RENDER,
  type TakoRenderMessage,
  takoInitMessage,
  themes,
} from "../src/index.js";

afterEach(() => {
  document.documentElement.removeAttribute("style");
});

describe("tako:init", () => {
  it("明暗の色、変わらない値、セッションを持ち、形の検査に通る", () => {
    const message = takoInitMessage({
      theme: "dark",
      reducedMotion: false,
      sessionId: "s1",
      sessionCwd: "/srv/app",
    });
    expect(isTakoInitMessage(message)).toBe(true);
    expect(message.variables["--tako-color-background"]).toBe(
      themes.dark.color.background,
    );
    expect(message.variables["--tako-duration-short"]).toBe(
      `${motion.duration.short}ms`,
    );
    expect(message).toMatchObject({ sessionId: "s1", sessionCwd: "/srv/app" });
  });

  it("セッションの場所を渡さない tako のものも受ける", () => {
    const message = takoInitMessage({
      theme: "light",
      reducedMotion: false,
      sessionId: "s1",
    });
    expect(message.sessionCwd).toBe(null);
    const { sessionCwd: _, ...without } = message;
    expect(isTakoInitMessage(without)).toBe(true);
  });

  it("動きを減らす設定では、時間の変数を 0 にする", () => {
    const message = takoInitMessage({
      theme: "light",
      reducedMotion: true,
      sessionId: null,
    });
    expect(message.variables["--tako-duration-medium"]).toBe("0ms");
  });

  it("形の違うものを tako:init と認めない", () => {
    const valid = takoInitMessage({
      theme: "light",
      reducedMotion: false,
      sessionId: null,
    });
    for (const value of [
      null,
      { ...valid, version: 2 },
      { ...valid, theme: "blue" },
      { ...valid, variables: { "--x": 1 } },
      { ...valid, sessionId: 1 },
      { ...valid, sessionCwd: 1 },
    ])
      expect(isTakoInitMessage(value)).toBe(false);
  });
});

describe("listenTakoInit", () => {
  it("親の窓から tako のオリジンで届いたものだけを受け、変数を :root に書く", () => {
    const callback = vi.fn();
    const stop = listenTakoInit(callback);
    const message = takoInitMessage({
      theme: "dark",
      reducedMotion: false,
      sessionId: "s1",
    });
    const send = (source: Window | null, origin: string) =>
      window.dispatchEvent(
        new MessageEvent("message", { data: message, source, origin }),
      );
    send(null, "http://127.0.0.1:6200");
    // ほかのサイトが画面を枠に入れて送ったもの
    send(window.parent, "https://evil.example");
    send(window.parent, "http://127.0.0.1.evil.example:80");
    expect(callback).not.toHaveBeenCalled();
    send(window.parent, "http://127.0.0.1:6200");
    expect(callback).toHaveBeenCalledWith(message);
    expect(message.type).toBe(TAKO_INIT);
    expect(
      document.documentElement.style.getPropertyValue(
        "--tako-color-background",
      ),
    ).toBe(themes.dark.color.background);
    stop();
    send(window.parent, "http://localhost:6200");
    expect(callback).toHaveBeenCalledTimes(1);
  });
});

describe("tako:render", () => {
  const message: TakoRenderMessage = {
    type: TAKO_RENDER,
    version: 1,
    tool: "Bash",
    source: "user",
    input: { command: "git log" },
    command: "git log",
    status: "success",
    output: "commit 1",
    stderr: "",
    exitCode: 0,
  };

  it("形の違うものを tako:render と認めない", () => {
    expect(isTakoRenderMessage(message)).toBe(true);
    expect(isTakoRenderMessage({ ...message, status: "denied" })).toBe(false);
    expect(isTakoRenderMessage({ ...message, status: "done" })).toBe(true);
    expect(isTakoRenderMessage({ ...message, exitCode: 1.5 })).toBe(false);
    expect(isTakoRenderMessage({ ...message, source: "app" })).toBe(false);
    expect(isTakoRenderMessage({ ...message, version: 2 })).toBe(false);
  });

  it("親の窓から tako のオリジンで届いたものだけを受ける", () => {
    const callback = vi.fn();
    const stop = listenTakoRender(callback);
    const send = (source: Window | null, origin: string) =>
      window.dispatchEvent(
        new MessageEvent("message", { data: message, source, origin }),
      );
    send(null, "http://127.0.0.1:6200");
    send(window.parent, "https://evil.example");
    expect(callback).not.toHaveBeenCalled();
    send(window.parent, "http://localhost:6200");
    expect(callback).toHaveBeenCalledWith(message);
    stop();
    send(window.parent, "http://localhost:6200");
    expect(callback).toHaveBeenCalledTimes(1);
  });
});
