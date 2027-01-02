import { mkdir, realpath, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  type Chat,
  type Image,
  type PermissionMode,
  type Reference,
  RPC_ERROR,
} from "../shared/rpc-contract.js";
import { CommandError } from "./command-error.js";
import { DEFAULT_SETTING_SOURCES, type SessionManager } from "./sessions.js";
import { readRepository } from "./workspace.js";

export interface ChatManagerOptions {
  sessions: SessionManager;
  /** リポジトリを決めない会話を動かすディレクトリー。なければ作る。 */
  directory: string;
  logError: (error: unknown) => void;
  /** テストで差し替える。 */
  homeDirectory?: string;
}

async function isDirectory(target: string): Promise<boolean> {
  try {
    return (await stat(target)).isDirectory();
  } catch {
    return false;
  }
}

/** 全プラグインに共通のチャットの会話。動かすのはセッションの管理で、ここはまとめ方と開き方を決める。 */
export class ChatManager {
  readonly #options: ChatManagerOptions;

  constructor(options: ChatManagerOptions) {
    this.#options = options;
  }

  list(): Chat[] {
    const { sessions } = this.#options;
    return sessions
      .chats()
      .map(({ sessionId, ...chat }) => {
        const open = sessions.summaryOf(sessionId);
        return {
          id: sessionId,
          ...chat,
          status: open?.status ?? ("stopped" as const),
          waiting: open?.waiting ?? false,
        };
      })
      .sort((a, b) => b.usedAt - a.usedAt);
  }

  async start(params: {
    /** 確かめたディレクトリー。null はリポジトリを決めない。 */
    cwd: string | null;
    text: string;
    images?: Image[];
    reference?: Reference;
    permissionMode?: PermissionMode;
    model?: string;
  }): Promise<string> {
    const { sessions, directory } = this.#options;
    if (params.cwd === null) await mkdir(directory, { recursive: true });
    else await this.#refuseHome(params.cwd);
    const repository =
      params.cwd === null ? null : await readRepository(params.cwd);
    const sessionId = await sessions.start({
      cwd: params.cwd ?? directory,
      prompt: params.text.trim(),
      images: params.images,
      reference: params.reference,
      permissionMode: params.permissionMode ?? null,
      model: params.model ?? null,
      settingSources: DEFAULT_SETTING_SOURCES,
    });
    await sessions.addChat(sessionId, repository);
    return sessionId;
  }

  /** ホームディレクトリーで動かすと、利用者のすべてのファイルが作業の範囲に入る。 */
  async #refuseHome(cwd: string): Promise<void> {
    const home = this.#options.homeDirectory ?? os.homedir();
    const [target, refused] = await Promise.all(
      [cwd, home].map((item) => realpath(item).catch(() => path.resolve(item))),
    );
    if (target === refused)
      throw new CommandError(
        RPC_ERROR.invalidParams,
        "A chat cannot run in the home directory",
      );
  }

  async open(sessionId: string): Promise<void> {
    const { sessions, logError } = this.#options;
    await sessions.reveal(sessionId);
    if (sessions.summaryOf(sessionId)?.status !== "stopped") return;
    if (
      !sessions.canContinue(sessionId) ||
      !(await isDirectory(sessions.cwdOf(sessionId)))
    )
      return;
    try {
      await sessions.resume(sessionId);
    } catch (error) {
      // 続けられなくても履歴は読める。画面には、止まった会話として出る
      logError(error);
    }
  }
}
