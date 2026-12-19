import { describe, expect, it } from "vitest";
import { EventHub } from "../src/server/event-hub.js";

function socket() {
  const sent: unknown[] = [];
  return {
    readyState: 1,
    send: (data: string) => sent.push(JSON.parse(data)),
    sent,
  };
}

describe("EventHub", () => {
  it("つないだ接続にだけ識別子を送り、1 つの接続にだけ送れる", () => {
    const hub = new EventHub();
    const a = socket();
    const b = socket();
    hub.add(a);
    hub.add(b);
    const [first] = a.sent as { type: string; connectionId: string }[];
    expect(first?.type).toBe("connection");
    expect(b.sent).toHaveLength(1);
    hub.sendTo(first?.connectionId ?? "", { type: "sessions" });
    expect(a.sent).toHaveLength(2);
    expect(b.sent).toHaveLength(1);
    hub.publish({ type: "sessions" });
    expect(b.sent).toHaveLength(2);
  });

  it("接続が切れたら識別子を知らせ、開いている接続から外す", () => {
    const hub = new EventHub();
    const a = socket();
    const remove = hub.add(a);
    const { connectionId } = a.sent[0] as { connectionId: string };
    const closed: string[] = [];
    hub.onDisconnect((id) => closed.push(id));
    expect(hub.has(connectionId)).toBe(true);
    remove();
    remove();
    expect(closed).toEqual([connectionId]);
    expect(hub.has(connectionId)).toBe(false);
  });
});
