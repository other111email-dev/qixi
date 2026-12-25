/**
 * CodeMirror 6 as a page of text (D0529), read-only unless `typing` is given (D0534): line numbers, folds, colours, the lines an agent points at, and
 * ink on lines. The Code window adds its breakpoints and current line through `extensions`.
 */
import { KEPT_FIELD } from "@qixi/workbench/reconnect";
import { useEffect, useRef } from "react";
import { FILE_CHAR_PX, FILE_LINE_PX } from "@zhinu/core";
import { type FileInk, fileTarget, useDrawTarget } from "@qixi/workbench";
import { defaultKeymap, history, historyField, historyKeymap, indentWithTab } from "@codemirror/commands";
import { bracketMatching, codeFolding, foldGutter, indentOnInput, foldKeymap, unfoldEffect, foldedRanges } from "@codemirror/language";
import { openSearchPanel, search } from "@codemirror/search";
import { EditorState, type Extension, RangeSetBuilder, StateEffect, StateField, Transaction } from "@codemirror/state";
import { Decoration, type DecorationSet, drawSelection, EditorView, keymap, lineNumbers } from "@codemirror/view";
import { kindOf, languageOf } from "./languages.ts";

const theme = EditorView.theme({
  "&": { flex: "1", minHeight: "0", height: "100%", color: "var(--fg)", backgroundColor: "var(--bg)", fontSize: "12.5px" },
  "&.cm-focused": { outline: "1px solid color-mix(in srgb, var(--accent) 45%, transparent)", outlineOffset: "-1px" },
  ".cm-scroller": { fontFamily: '"DejaVu Sans Mono", "Noto Sans Mono", ui-monospace, monospace', lineHeight: `${FILE_LINE_PX}px` },
  ".cm-content": { padding: "0", caretColor: "var(--accent)" },
  ".cm-line": { padding: "0 24px 0 6px", height: `${FILE_LINE_PX}px` },
  ".cm-cursor": { borderLeftColor: "var(--accent)" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground": { background: "color-mix(in srgb, var(--accent) 26%, transparent)" },
  ".cm-gutters": { backgroundColor: "var(--bg)", color: "var(--muted)", border: "0" },
  ".cm-lineNumbers .cm-gutterElement": { padding: "0 6px 0 10px" },
  ".cm-foldGutter .cm-gutterElement": { cursor: "pointer", width: "16px", textAlign: "center" },
  ".cm-foldPlaceholder": { background: "transparent", border: "1px solid var(--border)", borderRadius: "6px", padding: "0 5px", margin: "0 4px", color: "var(--muted)", lineHeight: "14px" },
  ".cm-searchMatch": { backgroundColor: "color-mix(in srgb, var(--warn) 26%, transparent)" },
  ".cm-searchMatch-selected": { backgroundColor: "color-mix(in srgb, var(--accent) 42%, transparent)" },
  // The search state wants a panel to colour its matches; ours is the bar above, so CodeMirror's is empty.
  ".cm-panels": { display: "none" },
});

// ---------- The line asked for, and the lines pointed at ----------

interface Marks { hit?: number; from?: number; to?: number }
const setMarks = StateEffect.define<Marks>();
const marks = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    for (const e of tr.effects) if (e.is(setMarks)) return drawMarks(tr.state, e.value);
    return deco.map(tr.changes);
  },
  provide: (f) => EditorView.decorations.from(f),
});
function drawMarks(state: EditorState, m: Marks): DecorationSet {
  const b = new RangeSetBuilder<Decoration>();
  const lines = new Map<number, string[]>();
  const add = (n: number, cls: string) => n >= 1 && n <= state.doc.lines && lines.set(n, [...(lines.get(n) ?? []), cls]);
  if (m.hit !== undefined) add(m.hit + 1, "code-hit");
  if (m.from !== undefined && m.to !== undefined) for (let n = m.from; n <= Math.min(m.to, state.doc.lines); n++) add(n + 1, "code-mark");
  for (const [n, cls] of [...lines].sort((a, z) => a[0] - z[0])) {
    const at = state.doc.line(n).from;
    b.add(at, at, Decoration.line({ class: cls.join(" ") }));
  }
  return b.finish();
}

/** Bring a line (1-based) on screen, a third from the top, opening the folds it is in. */
export function showLine(view: EditorView, n: number, mark = true) {
  const line = view.state.doc.line(Math.max(1, Math.min(n, view.state.doc.lines)));
  const open: StateEffect<unknown>[] = [];
  foldedRanges(view.state).between(line.from, line.to, (from, to) => {
    if (from < line.from) open.push(unfoldEffect.of({ from, to }));
  });
  const above = view.scrollDOM.clientHeight / 3;
  view.dispatch({ effects: [...open, ...(mark ? [setMarks.of({ hit: line.number - 1 })] : []), EditorView.scrollIntoView(line.from, { y: "start", yMargin: above })] });
}

// ---------- Ink ----------

/** Ink keeps to the file's lines whatever is folded: y counts whole lines of the file, 18 px each (D0142). */
function inkTarget(ink: FileInk, get: () => EditorView | undefined) {
  const base = fileTarget({ ...ink, scroller: () => get()?.scrollDOM });
  const kx = (v: EditorView) => (v.defaultCharacterWidth || FILE_CHAR_PX) / FILE_CHAR_PX;
  const left = (v: EditorView) => v.contentDOM.getBoundingClientRect().left + 6;
  const toSpace = (x: number, y: number) => {
    const v = get();
    if (!v) return { x, y };
    const h = y - v.documentTop;
    const block = v.lineBlockAtHeight(h);
    return { x: (x - left(v)) / kx(v), y: (v.state.doc.lineAt(block.from).number - 1) * FILE_LINE_PX + (h - block.top) };
  };
  return {
    ...base,
    toSpace: (_s: unknown, x: number, y: number) => toSpace(x, y),
    toClient(_s: unknown, p: { x: number; y: number }) {
      const v = get();
      if (!v) return undefined;
      const n = Math.max(1, Math.min(v.state.doc.lines, Math.floor(p.y / FILE_LINE_PX) + 1));
      return { x: left(v) + p.x * kx(v), y: v.documentTop + v.lineBlockAt(v.state.doc.line(n).from).top + (p.y - (n - 1) * FILE_LINE_PX) };
    },
    info() {
      const v = get();
      return {
        name: `the file ${ink.name} (lines are ${FILE_LINE_PX} px; line n spans y ${FILE_LINE_PX}·(n−1) … ${FILE_LINE_PX}·n)`,
        ...(v ? {
          size: { w: v.scrollDOM.clientWidth, h: v.state.doc.lines * FILE_LINE_PX },
          wordsIn: (b: { min: { x: number; y: number }; max: { x: number; y: number } }) => {
            const doc = v.state.doc, out: string[] = [];
            const first = Math.max(1, Math.round(b.min.y / FILE_LINE_PX) + 1), last = Math.min(doc.lines, Math.max(first, Math.round(b.max.y / FILE_LINE_PX)));
            for (let n = first; n <= last && out.length < 12; n++) {
              const words = doc.line(n).text.slice(Math.max(0, Math.floor(b.min.x / FILE_CHAR_PX)), Math.ceil(b.max.x / FILE_CHAR_PX)).trim();
              if (words) out.push(words);
            }
            return out;
          },
        } : {}),
      };
    },
  };
}

/** Typing in the file (D0534). Without it the page is read-only. */
export interface Typing {
  /** The whole text after each change, with the file's own line ends. */
  onText(text: string): void;
  onSave(): void;
  /** The state another editor of this text left (`onLeave`), with its undo. */
  state?: unknown;
  onLeave?(state: unknown): void;
  /** The text now coming in was chosen by the person ("Take theirs"): undo goes back. */
  chosen?(): boolean;
}
const FROM_OUTSIDE = "input.outside";

const CRLF = "\r\n";
/** Every line of the text ends as Windows writes it: then so do the lines of a saved one. */
const windowsEnds = (text: string) => text.includes(CRLF) && !/\r(?!\n)|(?<!\r)\n/.test(text);
/** Both kinds in one text, or a lone CR: only LF ends a line then, so every other character stays as it is. */
const mixedEnds = (text: string) => text.includes("\r") && !windowsEnds(text);

interface Props {
  text: string;
  /** The file's name, which says its colours and folds. */
  name: string;
  lang?: "json" | "sexpr" | "text";
  /** 0-based, as the rest of the page counts them. */
  focusLine?: number;
  focusKey?: number;
  highlight?: [number, number];
  ink?: FileInk;
  extensions?: Extension;
  onView?(view: EditorView | undefined): void;
  /** Ctrl+F. */
  onFind?(): void;
  typing?: Typing;
}

export function Editor({ text, name, lang, focusLine, focusKey, highlight, ink, extensions, onView, onFind, typing }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | undefined>(undefined);
  const shown = useRef(text);
  const find = useRef(onFind);
  find.current = onFind;
  const pen = useRef(typing);
  pen.current = typing;
  const writes = !!typing;
  // Which line ends it has goes by the text from outside, not by what is typed: another kind of file is another page.
  const ends = useRef<"windows" | "mixed" | "plain">(undefined);
  if (ends.current === undefined || text !== shown.current) ends.current = windowsEnds(text) ? "windows" : mixedEnds(text) ? "mixed" : "plain";
  const kind = ends.current;
  /** The new text is what was just typed: nothing to bring on screen again. */
  const own = useRef(false);

  useEffect(() => {
    const el = host.current!;
    const windows = kind === "windows", whole = (s: EditorState) => (windows ? s.doc.toString().replace(/\n/g, CRLF) : s.doc.toString());
    const config = {
        extensions: [
          writes
            ? [
              EditorView.contentAttributes.of({ "aria-label": `${name || "File"}. Tab indents; Ctrl+M makes Tab move on instead` }),
              kind === "mixed" ? EditorState.lineSeparator.of("\n") : [],
              history(), indentOnInput(), bracketMatching(),
              EditorView.updateListener.of((u) => {
                // Text put in from outside is the parent's already.
                if (u.docChanged && !u.transactions.some((t) => t.annotation(Transaction.userEvent) === FROM_OUTSIDE)) {
                  own.current = true;
                  pen.current?.onText((shown.current = whole(u.state)));
                }
              }),
              keymap.of([{ key: "Mod-s", run: () => (pen.current?.onSave(), true), stopPropagation: true, preventDefault: true }, ...historyKeymap, indentWithTab]),
            ]
            : [EditorState.readOnly.of(true), EditorView.contentAttributes.of({ "aria-label": `${name || "File"}, read-only`, "aria-readonly": "true" })],
          keymap.of([{ key: "Mod-f", run: () => (find.current?.(), true), stopPropagation: true }, ...foldKeymap, ...defaultKeymap]),
          extensions ?? [],
          lineNumbers(),
          foldGutter({ markerDOM: (open) => Object.assign(el.ownerDocument.createElement("span"), { textContent: open ? "▾" : "▸", title: open ? "Fold these lines" : "Open these lines" }) }),
          codeFolding({
            preparePlaceholder: (state, r) => state.doc.lineAt(r.to).number - state.doc.lineAt(r.from).number,
            placeholderDOM: (v2, open, n: number) => Object.assign(v2.dom.ownerDocument.createElement("span"), { className: "cm-foldPlaceholder", textContent: n > 0 ? `${n} line${n === 1 ? "" : "s"}` : "…", title: "Open these lines", onclick: open }),
          }),
          drawSelection(),
          EditorState.tabSize.of(4),
          search({ createPanel: (v2) => ({ dom: v2.dom.ownerDocument.createElement("div") }) }),
          marks,
          languageOf(kindOf(name, lang, text)),
          theme,
        ],
    };
    let state: EditorState | undefined;
    try {
      const left = writes && pen.current?.state ? EditorState.fromJSON(pen.current.state, config, { history: historyField }) : undefined;
      if (left && whole(left) === text) state = left;
    } catch {
      // Without its undo, then.
    }
    const v = new EditorView({ parent: el, root: el.ownerDocument, state: state ?? EditorState.create({ ...config, doc: text }) });
    openSearchPanel(v);
    view.current = v;
    shown.current = text;
    onView?.(v);
    // A window popped out moves this element to another document: CodeMirror's styles and selection must follow.
    const ro = new ResizeObserver(() => {
      if (v.root !== el.ownerDocument) v.setRoot(el.ownerDocument);
      v.requestMeasure();
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      if (writes) pen.current?.onLeave?.(v.state.toJSON({ history: historyField }));
      view.current = undefined;
      onView?.(undefined);
      v.destroy();
    };
    // The view is made again when it's another file or its kind changes; new text goes in below.
  }, [name, lang, writes, kind]);

  useEffect(() => {
    const v = view.current;
    if (!v || shown.current === text) return;
    shown.current = text;
    // Only what differs is put in, so the place on screen and the cursor stay.
    const was = v.state.doc.toString(), insert = v.state.toText(text), is = insert.toString(), most = Math.min(was.length, is.length);
    let top = 0, end = 0;
    while (top < most && was[top] === is[top]) top++;
    while (end < most - top && was[was.length - 1 - end] === is[is.length - 1 - end]) end++;
    // Someone else's change isn't the person's to undo; one they chose to take is.
    v.dispatch({ changes: { from: top, to: was.length - end, insert: insert.slice(top, is.length - end) }, annotations: [Transaction.userEvent.of(FROM_OUTSIDE), Transaction.addToHistory.of(!!pen.current?.chosen?.())] });
  }, [text]);

  useEffect(() => {
    const v = view.current, typed = own.current;
    own.current = false;
    if (!v || typed) return;
    v.dispatch({ effects: setMarks.of({ ...(focusLine !== undefined ? { hit: focusLine } : {}), ...(highlight ? { from: highlight[0], to: highlight[1] } : {}) }) });
    if (focusLine === undefined) return;
    const raf = requestAnimationFrame(() => view.current && showLine(view.current, focusLine + 1, false));
    return () => cancelAnimationFrame(raf);
  }, [focusLine, focusKey, highlight?.[0], highlight?.[1], text]);

  useDrawTarget(ink ? inkTarget(ink, () => view.current) : undefined);
  return <div className="code-cm" ref={host} {...(writes ? { [KEPT_FIELD]: "" } : {})} />;
}
