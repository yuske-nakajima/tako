import { useCallback, useEffect, useRef, useState } from "react";
import { rpcCall } from "../shared/rpc-client.js";
import type {
  PluginSummary,
  PointAnswerResult,
  ServerEvent,
} from "../shared/rpc-contract.js";
import { type PluginViewRef, type ShownViews, viewKey } from "./plugins.js";
import { currentConnectionId, onServerEvent } from "./server-events.js";

export type PointEvent = Extract<ServerEvent, { type: "point" }>;

/** 前に出した画面へ渡す、指し示しの依頼。 */
export interface PendingPoint extends PointEvent {
  /** 依頼を渡す画面の鍵。 */
  view: string;
}

export interface PointAnswer {
  result: PointAnswerResult;
  reason: string | null;
}

function answer(requestId: string, outcome: PointAnswer): void {
  // 接続が切れていれば、サーバーはこの画面の答えを待たない
  const connectionId = currentConnectionId();
  if (!connectionId) return;
  rpcCall("plugin.pointed", { requestId, connectionId, ...outcome }).catch(
    () => {},
  );
}

/** プラグインの画面のうち前に出しているもの、なければタブ列で最初のもの、タブがなければ宣言の最初の画面。 */
export function pointView(
  plugin: PluginSummary,
  shown: ShownViews,
): PluginViewRef | null {
  const declared = new Set(plugin.views.map((view) => view.path));
  const open = shown.open.filter(
    (view) => view.plugin === plugin.name && declared.has(view.path),
  );
  const active = open.find((view) => viewKey(view) === shown.active);
  const first = plugin.views[0];
  return (
    active ??
    open[0] ??
    (first ? { plugin: plugin.name, path: first.path } : null)
  );
}

/**
 * 開いているセッションへの指し示しを受け、プラグインの画面を前に出して、その画面へ依頼を渡す。
 * 前に出せないときは、画面へ渡さずに unavailable で答える。どの依頼にも 1 度だけ答える。
 */
export function usePointing(options: {
  sessionId: string | null;
  /** チャットの欄の会話。 */
  chatSessionId?: string | null;
  plugins: PluginSummary[] | null;
  views: ShownViews;
  /** 画面を前に出す。 */
  show: (view: PluginViewRef) => void;
}): {
  pending: PendingPoint | null;
  finish: (requestId: string, outcome: PointAnswer) => void;
} {
  const [pending, setPending] = useState<PendingPoint | null>(null);
  const current = useRef<PendingPoint | null>(null);
  // 届いた時点の一覧と配置で判断する。依存に入れると、受け取りを付け直す間に届いたものを落とす
  const latest = useRef(options);
  latest.current = options;
  useEffect(
    () =>
      onServerEvent((event) => {
        if (event.type !== "point") return;
        const { sessionId, chatSessionId, plugins, views, show } =
          latest.current;
        // サーバーはすべての画面の答えを待つので、セッションを開いていない画面も答える
        if (
          event.sessionId !== null &&
          event.sessionId !== sessionId &&
          event.sessionId !== chatSessionId
        ) {
          answer(event.requestId, { result: "not-open", reason: null });
          return;
        }
        const plugin = plugins?.find((item) => item.name === event.plugin);
        if (!plugin) {
          answer(event.requestId, {
            result: "unavailable",
            reason: "The tako page does not know this plugin yet.",
          });
          return;
        }
        if (plugin.origin === null) {
          answer(event.requestId, {
            result: "unavailable",
            reason: "The plugin's server is not running.",
          });
          return;
        }
        const view = pointView(plugin, views);
        if (!view) {
          answer(event.requestId, {
            result: "unavailable",
            reason: "The plugin has no view to open.",
          });
          return;
        }
        show(view);
        // 前の依頼は、新しい依頼に場所を譲ったことを答えて終える
        if (current.current)
          answer(current.current.requestId, {
            result: "unavailable",
            reason: "A newer pointing request replaced this one.",
          });
        current.current = { ...event, view: viewKey(view) };
        setPending(current.current);
      }),
    [],
  );
  const finish = useCallback((requestId: string, outcome: PointAnswer) => {
    if (current.current?.requestId !== requestId) return;
    answer(requestId, outcome);
    current.current = null;
    setPending(null);
  }, []);
  // 答える前に、別のセッションか別のタブを開くか、サーバーが止まると、
  // 利用者に見えるところで示せなくなる
  const shown = pending
    ? (pending.sessionId === null ||
        options.sessionId === pending.sessionId ||
        options.chatSessionId === pending.sessionId) &&
      options.views.active === pending.view &&
      options.plugins?.find((plugin) => plugin.name === pending.plugin)
        ?.origin != null
    : true;
  useEffect(() => {
    if (pending && !shown)
      finish(pending.requestId, {
        result: "unavailable",
        reason:
          "The user moved away from the plugin's view before it answered.",
      });
  }, [pending, shown, finish]);
  return { pending, finish };
}
