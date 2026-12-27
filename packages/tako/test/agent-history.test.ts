import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAgentSdk } from "../src/server/agent.js";

const SESSION = "11111111-1111-4111-8111-111111111111";
const id = (number: number) =>
  `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;

let root: string;
let cwd: string;

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(tmpdir(), "tako-history-")));
  cwd = path.join(root, "work");
  await mkdir(cwd);
  vi.stubEnv("CLAUDE_CONFIG_DIR", path.join(root, "config"));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

/** claude と同じ形の記録を置く。 */
async function writeRecord(lines: Record<string, unknown>[]) {
  const directory = path.join(
    root,
    "config",
    "projects",
    cwd.replace(/[^a-zA-Z0-9]/g, "-"),
  );
  await mkdir(directory, { recursive: true });
  await writeFile(
    path.join(directory, `${SESSION}.jsonl`),
    lines
      .map((line, index) =>
        JSON.stringify({
          sessionId: SESSION,
          cwd,
          isSidechain: false,
          userType: "external",
          version: "2.1.352",
          timestamp: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
          ...line,
        }),
      )
      .join("\n"),
  );
}

const user = (uuid: number, parent: number | null, text: string) => ({
  type: "user",
  uuid: id(uuid),
  parentUuid: parent === null ? null : id(parent),
  message: { role: "user", content: text },
});
const answer = (uuid: number, parent: number, text: string) => ({
  type: "assistant",
  uuid: id(uuid),
  parentUuid: id(parent),
  message: {
    id: `msg_${uuid}`,
    role: "assistant",
    content: [{ type: "text", text }],
  },
});
const boundary = (uuid: number, last: number, summary: number) => ({
  type: "system",
  subtype: "compact_boundary",
  uuid: id(uuid),
  parentUuid: null,
  logicalParentUuid: id(last),
  content: "Conversation compacted",
  compactMetadata: {
    trigger: "auto",
    preTokens: 10,
    preservedSegment: {
      headUuid: id(last),
      anchorUuid: id(summary),
      tailUuid: id(last),
    },
    preservedMessages: {
      anchorUuid: id(summary),
      uuids: [id(last)],
      allUuids: [id(last)],
    },
  },
});
const summary = (uuid: number, parent: number, text: string) => ({
  ...user(uuid, parent, text),
  isCompactSummary: true,
  isVisibleInTranscriptOnly: true,
});

const uuids = (messages: { uuid: string }[] | null) =>
  messages?.map((message) => message.uuid);

describe("要約より前の会話", () => {
  beforeEach(() =>
    writeRecord([
      user(1, null, "one"),
      answer(2, 1, "two"),
      boundary(3, 2, 4),
      summary(4, 3, "first summary"),
      user(5, 2, "three"),
      // 巻き戻しで消えた発言
      user(6, 5, "rewound"),
      answer(7, 5, "four"),
      boundary(8, 7, 9),
      summary(9, 8, "second summary"),
      user(10, 7, "five"),
      answer(11, 10, "six"),
    ]),
  );

  it("SDK は最後の要約から後ろだけを返し、要約を見分けられる", async () => {
    const messages = await createAgentSdk().getSessionMessages(SESSION, cwd);
    expect(uuids(messages)).toEqual([id(9), id(7), id(10), id(11)]);
    expect(messages[0]).toMatchObject({
      isCompactSummary: true,
      timestamp: expect.any(String),
    });
  });

  it("要約の手前を、1 つ前の要約まで読む", async () => {
    const sdk = createAgentSdk();
    const second = await sdk.getEarlierMessages(SESSION, cwd, id(9));
    expect(uuids(second)).toEqual([id(4), id(5), id(7)]);
    expect(second?.[0]).toMatchObject({ isCompactSummary: true });
    const first = await sdk.getEarlierMessages(SESSION, cwd, id(4));
    expect(uuids(first)).toEqual([id(1), id(2)]);
  });

  it("記録に要約がなければ null を返す", async () => {
    const sdk = createAgentSdk();
    await expect(
      sdk.getEarlierMessages(SESSION, cwd, id(99)),
    ).resolves.toBeNull();
    // 要約ではない発言の手前は読まない
    await expect(
      sdk.getEarlierMessages(SESSION, cwd, id(5)),
    ).resolves.toBeNull();
  });
});

describe("巻き戻しと要約", () => {
  it("巻き戻しで消えた要約と発言を出さず、巻き戻した先からつなげる", async () => {
    await writeRecord([
      user(1, null, "one"),
      answer(2, 1, "two"),
      user(3, 2, "erased"),
      answer(4, 3, "erased reply"),
      boundary(5, 4, 6),
      summary(6, 5, "erased summary"),
      user(7, 4, "erased too"),
      // 要約の前の発言まで巻き戻した
      user(8, 2, "again"),
      answer(9, 8, "after rewind"),
      boundary(10, 9, 11),
      summary(11, 10, "summary"),
      user(12, 9, "next"),
    ]);
    const messages = await createAgentSdk().getEarlierMessages(
      SESSION,
      cwd,
      id(11),
    );
    expect(uuids(messages)).toEqual([id(1), id(2), id(8), id(9)]);
  });

  const earlierThan = async (before: number) =>
    uuids(await createAgentSdk().getEarlierMessages(SESSION, cwd, id(before)));

  it("巻き戻した直後の要約でも、消えた発言を出さない", async () => {
    await writeRecord([
      user(1, null, "one"),
      answer(2, 1, "two"),
      user(3, 2, "erased"),
      answer(4, 3, "erased reply"),
      boundary(5, 2, 6),
      summary(6, 5, "summary"),
      user(7, 2, "next"),
    ]);
    expect(await earlierThan(6)).toEqual([id(1), id(2)]);
  });

  it("親が輪になった記録でも、止まらずに読み終える", async () => {
    await writeRecord([
      user(1, null, "one"),
      boundary(2, 1, 3),
      summary(3, 2, "first"),
      user(4, 5, "loop"),
      answer(5, 4, "loop"),
      boundary(6, 5, 7),
      summary(7, 6, "second"),
    ]);
    expect(await earlierThan(7)).toContain(id(3));
  });

  it("サブエージェントの要約では区切らない", async () => {
    await writeRecord([
      { ...boundary(1, 1, 2), isSidechain: true },
      { ...summary(2, 1, "subagent"), isSidechain: true },
      user(3, null, "one"),
      boundary(4, 3, 5),
      summary(5, 4, "summary"),
    ]);
    expect(await earlierThan(5)).toEqual([id(3)]);
  });
});
