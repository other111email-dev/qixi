/** The bar over a file: what the window puts first (Preview / Source), find, go to a line, and the file's size. */
import { useEffect, useMemo, useState } from "react";
import { findNext, findPrevious, SearchQuery, setSearchQuery } from "@codemirror/search";
import type { EditorView } from "@codemirror/view";
import { showLine } from "./Editor.tsx";

/** ":120" goes to line 120. */
export const lineAsked = (q: string): number | undefined => (/^:\d+$/.test(q.trim()) ? Number(q.trim().slice(1)) : undefined);

/** At most this many matches are counted, so a letter typed in a big file doesn't stop the page. */
const MOST = 1000;

export function FindBar({ view, text, input, state, children }: { view: EditorView | undefined; text: string; input: React.Ref<HTMLInputElement>; /** Whether it is saved, or may be changed at all; read-only without it. */ state?: React.ReactNode; children?: React.ReactNode }) {
  const [q, setQ] = useState("");
  const [note, setNote] = useState("");
  useEffect(() => {
    view?.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: lineAsked(q) ? "" : q, literal: true })) });
    setNote("");
  }, [view, q]);

  const go = (back: boolean) => {
    if (!view || !q) return;
    const line = lineAsked(q);
    if (line) {
      showLine(view, line);
      return setNote(line > view.state.doc.lines ? `only ${view.state.doc.lines.toLocaleString()} lines` : `line ${line}`);
    }
    if (!(back ? findPrevious : findNext)(view)) return setNote("no match");
    const at = view.state.selection.main;
    let n = 0, here = 0;
    const cursor = new SearchQuery({ search: q, literal: true }).getCursor(view.state);
    for (let m = cursor.next(); !m.done && n < MOST; m = cursor.next()) {
      n++;
      if (m.value.from === at.from) here = n;
    }
    setNote(`line ${view.state.doc.lineAt(at.from).number}${here ? ` · ${here} of ${n < MOST ? n : `${MOST}+`}` : ""}`);
  };
  const lines = useMemo(() => text.split(/\r\n?|\n/).length, [text]);
  return (
    <div className="code-find">
      {children}
      <input ref={input} type="search" placeholder="Find, or :120 for a line" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && go(e.shiftKey)} aria-label="Find in file" />
      <button className="mini" onClick={() => go(true)} aria-label="Previous match">Previous</button>
      <button className="mini" onClick={() => go(false)} aria-label="Next match">Next</button>
      <span className="code-meta" role="status">{note || `${lines.toLocaleString()} line${lines === 1 ? "" : "s"}${state ? "" : " · read-only"}`}</span>
      {state}
    </div>
  );
}
