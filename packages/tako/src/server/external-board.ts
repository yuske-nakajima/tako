import { randomUUID } from "node:crypto";
import type { ExternalItem, QuestionState } from "../shared/external.js";
import { RPC_ERROR, type ServerEvent } from "../shared/rpc-contract.js";
import { CommandError } from "./command-error.js";

/** 残す件数。越えた分は、古いものから消す。 */
const ITEMS_LIMIT = 30;
/** 最後の画面が閉じてから、質問を終わらせるまでの時間。読み込み直しとつなぎ直しを待つ。 */
const PAGE_GRACE_MS = 10_000;

type Content = ExternalItem["content"];
type View = Extract<Content, { kind: "view" }>["view"];
type Questions = Extract<Content, { kind: "questions" }>["questions"];

/** 出した側。 */
export interface ExternalSource {
  client: string;
  cwd: string | null;
}

interface Posted {
  item: ExternalItem;
  /** 答えを待っている質問だけが持つ。 */
  waiting: { connectionId: string; questionId: string } | null;
}

/** 外の Claude がチャットの欄に出した図と質問。tako が動いている間だけ残す。 */
export class ExternalBoard {
  readonly #publish: () => string[];
  readonly #answer: (connectionId: string, event: ServerEvent) => void;
  readonly #watched: () => boolean;
  readonly #pageGraceMs: number;
  #leaving: ReturnType<typeof setTimeout> | undefined;
  #posted: Posted[] = [];

  constructor(options: {
    /** 変わったことを開いている画面に知らせ、送った接続の識別子を返す。 */
    publish: () => string[];
    /** 聞いた接続に、質問の終わりを送る。 */
    answer: (connectionId: string, event: ServerEvent) => void;
    /** 画面が 1 つでも開いているか。 */
    watched: () => boolean;
    pageGraceMs?: number;
  }) {
    this.#publish = options.publish;
    this.#answer = options.answer;
    this.#watched = options.watched;
    this.#pageGraceMs = options.pageGraceMs ?? PAGE_GRACE_MS;
  }

  list(): ExternalItem[] {
    return this.#posted.map(({ item }) => item);
  }

  /** @returns 開いている画面の数 */
  show(source: ExternalSource, view: View): number {
    this.#add(source, { kind: "view", view }, null);
    return this.#publish().length;
  }

  ask(
    source: ExternalSource,
    waiting: { connectionId: string; questionId: string },
    questions: Questions,
  ): void {
    const before = this.#posted;
    this.#add(
      source,
      { kind: "questions", questions, state: "waiting", answers: {} },
      waiting,
    );
    if (this.#publish().length > 0) return;
    // 誰も見ていない質問を、答えが来るまで待たせない
    this.#posted = before;
    throw new CommandError(
      RPC_ERROR.conflict,
      "No tako page is open in a browser.",
    );
  }

  #add(
    { client, cwd }: ExternalSource,
    content: Content,
    waiting: Posted["waiting"],
  ): void {
    const item = { id: randomUUID(), client, cwd, at: Date.now(), content };
    let excess = this.#posted.length + 1 - ITEMS_LIMIT;
    // 待っている質問を消すと、答えを受け取れなくなる
    const kept = this.#posted.filter((other) => {
      if (excess <= 0 || other.waiting) return true;
      excess -= 1;
      return false;
    });
    this.#posted = [...kept, { item, waiting }];
  }

  #find(itemId: string): Posted {
    const posted = this.#posted.find(({ item }) => item.id === itemId);
    if (!posted) throw new CommandError(RPC_ERROR.notFound, "Item not found");
    return posted;
  }

  /** @param answers null は、答えないことを選んだ */
  respond(itemId: string, answers: Record<string, string> | null): void {
    const posted = this.#find(itemId);
    const { content } = posted.item;
    if (!posted.waiting || content.kind !== "questions")
      throw new CommandError(
        RPC_ERROR.conflict,
        "The question is already closed",
      );
    if (
      answers &&
      content.questions.some(({ question }) => !answers[question]?.trim())
    )
      throw new CommandError(
        RPC_ERROR.invalidParams,
        "Every question needs an answer",
      );
    this.#settle(posted, answers ? "answered" : "declined", answers ?? {});
    this.#publish();
  }

  dismiss(itemId: string): void {
    const posted = this.#find(itemId);
    this.#settle(posted, "declined");
    this.#posted = this.#posted.filter((other) => other !== posted);
    this.#publish();
  }

  /** 聞いた側が、答えを待つのをやめる。questionId を省くと、その接続のすべての質問。 */
  cancel(connectionId: string, questionId?: string): void {
    this.#cancelWhere(
      (waiting) =>
        waiting.connectionId === connectionId &&
        (questionId === undefined || waiting.questionId === questionId),
    );
  }

  /** 画面が閉じた。1 つも残らず、戻っても来なければ、誰も見ていない質問を終わらせる。 */
  pageClosed(): void {
    if (this.#watched()) return;
    clearTimeout(this.#leaving);
    this.#leaving = setTimeout(() => {
      if (!this.#watched()) this.#cancelWhere(() => true);
    }, this.#pageGraceMs).unref();
  }

  #cancelWhere(
    matches: (waiting: NonNullable<Posted["waiting"]>) => boolean,
  ): void {
    const canceled = this.#posted.filter(
      ({ waiting }) => waiting && matches(waiting),
    );
    for (const posted of canceled) this.#settle(posted, "canceled");
    if (canceled.length > 0) this.#publish();
  }

  #settle(
    posted: Posted,
    state: Exclude<QuestionState, "waiting">,
    answers: Record<string, string> = {},
  ): void {
    const { waiting, item } = posted;
    if (!waiting || item.content.kind !== "questions") return;
    posted.waiting = null;
    posted.item = { ...item, content: { ...item.content, state, answers } };
    this.#answer(waiting.connectionId, {
      type: "answer",
      questionId: waiting.questionId,
      state,
      answers,
    });
  }
}
