import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, expect, it, vi } from "vitest";
import { type WebSocket, WebSocketServer } from "ws";
import { ServerLink } from "../src/cli/mcp/link.js";
import { WaitingQuestions } from "../src/cli/mcp/questions.js";

/** WebSocket を残したまま、操作の受け付けだけを止められるサーバー。 */
async function startStub(
  answer: (method: string, params: Record<string, unknown>) => void = () => {},
) {
  const sockets = new Set<WebSocket>();
  const http = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => {
      const { id, method, params } = JSON.parse(body);
      answer(method, params);
      const result = method === "external.show" ? { pages: 1 } : { ok: true };
      response.setHeader("content-type", "application/json");
      response.setHeader("connection", "close");
      response.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
    });
  });
  const upgrades = new WebSocketServer({ server: http });
  let opened = 0;
  upgrades.on("connection", (socket) => {
    opened += 1;
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.send(
      JSON.stringify({
        type: "connection",
        connectionId: randomUUID(),
        instanceId: "stub",
      }),
    );
  });
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  return {
    port: (http.address() as AddressInfo).port,
    sockets,
    opened: () => opened,
    send: (event: object) => {
      for (const socket of sockets) socket.send(JSON.stringify(event));
    },
    refuse: () => http.close(),
    stop: () => {
      for (const socket of sockets) socket.terminate();
      http.close();
    },
  };
}

type Stub = Awaited<ReturnType<typeof startStub>>;
const stubs: Stub[] = [];
const view = { kind: "table" as const, columns: ["a"], rows: [] };

function linkTo(ports: () => number, questions = new WaitingQuestions()) {
  return new ServerLink({
    connect: async () => ({ port: ports() }),
    identity: () => ({ client: "test", cwd: null, sessionId: null }),
    onEvent: (event) => {
      if (event.type === "answer") questions.settle(event);
    },
    onLost: (connectionId) => questions.lost(connectionId),
  });
}

afterEach(() => {
  for (const stub of stubs.splice(0)) stub.stop();
});

it("同時に断られた呼び出しは、つなぎ直した 1 つの接続を分け合い、閉じると残さない", async () => {
  const [first, second] = [await startStub(), await startStub()];
  stubs.push(first, second);
  let port = first.port;
  const link = linkTo(() => port);
  await link.call("external.show", { view });
  first.refuse();
  port = second.port;
  await Promise.all([
    link.call("external.show", { view }),
    link.call("external.show", { view }),
    link.call("external.show", { view }),
  ]);
  expect(second.opened()).toBe(1);
  link.close();
  await vi.waitFor(() => expect(second.sockets.size).toBe(0));
});

it("つなぎ直して聞いた質問の答えを受け取る", async () => {
  const first = await startStub();
  const second = await startStub((method, params) => {
    if (method === "external.ask")
      setTimeout(() =>
        second.send({
          type: "answer",
          questionId: params.questionId,
          state: "answered",
          answers: { Q: "A" },
        }),
      );
  });
  stubs.push(first, second);
  let port = first.port;
  const questions = new WaitingQuestions();
  const link = linkTo(() => port, questions);
  await link.call("external.show", { view });
  first.refuse();
  port = second.port;
  const asked = [
    { question: "Q", options: [{ label: "A" }], multiSelect: false },
  ];
  const answer = await questions.ask(link, asked, new AbortController().signal);
  expect(answer.answers).toEqual({ Q: "A" });
  link.close();
});

it("つなぐ間にやめた呼び出しを、つながったあとに送らない", async () => {
  const methods: string[] = [];
  const stub = await startStub((method) => methods.push(method));
  stubs.push(stub);
  const stop = new AbortController();
  const link = linkTo(() => {
    stop.abort(new Error("canceled"));
    return stub.port;
  });
  await expect(
    link.call("external.show", { view }, stop.signal),
  ).rejects.toThrow("canceled");
  expect(methods).toEqual(["external.open"]);
  link.close();
});

it("閉じたあとは、サーバーを探しも起動もしない", async () => {
  const connect = vi.fn(async () => ({ port: 1 }));
  const link = new ServerLink({
    connect,
    identity: () => ({ client: "test", cwd: null, sessionId: null }),
    onEvent: () => {},
    onLost: () => {},
  });
  link.close();
  await expect(link.call("external.show", { view })).rejects.toThrow("closed");
  expect(connect).not.toHaveBeenCalled();
});
