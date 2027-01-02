import { randomUUID } from "node:crypto";
import type { Question } from "../../shared/question.js";
import type { ServerEvent } from "../../shared/rpc-contract.js";
import type { ServerLink } from "./link.js";

type Answer = Extract<ServerEvent, { type: "answer" }>;

/** 答えを待っている質問。 */
export class WaitingQuestions {
  readonly #waiting = new Map<
    string,
    { resolve: (answer: Answer) => void; reject: (error: Error) => void }
  >();

  settle(answer: Answer): void {
    this.#waiting.get(answer.questionId)?.resolve(answer);
  }

  /** 接続が切れると、サーバーは質問を取り消し、答えを送れなくなる。 */
  lost(): void {
    for (const { reject } of this.#waiting.values())
      reject(new Error("tako stopped before the user answered."));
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
      this.#waiting.set(questionId, { resolve, reject });
    });
    answered.catch(() => {});
    const cancel = () => {
      link.call("external.cancel", { questionId }).catch(() => {});
      this.#waiting
        .get(questionId)
        ?.reject(new Error("The question was canceled."));
    };
    try {
      await link.call("external.ask", { questionId, questions });
      if (signal.aborted) cancel();
      else signal.addEventListener("abort", cancel, { once: true });
      return await answered;
    } finally {
      signal.removeEventListener("abort", cancel);
      this.#waiting.delete(questionId);
    }
  }
}
