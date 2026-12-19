import { themeCss } from "@yuske-nakajima/tako-plugin-kit";
import { createRoot } from "react-dom/client";
import { I18nProvider } from "../i18n.js";
import "../styles.css";
import "./catalog.css";
import { catalogs } from "./catalogs.js";
import { installFakeServer } from "./fakeServer.js";
import type { FromFrame, ToFrame } from "./messages.js";

/**
 * 見本を 1 つだけ描くページ。カタログの画面が iframe で開き、部品に渡す値を postMessage で受け取る。
 * iframe に分けるので、画面の幅で変わるスタイル・通信の差し替え・URL の変化が、ほかの見本に及ばない。
 */
const catalog = catalogs.find(
  ({ id }) => id === new URLSearchParams(location.search).get("id"),
);
const container = document.getElementById("root");
if (!catalog || !container) throw new Error("見本がありません");

const style = document.createElement("style");
style.textContent = themeCss();
document.head.prepend(style);

const send = (message: FromFrame) =>
  window.parent.postMessage(message, location.origin);

const server = installFakeServer((call) => send({ type: "call", call }));
const root = createRoot(container, {
  onUncaughtError: (reason) => root.render(<Failure reason={reason} />),
});

/** 書き換えた値の形が部品に合わず、描けなかったときに出す。 */
function Failure({ reason }: { reason: unknown }) {
  return (
    <p className="error">
      Could not render:{" "}
      {reason instanceof Error ? reason.message : String(reason)}
    </p>
  );
}

let shown = "";
let revision = 0;

window.addEventListener("message", (event: MessageEvent<ToFrame>) => {
  if (event.source !== window.parent || event.origin !== location.origin)
    return;
  // data-tako-theme は OS の明暗より強いので、手元の端末に関わらず選んだ明暗で描ける
  document.documentElement.dataset.takoTheme = event.data.theme;
  const { args, language } = event.data;
  const next = JSON.stringify({ args, language });
  // 明暗だけが変わったときは、部品の途中の状態を残す
  if (next === shown) return;
  shown = next;
  revision += 1;
  send({ type: "shown" });
  try {
    server.use(catalog.server?.(args) ?? {});
    // StrictMode は開発のときに通信を 2 回行うので、通信の記録が本番と同じ数になるよう包まない
    root.render(
      <I18nProvider language={language}>
        <div key={revision}>{catalog.render(args)}</div>
      </I18nProvider>,
    );
  } catch (reason) {
    root.render(<Failure reason={reason} />);
  }
});

new ResizeObserver(() =>
  send({
    type: "height",
    height: Math.ceil(document.body.getBoundingClientRect().height),
  }),
).observe(document.body);
send({ type: "ready" });
