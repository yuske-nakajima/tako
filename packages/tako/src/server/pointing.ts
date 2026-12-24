import { randomUUID } from "node:crypto";
import type {
  PointAnswerResult,
  PointingStyleName,
  PointResult,
  ServerEvent,
} from "../shared/rpc-contract.js";
import type { PluginPointingTarget } from "./plugins.js";

/** Claude が共通のツールで頼む指し示し。 */
export interface PointRequest {
  plugin: string;
  target: string;
  /** 省くと pulse。プラグインが対応しない見せ方も pulse にする。 */
  style?: PointingStyleName;
  /** 吹き出しに添える説明。 */
  message?: string;
}

export interface PointOutcome {
  result: PointResult;
  /** unavailable と not-found の理由。 */
  reason: string | null;
}

/** 画面の答え。 */
export interface PointAnswer {
  result: PointAnswerResult;
  reason: string | null;
}

export interface PointingHubOptions {
  /** プラグインの宣言と様子。なければ null。 */
  plugin: (name: string) => PluginPointingTarget | null;
  publish: (event: ServerEvent) => void;
  /** イベントを受け取る画面の数。どの画面も依頼に 1 度だけ答える。 */
  pages: () => number;
  /** 画面が答えるのを待つ時間。答えなければ unavailable にする。 */
  timeoutMs?: number;
}

/** 画面がペインを開き、プラグインの画面が対象を探して答えるまでを待つ。 */
const DEFAULT_TIMEOUT_MS = 15_000;

const NOT_OPEN =
  "No tako page has this session open. The user may not have it open in a browser.";

function unavailable(reason: string): PointOutcome {
  return { result: "unavailable", reason };
}

interface Waiting {
  resolve: (outcome: PointOutcome) => void;
  /** 依頼を送った時点の画面の数。 */
  pages: number;
  answers: number;
  /** ペインを出せなかった画面の、最初の理由。 */
  unavailable: string | null;
}

/**
 * Claude の指し示しを、セッションを開いている画面へ渡し、答えを待つ。
 * 示せたか対象がないかの答えが 1 つでも届けば、それを使う。ペインを出せない画面があっても、
 * ほかの画面が示せることがあるので、すべての画面が答えるまで待つ。
 */
export class PointingHub {
  readonly #options: PointingHubOptions;
  readonly #pending = new Map<string, Waiting>();

  constructor(options: PointingHubOptions) {
    this.#options = options;
  }

  point(sessionId: string, request: PointRequest): Promise<PointOutcome> {
    const plugin = this.#options.plugin(request.plugin);
    if (!plugin)
      return Promise.resolve(
        unavailable(`There is no tako plugin named "${request.plugin}".`),
      );
    if (plugin.problem !== null)
      return Promise.resolve(
        unavailable(`The plugin is not loaded: ${plugin.problem}`),
      );
    if (!plugin.navigate && !plugin.highlight)
      return Promise.resolve(
        unavailable("The plugin does not declare navigate or highlight."),
      );
    if (plugin.views.length === 0)
      return Promise.resolve(unavailable("The plugin has no view to open."));
    if (plugin.origin === null)
      return Promise.resolve(
        unavailable("The plugin's server is not running."),
      );
    const pages = this.#options.pages();
    if (pages === 0) return Promise.resolve(unavailable(NOT_OPEN));
    const requested = request.style ?? "pulse";
    const style = plugin.highlight?.styles.includes(requested)
      ? requested
      : "pulse";
    const requestId = randomUUID();
    return new Promise<PointOutcome>((resolve) => {
      const timer = setTimeout(() => {
        const waiting = this.#pending.get(requestId);
        this.#settle(
          requestId,
          unavailable(
            waiting?.unavailable ??
              "No tako page showed the plugin's view in time. The user may not have this session open in a browser.",
          ),
        );
      }, this.#options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
      this.#pending.set(requestId, {
        resolve: (outcome) => {
          clearTimeout(timer);
          resolve(outcome);
        },
        pages,
        answers: 0,
        unavailable: null,
      });
      this.#options.publish({
        type: "point",
        requestId,
        sessionId,
        plugin: request.plugin,
        target: request.target,
        style,
        message: request.message ?? null,
        navigate: plugin.navigate?.method ?? null,
        highlight: plugin.highlight?.method ?? null,
      });
    });
  }

  /** 画面の答え。待っていない依頼への答えは捨てる。 */
  answer(requestId: string, answer: PointAnswer): void {
    const waiting = this.#pending.get(requestId);
    if (!waiting) return;
    if (answer.result === "shown" || answer.result === "not-found") {
      this.#settle(requestId, { result: answer.result, reason: answer.reason });
      return;
    }
    if (answer.result === "unavailable")
      waiting.unavailable ??= answer.reason ?? "The view is not available.";
    waiting.answers += 1;
    if (waiting.answers >= waiting.pages)
      this.#settle(requestId, unavailable(waiting.unavailable ?? NOT_OPEN));
  }

  #settle(requestId: string, outcome: PointOutcome): void {
    const waiting = this.#pending.get(requestId);
    if (!waiting) return;
    this.#pending.delete(requestId);
    waiting.resolve(outcome);
  }

  /** tako の停止で、待っている依頼を終わらせる。 */
  close(): void {
    for (const requestId of [...this.#pending.keys()])
      this.#settle(requestId, unavailable("tako is shutting down."));
  }
}

/** Claude に返す文。 */
export function describeOutcome(
  request: PointRequest,
  outcome: PointOutcome,
): string {
  if (outcome.result === "shown")
    return `Pointed at "${request.target}" in the ${request.plugin} view.`;
  if (outcome.result === "not-found")
    return `The ${request.plugin} view has no "${request.target}".${outcome.reason ? ` ${outcome.reason}` : ""}`;
  return `Could not point at "${request.target}": ${outcome.reason ?? "the view is not available."}`;
}
