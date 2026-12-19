import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import csharp from "highlight.js/lib/languages/csharp";
import css from "highlight.js/lib/languages/css";
import diff from "highlight.js/lib/languages/diff";
import go from "highlight.js/lib/languages/go";
import ini from "highlight.js/lib/languages/ini";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import kotlin from "highlight.js/lib/languages/kotlin";
import markdown from "highlight.js/lib/languages/markdown";
import php from "highlight.js/lib/languages/php";
import python from "highlight.js/lib/languages/python";
import ruby from "highlight.js/lib/languages/ruby";
import rust from "highlight.js/lib/languages/rust";
import shell from "highlight.js/lib/languages/shell";
import sql from "highlight.js/lib/languages/sql";
import swift from "highlight.js/lib/languages/swift";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";
import { createLowlight } from "lowlight";

/**
 * 色分けする言語。lowlight の common は Objective-C を含み、その定義の `self.@synchronized` のような列を
 * 配布物の検査がメールアドレスと読み違えるので、言語を選んで登録する。
 */
const lowlight = createLowlight({
  bash,
  c,
  cpp,
  csharp,
  css,
  diff,
  go,
  ini,
  java,
  javascript,
  json,
  kotlin,
  markdown,
  php,
  python,
  ruby,
  rust,
  shell,
  sql,
  swift,
  typescript,
  xml,
  yaml,
});

interface HastNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: { className?: unknown };
  children?: HastNode[];
}

function textOf(node: HastNode): string {
  if (node.type === "text") return node.value ?? "";
  return (node.children ?? []).map(textOf).join("");
}

function languageOf(node: HastNode): string | null {
  const classes = node.properties?.className;
  if (!Array.isArray(classes)) return null;
  for (const name of classes)
    if (typeof name === "string" && name.startsWith("language-"))
      return name.slice("language-".length);
  return null;
}

function highlightCode(code: HastNode): void {
  const language = languageOf(code);
  if (!language || !lowlight.registered(language)) return;
  const result = lowlight.highlight(language, textOf(code));
  const classes = code.properties?.className as unknown[];
  classes.unshift("hljs");
  code.children = result.children as HastNode[];
}

function walk(node: HastNode): void {
  for (const child of node.children ?? []) {
    if (
      node.type === "element" &&
      node.tagName === "pre" &&
      child.type === "element" &&
      child.tagName === "code"
    )
      highlightCode(child);
    else walk(child);
  }
}

/** `<pre><code class="language-…">` の中身を色分けする rehype のプラグイン。知らない言語は色分けしない。 */
export function rehypeHighlightCode() {
  return (tree: HastNode) => walk(tree);
}
