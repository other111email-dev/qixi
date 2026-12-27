/**
 * The plain viewer for very big files (D0529): line numbers, light syntax colouring and find, no folding. Only the
 * visible lines are rendered, so 20 MB KiCad files stay fast. It was the viewer for every file until batch 45;
 * CodeView.tsx picks between this and CodeMirror.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { type FileInk, measureChar, useFileInk } from "@qixi/workbench";

const LINE_H = 18;
const OVERSCAN = 20;

export interface CodeViewProps {
  text: string;
  /** "json" or "sexpr" colouring. */
  lang: "json" | "sexpr" | "text";
  /** Line to scroll to and highlight (0-based). */
  focusLine?: number;
  /** Changes whenever a new focus is requested, so the same line can be revisited. */
  focusKey?: number;
  /** Lines to highlight, first and last (0-based): an agent pointing at them (D0142). */
  highlight?: [number, number];
  /** Ink on the file's lines (D0142): the viewer is a draw target. */
  ink?: FileInk;
  /** What goes first in the bar (a Markdown file's Preview / Source chips, D0157). */
  bar?: React.ReactNode;
}

function colour(line: string, lang: CodeViewProps["lang"]) {
  if (lang === "text") return [line];
  // Tokenise strings, numbers, and (for S-expressions) list heads / (for JSON) keys.
  const re = lang === "json" ? /("(?:[^"\\]|\\.)*")(\s*:)?|(-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)|\b(true|false|null)\b/g : /("(?:[^"\\]|\\.)*")|\((\w+)|(-?\d+(?:\.\d+)?)\b|\b(yes|no)\b/g;
  const out: (string | { cls: string; text: string })[] = [];
  let last = 0;
  for (let m = re.exec(line); m; m = re.exec(line)) {
    if (m.index > last) out.push(line.slice(last, m.index));
    if (lang === "json") {
      if (m[1]) out.push({ cls: m[2] ? "tk-key" : "tk-str", text: m[1] }, ...(m[2] ? [m[2]] : []));
      else if (m[3]) out.push({ cls: "tk-num", text: m[3] });
      else out.push({ cls: "tk-kw", text: m[0] });
    } else {
      if (m[1]) out.push({ cls: "tk-str", text: m[1] });
      else if (m[2]) out.push("(", { cls: "tk-key", text: m[2] });
      else if (m[3]) out.push({ cls: "tk-num", text: m[3] });
      else out.push({ cls: "tk-kw", text: m[0] });
    }
    last = m.index + m[0].length;
  }
  if (last < line.length) out.push(line.slice(last));
  return out;
}

export function BigFileView({ text, lang, focusLine, focusKey, highlight, ink, bar }: CodeViewProps) {
  const lines = useMemo(() => text.split("\n"), [text]);
  const box = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [height, setHeight] = useState(600);
  const [query, setQuery] = useState("");
  const [hit, setHit] = useState<number>();
  const [count, setCount] = useState<string>("");
  useFileInk(ink, () => box.current);
  const [ch, setCh] = useState<number>();
  useEffect(() => setCh(measureChar(box.current!)), []);

  useEffect(() => {
    const el = box.current!;
    const win = (el.ownerDocument.defaultView ?? window) as typeof window;
    const ro = new win.ResizeObserver(([e]) => setHeight(e!.contentRect.height));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const scrollTo = (line: number) => {
    const el = box.current!;
    el.scrollTop = Math.max(0, line * LINE_H - el.clientHeight / 3);
  };
  useEffect(() => {
    if (focusLine !== undefined) {
      setHit(focusLine);
      requestAnimationFrame(() => scrollTo(focusLine));
    }
  }, [focusLine, focusKey, text]);

  const find = (backwards = false) => {
    if (!query) return;
    const q = query.toLowerCase();
    const start = hit ?? -1;
    const n = lines.length;
    for (let k = 1; k <= n; k++) {
      const i = (start + (backwards ? -k : k) + n * 2) % n;
      if (lines[i]!.toLowerCase().includes(q)) {
        setHit(i);
        scrollTo(i);
        setCount(`line ${i + 1}`);
        return;
      }
    }
    setCount("no match");
  };

  const first = Math.max(0, Math.floor(scrollTop / LINE_H) - OVERSCAN);
  const last = Math.min(lines.length, Math.ceil((scrollTop + height) / LINE_H) + OVERSCAN);
  const gutter = String(lines.length).length;

  return (
    <div className="code">
      <div className="code-find">
        {bar}
        <input
          type="search"
          placeholder="Find in file"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setCount("");
          }}
          onKeyDown={(e) => e.key === "Enter" && find(e.shiftKey)}
          aria-label="Find in file"
        />
        <button className="mini" onClick={() => find(true)} aria-label="Previous match">Previous</button>
        <button className="mini" onClick={() => find()} aria-label="Next match">Next</button>
        <span className="code-meta">{count || `${lines.length.toLocaleString()} lines · read-only · big file, so no folding`}</span>
      </div>
      <div className="code-scroll" ref={box} onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}>
        <div style={{ height: lines.length * LINE_H, position: "relative" }}>
          {lines.slice(first, last).map((line, k) => {
            const i = first + k;
            return (
              <div key={i} className={`code-line${i === hit ? " code-hit" : ""}${highlight && i >= highlight[0] && i <= highlight[1] ? " code-mark" : ""}`} style={{ top: i * LINE_H, height: LINE_H }}>
                <span className="code-no" style={{ width: `${gutter + 1}ch` }}>{i + 1}</span>
                <span className="code-text" data-ch={ch}>
                  {colour(line, lang).map((t, j) => (typeof t === "string" ? t : <span key={j} className={t.cls}>{t.text}</span>))}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
