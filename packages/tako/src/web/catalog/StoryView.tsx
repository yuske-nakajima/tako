import { useEffect, useRef, useState } from "react";
import type { Language } from "../i18n.js";
import { ArgField } from "./ArgField.js";
import type { CatalogEntry } from "./catalogs.js";
import type { Story } from "./defineCatalog.js";
import type { CallRecord, FromFrame, Theme, ToFrame } from "./messages.js";

type Args = Record<string, unknown>;

/** 見本 1 つ。iframe に描き、渡す値を書き換える欄と、部品がサーバーに送った通信の記録を付ける。 */
export function StoryView({
  catalog,
  story,
  theme,
  language,
  width,
}: {
  catalog: CatalogEntry;
  story: Story<Args>;
  theme: Theme;
  language: Language;
  /** iframe の幅。null なら置ける幅いっぱい。 */
  width: number | null;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [args, setArgs] = useState(story.args);
  // 作り直すたびに変わる番号。iframe と入力の欄を最初の状態に戻す
  const [attempt, setAttempt] = useState(0);
  // iframe が読み込まれた回数。Vite が iframe だけを読み直したときも、値を送り直す
  const [ready, setReady] = useState(0);
  const [height, setHeight] = useState(0);
  const [calls, setCalls] = useState<CallRecord[]>([]);

  useEffect(() => {
    function receive(event: MessageEvent<FromFrame>) {
      if (
        event.source !== frame.current?.contentWindow ||
        event.origin !== location.origin
      )
        return;
      const message = event.data;
      if (message.type === "ready") setReady((count) => count + 1);
      else if (message.type === "shown") setCalls([]);
      else if (message.type === "height") setHeight(message.height);
      else setCalls((current) => [...current, message.call]);
    }
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, []);

  useEffect(() => {
    if (!ready) return;
    const message: ToFrame = { type: "show", args, theme, language };
    frame.current?.contentWindow?.postMessage(message, location.origin);
  }, [ready, args, theme, language]);

  function reset() {
    setArgs(story.args);
    setReady(0);
    setAttempt((count) => count + 1);
  }

  return (
    <section className="catalog-story" aria-label={story.name}>
      <header className="catalog-story-head">
        <h3>{story.name}</h3>
        <button type="button" className="small" onClick={reset}>
          Reset
        </button>
      </header>
      {story.note && <p className="catalog-note">{story.note}</p>}
      <iframe
        key={attempt}
        ref={frame}
        className="catalog-frame"
        title={`Sample: ${story.name}`}
        src={`/frame.html?id=${encodeURIComponent(catalog.id)}`}
        style={{ height, width: width ?? "100%" }}
      />
      <details>
        <summary>Edit props</summary>
        <div className="catalog-args" key={attempt}>
          {Object.entries(args).map(([name, value]) => (
            <ArgField
              key={name}
              name={name}
              initial={story.args[name]}
              value={value}
              choices={catalog.choices?.[name]}
              onChange={(next) =>
                setArgs((current) => ({ ...current, [name]: next }))
              }
            />
          ))}
        </div>
      </details>
      <details>
        <summary>Server calls ({calls.length})</summary>
        <ol className="catalog-calls">
          {calls.map((call, index) => (
            <li key={index}>
              <code>
                {call.method} {JSON.stringify(call.params)}
              </code>
              {call.error && <span className="error"> {call.error}</span>}
            </li>
          ))}
        </ol>
      </details>
    </section>
  );
}
