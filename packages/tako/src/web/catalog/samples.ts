import type { ExternalItem } from "../../shared/external.js";
import type {
  Entry,
  Image,
  Model,
  PermissionRequest,
  PluginSummary,
  Schedule,
  SessionSnapshot,
  SessionState,
  SessionSummary,
  StagedPlugin,
} from "../../shared/rpc-contract.js";
import type { Handlers } from "./fakeServer.js";

export const SAMPLE_CWD = "/srv/projects/example";

export const MARKDOWN = `The tests fail because \`parseDate\` rejects ISO dates with an offset.

| Input | Expected | Actual |
| --- | --- | --- |
| \`2030-01-01T09:00+09:00\` | valid | **invalid** |

\`\`\`ts
export function parseDate(text: string): Date | null {
  const value = new Date(text);
  return Number.isNaN(value.getTime()) ? null : value;
}
\`\`\`

- [x] Find the cause
- [ ] Fix and rerun

\`\`\`mermaid
flowchart LR
  input --> parseDate --> result
\`\`\`

<script>alert("raw HTML is not rendered")</script>
[A link](https://example.com)`;

/** 見本の画像。8×8 の青い四角の PNG。 */
export const SAMPLE_IMAGE: Image = {
  mediaType: "image/png",
  data: "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR42mNQTX6NFTEMLQkADGRcwbWCQf4AAAAASUVORK5CYII=",
};

export function sampleEntries(): Entry[] {
  return [
    {
      kind: "user",
      id: "u1",
      text: "Why do the date tests fail?",
      images: [],
      app: null,
      reference: null,
    },
    {
      kind: "tool",
      id: "t1",
      name: "Bash",
      input: { command: "pnpm test date" },
      status: "error",
      output: "FAIL test/date.test.ts\n  × parses an offset",
      images: [],
      structuredContent: null,
    },
    {
      kind: "tool",
      id: "t2",
      name: "Read",
      input: { file_path: "src/date.ts" },
      status: "success",
      output: "export function parseDate(text: string) { … }",
      images: [SAMPLE_IMAGE],
      structuredContent: null,
    },
    {
      kind: "assistant",
      id: "m1:t0",
      text: MARKDOWN,
      streaming: false,
      messageId: "a1",
    },
    { kind: "notice", id: "n1", level: "info", text: "Interrupted." },
  ];
}

export function samplePermission(
  overrides: Partial<PermissionRequest> = {},
): PermissionRequest {
  return {
    id: "p1",
    toolName: "Bash",
    toolUseId: "t3",
    input: { command: "rm -r build", description: "Remove the build output" },
    title: "Claude wants to run rm -r build",
    description: null,
    stale: false,
    ...overrides,
  };
}

export function sampleQuestion(
  overrides: Partial<PermissionRequest> = {},
): PermissionRequest {
  return samplePermission({
    id: "p2",
    toolName: "AskUserQuestion",
    toolUseId: "t4",
    title: null,
    input: {
      questions: [
        {
          question: "Which date library should I use?",
          header: "Library",
          multiSelect: false,
          options: [
            { label: "Temporal", description: "Built into the runtime" },
            { label: "date-fns", description: "Small functions, no classes" },
          ],
        },
        {
          question: "Which formats should the parser accept?",
          header: "Formats",
          multiSelect: true,
          options: [
            { label: "ISO 8601", description: "2026-12-20T09:00:00Z" },
            { label: "RFC 2822", description: "Sun, 20 Dec 2026 09:00:00 GMT" },
          ],
        },
      ],
    },
    ...overrides,
  });
}

export function sampleExternalView(): ExternalItem {
  return {
    id: "e1",
    client: "claude-code",
    cwd: SAMPLE_CWD,
    at: Date.UTC(2026, 11, 20, 9, 0),
    content: {
      kind: "view",
      view: {
        kind: "table",
        title: "Slowest tests",
        columns: ["File", "Seconds"],
        rows: [
          ["test/date.test.ts", 4.2],
          ["test/server.test.ts", 3.1],
        ],
      },
    },
  };
}

export function sampleExternalQuestions(
  overrides: Partial<
    Extract<ExternalItem["content"], { kind: "questions" }>
  > = {},
): ExternalItem {
  return {
    id: "e2",
    client: "claude-code",
    cwd: SAMPLE_CWD,
    at: Date.UTC(2026, 11, 20, 9, 5),
    content: {
      kind: "questions",
      questions: [
        {
          question: "Which color should I use?",
          header: "Color",
          multiSelect: false,
          options: [
            { label: "Blue", description: "Matches the logo" },
            { label: "Green", description: "Easier to tell from links" },
          ],
        },
      ],
      state: "waiting",
      answers: {},
      ...overrides,
    },
  };
}

export function sampleModels(): Model[] {
  return [
    {
      value: "large",
      displayName: "Large",
      description: "For complex work",
    },
    {
      value: "small",
      displayName: "Small",
      description: "Fast and efficient",
    },
  ];
}

export function sampleState(
  overrides: Partial<SessionState> = {},
): SessionState {
  return {
    status: "idle",
    problem: null,
    permissionMode: "default",
    unsupportedMode: null,
    model: null,
    permissions: [],
    tasks: [],
    pluginErrors: [],
    ...overrides,
  };
}

export function sampleSummary(
  overrides: Partial<SessionSummary> = {},
): SessionSummary {
  return {
    id: "s1",
    cwd: SAMPLE_CWD,
    title: "Why do the date tests fail?",
    status: "idle",
    waiting: false,
    forkOf: null,
    ...overrides,
  };
}

export function sampleSnapshot(
  state: Partial<SessionState> = {},
): SessionSnapshot {
  const full = sampleState(state);
  return {
    summary: sampleSummary({
      status: full.status,
      waiting: full.permissions.some((request) => !request.stale),
    }),
    state: full,
    workspace: {
      readable: true,
      branch: "main",
      readmeTitle: "date-utils",
      entryCount: 12,
    },
    entries: sampleEntries(),
    earlier: null,
    seq: 1,
  };
}

/** 定期実行の見本。回の記録は、動いた順の新しいほうが先。 */
export function sampleSchedules(): Schedule[] {
  return [
    {
      id: "d1",
      name: "Morning dependency check",
      prompt: "Check for outdated dependencies and summarize what to update.",
      cwd: SAMPLE_CWD,
      tools: ["Read", "Grep", "Bash"],
      frequency: { kind: "daily", time: "09:00" },
      enabled: true,
      permissionMode: "auto",
      plugin: null,
      pluginSource: null,
      nextRunAt: "2026-12-20T00:00:00.000Z",
      runs: [
        {
          id: "r3",
          startedAt: "2026-12-19T00:00:00.000Z",
          status: "waiting",
          sessionId: "s1",
          result: null,
          reason: null,
        },
        {
          id: "r2",
          startedAt: "2026-12-18T00:00:00.000Z",
          status: "done",
          sessionId: "s2",
          result: "All dependencies are up to date except `vite` (8.1 → 8.2).",
          reason: null,
        },
        {
          id: "r1",
          startedAt: "2026-12-17T00:00:00.000Z",
          status: "failed",
          sessionId: "s3",
          result: null,
          reason: "authentication_failed",
        },
      ],
    },
    {
      id: "d2",
      name: "Weekly report",
      prompt: "Write a summary of this week's merged pull requests.",
      cwd: SAMPLE_CWD,
      tools: null,
      frequency: { kind: "weekly", day: 5, time: "17:30" },
      enabled: false,
      plugin: "example-reports",
      pluginSource: "git:git.example/tools/reports",
      nextRunAt: null,
      runs: [
        {
          id: "r4",
          startedAt: "2026-12-12T08:30:00.000Z",
          status: "skipped",
          sessionId: null,
          result: null,
          reason: "The previous run has not finished",
        },
      ],
    },
  ];
}

/** 画面全体の見本に答える偽のサーバー。開いたセッション 1 つと、ターミナルで始めたセッション 1 つを持つ。 */
export function appHandlers({
  executable,
  state,
  plugins = ["notes"],
}: {
  executable: string | null;
  state: Partial<SessionState>;
  /** 入っているプラグインの名前。 */
  plugins?: string[];
}): Handlers {
  const snapshot = sampleSnapshot(state);
  return {
    "server.health": () => ({
      name: "tako",
      version: "0.0.0",
      instanceId: "catalog",
      protocolVersion: 1,
    }),
    "agent.status": () => ({ executable, terminal: true }),
    "session.list": () => ({
      open: [snapshot.summary],
      past: [
        {
          id: "s2",
          cwd: SAMPLE_CWD,
          title: "Started in a terminal",
          lastModified: 0,
        },
      ],
      branches: { [SAMPLE_CWD]: "main" },
      starred: [],
    }),
    "session.place": () => ({ cwd: SAMPLE_CWD }),
    "session.star": () => ({ ok: true }),
    "session.get": () => snapshot,
    "session.branches": () => ({ points: [] }),
    "session.send": () => ({ ok: true as const, referenced: false }),
    "chat.list": () => ({ chats: [] }),
    "external.list": () => ({ items: [] }),
    "chat.start": () => ({ sessionId: "s1" }),
    "chat.open": () => ({ ok: true as const }),
    "chat.repository": ({ cwd }) => ({ repository: cwd }),
    "session.interrupt": () => ({ ok: true as const }),
    "session.setPermissionMode": ({ mode }) => ({ mode }),
    "agent.models": () => ({ models: sampleModels() }),
    "session.setModel": () => ({ ok: true as const }),
    "session.resume": ({ sessionId }) => ({ sessionId }),
    "session.start": () => ({ sessionId: "s1" }),
    "permission.respond": () => ({ ok: true as const }),
    "session.stopTask": () => ({ ok: true as const }),
    "schedule.list": () => ({ schedules: sampleSchedules() }),
    "plugin.list": () => ({
      plugins: plugins.map((name) => samplePlugin(name)),
    }),
    "plugin.appTool": () => ({ tool: null }),
    "schedule.update": () => ({ ok: true as const }),
    "schedule.run": () => ({ runId: "r5" }),
  };
}

export function samplePlugin(name = "notes"): PluginSummary {
  return {
    name,
    source: { kind: "link" },
    path: `${SAMPLE_CWD}/notes-plugin`,
    command: ["node", "server.mjs"],
    mcp: [],
    automatic: [],
    access: "read",
    events: [],
    server: "starting",
    problem: null,
    views: [{ path: "/", title: `${name[0]?.toUpperCase()}${name.slice(1)}` }],
    origin: null,
    renderers: [],
    schedules: [],
  };
}

/** 確認を待つプラグイン。update なら、入っている版からの更新。 */
export function sampleStagedPlugin(update: boolean): StagedPlugin {
  const url = "https://git.example/tools/charts.git";
  return {
    stageId: "stage-1",
    source: {
      kind: "git",
      url,
      ref: null,
      version: "v1.3.0",
      commit: "3f2a9c41d07be5568a1c0f7e9b42d6538ce10a7f",
    },
    disclosure: {
      name: "charts",
      path: "/srv/tako/plugins/.staging/1",
      command: ["node", "dist/server.mjs"],
      mcp: [["node", "dist/mcp.mjs"]],
      automatic: [],
      access: "write",
      events: update ? ["session", "tool"] : ["session"],
      renderers: [{ tool: "Bash", command: "git", path: "/log" }],
      schedules: [
        {
          name: "Morning chart",
          prompt:
            "Draw a chart of yesterday's commits.\nSave it to the data directory.",
          tools: ["Bash", "Read"],
        },
      ],
    },
    install: [
      ["npm", "ci"],
      ["npm", "run", "build"],
    ],
    replaces: update
      ? {
          source: {
            kind: "git",
            url,
            ref: null,
            version: "v1.2.0",
            commit: "91be0d7753fa4c2286de1b30c5a8f49702d6e1bb",
          },
          path: "/srv/tako/plugins/charts/1",
        }
      : null,
    confirm: true,
    enabledSchedules: update ? ["Morning chart"] : [],
  };
}
