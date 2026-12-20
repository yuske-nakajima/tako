import { useEffect, useState } from "react";
import {
  DEFAULT_LANGUAGE,
  isLanguage,
  LANGUAGES,
  type Language,
} from "../i18n.js";
import { catalogs } from "./catalogs.js";
import type { Theme } from "./messages.js";
import { StoryView } from "./StoryView.js";

const WIDTHS = { narrow: 375, medium: 768, full: null } as const;
type Width = keyof typeof WIDTHS;

interface View {
  id: string | null;
  theme: Theme;
  width: Width;
  language: Language;
}

/** 選んだ部品・明暗・幅・言語は URL の hash に持ち、再読み込みしても同じ見本を開く。 */
function readView(): View {
  const params = new URLSearchParams(location.hash.slice(1));
  const theme = params.get("theme") === "dark" ? "dark" : "light";
  const width = params.get("width");
  const language = params.get("lang");
  return {
    language: isLanguage(language) ? language : DEFAULT_LANGUAGE,
    id: params.get("id"),
    theme,
    width: width && width in WIDTHS ? (width as Width) : "full",
  };
}

function formatView(view: View): string {
  const params = new URLSearchParams({
    theme: view.theme,
    width: view.width,
    lang: view.language,
  });
  if (view.id) params.set("id", view.id);
  return `#${params}`;
}

function useView(): [View, (next: Partial<View>) => void] {
  const [view, setView] = useState(readView);
  useEffect(() => {
    const update = () => setView(readView());
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  return [view, (next) => (location.hash = formatView({ ...view, ...next }))];
}

/** カタログの画面。左で部品を選び、右にその見本を並べる。 */
export function Shell() {
  const [view, update] = useView();
  const current = catalogs.find(({ id }) => id === view.id) ?? catalogs[0];
  useEffect(() => {
    document.documentElement.dataset.takoTheme = view.theme;
  }, [view.theme]);
  if (!current) return <p>No samples.</p>;
  return (
    <div className="catalog">
      <nav className="catalog-nav" aria-label="Components">
        <h1>tako components</h1>
        <ul>
          {catalogs.map(({ id, title, stories }) => (
            <li key={id}>
              <a
                href={formatView({ ...view, id })}
                aria-current={id === current.id ? "page" : undefined}
              >
                {title}
                <span className="catalog-count">{stories.length}</span>
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <main className="catalog-main">
        <header className="catalog-head">
          <div>
            <h2>{current.title}</h2>
            <code>src/web/{current.id}.catalog.tsx</code>
            {current.description && <p>{current.description}</p>}
          </div>
          <div className="catalog-tools">
            <label>
              <span>Theme</span>
              <select
                value={view.theme}
                onChange={(event) =>
                  update({ theme: event.target.value as Theme })
                }
              >
                <option value="light">light</option>
                <option value="dark">dark</option>
              </select>
            </label>
            <label>
              <span>Language</span>
              <select
                value={view.language}
                onChange={(event) => {
                  if (isLanguage(event.target.value))
                    update({ language: event.target.value });
                }}
              >
                {(Object.keys(LANGUAGES) as Language[]).map((key) => (
                  <option key={key} value={key}>
                    {LANGUAGES[key].label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>Width</span>
              <select
                value={view.width}
                onChange={(event) =>
                  update({ width: event.target.value as Width })
                }
              >
                {(Object.keys(WIDTHS) as Width[]).map((key) => (
                  <option key={key} value={key}>
                    {key}
                    {WIDTHS[key] ? ` (${WIDTHS[key]}px)` : ""}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </header>
        {current.stories.map((story) => (
          <StoryView
            key={`${current.id}/${story.name}`}
            catalog={current}
            story={story}
            theme={view.theme}
            language={view.language}
            width={WIDTHS[view.width]}
          />
        ))}
      </main>
    </div>
  );
}
