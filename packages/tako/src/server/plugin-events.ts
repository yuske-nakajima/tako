import { timingSafeEqual } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import {
  EVENT_METHOD,
  EVENTS_PATH,
  PLUGIN_HOST,
} from "@yuske-nakajima/tako-plugin-kit/runtime";
import {
  type PluginEvent,
  type PluginEventBody,
  RPC_ERROR,
  type RpcParams,
  type RpcResult,
} from "../shared/rpc-contract.js";
import { CommandError } from "./command-error.js";
import { loopbackFetch } from "./loopback-fetch.js";
import type { PluginEventReceiver } from "./plugins.js";

/** プラグインとセッションの組ごとに残すイベントの数。 */
export const EVENT_LIMIT = 1000;
/** 答えずに接続を切られたイベントを、送ってみる回数。 */
const DROPPED_ATTEMPTS = 3;
/** 終了のときに、残りを確かめる間隔と、送り直すまでの間隔。 */
const CLOSE_POLL_MS = 20;
/** イベントを残しておく、終わったセッションの数。 */
export const ENDED_SESSION_LIMIT = 50;

export interface PluginEventTimings {
  /** 答えないプラグインを待つ時間。過ぎたら次のイベントに進む。 */
  timeoutMs: number;
  /** つながらないときに、送り直すまでの間隔。 */
  retryMs: number;
  /** 終了のときに、残りを送り終えるのを待つ時間。 */
  closeMs: number;
}

const DEFAULT_TIMINGS: PluginEventTimings = {
  timeoutMs: 10_000,
  retryMs: 1_000,
  closeMs: 1_000,
};

export interface PluginEventHubOptions {
  takoInstanceId: string;
  /** プラグインがイベントを読み直す tako の URL。 */
  takoUrl: () => string;
  receivers: () => PluginEventReceiver[];
  timings?: PluginEventTimings;
}

/** 1 つのプラグインに渡す、1 つのセッションのイベント。 */
interface Stream {
  /** 付けた最後の番号。イベントを消しても戻さない。 */
  seq: number;
  /** 送った最後の番号。 */
  sent: number;
  /** 残しているイベント。番号は続いている。 */
  events: PluginEvent[];
}

interface Channel {
  key: object;
  streams: Map<string, Stream>;
  /** 進んでいる送信。 */
  draining: Promise<void> | null;
  retry: NodeJS.Timeout | null;
  /** 答えずに接続を切られたイベントと、続けて切られた回数。 */
  dropped: { event: PluginEvent; count: number } | null;
}

function discard(stream: Stream): void {
  stream.events = [];
  stream.sent = stream.seq;
}

/**
 * セッションのイベントを、受け取るプラグインのサーバーへ送り、読み直しに答える。
 * プラグインごとに 1 つずつ送り、会話の処理は送信を待たない。
 */
export class PluginEventHub {
  readonly #options: PluginEventHubOptions;
  readonly #timings: PluginEventTimings;
  /** 鍵はプラグインの名前。外したプラグインも、番号を戻さないために残す。 */
  readonly #channels = new Map<string, Channel>();
  /** 終わったセッション。古い順。 */
  readonly #ended = new Set<string>();
  readonly #closing = new AbortController();
  /** 終了の前に、残りを急いで送っている。 */
  #flushing = false;

  constructor(options: PluginEventHubOptions) {
    this.#options = options;
    this.#timings = options.timings ?? DEFAULT_TIMINGS;
  }

  publish(sessionId: string, body: PluginEventBody): void {
    const at = Date.now();
    for (const receiver of this.#sync()) {
      if (!receiver.kinds.includes(body.kind)) continue;
      const channel = this.#channels.get(receiver.name) as Channel;
      let stream = channel.streams.get(sessionId);
      if (!stream) {
        stream = { seq: 0, sent: 0, events: [] };
        channel.streams.set(sessionId, stream);
      }
      stream.seq += 1;
      stream.events.push({
        ...body,
        takoInstanceId: this.#options.takoInstanceId,
        takoUrl: this.#options.takoUrl(),
        sessionId,
        seq: stream.seq,
        at,
      });
      if (stream.events.length > EVENT_LIMIT) stream.events.shift();
      if (!channel.retry) this.#drain(receiver.name, channel);
    }
    if (body.kind === "session") this.#track(sessionId, body.event === "ended");
  }

  /** 終わったセッションのイベントで、メモリーを使い続けないようにする。 */
  #track(sessionId: string, ended: boolean): void {
    this.#ended.delete(sessionId);
    if (!ended) return;
    this.#ended.add(sessionId);
    const [oldest] = this.#ended;
    if (this.#ended.size <= ENDED_SESSION_LIMIT || oldest === undefined) return;
    this.#ended.delete(oldest);
    for (const channel of this.#channels.values()) {
      const stream = channel.streams.get(oldest);
      if (stream) discard(stream);
    }
  }

  /** いま受け取るプラグインにそろえ、外したものと追加し直したものの、前のイベントを消す。 */
  #sync(): PluginEventReceiver[] {
    const receivers = this.#options.receivers();
    const keys = new Map(receivers.map(({ name, key }) => [name, key]));
    for (const [name, channel] of this.#channels) {
      const key = keys.get(name);
      if (key === channel.key) continue;
      for (const stream of channel.streams.values()) discard(stream);
      if (key) channel.key = key;
    }
    for (const { name, key } of receivers)
      if (!this.#channels.has(name))
        this.#channels.set(name, {
          key,
          streams: new Map(),
          draining: null,
          retry: null,
          dropped: null,
        });
    return receivers;
  }

  /** プラグインの様子が変わったときに呼ぶ。起動し直したサーバーへ、残りをすぐに送る。 */
  wake(): void {
    for (const { name } of this.#sync()) {
      const channel = this.#channels.get(name) as Channel;
      if (channel.retry) clearTimeout(channel.retry);
      channel.retry = null;
      this.#drain(name, channel);
    }
  }

  #drain(name: string, channel: Channel): void {
    if (channel.draining || this.#closing.signal.aborted) return;
    if (!this.#next(channel)) return;
    channel.draining = this.#send(name, channel).finally(() => {
      channel.draining = null;
      // 送り終えたと見てからここまでの間に届いたイベントを送る
      if (!channel.retry && this.#serverOf(name, channel))
        this.#drain(name, channel);
    });
  }

  #serverOf(name: string, channel: Channel): PluginEventReceiver["server"] {
    const receiver = this.#options
      .receivers()
      .find((item) => item.name === name && item.key === channel.key);
    return receiver?.server ?? null;
  }

  /** まだ送っていないもののうち、いちばん早く起きたもの。 */
  #next(channel: Channel): { stream: Stream; event: PluginEvent } | null {
    let next: { stream: Stream; event: PluginEvent } | null = null;
    for (const stream of channel.streams.values()) {
      const first = stream.events[0];
      if (!first || stream.sent >= stream.seq) continue;
      const event = stream.events[Math.max(0, stream.sent + 1 - first.seq)];
      if (event && (!next || event.at < next.event.at))
        next = { stream, event };
    }
    return next;
  }

  async #send(name: string, channel: Channel): Promise<void> {
    while (!this.#closing.signal.aborted) {
      const server = this.#serverOf(name, channel);
      const next = this.#next(channel);
      if (!server || !next) return;
      const outcome = await this.#post(server, next.event);
      if (this.#closing.signal.aborted) return;
      if (outcome !== "done" && !this.#givenUp(channel, next.event, outcome)) {
        channel.retry = setTimeout(
          () => {
            channel.retry = null;
            this.#drain(name, channel);
          },
          this.#flushing ? CLOSE_POLL_MS : this.#timings.retryMs,
        );
        channel.retry.unref();
        return;
      }
      channel.dropped = null;
      next.stream.sent = Math.max(next.stream.sent, next.event.seq);
    }
  }

  /** 受け取るたびに落ちるか接続を切るイベントで、後ろのイベントを止め続けない。 */
  #givenUp(
    channel: Channel,
    event: PluginEvent,
    outcome: "dropped" | "unreachable",
  ): boolean {
    if (outcome === "unreachable") return false;
    const count =
      channel.dropped?.event === event ? channel.dropped.count + 1 : 1;
    channel.dropped = { event, count };
    return count >= DROPPED_ATTEMPTS;
  }

  /**
   * notification なので、答えの状態の番号は見ない。
   * 時間内に答えないイベントは飛ばす。プラグインは番号の飛びに気づいて読み直せる。
   * @returns done は次へ進んでよい。dropped はつながったが、答えずに切られた。unreachable はつながらない
   */
  async #post(
    server: { port: number; token: string },
    params: PluginEvent,
  ): Promise<"done" | "dropped" | "unreachable"> {
    const timeout = AbortSignal.timeout(this.#timings.timeoutMs);
    try {
      await loopbackFetch(
        `http://${PLUGIN_HOST}:${server.port}${EVENTS_PATH}`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${server.token}`,
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            method: EVENT_METHOD,
            params,
          }),
          signal: AbortSignal.any([timeout, this.#closing.signal]),
        },
      );
      return "done";
    } catch (error) {
      if (timeout.aborted) return "done";
      return (error as NodeJS.ErrnoException).syscall === "connect"
        ? "unreachable"
        : "dropped";
    }
  }

  /** @throws トークンが、動いているどのプラグインのものでもないとき */
  read({
    token,
    takoInstanceId,
    sessionId,
    after,
  }: RpcParams<"plugin.events">): RpcResult<"plugin.events"> {
    const given = Buffer.from(token);
    const receiver = this.#sync().find(({ reader }) => {
      const expected = Buffer.from(reader?.token ?? "");
      return (
        expected.length > 0 &&
        given.length === expected.length &&
        timingSafeEqual(given, expected)
      );
    });
    if (!receiver)
      throw new CommandError(RPC_ERROR.unauthorized, "Invalid plugin token");
    // tako の外で動くプラグインは、前の起動の番号で読み直しを求めることがある
    // 入れ替えの途中のサーバーには、前の宣言で渡したイベントを見せない
    if (
      takoInstanceId !== this.#options.takoInstanceId ||
      receiver.reader?.key !== receiver.key
    )
      return { events: [], missed: true };
    const stream = this.#channels.get(receiver.name)?.streams.get(sessionId);
    if (!stream) return { events: [], missed: false };
    const first = stream.events[0]?.seq ?? stream.seq + 1;
    return {
      events: stream.events.filter((event) => event.seq > after),
      missed: after + 1 < first,
    };
  }

  /** 残りを送り終えるか、時間が過ぎるまで待って、送るのをやめる。 */
  async close(): Promise<void> {
    this.#flushing = true;
    // 送り直しを待っているプラグインにも、すぐに送る
    this.wake();
    const deadline = Date.now() + this.#timings.closeMs;
    const remaining = () =>
      [...this.#channels].some(
        ([name, channel]) =>
          this.#serverOf(name, channel) && this.#next(channel),
      );
    while (remaining() && Date.now() < deadline) await delay(CLOSE_POLL_MS);
    this.#closing.abort();
    for (const { retry } of this.#channels.values())
      if (retry) clearTimeout(retry);
  }
}
