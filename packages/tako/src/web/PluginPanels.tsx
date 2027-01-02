import type { TakoViewing } from "@yuske-nakajima/tako-plugin-kit";
import type { PluginSummary } from "../shared/rpc-contract.js";
import { useT } from "./i18n.js";
import { PluginFrame } from "./PluginFrame.js";
import type { PluginViewRef } from "./plugins.js";
import { panelId, tabId } from "./TabBar.js";
import type { PendingPoint, PointAnswer } from "./usePointing.js";

/** プラグインの画面。前に出したものだけを見せ、裏のものも読み込んだまま残す。 */
export function PluginPanels({
  plugins,
  panels,
  active,
  sessionId,
  sessionCwd,
  point = null,
  onPointed,
  onLocate,
  onOpenSession,
  onViewing,
  onMessage,
  onMessageSent,
}: {
  /** まだ読めていなければ null。 */
  plugins: PluginSummary[] | null;
  panels: (PluginViewRef & { key: string })[];
  /** 前に出している画面の鍵。 */
  active: string | null;
  sessionId: string | null;
  sessionCwd?: string | null | undefined;
  /** 画面に渡す指し示しの依頼。view の鍵の画面に渡す。 */
  point?: PendingPoint | null;
  onPointed?: (requestId: string, outcome: PointAnswer) => void;
  /** 画面が自分の場所を変えたとき。view は画面の鍵。 */
  onLocate?: (view: string, location: string, replace: boolean) => void;
  /** 画面が、会話の画面で開くよう頼んだセッション。 */
  onOpenSession?: (sessionId: string) => void;
  /** 画面が見ている場所と選んだ内容。view は画面の鍵。 */
  onViewing?: (view: string, viewing: TakoViewing | null) => void;
  /** 利用者の操作で、画面が開いているセッションへ文を送る前。終わってから送る。 */
  onMessage?: () => Promise<void>;
  /** その文が会話に届いたあと。 */
  onMessageSent?: () => void;
}) {
  const t = useT();
  // iframe の要素を動かすと読み直されるので、タブの順に関わらず鍵の順に並べる
  return [...panels]
    .sort((a, b) => (a.key < b.key ? -1 : 1))
    .map(({ key, plugin: name, path }) => {
      const plugin = plugins?.find((item) => item.name === name);
      const declared = plugin?.views.find((item) => item.path === path);
      const hidden = key !== active;
      return (
        <div
          key={key}
          className="tab-panel"
          role="tabpanel"
          id={panelId(key)}
          aria-labelledby={tabId(key)}
          hidden={hidden}
        >
          {plugins === null ? (
            <p className="muted">{t("main.loading")}</p>
          ) : !plugin || !declared ? (
            <p className="muted">
              {t("plugins.viewMissing", { plugin: name })}
            </p>
          ) : plugin.origin === null ? (
            <p className="muted">
              {plugin.problem ??
                t("plugins.serverNotRunning", { plugin: plugin.name })}
            </p>
          ) : (
            <PluginFrame
              plugin={plugin.name}
              origin={plugin.origin}
              path={declared.path}
              title={declared.title}
              sessionId={sessionId}
              // session のイベントでも場所が届くので、その受け取りを利用者が認めたプラグインにだけ渡す
              sessionCwd={
                plugin.events.includes("session") ? sessionCwd : undefined
              }
              hidden={hidden}
              point={point?.view === key ? point : null}
              onPointed={onPointed}
              onLocate={(location, replace) =>
                onLocate?.(key, location, replace)
              }
              onOpenSession={onOpenSession}
              onViewing={(viewing) => onViewing?.(key, viewing)}
              onMessage={onMessage}
              onMessageSent={onMessageSent}
            />
          )}
        </div>
      );
    });
}
