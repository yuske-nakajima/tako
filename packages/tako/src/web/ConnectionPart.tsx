import { useEffect, useRef, useState } from "react";
import { type Translate, useT } from "./i18n.js";
import { TakoMark } from "./TakoMark.js";
import type { ServerStatus } from "./useServerStatus.js";

/** つながり直したことを知らせる文字を出す長さ。 */
const BACK_MS = 1800;

function statusText(status: ServerStatus, back: boolean, t: Translate): string {
  switch (status.state) {
    case "connecting":
      return t("status.connecting");
    case "connected":
      return back
        ? t("status.reconnected")
        : t("status.connected", { version: status.version });
    case "disconnected":
      return t("status.disconnected");
  }
}

/** シンボル、版、サーバーとの接続。文字は、切れている間とつながり直したときだけ見せる。 */
export function ConnectionPart({
  status,
  thinking,
}: {
  status: ServerStatus;
  /** Claude が返答を作っている間は true。 */
  thinking: boolean;
}) {
  const t = useT();
  const { state } = status;
  const wasDisconnected = useRef(false);
  const [back, setBack] = useState(false);
  useEffect(() => {
    if (state === "disconnected") wasDisconnected.current = true;
    if (state !== "connected" || !wasDisconnected.current) return;
    wasDisconnected.current = false;
    setBack(true);
    const timer = setTimeout(() => setBack(false), BACK_MS);
    return () => {
      clearTimeout(timer);
      setBack(false);
    };
  }, [state]);
  // つなぎ直すまでの間も、最後につながっていたサーバーの版を出す
  const version = useRef<string | null>(null);
  if (status.state === "connected") version.current = status.version;
  const text = statusText(status, back, t);
  return (
    <div className="band-connection" data-state={back ? "back" : state}>
      <TakoMark waiting={thinking} highlight={state === "connected"} />
      {version.current && <b>v{version.current}</b>}
      <span className="band-dot" aria-hidden="true" />
      <p role="status" title={text}>
        {text}
      </p>
    </div>
  );
}
