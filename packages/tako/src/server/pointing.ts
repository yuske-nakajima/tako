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
  /** 省くと pulse。宣言にない見せ方は pulse、pulse も宣言になければ宣言の最初の見せ方にする。 */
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
  /** 開いている画面のすべてに送り、送った接続の識別子を返す。どの画面も依頼に 1 度だけ答える。 */
  publish: (event: ServerEvent) => string[];
  /** 画面が答えるのを待つ時間。答えなければ unavailable にする。 */
  timeoutMs?: number;
}

/** 画面がペインを開き、プラグインの画面が対象を探して答えるまでを待つ。 */
const DEFAULT_TIMEOUT_MS = 15_000;

/** 依頼を受ける画面がないときの理由。 */
function notOpen(sessionId: string | null): string {
  return sessionId === null
    ? "No tako page is open in a browser."
    : "No tako page has this session open. The user may not have it open in a browser.";
}

/** プラグインが宣言した見せ方だけを送る。 */
function pickStyle(
  styles: readonly PointingStyleName[],
  requested: PointingStyleName,
): PointingStyleName {
  if (styles.includes(requested)) return requested;
  if (styles.includes("pulse")) return "pulse";
  return styles[0] ?? "pulse";
}

function unavailable(reason: string): PointOutcome {
  return { result: "unavailable", reason };
}

interface Waiting {
  sessionId: string | null;
  resolve: (outcome: PointOutcome) => void;
  /** 依頼を送り、まだ答えていない接続。 */
  waiting: Set<string>;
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

  /** @param sessionId null は、開いているすべての画面に頼む */
  point(
    sessionId: string | null,
    request: PointRequest,
  ): Promise<PointOutcome> {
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
    const style = pickStyle(
      plugin.highlight?.styles ?? plugin.navigate?.styles ?? [],
      request.style ?? "pulse",
    );
    const requestId = randomUUID();
    const event: ServerEvent = {
      type: "point",
      requestId,
      sessionId,
      plugin: request.plugin,
      target: request.target,
      style,
      message: request.message ?? null,
      navigate: plugin.navigate?.method ?? null,
      highlight: plugin.highlight?.method ?? null,
    };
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
      const waiting: Waiting = {
        sessionId,
        resolve: (outcome) => {
          clearTimeout(timer);
          resolve(outcome);
        },
        waiting: new Set(),
        unavailable: null,
      };
      this.#pending.set(requestId, waiting);
      // 送っている間に画面が答えても数え違えないよう、送った先を先に受けてから待つ
      for (const id of this.#options.publish(event)) waiting.waiting.add(id);
      if (waiting.waiting.size === 0)
        this.#settle(requestId, unavailable(notOpen(sessionId)));
    });
  }

  /** connectionId の画面の答え。待っていない依頼と、送っていない画面からの答えは捨てる。 */
  answer(requestId: string, connectionId: string, answer: PointAnswer): void {
    const waiting = this.#pending.get(requestId);
    if (!waiting?.waiting.has(connectionId)) return;
    if (answer.result === "shown" || answer.result === "not-found") {
      this.#settle(requestId, { result: answer.result, reason: answer.reason });
      return;
    }
    if (answer.result === "unavailable")
      waiting.unavailable ??= answer.reason ?? "The view is not available.";
    this.#drop(requestId, waiting, connectionId);
  }

  /** 切れた画面の答えは待たない。 */
  disconnect(connectionId: string): void {
    for (const [requestId, waiting] of [...this.#pending])
      if (waiting.waiting.has(connectionId))
        this.#drop(requestId, waiting, connectionId);
  }

  #drop(requestId: string, waiting: Waiting, connectionId: string): void {
    waiting.waiting.delete(connectionId);
    if (waiting.waiting.size === 0)
      this.#settle(
        requestId,
        unavailable(waiting.unavailable ?? notOpen(waiting.sessionId)),
      );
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
