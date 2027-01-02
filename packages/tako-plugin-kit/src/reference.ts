/** 画面で選んだ内容の、どこのものかを示す属性。コミット、ファイル、行など。 */
export type TakoReferenceAttributes = Record<string, string>;

/** 選んだ内容を、Claude が同じ場所を開ける印で囲むための材料。 */
export interface TakoReference {
  /** プラグインの名前。 */
  plugin: string;
  attributes: TakoReferenceAttributes;
  text: string;
}

/** 選んだ内容の大きさの上限。文字の数は UTF-16 の単位で数える。 */
export const TAKO_REFERENCE_LIMIT = {
  label: 200,
  attributes: 20,
  attribute: 1_000,
  text: 20_000,
} as const;

const PLUGIN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ATTRIBUTE = /^[a-z][a-z0-9-]*$/;
const TRUNCATED = "\n[truncated]";

/** 属性の名前、数、長さが決まりに合うか。plugin は印の中で tako が使うので、属性の名前にできない。 */
export function isTakoReferenceAttributes(
  value: unknown,
): value is TakoReferenceAttributes {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return false;
  const entries = Object.entries(value);
  return (
    entries.length <= TAKO_REFERENCE_LIMIT.attributes &&
    entries.every(
      ([name, item]) =>
        ATTRIBUTE.test(name) &&
        name !== "plugin" &&
        name.length <= TAKO_REFERENCE_LIMIT.attribute &&
        typeof item === "string" &&
        item.length <= TAKO_REFERENCE_LIMIT.attribute,
    )
  );
}

/** 上限を超えた本文を切り、切ったことを末尾に示す。 */
export function limitTakoReferenceText(text: string): string {
  if (text.length <= TAKO_REFERENCE_LIMIT.text) return text;
  const end = TAKO_REFERENCE_LIMIT.text - TRUNCATED.length;
  // サロゲートペアの間で切ると、壊れた文字が残る
  const last = text.charCodeAt(end - 1);
  const cut = last >= 0xd800 && last <= 0xdbff ? end - 1 : end;
  return text.slice(0, cut) + TRUNCATED;
}

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  '"': "&quot;",
  "<": "&lt;",
  ">": "&gt;",
  "\n": "&#10;",
  "\r": "&#13;",
};
const UNESCAPES = Object.fromEntries(
  Object.entries(ESCAPES).map(([plain, escaped]) => [escaped, plain]),
);

function escapeValue(value: string): string {
  return value.replace(/[&"<>\n\r]/g, (found) => ESCAPES[found] ?? found);
}

function unescapeValue(value: string): string {
  return value.replace(
    /&(?:amp|quot|lt|gt|#10|#13);/g,
    (found) => UNESCAPES[found] ?? found,
  );
}

/**
 * 選んだ内容を、どこのものかを示す印で囲んだ文にする。貼られた Claude が、同じ場所を開ける。
 * 本文の中の `<tako` と `</tako` は、印の範囲を変えないよう `&lt;` で始める。
 * 名前か属性が決まりに合わなければ投げる。
 */
export function formatTakoReference({
  plugin,
  attributes,
  text,
}: TakoReference): string {
  if (!PLUGIN.test(plugin))
    throw new Error("The plugin name must be kebab-case.");
  if (!isTakoReferenceAttributes(attributes))
    throw new Error(
      "Attribute names must use a-z, 0-9 and -, must not be plugin, and must fit the limits.",
    );
  const written = [["plugin", plugin], ...Object.entries(attributes)]
    .map(([name, value]) => ` ${name}="${escapeValue(value ?? "")}"`)
    .join("");
  const body = limitTakoReferenceText(text).replace(/<(?=\/?tako)/gi, "&lt;");
  return `<tako${written}>\n${body}\n</tako>`;
}

const REFERENCE =
  /^<tako plugin="([^"<>]*)"((?: [a-z][a-z0-9-]*="[^"<>\n\r]*")*)>\n([\s\S]*?)\n<\/tako>(?:\n\n|$)/;

/** 文の先頭にある formatTakoReference の印と、残りの文に分ける。印がなければ reference は null。 */
export function splitTakoReference(text: string): {
  reference: TakoReference | null;
  text: string;
} {
  const match = REFERENCE.exec(text);
  const [whole, plugin, written = "", body = ""] = match ?? [];
  if (whole === undefined || plugin === undefined || !PLUGIN.test(plugin))
    return { reference: null, text };
  const attributes = Object.fromEntries(
    [...written.matchAll(/ ([a-z][a-z0-9-]*)="([^"]*)"/g)].map(
      ([, name = "", value = ""]) => [name, unescapeValue(value)],
    ),
  );
  if (!isTakoReferenceAttributes(attributes)) return { reference: null, text };
  return {
    reference: {
      plugin,
      attributes,
      text: body.replace(/&lt;(?=\/?tako)/gi, "<"),
    },
    text: text.slice(whole.length),
  };
}

/**
 * 選んだ内容を、印で囲んでクリップボードに書く。利用者の操作の処理の中で呼ぶこと。
 * 印のない値だけのコピーは、画面が navigator.clipboard.writeText で書く。
 */
export async function copyTakoReference(
  reference: TakoReference,
): Promise<void> {
  await navigator.clipboard.writeText(formatTakoReference(reference));
}
