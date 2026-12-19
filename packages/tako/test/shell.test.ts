import { describe, expect, it } from "vitest";
import {
  appendOutput,
  formatShellResults,
  runShell,
  SHELL_OUTPUT_LIMIT,
} from "../src/server/shell.js";
import { splitShellResults } from "../src/server/transcript.js";

function run(command: string) {
  let stdout = "";
  let stderr = "";
  let resolveExit: (code: number | null) => void = () => {};
  const exited = new Promise<number | null>((resolve) => {
    resolveExit = resolve;
  });
  const handle = runShell(command, process.cwd(), {
    onOutput: (stream, text) => {
      if (stream === "stdout") stdout += text;
      else stderr += text;
    },
    onExit: resolveExit,
  });
  return { handle, exited, output: () => ({ stdout, stderr }) };
}

describe.skipIf(process.platform === "win32")("runShell", () => {
  it("cwd で動かし、出力と終わりの番号を返す", async () => {
    const { exited, output } = run("echo out; echo err >&2; exit 3");
    expect(await exited).toBe(3);
    expect(output()).toEqual({ stdout: "out\n", stderr: "err\n" });
  });

  it("裏にプロセスを残しても、シェルが終わったら終わりにする", async () => {
    const { exited, output } = run("(sleep 3 &) ; echo started");
    const started = Date.now();
    expect(await exited).toBe(0);
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(output().stdout).toBe("started\n");
  });

  it("シェルが終わったあとも、裏に残したプロセスを止められる", async () => {
    const { handle, exited, output } = run("sleep 30 & echo $!");
    expect(await exited).toBe(0);
    const pid = Number(output().stdout.trim());
    expect(() => process.kill(pid, 0)).not.toThrow();
    handle.stop();
    handle.stop();
    await expect
      .poll(() => {
        try {
          process.kill(pid, 0);
          return "alive";
        } catch {
          return "gone";
        }
      })
      .toBe("gone");
  });

  it("グループが空になったと記録し、そのあとは合図を送らない", async () => {
    const { handle, exited } = run("echo done");
    expect(await exited).toBe(0);
    await expect.poll(() => handle.gone).toBe(true);
    expect(() => handle.stop()).not.toThrow();
  });

  it("裏に残したプロセスが動く間は、グループが空になったとしない", async () => {
    const { handle, exited, output } = run("sleep 30 & echo $!");
    expect(await exited).toBe(0);
    expect(handle.gone).toBe(false);
    handle.stop();
    handle.stop();
    const pid = Number(output().stdout.trim());
    await expect
      .poll(() => {
        try {
          process.kill(pid, 0);
          return "alive";
        } catch {
          return "gone";
        }
      })
      .toBe("gone");
    await expect.poll(() => handle.gone, { timeout: 5_000 }).toBe(true);
  });

  it("SIGTERM を無視するコマンドも、待ってから止める", async () => {
    const { handle, exited, output } = run(
      "trap '' TERM; echo ready; while true; do sleep 0.1; done",
    );
    await expect.poll(() => output().stdout).toBe("ready\n");
    const started = Date.now();
    handle.stop();
    expect(await exited).toBeNull();
    expect(Date.now() - started).toBeGreaterThanOrEqual(1_500);
  });

  it("シェルが先に終わっても、SIGTERM を無視する裏のプロセスを待ってから止める", async () => {
    const { handle, exited, output } = run(
      "(trap '' TERM; sleep 30) & echo $!; sleep 30",
    );
    await expect.poll(() => output().stdout).not.toBe("");
    const pid = Number(output().stdout.trim());
    handle.stop();
    await exited;
    expect(() => process.kill(pid, 0)).not.toThrow();
    await expect
      .poll(
        () => {
          try {
            process.kill(pid, 0);
            return "alive";
          } catch {
            return "gone";
          }
        },
        { timeout: 5_000 },
      )
      .toBe("gone");
  });

  it("2 回目の停止は、すぐに止める", async () => {
    const { handle, exited, output } = run(
      "trap '' TERM; echo ready; while true; do sleep 0.1; done",
    );
    await expect.poll(() => output().stdout).toBe("ready\n");
    const started = Date.now();
    handle.stop();
    handle.stop();
    expect(await exited).toBeNull();
    expect(Date.now() - started).toBeLessThan(1_500);
  });
});

describe("出力の扱い", () => {
  it("上限を超えた出力を切り詰め、そのあとは変えない", () => {
    const full = appendOutput("", "a".repeat(SHELL_OUTPUT_LIMIT + 5));
    expect(full.startsWith("a".repeat(SHELL_OUTPUT_LIMIT))).toBe(true);
    expect(full).toContain("truncated");
    expect(appendOutput(full, "more")).toBe(full);
  });

  it("送る形と、履歴から読み戻す形が対になる", () => {
    const runs = [
      { command: "ls", stdout: "a\nb\n", stderr: "" },
      { command: "cat x", stdout: "", stderr: "no such file\n" },
    ];
    expect(splitShellResults(`${formatShellResults(runs)}hello`)).toEqual({
      runs,
      text: "hello",
    });
    expect(splitShellResults("plain")).toEqual({ runs: [], text: "plain" });
  });
});
