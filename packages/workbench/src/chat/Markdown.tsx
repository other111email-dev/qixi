/**
 * Markdown with LaTeX math ($…$ inline, $$…$$ display) for chat answers,
 * knowledge facts and `.md` files in the file viewer (MarkdownView.tsx). KaTeX
 * and its fonts are bundled, so it works offline (D0009). Raw HTML in the text
 * is never rendered.
 *
 * The renderer (react-markdown, GFM, KaTeX) is its own chunk, MarkdownRender.tsx, fetched the first time a Markdown
 * text is drawn (batch 41 p2, F20): until it is there (a few ms from the page's own server) the text shows as it
 * is, wrapped, in the same box.
 */
import { lazy, memo, Suspense } from "react";

/** A link or image on another site (`https:`, `mailto:`, `//name/…`), not a file next to this one. */
export const isOutsideLink = (href?: string) => !!href && /^\s*([a-z][a-z0-9+.-]*:|[\\/]{2})/i.test(href);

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

/* `names` (shared rooms, Qixi Q0122): `@` with one of them is shown as a call, so only what Qixi recorded as one; the longest first. Keep it stable too. */

/** The text as it is, wrapped: while the renderer loads, and for good if its chunk doesn't come (batch 41 rc). */
function PlainMarkdown({ text, className }: { text: string; className?: string }) {
  return <div className={`md md-loading${className ? ` ${className}` : ""}`}>{text}</div>;
}

// A chunk that doesn't load (Qixi updated while the page was open, the server gone) leaves the text plain instead of
// throwing, which with no error boundary above would blank the whole page (batch 41 rc).
const MarkdownRender = lazy(() => import("./MarkdownRender.tsx").catch(() => ({ default: PlainMarkdown })));

/** Starts loading the renderer without drawing anything (e.g. when a chat answer starts streaming). */
export function preloadMarkdown(): void {
  void import("./MarkdownRender.tsx").catch(() => undefined);
}

/**
 * Memoised: parsing Markdown + KaTeX is slow (tens of ms for a long answer),
 * so it only runs again when the text changes, not on every render of the
 * chat or a knowledge list. `links` should be stable (memoised by the caller).
 */
export const Markdown = memo(function Markdown(props: { text: string; className?: string; links?: MarkdownLinks; names?: readonly string[] }) {
  const { text, className } = props;
  return (
    <Suspense fallback={<PlainMarkdown text={text} {...(className ? { className } : {})} />}>
      <MarkdownRender {...props} />
    </Suspense>
  );
});
