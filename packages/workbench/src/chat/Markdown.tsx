/**
 * Markdown with LaTeX math ($…$ inline, $$…$$ display) for chat answers,
 * knowledge facts and `.md` files in the file viewer (MarkdownView.tsx). KaTeX
 * and its fonts are bundled, so it works offline (D0009). Raw HTML in the text
 * is never rendered.
 */
import "katex/dist/katex.min.css";
import { memo, useMemo } from "react";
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
/** A link or image on another site (`https:`, `mailto:`, …), not a file next to this one. */
export const isOutsideLink = (href?: string) => !!href && /^[a-z][a-z0-9+.-]*:/i.test(href);
const components: Components = { a: ({ children, href }) => <a href={href} target="_blank" rel="noopener noreferrer">{children}</a> };

/**
 * Links and images inside Zhinü (a `.md` file of the knowledge base): `link` is
 * called for links that aren't to another site (relative paths, `#anchors`,
 * D0108's `[text](path.md "<id>")`); `Image` draws images with a relative `src`
 * (read through the server, no network). Links to other sites still open in
 * the person's browser, as in the chat; images from other sites aren't loaded
 * (offline, D0009).
 */
export interface MarkdownLinks {
  link(href: string, title?: string): void;
  Image?: (p: { src: string; alt?: string }) => React.ReactNode;
}

/**
 * Memoised: parsing Markdown + KaTeX is slow (tens of ms for a long answer),
 * so it only runs again when the text changes, not on every render of the
 * chat or a knowledge list. `links` should be stable (memoised by the caller).
 */
export const Markdown = memo(function Markdown({ text, className, links }: { text: string; className?: string; links?: MarkdownLinks }) {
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
});
