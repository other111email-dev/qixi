/**
 * The Markdown renderer behind `Markdown` (Markdown.tsx): react-markdown, GFM and KaTeX (~1.3 MiB with its fonts'
 * CSS), loaded the first time a Markdown text is drawn (batch 41 p2, F20). KaTeX and its fonts are bundled, so it
 * works offline (D0009). Raw HTML in the text is never rendered.
 */
import "katex/dist/katex.min.css";
import { useMemo } from "react";
import { isOutsideLink, type MarkdownLinks } from "./Markdown.tsx";
import ReactMarkdown, { type Components, type Options } from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";

/** Models often write \( … \) and \[ … \]; remark-math only knows $ … $ and $$ … $$. */
function normaliseMath(text: string): string {
  return text.replace(/\\\[([\s\S]+?)\\\]/g, (_m, x: string) => `\n$$\n${x.trim()}\n$$\n`).replace(/\\\(([\s\S]+?)\\\)/g, (_m, x: string) => `$${x.trim()}$`);
}

const remarkPlugins: Options["remarkPlugins"] = [remarkGfm, [remarkMath, { singleDollarTextMath: true }]];
const rehypePlugins: Options["rehypePlugins"] = [[rehypeKatex, { throwOnError: false, strict: "ignore" }]];
const components: Components = { a: ({ children, href }) => <a href={href} target="_blank" rel="noopener noreferrer">{children}</a> };

/** The rendering; `Markdown` (memoised, Markdown.tsx) is what callers use. */
export default function MarkdownRender({ text, className, links }: { text: string; className?: string; links?: MarkdownLinks }) {
  const comps = useMemo<Components>(() => {
    if (!links) return components;
    const { link, Image } = links;
    return {
      a: ({ children, href, title }) =>
        isOutsideLink(href) ? (
          <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>
        ) : (
          <a
            href={href}
            {...(title ? { title } : {})}
            className="md-link-in"
            onClick={(e) => {
              e.preventDefault();
              if (href) link(href, title ?? undefined);
            }}
          >
            {children}
          </a>
        ),
      img: ({ src, alt }) => {
        const s = typeof src === "string" ? src : "";
        if (s && !isOutsideLink(s) && Image) return <Image src={s} {...(alt ? { alt } : {})} />;
        return <span className="md-img-off" title={s}>[image{alt ? `: ${alt}` : ""}{isOutsideLink(s) ? " (on another site, not loaded)" : ""}]</span>;
      },
    };
  }, [links]);
  return (
    <div className={`md${className ? ` ${className}` : ""}`}>
      <ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} components={comps}>
        {normaliseMath(text)}
      </ReactMarkdown>
    </div>
  );
}
