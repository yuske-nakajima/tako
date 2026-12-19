import { memo, useEffect, useId, useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { rehypeHighlightCode } from "./highlight.js";

/** 図の色を、描く時点のテーマの色にそろえる。mermaid は CSS 変数を読めないので値を渡す。 */
function mermaidThemeVariables(): Record<string, string> {
  const style = getComputedStyle(document.documentElement);
  const color = (name: string) =>
    style.getPropertyValue(`--tako-color-${name}`).trim();
  return {
    background: color("background"),
    primaryColor: color("surface"),
    primaryTextColor: color("text"),
    primaryBorderColor: color("brand"),
    lineColor: color("text-muted"),
    textColor: color("text"),
    fontFamily: style.getPropertyValue("--tako-font-sans").trim(),
  };
}

/** mermaid は大きいので、図があるときだけ読み込む。 */
function Mermaid({ source }: { source: string }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  const [svg, setSvg] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let disposed = false;
    setFailed(false);
    import("mermaid")
      .then(async ({ default: mermaid }) => {
        // strict は、図の中の HTML とクリックの処理を無害化する
        // 書けない図のエラーの図を、mermaid が body に残さないようにする
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          suppressErrorRendering: true,
          theme: "base",
          themeVariables: mermaidThemeVariables(),
        });
        const result = await mermaid.render(`mermaid-${id}`, source);
        if (disposed) return;
        setSvg(result.svg);
        setFailed(false);
      })
      .catch(() => {
        if (!disposed) setFailed(true);
      });
    return () => {
      disposed = true;
    };
  }, [id, source]);

  // securityLevel strict の mermaid が無害化した SVG だけを差し込む
  if (svg && !failed)
    return (
      <div className="mermaid" dangerouslySetInnerHTML={{ __html: svg }} />
    );
  return (
    <pre>
      <code>{source}</code>
    </pre>
  );
}

const components: Components = {
  code({ className, children, node: _node, ...rest }) {
    if (className?.includes("language-mermaid"))
      return <Mermaid source={String(children).replace(/\n$/, "")} />;
    return (
      <code className={className} {...rest}>
        {children}
      </code>
    );
  },
  a({ children, href, node: _node }) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    );
  },
};

/**
 * モデルの出力を Markdown として描く。HTML は描かずに捨て、URL は安全なものだけを残す。
 * 書き終えた文は描き直さないので、読んでいる位置と選択範囲が動かない。
 */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="markdown">
      <ReactMarkdown
        skipHtml
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeHighlightCode]}
        components={components}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
});
