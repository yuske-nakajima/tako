import type {
  AgentAccount,
  AgentHistoryMessage,
  AgentMessage,
  AgentQuery,
  AgentQueryOptions,
  AgentSdk,
  AgentSessionInfo,
  AgentUserContent,
  AgentUserMessage,
  PermissionDecision,
} from "../src/server/agent.js";
import { Inbox } from "../src/server/inbox.js";
import type {
  Model,
  PermissionMode,
  SlashCommand,
} from "../src/shared/rpc-contract.js";

type Step = { message: AgentMessage } | { error: Error } | { end: true };

/** 認証も claude も使わずに、SDK の query の代わりをする。メッセージはテストが流す。 */
export class FakeQuery implements AgentQuery {
  readonly options: AgentQueryOptions;
  /** 受け取った文。画像を添えた発言は、文の部分だけ。 */
  readonly received: string[] = [];
  /** 受け取った content を、そのままの形で。 */
  readonly receivedContent: AgentUserContent[] = [];
  /** 受け取った文の識別子。 */
  readonly receivedIds: string[] = [];
  readonly stoppedTasks: string[] = [];
  /** addPlugins で足したディレクトリー。 */
  readonly addedPlugins: string[] = [];
  interrupts = 0;
  closed = false;
  readonly #steps = new Inbox<Step>();
  #onReceive: (() => void) | null = null;

  constructor(
    prompt: AsyncIterable<AgentUserMessage>,
    options: AgentQueryOptions,
  ) {
    this.options = options;
    void (async () => {
      for await (const message of prompt) {
        const { content } = message.message;
        this.receivedContent.push(content);
        this.receivedIds.push(message.uuid);
        this.received.push(
          typeof content === "string"
            ? content
            : content
                .map((block) => (block.type === "text" ? block.text : ""))
                .join(""),
        );
        this.#onReceive?.();
      }
    })();
  }

  #read = 0;

  /** まだ読んでいない、次に送られた文を返す。届いていなければ届くまで待つ。 */
  async nextInput(): Promise<string> {
    while (this.received.length <= this.#read)
      await new Promise<void>((resolve) => {
        this.#onReceive = resolve;
      });
    this.#read += 1;
    return this.received[this.#read - 1] as string;
  }

  emit(message: AgentMessage): void {
    this.#steps.push({ message });
  }

  fail(error: Error): void {
    this.#steps.push({ error });
  }

  end(): void {
    this.#steps.push({ end: true });
  }

  /** canUseTool を、SDK が呼ぶのと同じように呼ぶ。 */
  ask(
    toolName: string,
    input: Record<string, unknown>,
    toolUseId: string,
    signal?: AbortSignal,
  ): Promise<PermissionDecision> {
    // 実際の SDK と同じく、close で待っている確認をすべて取り消す
    const controller = new AbortController();
    this.#asking.push(controller);
    if (signal?.aborted) controller.abort();
    else
      signal?.addEventListener("abort", () => controller.abort(), {
        once: true,
      });
    return this.options.canUseTool({
      toolName,
      input,
      toolUseId,
      title: `Claude wants to use ${toolName}`,
      description: null,
      signal: controller.signal,
    });
  }

  async *[Symbol.asyncIterator](): AsyncIterator<AgentMessage> {
    for await (const step of this.#steps) {
      if ("end" in step) return;
      if ("error" in step) throw step.error;
      yield step.message;
    }
  }

  async interrupt(): Promise<void> {
    this.interrupts += 1;
  }

  commands: SlashCommand[] = [
    {
      name: "compact",
      description: "Compact the conversation",
      argumentHint: "",
    },
  ];

  async supportedCommands(): Promise<SlashCommand[]> {
    return this.commands;
  }

  async accountInfo(): Promise<AgentAccount> {
    return {
      email: "someone@example.com",
      organization: null,
      subscriptionType: "max",
      apiProvider: "firstParty",
    };
  }

  async setPermissionMode(mode: PermissionMode): Promise<PermissionMode> {
    return mode;
  }

  /** setModel で選んだモデル。 */
  readonly models: (string | null)[] = [];

  async setModel(model: string | null): Promise<void> {
    this.models.push(model);
  }

  async stopTask(taskId: string): Promise<void> {
    this.stoppedTasks.push(taskId);
  }

  /** addPlugins が返す、読み込まれているプラグイン。テストが書き換える。 */
  loadedPlugins: { name: string; path: string }[] | null = null;
  /** addPlugins を断らせる。 */
  addPluginsError: Error | null = null;

  async addPlugins(
    directories: string[],
  ): Promise<{ name: string; path: string }[]> {
    this.addedPlugins.push(...directories);
    if (this.addPluginsError) throw this.addPluginsError;
    return (
      this.loadedPlugins ??
      [...this.options.plugins, ...this.addedPlugins].map((path) => ({
        name: path,
        path,
      }))
    );
  }

  #asking: AbortController[] = [];

  close(): void {
    this.closed = true;
    for (const controller of this.#asking) controller.abort();
    this.#steps.push({ end: true });
  }
}

export interface FakeSdk extends AgentSdk {
  queries: FakeQuery[];
  sessions: AgentSessionInfo[];
  histories: Map<string, AgentHistoryMessage[]>;
  /** `セッション/要約の識別子` ごとの、要約より前の会話。 */
  earlier: Map<string, AgentHistoryMessage[]>;
  /** renameSession で付けた名前。 */
  renamed: Map<string, string>;
  /** claude が記録を作ったセッション。ほかの renameSession は失敗する。 */
  recorded: Set<string>;
  executable: string | null;
  /** listModels が返す一覧。Error なら失敗する。 */
  models: Model[] | Error;
  /** listModels を呼んだ回数。 */
  modelsAsked: number;
  /** listModels が、取り消すまで返らない。 */
  modelsHang: boolean;
  /** 次に query が作られるまで待つ。 */
  nextQuery(): Promise<FakeQuery>;
}

export function createFakeSdk(): FakeSdk {
  let forks = 0;
  let waiting: ((query: FakeQuery) => void) | null = null;
  const sdk: FakeSdk = {
    queries: [],
    sessions: [],
    histories: new Map(),
    earlier: new Map(),
    renamed: new Map(),
    recorded: new Set(),
    executable: "/usr/local/bin/claude",
    models: [
      { value: "sonnet", displayName: "Sonnet", description: "Efficient" },
    ],
    modelsAsked: 0,
    modelsHang: false,
    async listModels(_executable, signal) {
      sdk.modelsAsked += 1;
      if (sdk.modelsHang)
        return new Promise((_, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason));
        });
      if (sdk.models instanceof Error) throw sdk.models;
      return sdk.models;
    },
    query(prompt, options) {
      const query = new FakeQuery(prompt, options);
      sdk.queries.push(query);
      waiting?.(query);
      waiting = null;
      return query;
    },
    nextQuery() {
      return new Promise((resolve) => {
        waiting = resolve;
      });
    },
    async listSessions(limit) {
      return sdk.sessions.slice(0, limit);
    },
    async hasRecord(sessionId) {
      return sdk.histories.has(sessionId);
    },
    async findSession(sessionId) {
      return sdk.sessions.find((item) => item.sessionId === sessionId) ?? null;
    },
    async getSessionMessages(sessionId) {
      return sdk.histories.get(sessionId) ?? [];
    },
    async getEarlierMessages(sessionId, _cwd, before) {
      return sdk.earlier.get(`${sessionId}/${before}`) ?? null;
    },
    async forkSession(sessionId, _cwd, upToMessageId, title) {
      forks += 1;
      const id = `fork-${forks}`;
      const source = sdk.histories.get(sessionId) ?? [];
      const end = source.findIndex((message) => message.uuid === upToMessageId);
      sdk.histories.set(
        id,
        source
          .slice(0, end + 1)
          .map((message) => ({ ...message, uuid: `${id}:${message.uuid}` })),
      );
      sdk.recorded.add(id);
      sdk.renamed.set(id, title);
      return id;
    },
    async renameSession(sessionId, _cwd, title) {
      if (!sdk.recorded.has(sessionId))
        throw new Error(`Session ${sessionId} not found`);
      sdk.renamed.set(sessionId, title);
    },
    async findExecutable() {
      return sdk.executable;
    },
  };
  return sdk;
}

/** 応答の文を 1 つ持つ、SDK の assistant メッセージ。 */
export function assistantText(
  uuid: string,
  messageId: string,
  text: string,
): AgentMessage {
  return {
    type: "assistant",
    uuid,
    parent_tool_use_id: null,
    message: { id: messageId, content: [{ type: "text", text }] },
  };
}

export function toolUse(
  uuid: string,
  messageId: string,
  toolUseId: string,
  name: string,
  input: unknown,
): AgentMessage {
  return {
    type: "assistant",
    uuid,
    parent_tool_use_id: null,
    message: {
      id: messageId,
      content: [{ type: "tool_use", id: toolUseId, name, input }],
    },
  };
}

export function toolResult(
  toolUseId: string,
  content: string,
  isError = false,
): AgentMessage {
  return {
    type: "user",
    parent_tool_use_id: null,
    message: {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: toolUseId,
          content,
          is_error: isError,
        },
      ],
    },
  };
}

export const success: AgentMessage = {
  type: "result",
  subtype: "success",
  is_error: false,
  result: "done",
};
