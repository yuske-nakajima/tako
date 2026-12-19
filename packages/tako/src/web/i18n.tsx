import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { en } from "./messages/en.js";
import { ja } from "./messages/ja.js";

/** 文言の鍵。英語の辞書が鍵の正本になる。 */
export type MessageKey = keyof typeof en;
/** 言語ごとの辞書。英語の辞書にある鍵が欠けると、型の検査で失敗する。 */
export type Dictionary = Record<MessageKey, string>;

/** 画面で選べる言語。辞書を足せば、ここに並べるだけで選べる。 */
export const LANGUAGES = {
  en: { label: "English", messages: en },
  ja: { label: "日本語", messages: ja },
} satisfies Record<string, { label: string; messages: Dictionary }>;
export type Language = keyof typeof LANGUAGES;

export const DEFAULT_LANGUAGE: Language = "en";
const STORAGE_KEY = "tako.language";

export function isLanguage(value: unknown): value is Language {
  return typeof value === "string" && Object.hasOwn(LANGUAGES, value);
}

/** 文言の {name} を、渡した値で置き換える。 */
export function format(
  template: string,
  values: Record<string, string | number> = {},
): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : match,
  );
}

export type Translate = (
  key: MessageKey,
  values?: Record<string, string | number>,
) => string;

export function translator(language: Language): Translate {
  const messages: Dictionary = LANGUAGES[language].messages;
  return (key, values) => format(messages[key], values);
}

interface I18n {
  language: Language;
  setLanguage: (language: Language) => void;
  t: Translate;
}

const I18nContext = createContext<I18n>({
  language: DEFAULT_LANGUAGE,
  setLanguage: () => {},
  t: translator(DEFAULT_LANGUAGE),
});

function storedLanguage(): Language {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return isLanguage(value) ? value : DEFAULT_LANGUAGE;
  } catch {
    return DEFAULT_LANGUAGE;
  }
}

/**
 * 画面の文言の言語。ブラウザーの言語によらず英語で始め、選んだ言語はブラウザーに保存する。
 * language を渡すと、保存した言語を読まずにその言語で描く。見本で使う。
 */
export function I18nProvider({
  language: fixed,
  children,
}: {
  language?: Language;
  children: ReactNode;
}) {
  const [chosen, setChosen] = useState<Language>(() =>
    fixed === undefined ? storedLanguage() : fixed,
  );
  const language = fixed ?? chosen;
  const setLanguage = useCallback((next: Language) => {
    setChosen(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {}
  }, []);
  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);
  const value = useMemo(
    () => ({ language, setLanguage, t: translator(language) }),
    [language, setLanguage],
  );
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18n {
  return useContext(I18nContext);
}

/** 画面の文言を引く。 */
export function useT(): Translate {
  return useContext(I18nContext).t;
}

/** 言語を選ぶ欄。 */
export function LanguageSelect() {
  const { language, setLanguage, t } = useI18n();
  return (
    <label className="language-select">
      <span>{t("language.label")}</span>
      <select
        value={language}
        onChange={(event) => {
          if (isLanguage(event.target.value)) setLanguage(event.target.value);
        }}
      >
        {(Object.keys(LANGUAGES) as Language[]).map((key) => (
          <option key={key} value={key}>
            {LANGUAGES[key].label}
          </option>
        ))}
      </select>
    </label>
  );
}
