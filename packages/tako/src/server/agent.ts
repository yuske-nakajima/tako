import type { UUID } from "node:crypto";
import { access, constants } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import {
  type Image,
  type PermissionMode,
  permissionModeSchema,
  pointingStyleSchema,
  type SettingSource,
  type SlashCommand,
} from "../shared/rpc-contract.js";
import type { PointRequest } from "./pointing.js";

/** SDK のメッセージ。形はサーバーの組み立てで確かめながら読む。 */
export type AgentMessage = { type: string } & Record<string, unknown>;

/** 利用者が送る文と画像。Messages API の content の、tako が使う形。 */
export type AgentUserContent =
  | string
  | (
      | { type: "text"; text: string }
      | {
          type: "image";
          source: {
            type: "base64";
            media_type: Image["mediaType"];
            data: string;
          };
        }
    )[];

/** 利用者が送る 1 通。SDK の SDKUserMessage の、tako が使う部分。 */
export interface AgentUserMessage {
  type: "user";
  message: { role: "user"; content: AgentUserContent };
  parent_tool_use_id: null;
  /** claude の記録でも、このメッセージの識別子になる。 */
  uuid: UUID;
}

/**
 * Claude Code の既定の指示に足す文。claude は tako の画面を知らず、ターミナルの操作を案内するため。
 */
export const TAKO_SYSTEM_PROMPT_APPEND = [
  "You are running inside tako, a local web app. The user talks to you from a browser page, not a terminal.",
  "Terminal key bindings and slash commands (such as Shift+Tab, Esc, Ctrl+C, /model) are not available. Do not suggest them.",
  "The user changes the permission mode with the Mode selector next to the message box.",
  "Images you read with the Read tool are shown to the user in the conversation. The user can attach images to a message.",
  "Messages that start with ! run as shell commands in the session's directory, and their output is attached to the user's next message.",
].join("\n");

export type PermissionDecision =
  | { behavior: "allow"; updatedInput?: Record<string, unknown> }
  | { behavior: "deny"; message: string };

export interface PermissionAsk {
  toolName: string;
  input: Record<string, unknown>;
  toolUseId: string | null;
  title: string | null;
  description: string | null;
  signal: AbortSignal;
}

export interface AgentQueryOptions {
  cwd: string;
  /** 新しく始めるセッションの識別子。 */
  sessionId?: string;
  /** 再開するセッションの識別子。 */
  resume?: string;
  /** null は渡さず、claude が設定の permissions.defaultMode で始める。 */
  permissionMode: PermissionMode | null;
  settingSources: SettingSource[];
  /** 使える組み込みのツール。null は Claude Code の既定のまま。 */
  tools: string[] | null;
  /** 読み込むプラグインのディレクトリー。絶対パスで、あることを確かめてから渡す。 */
  plugins: string[];
  /** プラグインの MCP のツールが、どのセッションから呼ばれたかを見分けるのに使う。 */
  takoSessionId: string;
  executable: string;
  canUseTool: (ask: PermissionAsk) => Promise<PermissionDecision>;
  /** ツールを実行する直前に、自動で許可したものも含めて呼ぶ。 */
  onToolStart: (toolUseId: string, toolName: string, input: unknown) => void;
  /** 共通のツール point の処理。Claude に返す文を返す。 */
  point: (request: PointRequest) => Promise<string>;
}

/** tako が Claude に渡す共通のツールの、MCP のサーバーの名前。 */
export const TAKO_MCP_SERVER = "tako";
/** 指し示しのツールの、Claude Code での名前。 */
export const POINT_TOOL = `mcp__${TAKO_MCP_SERVER}__point`;

const POINT_DESCRIPTION = [
  "Point the user at something in a tako plugin's view.",
  "tako opens the plugin's pane if it is closed, moves to the target, and highlights it with an optional explanation bubble.",
  "Use the plugin's name as it appears in its MCP tool names, and a target in the form the plugin documents.",
  "The result says whether the target was shown, was not found, or the view could not be shown.",
].join(" ");

export interface AgentAccount {
  email: string | null;
  organization: string | null;
  subscriptionType: string | null;
  apiProvider: string | null;
}

export interface AgentQuery extends AsyncIterable<AgentMessage> {
  interrupt(): Promise<void>;
  supportedCommands(): Promise<SlashCommand[]>;
  accountInfo(): Promise<AgentAccount>;
  /** @returns 実際に効いたモード。わからないときは null */
  setPermissionMode(mode: PermissionMode): Promise<PermissionMode | null>;
  stopTask(taskId: string): Promise<void>;
  /**
   * 動いているセッションにプラグインを足す。読み込んだものは残る。
   * @returns 足したあとに読み込まれているプラグイン
   */
  addPlugins(directories: string[]): Promise<{ name: string; path: string }[]>;
  close(): void;
}

export interface AgentSessionInfo {
  sessionId: string;
  summary: string;
  lastModified: number;
  cwd: string | null;
}

export interface AgentHistoryMessage {
  type: string;
  uuid: string;
  message: unknown;
}

/** tako が使う Agent SDK の機能。テストは偽物に差し替える。 */
export interface AgentSdk {
  query(
    prompt: AsyncIterable<AgentUserMessage>,
    options: AgentQueryOptions,
  ): AgentQuery;
  /** 新しい順に、limit 件まで。 */
  listSessions(limit: number): Promise<AgentSessionInfo[]>;
  /** 一覧の件数の上限によらず、id で探す。cwd を渡すと、getSessionMessages と同じ場所だけを探す。 */
  findSession(
    sessionId: string,
    cwd?: string,
  ): Promise<AgentSessionInfo | null>;
  getSessionMessages(
    sessionId: string,
    cwd: string,
  ): Promise<AgentHistoryMessage[]>;
  /** title を渡さないと、SDK は元の名前に " (fork)" を付けて記録する。 */
  forkSession(
    sessionId: string,
    cwd: string,
    upToMessageId: string,
    title: string,
  ): Promise<string>;
  renameSession(sessionId: string, cwd: string, title: string): Promise<void>;
  /** @returns 利用者が入れた claude の実行ファイル。見つからないときは null */
  findExecutable(): Promise<string | null>;
}

/**
 * npm で入れた Windows の claude は claude.cmd で、Node の spawn は .cmd を shell なしで起動できない。
 * npm は shim と同じディレクトリーの node_modules にパッケージを置く。パッケージは本体を bin/claude.exe に置き、
 * それより前の版は cli.js に置く。SDK は .js の本体を node で動かす。
 */
const NPM_CLAUDE_PACKAGE = path.join(
  "node_modules",
  "@anthropic-ai",
  "claude-code",
);

/** PATH から claude を探す。tako は claude を同梱しないので、利用者が入れたものだけを使う。 */
export async function findClaudeExecutable(
  searchPath = process.env.PATH ?? "",
  platform: NodeJS.Platform = process.platform,
): Promise<string | null> {
  const delimiter = platform === "win32" ? ";" : ":";
  const candidates = (directory: string): [string, number][] =>
    platform === "win32"
      ? [
          [path.join(directory, "claude.exe"), constants.X_OK],
          [
            path.join(directory, NPM_CLAUDE_PACKAGE, "bin", "claude.exe"),
            constants.X_OK,
          ],
          [path.join(directory, NPM_CLAUDE_PACKAGE, "cli.js"), constants.R_OK],
        ]
      : [[path.join(directory, "claude"), constants.X_OK]];
  for (const directory of searchPath.split(delimiter)) {
    if (!directory) continue;
    for (const [candidate, mode] of candidates(directory)) {
      try {
        await access(candidate, mode);
        return candidate;
      } catch {}
    }
  }
  return null;
}

/** セッションの claude に、tako のセッションの識別子を渡す環境変数。 */
export const TAKO_SESSION_ENV = "TAKO_SESSION_ID";

/** 実際の Agent SDK を使う。SDK は使うときに読み込み、CLI の起動を遅くしない。 */
export function createAgentSdk(): AgentSdk {
  const load = () => import("@anthropic-ai/claude-agent-sdk");
  return {
    query(prompt, options) {
      const sdk = load();
      let started: ReturnType<Awaited<typeof sdk>["query"]> | undefined;
      const pending = sdk.then((module) => {
        started = module.query({
          prompt,
          options: {
            cwd: options.cwd,
            pathToClaudeCodeExecutable: options.executable,
            ...(options.permissionMode
              ? { permissionMode: options.permissionMode }
              : {}),
            settingSources: options.settingSources,
            systemPrompt: {
              type: "preset",
              preset: "claude_code",
              append: TAKO_SYSTEM_PROMPT_APPEND,
            },
            ...(options.tools ? { tools: options.tools } : {}),
            plugins: options.plugins.map((directory) => ({
              type: "local" as const,
              path: directory,
            })),
            env: { ...process.env, [TAKO_SESSION_ENV]: options.takoSessionId },
            mcpServers: {
              [TAKO_MCP_SERVER]: module.createSdkMcpServer({
                name: TAKO_MCP_SERVER,
                tools: [
                  module.tool(
                    "point",
                    POINT_DESCRIPTION,
                    {
                      plugin: z.string().describe("The plugin's name."),
                      target: z
                        .string()
                        .describe(
                          "What to point at, as the plugin defines it.",
                        ),
                      style: pointingStyleSchema
                        .optional()
                        .describe(
                          "pulse (default) blinks, trace draws the outline, zoom grows in.",
                        ),
                      message: z
                        .string()
                        .max(500)
                        .optional()
                        .describe(
                          "A short explanation shown next to the target.",
                        ),
                    },
                    async (args) => ({
                      content: [
                        { type: "text", text: await options.point(args) },
                      ],
                    }),
                    { annotations: { readOnlyHint: true } },
                  ),
                ],
              }),
            },
            // 画面を動かすだけで、手元のファイルにもコマンドにも触れないので、確認を求めない
            allowedTools: [POINT_TOOL],
            includePartialMessages: true,
            ...(options.sessionId ? { sessionId: options.sessionId } : {}),
            ...(options.resume ? { resume: options.resume } : {}),
            canUseTool: (toolName, input, context) =>
              options.canUseTool({
                toolName,
                input,
                toolUseId: context.toolUseID ?? null,
                title: context.title ?? null,
                description: context.description ?? null,
                signal: context.signal,
              }),
            hooks: {
              PreToolUse: [
                {
                  hooks: [
                    async (input) => {
                      // サブエージェントの中の呼び出しは、会話に出さない。結果のメッセージも読み飛ばす
                      if (
                        input.hook_event_name === "PreToolUse" &&
                        !input.agent_id
                      )
                        options.onToolStart(
                          input.tool_use_id,
                          input.tool_name,
                          input.tool_input,
                        );
                      return { continue: true };
                    },
                  ],
                },
              ],
            },
          },
        });
        return started;
      });
      return {
        async *[Symbol.asyncIterator]() {
          for await (const message of await pending)
            yield message as unknown as AgentMessage;
        },
        async interrupt() {
          await (await pending).interrupt();
        },
        async supportedCommands() {
          const commands = await (await pending).supportedCommands();
          return commands.map(({ name, description, argumentHint }) => ({
            name,
            description,
            argumentHint,
          }));
        },
        async accountInfo() {
          const account = await (await pending).accountInfo();
          return {
            email: account.email ?? null,
            organization: account.organization ?? null,
            subscriptionType: account.subscriptionType ?? null,
            apiProvider: account.apiProvider ?? null,
          };
        },
        async setPermissionMode(mode) {
          const response = await (await pending).setPermissionMode(mode);
          // claude が返すモードは求めたものと違うことがあり、tako が扱わないモードもありうる
          const parsed = permissionModeSchema.safeParse(
            (response as { mode?: unknown } | undefined)?.mode,
          );
          return parsed.success ? parsed.data : null;
        },
        async stopTask(taskId) {
          await (await pending).stopTask(taskId);
        },
        async addPlugins(directories) {
          const response = await (await pending).reloadPlugins({
            addPlugins: directories.map((directory) => ({
              type: "local" as const,
              path: directory,
            })),
          });
          return response.plugins.map(({ name, path }) => ({ name, path }));
        },
        close() {
          if (started) started.close();
          // 起動に失敗した query は、閉じるものがない。失敗は読み出し側が受け取る
          else
            pending.then(
              (query) => query.close(),
              () => {},
            );
        },
      };
    },
    async listSessions(limit) {
      const sessions = await (await load()).listSessions({ limit });
      return sessions.map((session) => ({
        sessionId: session.sessionId,
        summary: session.customTitle ?? session.summary,
        lastModified: session.lastModified,
        cwd: session.cwd ?? null,
      }));
    },
    async findSession(sessionId, cwd) {
      const session = await (await load()).getSessionInfo(
        sessionId,
        cwd === undefined ? undefined : { dir: cwd },
      );
      return session
        ? {
            sessionId: session.sessionId,
            summary: session.customTitle ?? session.summary,
            lastModified: session.lastModified,
            cwd: session.cwd ?? null,
          }
        : null;
    },
    async getSessionMessages(sessionId, cwd) {
      return (await load()).getSessionMessages(sessionId, { dir: cwd });
    },
    async forkSession(sessionId, cwd, upToMessageId, title) {
      const result = await (await load()).forkSession(sessionId, {
        dir: cwd,
        upToMessageId,
        title,
      });
      return result.sessionId;
    },
    async renameSession(sessionId, cwd, title) {
      await (await load()).renameSession(sessionId, title, { dir: cwd });
    },
    findExecutable: () => findClaudeExecutable(),
  };
}
