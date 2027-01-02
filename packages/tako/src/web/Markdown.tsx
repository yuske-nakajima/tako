import { memo, type ReactNode, useEffect, useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { rehypeHighlightCode } from "./highlight.js";
import { useT } from "./i18n.js";
import { useTheme } from "./theme.js";
import { ZoomableFigure, ZoomablePre } from "./Zoom.js";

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

/** 描いた図の数。mermaid.render は渡した id と同じ id の要素を画面から消すので、描くたびに違う id にする。 */
let drawn = 0;

/** mermaid は大きいので、図があるときだけ読み込む。 */
function Mermaid({ source }: { source: string }) {
  const t = useT();
  const theme = useTheme();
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
        drawn += 1;
        const result = await mermaid.render(`mermaid-${drawn}`, source);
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
    // 図の色は CSS 変数から読むので、明暗が変わったら描き直す
  }, [source, theme]);

  // securityLevel strict の mermaid が無害化した SVG だけを差し込む
  if (svg && !failed)
    return (
      <ZoomableFigure label={t("zoom.diagram")}>
        <span className="mermaid" dangerouslySetInnerHTML={{ __html: svg }} />
      </ZoomableFigure>
    );
  return (
    <ZoomablePre label={t("zoom.code")}>
      <code>{source}</code>
    </ZoomablePre>
  );
}

interface HastNode {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

function isMermaid(node: HastNode | undefined): boolean {
  const code = node?.children?.[0];
  if (code?.type !== "element" || code.tagName !== "code") return false;
  const className = code.properties?.className;
  return Array.isArray(className) && className.includes("language-mermaid");
}

/** コードのかたまり。隅のボタンで広げて見られる。図は図の側で広げる。 */
function CodeBlock({ children }: { children: ReactNode }) {
  const t = useT();
  return <ZoomablePre label={t("zoom.code")}>{children}</ZoomablePre>;
}

const components: Components = {
  pre({ children, node }) {
    if (isMermaid(node)) return <>{children}</>;
    return <CodeBlock>{children}</CodeBlock>;
  },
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
