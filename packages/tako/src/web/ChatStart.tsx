import { type ReactNode, useState } from "react";
import { rpcCall } from "../shared/rpc-client.js";
import type {
  Image,
  PermissionMode,
  Reference,
} from "../shared/rpc-contract.js";
import { Composer } from "./Composer.js";
import { useT } from "./i18n.js";
import { baseName } from "./useChat.js";

const noop = () => {};

type Place =
  /** 見ている画面に合わせる。 */
  | { kind: "viewed" }
  | { kind: "none" }
  | { kind: "path"; cwd: string }
  | { kind: "typed" };

/** 新しい会話の入力欄。始めるディレクトリーは、利用者が選ぶまで見ている画面に合わせる。 */
export function ChatStart({
  viewed,
  recent,
  disabled,
  reference,
  attachment,
  onStarted,
}: {
  /** 見ている画面のディレクトリー。知らせていなければ null。 */
  viewed: string | null;
  /** 最近のディレクトリー。 */
  recent: string[];
  disabled: boolean;
  reference: Reference | null;
  /** 入力欄の上に出す札。 */
  attachment: ReactNode;
  onStarted: (sessionId: string) => void;
}) {
  const t = useT();
  const [place, setPlace] = useState<Place>({ kind: "viewed" });
  const [typed, setTyped] = useState("");
  const [mode, setMode] = useState<PermissionMode | null>(null);
  const [model, setModel] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const others = recent.filter((cwd) => cwd !== viewed);
  const value =
    place.kind === "path"
      ? `path:${place.cwd}`
      : place.kind === "viewed" && viewed === null
        ? "none"
        : place.kind;
  const choose = (next: string) => {
    if (next === "viewed" || next === "none" || next === "typed")
      setPlace({ kind: next });
    else setPlace({ kind: "path", cwd: next.slice("path:".length) });
  };
  const send = async (text: string, images: Image[]) => {
    const cwd = {
      viewed,
      none: null,
      typed: typed.trim(),
      path: place.kind === "path" ? place.cwd : null,
    }[place.kind];
    try {
      if (cwd === "") throw new Error(t("chat.pathMissing"));
      const { sessionId } = await rpcCall("chat.start", {
        cwd,
        text,
        ...(images.length > 0 ? { images } : {}),
        ...(reference ? { reference } : {}),
        ...(mode ? { permissionMode: mode } : {}),
        ...(model ? { model } : {}),
      });
      setFailure(null);
      onStarted(sessionId);
    } catch (reason) {
      setFailure(reason instanceof Error ? reason.message : String(reason));
      throw reason;
    }
  };

  return (
    <section className="conversation chat-start" aria-label={t("chat.new")}>
      <div className="chat-place">
        <label>
          <span>{t("chat.place")}</span>
          <select
            value={value}
            onChange={(event) => choose(event.target.value)}
          >
            {viewed !== null && (
              <option value="viewed">
                {t("chat.placeViewed", { name: baseName(viewed) })}
              </option>
            )}
            {others.map((cwd) => (
              <option key={cwd} value={`path:${cwd}`}>
                {cwd}
              </option>
            ))}
            <option value="none">{t("chat.placeNone")}</option>
            <option value="typed">{t("chat.placeTyped")}</option>
          </select>
        </label>
        {value === "typed" && (
          <label>
            <span>{t("newSession.directory")}</span>
            <input
              value={typed}
              placeholder="/path/to/project"
              onChange={(event) => setTyped(event.target.value)}
            />
          </label>
        )}
        {value === "viewed" && <p className="muted">{viewed}</p>}
        {value === "none" && <p className="muted">{t("chat.placeNoneHint")}</p>}
      </div>
      {failure && (
        <p className="error" role="alert">
          {failure}
        </p>
      )}
      <Composer
        starting
        disabled={disabled}
        running={false}
        stopped={false}
        permissionMode={mode}
        model={model}
        terminal={false}
        shell={false}
        attachment={attachment}
        onSend={send}
        onShell={noop}
        onInterrupt={noop}
        onModeChange={setMode}
        onModelChange={setModel}
        onResume={noop}
        onOpenTerminal={noop}
      />
    </section>
  );
}
