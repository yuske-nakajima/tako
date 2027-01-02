import { randomUUID } from "node:crypto";
import type { Question } from "../../shared/question.js";
import type { ServerEvent } from "../../shared/rpc-contract.js";
import type { ServerLink } from "./link.js";

type Answer = Extract<ServerEvent, { type: "answer" }>;

function stopped(): Error {
  return new Error("tako stopped before the user answered.");
}

/** 答えを待っている質問。 */
export class WaitingQuestions {
  readonly #waiting = new Map<
    string,
    {
      resolve: (answer: Answer) => void;
      reject: (error: Error) => void;
      /** 質問を受け取ったサーバーとの接続。まだ受け取っていなければ null。 */
      connectionId: string | null;
    }
  >();

  settle(answer: Answer): void {
    this.#waiting.get(answer.questionId)?.resolve(answer);
  }

  /** 接続が切れると、サーバーは質問を取り消し、答えを送れなくなる。 */
  lost(lostId: string): void {
    for (const { connectionId, reject } of this.#waiting.values())
      if (connectionId === lostId) reject(stopped());
  }

  /** @param signal 聞いた側が待つのをやめた合図 */
  async ask(
    link: ServerLink,
    questions: Question[],
    signal: AbortSignal,
  ): Promise<Answer> {
    const questionId = randomUUID();
    // 答えは、聞く操作の応答より先に届くことがある
    const answered = new Promise<Answer>((resolve, reject) => {
      this.#waiting.set(questionId, { resolve, reject, connectionId: null });
    });
    answered.catch(() => {});
    const cancel = () => {
      link
        .callIfOpen("external.cancel", { requestId: questionId })
        .catch(() => {});
      this.#waiting
        .get(questionId)
        ?.reject(new Error("The question was canceled."));
    };
    try {
      const { connectionId } = await link.call(
        "external.ask",
        { questionId, questions },
        signal,
      );
      const waiting = this.#waiting.get(questionId);
      if (waiting) waiting.connectionId = connectionId;
      // 受け取った応答を読む間に、切れていることがある
      if (link.current?.connectionId !== connectionId) this.lost(connectionId);
      if (signal.aborted) cancel();
      else signal.addEventListener("abort", cancel, { once: true });
      return await answered;
    } finally {
      signal.removeEventListener("abort", cancel);
      this.#waiting.delete(questionId);
    }
  }
}
