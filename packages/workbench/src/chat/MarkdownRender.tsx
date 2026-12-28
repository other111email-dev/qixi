/**
 * The Markdown renderer behind `Markdown` (Markdown.tsx): react-markdown, GFM and KaTeX (~1.3 MiB with its fonts'
 * CSS), loaded the first time a Markdown text is drawn (batch 41 p2, F20). KaTeX and its fonts are bundled, so it
 * works offline (D0009). Raw HTML in the text is never rendered.
 */
import { kbAddress } from "@zhinu/core/kb-address";
import "katex/dist/katex.min.css";
import { useMemo } from "react";
import { isOutsideLink, type MarkdownLinks } from "./Markdown.tsx";
import ReactMarkdown, { type Components, type Options } from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";

/** Models often write \( … \) and \[ … \]; remark-math only knows $ … $ and $$ … $$. */
function normaliseMath(text: string): string {
  return between(between(text, "\\[", "\\]", (x) => `\n$$\n${x}\n$$\n`), "\\(", "\\)", (x) => `$${x}$`);
}
/** What stands between each `open` and the next `close`, rewritten. Looks at the text once, however many are never closed. */
function between(text: string, open: string, close: string, as: (inner: string) => string): string {
  let out = "", at = 0;
  for (;;) {
    const from = text.indexOf(open, at), to = from < 0 ? -1 : text.indexOf(close, from + 3);
    if (to < 0) return out + text.slice(at);
    out += text.slice(at, from) + as(text.slice(from + 2, to).trim());
    at = to + 2;
  }
}

const remarkPlugins: Options["remarkPlugins"] = [remarkGfm, [remarkMath, { singleDollarTextMath: true }]];
const rehypePlugins: Options["rehypePlugins"] = [[rehypeKatex, { throwOnError: false, strict: "ignore" }]];
/** The knowledge base's own picture an answer shows, as this server's `/kb-file/` address; it checks who may see it. */
function ownPicture(src: string): string | undefined {
  try {
    const u = new URL(src, location.origin);
    return src && u.origin === location.origin && u.pathname.startsWith("/kb-file/") && /\.(png|jpe?g|gif|webp|svg)$/i.test(u.pathname) ? kbAddress(u.pathname) : undefined;
  } catch {
    return undefined;
  }
}
/** Never loaded by itself: fetching it would tell another site that this is being read, and whatever its address says (a chat's text, put there by what the AI read). */
function NotLoaded({ src, alt }: { src?: unknown; alt?: string | undefined }) {
  const s = typeof src === "string" ? src : "", own = ownPicture(s);
  if (own) return <img className="md-img" src={own} alt={alt ?? ""} />;
  return <span className="md-img-off" title={s}>[image{alt ? `: ${alt}` : ""}{isOutsideLink(s) ? " (on another site, not loaded)" : ""}]</span>;
}
const components: Components = { img: ({ src, alt }) => <NotLoaded src={src} alt={alt} />, a: ({ children, href }) => <a href={href} target="_blank" rel="noopener noreferrer">{children}</a> };

interface Hast { type: string; tagName?: string; value?: string; properties?: Record<string, unknown>; children?: Hast[] }
/** `@Name` in the words (not in code) as a span of its own. */
const markCalls = (names: readonly string[]) => (tree: Hast) => {
  const re = new RegExp(`(?<![\\p{L}\\p{N}_.])@(?:${names.map((n) => n.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&").replace(/ /g, "\\s+").replace(/'/g, "['\u2019]")).join("|")})(?![\\p{L}\\p{N}])`, "giu");
  const walk = (n: Hast) => {
    if (n.tagName === "code" || n.tagName === "pre" || !n.children) return;
    n.children = n.children.flatMap((c): Hast[] => {
      if (c.type !== "text") return walk(c), [c];
      const v = c.value ?? "", out: Hast[] = [];
      let at = 0;
      for (const m of v.matchAll(re)) {
        out.push({ type: "text", value: v.slice(at, m.index) }, { type: "element", tagName: "span", properties: { className: ["room-at"] }, children: [{ type: "text", value: m[0] }] });
        at = m.index + m[0].length;
      }
      return at ? [...out, { type: "text", value: v.slice(at) }] : [c];
    });
  };
  walk(tree);
};

/** The rendering; `Markdown` (memoised, Markdown.tsx) is what callers use. */
export default function MarkdownRender({ text, className, links, names }: { text: string; className?: string; links?: MarkdownLinks; names?: readonly string[] }) {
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
        return <NotLoaded src={src} alt={alt} />;
      },
    };
  }, [links]);
  const plugins = useMemo(() => (names?.length ? [...rehypePlugins!, [markCalls, names]] : rehypePlugins) as Options["rehypePlugins"], [names]);
  return (
    <div className={`md${className ? ` ${className}` : ""}`}>
      <ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={plugins} components={comps}>
        {normaliseMath(text)}
      </ReactMarkdown>
    </div>
  );
}
