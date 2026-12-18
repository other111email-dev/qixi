/**
 * A `.md` file in the text viewer, rendered (D0157): the same window and tab
 * as any text file, with Preview / Source chips in the viewer's bar. Source is
 * CodeView (line numbers, find, agent ink and pointing on lines). Links to
 * other files open them in Zhinü; images next to the file are read through the
 * server (no network). The rendering is the chat's (Markdown.tsx).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Markdown, type MarkdownLinks } from "@qixi/workbench";
import type { Anchor } from "@zhinu/core";
import { showOnSchematic } from "./show.ts";

/**
 * A link that shows a knowledge subject on the schematic in front (batch 31 f9: a .jsonl Preview's subjects link to the
 * part): "#show=<subject>|<alias>". Parts and pins by their uuid, nets by name; groups have none.
 */
export function showLink(subject: string, alias: string): string | undefined {
  if (!/^(part|pin|net):/.test(subject)) return undefined;
  return `#show=${encodeURIComponent(`${subject}|${alias}`)}`;
}
function anchorOfShow(hash: string): Anchor | undefined {
  const [subject = "", alias = ""] = decode(hash).split("|");
  const [kind, rest = ""] = [subject.slice(0, subject.indexOf(":")), subject.slice(subject.indexOf(":") + 1)];
  if (kind === "part") return { type: "symbol", id: rest };
  if (kind === "pin") {
    const i = rest.lastIndexOf(".");
    return i > 0 ? { type: "pin", id: rest.slice(0, i), pin: rest.slice(i + 1) } : undefined;
  }
  if (kind === "net" && alias) return { type: "net", name: alias };
  return undefined;
}

export type MarkdownMode = "preview" | "source";

export const isMarkdownFile = (path: string) => /\.(md|markdown)$/i.test(path);

/** Preview / Source, in the viewer's own bar. */
export function MarkdownToggle({ mode, onMode }: { mode: MarkdownMode; onMode(m: MarkdownMode): void }) {
  return (
    <span className="md-toggle" role="group" aria-label="Show the file as">
      <button className={`chip${mode === "preview" ? " on" : ""}`} aria-pressed={mode === "preview"} onClick={() => onMode("preview")} title="The file rendered, as Markdown">Preview</button>
      <button className={`chip${mode === "source" ? " on" : ""}`} aria-pressed={mode === "source"} onClick={() => onMode("source")} title="The file's text, with line numbers">Source</button>
    </span>
  );
}

/**
 * Where a link in a file points, relative to the file's own path (both inside
 * one root): `../x/README.md#part` from `a/b/c.md` is `a/x/README.md`, anchor
 * `part`. A path starting with `/` is from the root. Undefined when it leaves the root.
 */
export function resolveLink(fromPath: string, href: string): { path?: string; anchor?: string } | undefined {
  const [rest, anchor] = splitOnce(href, "#");
  const clean = splitOnce(rest, "?")[0];
  if (!clean) return { ...(anchor ? { anchor: decode(anchor) } : {}) };
  const base = clean.startsWith("/") ? [] : fromPath.split("/").slice(0, -1);
  const out = [...base];
  for (const part of decode(clean).split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!out.length) return undefined;
      out.pop();
    } else out.push(part);
  }
  return { path: out.join("/"), ...(anchor ? { anchor: decode(anchor) } : {}) };
}

function splitOnce(s: string, sep: string): [string, string | undefined] {
  const i = s.indexOf(sep);
  return i < 0 ? [s, undefined] : [s.slice(0, i), s.slice(i + 1)];
}
function decode(s: string) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** GitHub-style heading anchor: "Hard rules" → "hard-rules". */
export const slug = (text: string) => text.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s+/g, "-");

const MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", bmp: "image/bmp", avif: "image/avif" };
/** Images already read, by where they were read from: read once per page. */
const imageCache = new Map<string, Promise<string>>();

/** An image next to the file, read through `read` (bytes), shown from a blob URL. */
function LocalImage({ src, alt, from, read }: { src: string; alt?: string; from: string; read(path: string): Promise<Uint8Array> }) {
  const target = resolveLink(from, src)?.path;
  const [url, setUrl] = useState<string>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (!target) return setError("outside this folder");
    const ext = target.split(".").pop()!.toLowerCase();
    let p = imageCache.get(target);
    if (!p) {
      p = read(target).then((bytes) => URL.createObjectURL(new Blob([bytes as BlobPart], { type: MIME[ext] ?? "application/octet-stream" })));
      imageCache.set(target, p);
      p.catch(() => imageCache.delete(target));
    }
    let live = true;
    p.then((u) => live && setUrl(u), (e: Error) => live && setError(e.message));
    return () => void (live = false);
  }, [target]);
  if (error) return <span className="md-img-off" title={error}>[image{alt ? `: ${alt}` : ""}: {src} ({error})]</span>;
  return url ? <img src={url} alt={alt ?? ""} className="md-img" /> : <span className="md-img-off">[image{alt ? `: ${alt}` : ""}…]</span>;
}

interface Props {
  text: string;
  /** The file's path inside its root (links and images are relative to it). */
  path: string;
  /** What goes first in the bar (the Preview / Source chips). */
  bar?: React.ReactNode;
  /** Open another file of the same root (resolved path; `id`: a D0108 link's id, for when the path is stale). */
  openPath(path: string, id?: string, anchor?: string): void;
  /** The bytes of a file of the same root (for images). */
  readBytes?(path: string): Promise<Uint8Array>;
}

export function MarkdownView({ text, path, bar, openPath, readBytes }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const scrollToAnchor = (anchor: string) => {
    const want = slug(anchor);
    const h = [...(box.current?.querySelectorAll("h1, h2, h3, h4, h5, h6") ?? [])].find((x) => slug(x.textContent ?? "") === want);
    h?.scrollIntoView({ block: "start", behavior: "smooth" });
  };
  // Stable while the file is the same, so the Markdown isn't parsed again on every render.
  const links = useMemo<MarkdownLinks>(() => ({
    link(href, title) {
      if (href.startsWith("#show=")) {
        const anchor = anchorOfShow(href.slice("#show=".length));
        if (anchor) showOnSchematic(anchor);
        return;
      }
      const r = resolveLink(path, href);
      if (!r) return openPath("", title);
      if (!r.path || r.path === path) return r.anchor ? scrollToAnchor(r.anchor) : undefined;
      openPath(r.path, title, r.anchor);
    },
    ...(readBytes ? { Image: ({ src, alt }: { src: string; alt?: string }) => <LocalImage src={src} {...(alt ? { alt } : {})} from={path} read={readBytes} /> } : {}),
  }), [path, openPath, readBytes]);
  const words = useMemo(() => text.split(/\s+/).filter(Boolean).length, [text]);
  return (
    <div className="code md-view">
      <div className="code-find">
        {bar}
        <span className="code-meta">{words.toLocaleString()} words · read-only</span>
      </div>
      <div className="md-scroll" ref={box}>
        <Markdown className="md-file" text={text} links={links} />
      </div>
    </div>
  );
}
