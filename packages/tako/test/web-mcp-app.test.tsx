// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Entry } from "../src/shared/rpc-contract.js";
import { installFakeServer } from "../src/web/catalog/fakeServer.js";
import { EntryView } from "../src/web/EntryView.js";
import { McpAppFrame, resetMcpAppCache } from "../src/web/McpAppFrame.js";

type ToolEntry = Extract<Entry, { kind: "tool" }>;

const SANDBOX = "http://127.0.0.1:4200/sandbox.html";
const TOOL = "mcp__plugin_minimal_tako-minimal__show_note";

let server: ReturnType<typeof installFakeServer>;
let calls: { method: string; params: unknown }[];

beforeEach(() => {
  // jsdom は iframe の行き先を変えると窓を作り直す。ブラウザーでは窓は同じなので、行き先を記録するだけにする
  vi.spyOn(HTMLIFrameElement.prototype, "src", "set").mockImplementation(
    function (this: HTMLIFrameElement, value: string) {
      this.dataset.src = value;
    },
  );
  calls = [];
  resetMcpAppCache();
  server = installFakeServer((call) => calls.push(call));
  server.use({
    "plugin.sandbox": () => ({ url: SANDBOX }),
    "plugin.appTool": ({ tool }) => ({
      tool:
        tool === "show_note"
          ? { resourceUri: "ui://minimal/note.html", app: true, confirm: false }
          : tool === "save"
            ? { resourceUri: null, app: true, confirm: true }
            : null,
    }),
    "plugin.readAppResource": () => ({
      html: "<p>note</p>",
      csp: { connectDomains: [] },
      permissions: null,
    }),
    "plugin.callAppTool": () => ({
      result: { content: [{ type: "text", text: "saved" }] },
    }),
    "session.appMessage": () => ({ ok: true as const }),
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  server.uninstall();
});

function tool(overrides: Partial<ToolEntry> = {}): ToolEntry {
  return {
    kind: "tool",
    id: "t1",
    name: TOOL,
    input: { text: "hello" },
    status: "success",
    output: "note: hello",
    images: [],
    structuredContent: { note: "hello" },
    ...overrides,
  };
}

/** 枠のページの窓から、tako の画面へ JSON-RPC のメッセージを送る。 */
function fromView(frame: HTMLIFrameElement, data: unknown) {
  act(() => {
    window.dispatchEvent(
      new MessageEvent("message", {
        data,
        source: frame.contentWindow,
        origin: "http://127.0.0.1:4200",
      }),
    );
  });
}

async function openView() {
  render(<McpAppFrame entry={tool()} sessionId="s1" />);
  const frame = (await screen.findByTitle(
    "View of minimal · show_note",
  )) as HTMLIFrameElement;
  const sent: { method?: string; id?: number; params?: unknown }[] = [];
  const origins = new Set<unknown>();
  vi.spyOn(frame.contentWindow as Window, "postMessage").mockImplementation(
    (message: unknown, origin?: unknown) => {
      sent.push(message as never);
      origins.add(origin);
    },
  );
  await waitFor(() => expect(frame.dataset.src).toContain("csp="));
  return { frame, sent, origins };
}

describe("McpAppFrame", () => {
  it("プラグインのツールでないものと、画面のないツールには何も出さない", async () => {
    const { container } = render(
      <>
        <McpAppFrame entry={tool({ name: "Bash" })} sessionId="s1" />
        <McpAppFrame
          entry={tool({ name: "mcp__plugin_minimal_tako-minimal__whoami" })}
          sessionId="s1"
        />
      </>,
    );
    await waitFor(() =>
      expect(calls.map((call) => call.method)).toContain("plugin.appTool"),
    );
    expect(container.querySelector("iframe")).toBeNull();
  });

  it("呼び出しが許可を待っている間は、画面を開かない", async () => {
    const { container, rerender } = render(
      <McpAppFrame
        entry={tool({ status: "running" })}
        sessionId="s1"
        waiting
      />,
    );
    await waitFor(() =>
      expect(calls.map((call) => call.method)).toContain("plugin.appTool"),
    );
    expect(container.querySelector("iframe")).toBeNull();
    expect(calls.map((call) => call.method)).not.toContain(
      "plugin.readAppResource",
    );
    rerender(
      <McpAppFrame entry={tool({ status: "running" })} sessionId="s1" />,
    );
    await screen.findByTitle("View of minimal · show_note");
  });

  it("枠のページに CSP を付けて開き、準備ができたら画面の HTML、入力、結果を渡す", async () => {
    const { frame, sent } = await openView();
    const src = new URL(frame.dataset.src ?? "");
    expect(`${src.origin}${src.pathname}`).toBe(SANDBOX);
    expect(JSON.parse(src.searchParams.get("csp") ?? "")).toEqual({
      connectDomains: [],
    });
    expect(frame.getAttribute("sandbox")).toBe(
      "allow-scripts allow-same-origin allow-forms",
    );

    fromView(frame, {
      jsonrpc: "2.0",
      method: "ui/notifications/sandbox-proxy-ready",
      params: {},
    });
    await waitFor(() =>
      expect(sent).toContainEqual(
        expect.objectContaining({
          method: "ui/notifications/sandbox-resource-ready",
          params: expect.objectContaining({ html: "<p>note</p>" }),
        }),
      ),
    );

    fromView(frame, {
      jsonrpc: "2.0",
      id: 1,
      method: "ui/initialize",
      params: {
        protocolVersion: "2026-01-26",
        appInfo: { name: "note", version: "0" },
        appCapabilities: {},
      },
    });
    await waitFor(() =>
      expect(sent).toContainEqual(
        expect.objectContaining({
          id: 1,
          result: expect.objectContaining({
            hostContext: expect.objectContaining({ displayMode: "inline" }),
          }),
        }),
      ),
    );
    fromView(frame, {
      jsonrpc: "2.0",
      method: "ui/notifications/initialized",
      params: {},
    });
    await waitFor(() =>
      expect(sent).toContainEqual(
        expect.objectContaining({
          method: "ui/notifications/tool-result",
          params: expect.objectContaining({
            structuredContent: { note: "hello" },
          }),
        }),
      ),
    );
    expect(sent).toContainEqual(
      expect.objectContaining({
        method: "ui/notifications/tool-input",
        params: { arguments: { text: "hello" } },
      }),
    );

    fromView(frame, {
      jsonrpc: "2.0",
      id: 2,
      method: "ui/message",
      params: { role: "user", content: [{ type: "text", text: "Ask" }] },
    });
    await waitFor(() =>
      expect(calls).toContainEqual(
        expect.objectContaining({
          method: "session.appMessage",
          params: {
            sessionId: "s1",
            plugin: "minimal",
            tool: "show_note",
            text: "Ask",
          },
        }),
      ),
    );
  });

  it("続けて求めた確認を並べ、それぞれの答えで呼ぶか断る。送り先は枠のページのオリジンに限る", async () => {
    const { frame, sent, origins } = await openView();
    for (const id of [7, 8])
      fromView(frame, {
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: { name: "save", arguments: { id } },
      });
    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: "Run" })).toHaveLength(2),
    );
    act(() => screen.getAllByRole("button", { name: "Don't run" })[0]?.click());
    act(() => screen.getAllByRole("button", { name: "Run" })[0]?.click());
    await waitFor(() =>
      expect(sent).toContainEqual(
        expect.objectContaining({
          id: 8,
          result: expect.objectContaining({
            content: [{ type: "text", text: "saved" }],
          }),
        }),
      ),
    );
    expect(sent).toContainEqual(
      expect.objectContaining({
        id: 7,
        result: expect.objectContaining({ isError: true }),
      }),
    );
    expect([...origins]).toEqual(["http://127.0.0.1:4200"]);
  });

  it("書き込みのツールは、利用者が許してから呼ぶ", async () => {
    const { frame, sent } = await openView();
    fromView(frame, {
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "save", arguments: { text: "x" } },
    });
    const allow = await screen.findByRole("button", { name: "Run" });
    expect(calls.map((call) => call.method)).not.toContain(
      "plugin.callAppTool",
    );
    act(() => allow.click());
    await waitFor(() =>
      expect(sent).toContainEqual(
        expect.objectContaining({
          id: 5,
          result: expect.objectContaining({
            content: [{ type: "text", text: "saved" }],
          }),
        }),
      ),
    );
    expect(calls).toContainEqual(
      expect.objectContaining({
        method: "plugin.callAppTool",
        params: {
          plugin: "minimal",
          tool: "save",
          arguments: { text: "x" },
          confirmed: true,
        },
      }),
    );
  });
});

describe("画面から送った発言", () => {
  it("送り元の画面を添えて出す", () => {
    render(
      <EntryView
        entry={{
          kind: "user",
          id: "u1",
          text: "Ask",
          images: [],
          app: { plugin: "minimal", tool: "show_note" },
          reference: null,
        }}
      />,
    );
    expect(
      screen.getByText("From the view of minimal · show_note"),
    ).toBeTruthy();
  });
});
