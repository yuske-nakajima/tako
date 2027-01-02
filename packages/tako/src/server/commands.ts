import { timingSafeEqual } from "node:crypto";
import { stat } from "node:fs/promises";
import path from "node:path";
import { APP_VERSION } from "../meta.js";
import {
  type CallToolResult,
  callToolResultSchema,
  PROTOCOL_VERSION,
  RPC_ERROR,
  type RpcMethod,
  type RpcParams,
  type RpcResult,
  rpcMethods,
  type StagedPlugin,
} from "../shared/rpc-contract.js";
import type { AgentSdk } from "./agent.js";
import type { ChatManager } from "./chats.js";
import { CommandError } from "./command-error.js";
import type { ExternalBoard } from "./external-board.js";
import type { ExternalClients } from "./external-clients.js";
import type { PluginEventHub } from "./plugin-events.js";
import { originKey, type PluginManager } from "./plugins.js";
import { describeOutcome, type PointingHub } from "./pointing.js";
import type { ScheduleManager } from "./schedules.js";
import { DEFAULT_SETTING_SOURCES, type SessionManager } from "./sessions.js";
import type { TerminalManager } from "./terminal.js";
import { readRepository, readWorkspace } from "./workspace.js";

export { CommandError } from "./command-error.js";

/** 応答を送り終えてから動かす処理。サーバーの停止で応答が途切れるのを防ぐ。 */
export type CommandEffects = Array<() => Promise<void> | void>;

export interface CommandContext {
  instanceId: string;
  shutdown: () => Promise<void> | void;
  sessions: SessionManager;
  chats: ChatManager;
  schedules: ScheduleManager;
  plugins: PluginManager;
  pointing: PointingHub;
  pluginEvents: PluginEventHub;
  externals: ExternalClients;
  externalBoard: ExternalBoard;
  sdk: AgentSdk;
  terminals: TerminalManager;
  /** 画面の /ws の接続が開いているか。 */
  isConnected: (connectionId: string) => boolean;
  /**
   * 起動ごとに作るトークン。`!` とターミナルは許可の確認を通らないので、
   * Host と Origin の検証に加えて、画面に埋め込んだこのトークンを求める。
   */
  pageToken: string;
  /** MCP Apps の画面の枠のページ。待ち受ける前は null。 */
  sandboxUrl: () => string | null;
}

export interface Commands {
  execute(
    method: string,
    params: unknown,
    effects: CommandEffects,
  ): Promise<unknown>;
}

type Handlers = {
  [M in RpcMethod]: (
    params: RpcParams<M>,
    effects: CommandEffects,
  ) => RpcResult<M> | Promise<RpcResult<M>>;
};

function isRpcMethod(method: string): method is RpcMethod {
  return Object.hasOwn(rpcMethods, method);
}

/** プラグインの会話の名前の長さ。文書の題名は長いことがあるので、断らずに切る。 */
const CONVERSATION_TITLE_LIMIT = 200;

/** セッションを動かすディレクトリーは、絶対パスで、存在するディレクトリーに限る。 */
async function requireDirectory(cwd: string): Promise<string> {
  if (!path.isAbsolute(cwd))
    throw new CommandError(RPC_ERROR.invalidParams, "cwd must be absolute");
  try {
    if ((await stat(cwd)).isDirectory()) return path.resolve(cwd);
  } catch {}
  throw new CommandError(RPC_ERROR.invalidParams, "cwd is not a directory");
}

function requireTitle(title: string): string {
  const characters = [...title.trim()];
  if (characters.length === 0)
    throw new CommandError(RPC_ERROR.invalidParams, "title is empty");
  return characters.slice(0, CONVERSATION_TITLE_LIMIT).join("");
}

function toolResult(value: unknown): CallToolResult {
  const result = callToolResultSchema.safeParse(value);
  if (!result.success)
    throw new CommandError(
      RPC_ERROR.internal,
      "The plugin returned a result that is not a tool result",
    );
  return result.data;
}

/** すべての操作を、入力の検証を含めて受け持つ。通信の方式には依存しない。 */
export function createCommands(context: CommandContext): Commands {
  const { sessions, chats, schedules, terminals, plugins } = context;
  const { externals, externalBoard } = context;
  const expected = Buffer.from(context.pageToken);
  const requireToken = (token: string) => {
    const given = Buffer.from(token);
    if (given.length !== expected.length || !timingSafeEqual(given, expected))
      throw new CommandError(RPC_ERROR.unauthorized, "Invalid page token");
  };
  const withEnabledSchedules = (
    staged: Omit<StagedPlugin, "enabledSchedules">,
  ): StagedPlugin => ({
    ...staged,
    enabledSchedules: schedules.enabledNames(
      staged.disclosure.name,
      originKey(staged.source),
    ),
  });
  const handlers: Handlers = {
    "server.health": () => ({
      name: "tako",
      version: APP_VERSION,
      instanceId: context.instanceId,
      protocolVersion: PROTOCOL_VERSION,
    }),
    "server.shutdown": ({ instanceId }, effects) => {
      if (instanceId !== context.instanceId)
        throw new CommandError(
          RPC_ERROR.instanceMismatch,
          "Server instance mismatch",
        );
      effects.push(context.shutdown);
      return { ok: true };
    },
    "agent.status": async () => ({
      executable: await context.sdk.findExecutable(),
      terminal: await terminals.available(),
    }),
    "agent.models": async () => ({ models: await sessions.models() }),
    "session.list": () => sessions.list(),
    "session.start": async (params) => ({
      sessionId: await sessions.start({
        cwd: await requireDirectory(params.cwd),
        prompt: params.prompt,
        // 選ばなければ渡さず、claude が設定の permissions.defaultMode で始める
        permissionMode: params.permissionMode ?? null,
        model: params.model ?? null,
        settingSources: params.settingSources ?? DEFAULT_SETTING_SOURCES,
      }),
    }),
    "session.resume": async ({ sessionId }) => ({
      sessionId: await sessions.resume(sessionId),
    }),
    "session.get": async ({ sessionId }) => {
      const snapshot = await sessions.get(sessionId);
      return {
        ...snapshot,
        workspace: await readWorkspace(snapshot.summary.cwd),
      };
    },
    "session.earlier": ({ sessionId, before }) =>
      sessions.earlier(sessionId, before),
    "session.send": ({ sessionId, text, images, reference }) => ({
      ok: true,
      referenced: sessions.send(sessionId, text, images, reference),
    }),
    "chat.list": () => ({ chats: chats.list() }),
    "chat.start": async ({ cwd, ...message }) => ({
      sessionId: await chats.start({
        ...message,
        cwd: cwd === null ? null : await requireDirectory(cwd),
      }),
    }),
    "chat.open": async ({ sessionId }) => {
      await chats.open(sessionId);
      return { ok: true };
    },
    "chat.repository": async ({ cwd }) => ({
      repository: path.isAbsolute(cwd) ? await readRepository(cwd) : null,
    }),
    "session.interrupt": async ({ sessionId }) => {
      await sessions.interrupt(sessionId);
      return { ok: true };
    },
    "session.setPermissionMode": async ({ sessionId, mode }) => ({
      mode: await sessions.setPermissionMode(sessionId, mode),
    }),
    "session.setModel": async ({ sessionId, model }) => {
      await sessions.setModel(sessionId, model);
      return { ok: true };
    },
    "session.fork": async ({ sessionId, messageId }) => ({
      sessionId: await sessions.fork(sessionId, messageId),
    }),
    "session.branches": ({ sessionId }) => ({
      points: sessions.branches(sessionId),
    }),
    "session.close": async ({ sessionId }) => {
      await sessions.close(sessionId);
      terminals.closeFor(sessionId);
      return { ok: true };
    },
    "session.rename": async ({ sessionId, title }) => {
      await sessions.rename(sessionId, title);
      return { ok: true };
    },
    "session.place": async ({ sessionId }) => ({
      cwd: await sessions.place(sessionId),
    }),
    "session.star": async ({ sessionId, starred }) => {
      await sessions.star(sessionId, starred);
      return { ok: true };
    },
    "session.status": ({ sessionId }) => sessions.status(sessionId),
    "session.commands": async ({ sessionId }) => ({
      commands: await sessions.commands(sessionId),
    }),
    "shell.run": async ({ sessionId, command, token }) => {
      requireToken(token);
      return { runId: await sessions.runShell(sessionId, command) };
    },
    "shell.stop": ({ sessionId, runId, token }) => {
      requireToken(token);
      sessions.stopShell(sessionId, runId);
      return { ok: true };
    },
    "terminal.open": async ({ sessionId, connectionId, cols, rows, token }) => {
      requireToken(token);
      // 切れた接続に結び付けると、閉じる契機がなくなる
      if (!context.isConnected(connectionId))
        throw new CommandError(RPC_ERROR.notFound, "Connection not found");
      return {
        terminalId: await terminals.open(
          { sessionId, connectionId },
          sessions.cwdOf(sessionId),
          { cols, rows },
          () => context.isConnected(connectionId) && sessions.isOpen(sessionId),
        ),
      };
    },
    "terminal.write": ({ terminalId, data, token }) => {
      requireToken(token);
      terminals.write(terminalId, data);
      return { ok: true };
    },
    "terminal.resize": ({ terminalId, cols, rows, token }) => {
      requireToken(token);
      terminals.resize(terminalId, cols, rows);
      return { ok: true };
    },
    "terminal.close": ({ terminalId, token }) => {
      requireToken(token);
      terminals.close(terminalId);
      return { ok: true };
    },
    "session.stopTask": async ({ sessionId, taskId }) => {
      await sessions.stopTask(sessionId, taskId);
      return { ok: true };
    },
    "schedule.list": () => ({ schedules: schedules.list() }),
    "schedule.create": async (params) => ({
      scheduleId: await schedules.create({
        ...params,
        cwd: await requireDirectory(params.cwd),
      }),
    }),
    "schedule.update": async ({ scheduleId, ...fields }) => {
      await schedules.update(scheduleId, {
        ...fields,
        ...(fields.cwd === undefined
          ? {}
          : { cwd: await requireDirectory(fields.cwd) }),
      });
      return { ok: true };
    },
    "schedule.delete": async ({ scheduleId }) => {
      await schedules.delete(scheduleId);
      return { ok: true };
    },
    "schedule.run": async ({ scheduleId }) => ({
      runId: await schedules.runNow(scheduleId),
    }),
    "plugin.list": () => ({ plugins: plugins.list() }),
    "plugin.inspect": async ({ path }) => {
      const disclosure = await plugins.inspect(path);
      return {
        ...disclosure,
        enabledSchedules: schedules.enabledNames(
          disclosure.name,
          originKey({ kind: "link", path: disclosure.path }),
        ),
      };
    },
    "plugin.link": async ({ path, approved }) => ({
      name: await plugins.link(path, approved),
    }),
    "plugin.fetch": async ({ source }) =>
      withEnabledSchedules(await plugins.fetch(source)),
    "plugin.fetchUpdate": async ({ name }) => {
      const staged = await plugins.fetchUpdate(name);
      return { staged: staged && withEnabledSchedules(staged) };
    },
    "plugin.install": async ({ stageId, confirmed }) => ({
      name: await plugins.install(stageId, confirmed),
    }),
    "plugin.discard": async ({ stageId }) => {
      await plugins.discard(stageId);
      return { ok: true };
    },
    "plugin.sandbox": () => {
      const url = context.sandboxUrl();
      if (!url)
        throw new CommandError(
          RPC_ERROR.conflict,
          "The app sandbox is not listening",
        );
      return { url };
    },
    "plugin.appTool": async ({ plugin, tool }) => ({
      tool: await plugins.appTool(plugin, tool),
    }),
    "plugin.readAppResource": ({ plugin, uri }) =>
      plugins.readAppResource(plugin, uri),
    "plugin.callAppTool": async (params) => {
      const result = await plugins.callAppTool(
        params.plugin,
        params.tool,
        params.arguments,
        params.confirmed,
      );
      return { result: toolResult(result) };
    },
    "session.appMessage": ({ sessionId, plugin, tool, text }) => {
      sessions.sendFromApp(sessionId, { plugin, tool }, text);
      return { ok: true };
    },
    "session.converse": async ({ plugin, key, cwd, title, text }) => {
      const source = plugins.origin(plugin);
      if (source === null)
        throw new CommandError(RPC_ERROR.notFound, "Plugin not found");
      const sessionId = await sessions.sendToConversation({
        plugin,
        source,
        key,
        text,
        installed: () => plugins.origin(plugin) === source,
        place: async () => ({
          cwd: await requireDirectory(cwd),
          title: requireTitle(title),
        }),
      });
      return { sessionId };
    },
    "plugin.pointed": ({ requestId, connectionId, result, reason }) => {
      context.pointing.answer(requestId, connectionId, { result, reason });
      return { ok: true };
    },
    "plugin.events": (params) => context.pluginEvents.read(params),
    "plugin.remove": ({ name }) => plugins.remove(name),
    "plugin.removeData": async ({ name }) => {
      await plugins.removeData(name);
      return { ok: true };
    },
    "external.open": ({ connectionId, ...client }) => {
      externals.open(connectionId, client);
      return { ok: true };
    },
    "external.tools": async ({ connectionId }) => ({
      tools: await externals.tools(connectionId),
    }),
    "external.callTool": async (params) => ({
      result: toolResult(
        await externals.callTool(
          params.connectionId,
          params.plugin,
          params.tool,
          params.arguments,
        ),
      ),
    }),
    "external.show": ({ connectionId, view }) => ({
      pages: externalBoard.show(externals.get(connectionId), view),
    }),
    "external.ask": ({ questions, ...waiting }) => {
      const source = externals.get(waiting.connectionId);
      externalBoard.ask(source, waiting, questions);
      return { ok: true };
    },
    "external.cancel": ({ connectionId, questionId }) => {
      externalBoard.cancel(connectionId, questionId);
      return { ok: true };
    },
    "external.point": async ({ connectionId, ...request }) => {
      const { sessionId } = externals.get(connectionId);
      const outcome = await context.pointing.point(sessionId, request);
      return {
        result: outcome.result,
        text: describeOutcome(request, outcome),
      };
    },
    "external.list": () => ({ items: externalBoard.list() }),
    "external.respond": ({ itemId, answers }) => {
      externalBoard.respond(itemId, answers);
      return { ok: true };
    },
    "external.dismiss": ({ itemId }) => {
      externalBoard.dismiss(itemId);
      return { ok: true };
    },
    "permission.respond": ({ sessionId, requestId, decision }) => {
      sessions.respond(sessionId, requestId, decision);
      return { ok: true };
    },
  };

  return {
    async execute(method, params, effects) {
      if (!isRpcMethod(method))
        throw new CommandError(RPC_ERROR.methodNotFound, "Method not found");
      const parsed = rpcMethods[method].params.safeParse(params);
      if (!parsed.success)
        throw new CommandError(RPC_ERROR.invalidParams, "Invalid params");
      // method と引数の対応は rpcMethods の検証で保証されるが、型の上では合併型になる
      const handler = handlers[method] as (
        params: unknown,
        effects: CommandEffects,
      ) => unknown;
      return handler(parsed.data, effects);
    },
  };
}
