import { createServer, type Server } from "node:http";
import type {
  PluginEvent as KitEvent,
  PluginEventBody as KitEventBody,
  PluginEventBacklog,
} from "@yuske-nakajima/tako-plugin-kit";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { CommandError } from "../src/server/command-error.js";
import {
  ENDED_SESSION_LIMIT,
  EVENT_LIMIT,
  PluginEventHub,
} from "../src/server/plugin-events.js";
import type { PluginEventReceiver } from "../src/server/plugins.js";
import type {
  PluginEvent,
  PluginEventBody,
  RpcResult,
} from "../src/shared/rpc-contract.js";

const TOKEN = "plugin-token";
const TURN: PluginEventBody = { kind: "turn", event: "started" };
const user = (text: string): PluginEventBody => ({
  kind: "message",
  role: "user",
  text,
  images: 0,
});
const session = (event: "started" | "ended"): PluginEventBody => ({
  kind: "session",
  event,
  cwd: "/work",
  forkOf: null,
  scheduled: false,
});

const servers: Server[] = [];
const hubs: PluginEventHub[] = [];
afterEach(async () => {
  for (const hub of hubs.splice(0)) await hub.close();
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
});

/** イベントを受け取るプラグインのサーバー。answer を渡すと、答え方を変えられる。 */
async function plugin(answer: () => number | null = () => 204, port = 0) {
  const received: PluginEvent[] = [];
  const headers: (string | undefined)[] = [];
  const server = createServer(async (request, response) => {
    let text = "";
    for await (const chunk of request) text += chunk;
    const body = JSON.parse(text);
    expect(body).toMatchObject({ jsonrpc: "2.0", method: "tako/event" });
    expect(body).not.toHaveProperty("id");
    headers.push(request.headers.authorization);
    received.push(body.params);
    const status = answer();
    if (status !== null) response.writeHead(status).end();
  });
  servers.push(server);
  await new Promise<void>((resolve) =>
    server.listen(port, "127.0.0.1", () => resolve()),
  );
  const address = server.address() as { port: number };
  return { server, received, headers, port: address.port };
}

function receiver(
  overrides: Partial<PluginEventReceiver> = {},
): PluginEventReceiver {
  const key = overrides.key ?? {};
  const token = overrides.server?.token;
  return {
    name: "sample",
    key,
    kinds: ["session", "turn", "message"],
    server: null,
    reader: token ? { token, key } : null,
    ...overrides,
  };
}

function hubFor(receivers: () => PluginEventReceiver[]) {
  const hub = new PluginEventHub({
    takoInstanceId: "tako-1",
    takoUrl: () => "http://127.0.0.1:6300",
    receivers,
    timings: { timeoutMs: 200, retryMs: 20, closeMs: 200 },
  });
  hubs.push(hub);
  return hub;
}

const read = (
  hub: PluginEventHub,
  token: string,
  sessionId: string,
  after: number,
  takoInstanceId = "tako-1",
) => hub.read({ token, takoInstanceId, sessionId, after });
const seqs = (events: { seq: number }[]) => events.map(({ seq }) => seq);

describe("契約", () => {
  it("tako-plugin-kit の型と同じ", () => {
    expectTypeOf<PluginEventBody>().toEqualTypeOf<KitEventBody>();
    expectTypeOf<PluginEvent>().toExtend<KitEvent>();
    expectTypeOf<KitEvent>().toExtend<PluginEvent>();
    expectTypeOf<RpcResult<"plugin.events">>().toExtend<PluginEventBacklog>();
  });
});

describe("送信", () => {
  it("宣言した種類だけを、組ごとの番号とトークンを付けて順に送る", async () => {
    const { received, headers, port } = await plugin();
    const target = receiver({
      kinds: ["turn"],
      server: { port, token: TOKEN },
    });
    const hub = hubFor(() => [target]);
    hub.publish("s1", user("secret"));
    hub.publish("s1", TURN);
    hub.publish("s2", TURN);
    hub.publish("s1", { kind: "turn", event: "ended" });
    await vi.waitFor(() => expect(received).toHaveLength(3));
    expect(received.filter((event) => event.sessionId === "s1")).toMatchObject([
      {
        kind: "turn",
        event: "started",
        seq: 1,
        takoInstanceId: "tako-1",
        takoUrl: "http://127.0.0.1:6300",
        at: expect.any(Number),
      },
      { event: "ended", seq: 2 },
    ]);
    expect(received.find((event) => event.sessionId === "s2")?.seq).toBe(1);
    expect(new Set(headers)).toEqual(new Set([`Bearer ${TOKEN}`]));
  });

  it("止まっている間のイベントを、動き出したら古い順に送る", async () => {
    const target = receiver();
    const hub = hubFor(() => [target]);
    hub.publish("s1", user("a"));
    hub.publish("s1", user("b"));
    const { received, port } = await plugin();
    target.server = { port, token: TOKEN };
    hub.wake();
    await vi.waitFor(() => expect(seqs(received)).toEqual([1, 2]));
  });

  it("つながらないときは、同じイベントから送り直す", async () => {
    const first = await plugin();
    first.server.close();
    const target = receiver({ server: { port: first.port, token: TOKEN } });
    const hub = hubFor(() => [target]);
    hub.publish("s1", user("a"));
    await new Promise((resolve) => setTimeout(resolve, 50));
    const { received } = await plugin(undefined, first.port);
    await vi.waitFor(() => expect(seqs(received)).toEqual([1]));
  });

  it("答えないイベントは飛ばし、誤りの答えは届いたとみなす", async () => {
    let count = 0;
    const { received, port } = await plugin(() => {
      count += 1;
      return count === 1 ? null : 500;
    });
    const target = receiver({ server: { port, token: TOKEN } });
    const hub = hubFor(() => [target]);
    for (const text of ["a", "b", "c"]) hub.publish("s1", user(text));
    await vi.waitFor(() => expect(seqs(received)).toEqual([1, 2, 3]));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(received).toHaveLength(3);
  });

  it("答えずに接続を切るイベントは、3 回試して飛ばす", async () => {
    const received: number[] = [];
    const server = createServer(async (request, response) => {
      let text = "";
      for await (const chunk of request) text += chunk;
      const { seq } = JSON.parse(text).params;
      received.push(seq);
      if (seq === 1) request.socket.destroy();
      else response.writeHead(204).end();
    });
    servers.push(server);
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", () => resolve()),
    );
    const { port } = server.address() as { port: number };
    const target = receiver({ server: { port, token: TOKEN } });
    const hub = hubFor(() => [target]);
    hub.publish("s1", user("a"));
    hub.publish("s1", user("b"));
    await vi.waitFor(() => expect(received).toEqual([1, 1, 1, 2]));
  });

  it("上限を超えて送れなかった分は、古いものから捨てる", async () => {
    const target = receiver();
    const hub = hubFor(() => [target]);
    for (let index = 0; index < EVENT_LIMIT + 2; index += 1)
      hub.publish("s1", TURN);
    const { received, port } = await plugin();
    target.server = { port, token: TOKEN };
    hub.wake();
    await vi.waitFor(() => expect(received).toHaveLength(EVENT_LIMIT), 10_000);
    expect(received[0]?.seq).toBe(3);
  }, 15_000);

  it("閉じるときに残りを送り、答えないプラグインは時間までで待つのをやめる", async () => {
    const good = await plugin();
    const stuck = await plugin(() => null);
    const hub = hubFor(() => targets);
    const targets = [
      receiver({ name: "good", server: { port: good.port, token: TOKEN } }),
      receiver({ name: "stuck", server: { port: stuck.port, token: "b" } }),
    ];
    hub.publish("s1", user("a"));
    hub.publish("s1", session("ended"));
    const from = Date.now();
    await hub.close();
    expect(Date.now() - from).toBeLessThan(1_000);
    expect(seqs(good.received)).toEqual([1, 2]);
  });

  it("送り直しを待っている間に閉じても、残りを送る", async () => {
    const received: number[] = [];
    const server = createServer(async (request, response) => {
      let text = "";
      for await (const chunk of request) text += chunk;
      received.push(JSON.parse(text).params.seq);
      if (received.length === 1) request.socket.destroy();
      else response.writeHead(204).end();
    });
    servers.push(server);
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", () => resolve()),
    );
    const { port } = server.address() as { port: number };
    const target = receiver({ server: { port, token: TOKEN } });
    const hub = new PluginEventHub({
      takoInstanceId: "tako-1",
      takoUrl: () => "http://127.0.0.1:6300",
      receivers: () => [target],
      timings: { timeoutMs: 1_000, retryMs: 60_000, closeMs: 1_000 },
    });
    hub.publish("s1", user("a"));
    await vi.waitFor(() => expect(received).toEqual([1]));
    await new Promise((resolve) => setTimeout(resolve, 50));
    hub.publish("s1", session("ended"));
    await hub.close();
    expect(received).toEqual([1, 1, 2]);
  });
});

describe("読み直し", () => {
  const server = { port: 1, token: TOKEN };

  it("トークンのプラグインに渡した分だけを、番号の後ろから返す", () => {
    const targets = [
      receiver({ server }),
      receiver({
        name: "other",
        kinds: ["turn"],
        server: { port: 1, token: "other-token" },
      }),
    ];
    const hub = hubFor(() => targets);
    hub.publish("s1", user("a"));
    hub.publish("s1", TURN);
    expect(read(hub, TOKEN, "s1", 1)).toMatchObject({
      events: [{ kind: "turn", seq: 2 }],
      missed: false,
    });
    expect(read(hub, "other-token", "s1", 0)).toMatchObject({
      events: [{ kind: "turn", seq: 1 }],
      missed: false,
    });
    expect(read(hub, TOKEN, "unknown", 0)).toEqual({
      events: [],
      missed: false,
    });
    for (const token of ["wrong", "x".repeat(TOKEN.length)])
      expect(() => read(hub, token, "s1", 0)).toThrow(CommandError);
  });

  it("別の起動の tako に渡されたイベントは、抜けたことだけを示す", () => {
    const target = receiver({ server });
    const hub = hubFor(() => [target]);
    hub.publish("s1", TURN);
    expect(read(hub, TOKEN, "s1", 0, "tako-0")).toEqual({
      events: [],
      missed: true,
    });
  });

  it("入れ替えの途中のサーバーには、同じ記録を引き継ぐときだけ見せる", () => {
    const key = {};
    let target = receiver({ key, reader: { token: TOKEN, key } });
    const hub = hubFor(() => [target]);
    hub.publish("s1", TURN);
    expect(read(hub, TOKEN, "s1", 0).events).toHaveLength(1);
    target = receiver({ key, reader: { token: TOKEN, key: {} } });
    expect(read(hub, TOKEN, "s1", 0)).toEqual({ events: [], missed: true });
  });

  it("残していない分を求められたら、抜けたことを示して残りを返す", () => {
    const target = receiver({ server });
    const hub = hubFor(() => [target]);
    for (let index = 0; index < EVENT_LIMIT + 5; index += 1)
      hub.publish("s1", TURN);
    const all = read(hub, TOKEN, "s1", 0);
    expect(all.missed).toBe(true);
    expect(all.events).toHaveLength(EVENT_LIMIT);
    expect(read(hub, TOKEN, "s1", 5).missed).toBe(false);
    expect(read(hub, TOKEN, "s1", 4).missed).toBe(true);
  });

  it("追加し直すと前のイベントを消し、番号は続ける", () => {
    let targets = [receiver({ server })];
    const hub = hubFor(() => targets);
    hub.publish("s1", user("before"));
    targets = [receiver({ server, kinds: ["turn"] })];
    hub.wake();
    expect(read(hub, TOKEN, "s1", 0)).toEqual({ events: [], missed: true });
    targets = [];
    hub.publish("s1", TURN);
    targets = [receiver({ server, kinds: ["turn"] })];
    hub.publish("s1", TURN);
    expect(read(hub, TOKEN, "s1", 1)).toMatchObject({
      events: [{ kind: "turn", seq: 2 }],
      missed: false,
    });
  });

  it("終わったセッションは新しいものだけを残し、開き直したものは残す", () => {
    const target = receiver({ server });
    const hub = hubFor(() => [target]);
    hub.publish("reopened", session("ended"));
    hub.publish("reopened", session("started"));
    for (let index = 0; index <= ENDED_SESSION_LIMIT; index += 1)
      hub.publish(`s${index}`, session("ended"));
    expect(read(hub, TOKEN, "s0", 0)).toEqual({ events: [], missed: true });
    expect(read(hub, TOKEN, "s1", 0).events).toHaveLength(1);
    expect(read(hub, TOKEN, "reopened", 0).events).toHaveLength(2);
  });
});
