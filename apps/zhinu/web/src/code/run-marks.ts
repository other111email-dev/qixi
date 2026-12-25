/** Breakpoints in the gutter, the line the run is stopped at, and values beside lines, as CodeMirror extensions. */
import { syntaxTree } from "@codemirror/language";
import { type EditorState, type Extension, RangeSetBuilder, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, gutter, GutterMarker, keymap, WidgetType } from "@codemirror/view";
import { valuesBeside } from "./words.ts";
import type { LiveState } from "@zhinu/core";

export interface RunMarks { breaks: readonly number[]; at?: number; vars: LiveState["vars"] }
export const setRunMarks = StateEffect.define<RunMarks>();

class Value extends WidgetType {
  readonly text: string;
  constructor(text: string) { super(); this.text = text; }
  override eq(o: Value) { return o.text === this.text; }
  toDOM(v: EditorView) { return Object.assign(v.dom.ownerDocument.createElement("span"), { className: "code-val", textContent: this.text }); }
}
class Dot extends GutterMarker {
  readonly on: boolean;
  readonly n: number;
  constructor(on: boolean, n: number) { super(); this.on = on; this.n = n; }
  override eq(o: Dot) { return o.on === this.on && o.n === this.n; }
  override toDOM(v: EditorView) {
    return Object.assign(v.dom.ownerDocument.createElement("span"), { className: `code-bp${this.on ? " on" : ""}`, title: `${this.on ? "Remove the breakpoint on" : "Stop the run at"} line ${this.n} (F9)` });
  }
}

/** First line of the function around `line`, by the grammar; the line itself outside any. */
function functionStart(state: EditorState, line: number): number {
  for (let node: ReturnType<ReturnType<typeof syntaxTree>["resolveInner"]> | null = syntaxTree(state).resolveInner(state.doc.line(line).to, -1); node; node = node.parent) if (node.name === "FunctionDefinition") return state.doc.lineAt(node.from).number;
  return line;
}

const field = StateField.define<{ marks: RunMarks; deco: DecorationSet }>({
  create: () => ({ marks: { breaks: [], vars: [] }, deco: Decoration.none }),
  update(v, tr) {
    const marks = tr.effects.reduce((m, e) => (e.is(setRunMarks) ? e.value : m), v.marks);
    if (marks === v.marks && !tr.docChanged) return v;
    const b = new RangeSetBuilder<Decoration>();
    const { doc } = tr.state;
    const at = marks.at !== undefined && marks.at >= 1 && marks.at <= doc.lines ? marks.at : undefined;
    if (at !== undefined) {
      const from = functionStart(tr.state, at);
      const lines: string[] = [];
      for (let n = from; n < at; n++) lines[n - 1] = doc.line(n).text;
      for (const [n, text] of valuesBeside(lines, from, at, marks.vars)) b.add(doc.line(n).to, doc.line(n).to, Decoration.widget({ widget: new Value(text), side: 1 }));
      b.add(doc.line(at).from, doc.line(at).from, Decoration.line({ class: "code-now", attributes: { "aria-current": "true" } }));
    }
    return { marks, deco: b.finish() };
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.deco),
});

export function runMarks(toggle: (line: number) => void): Extension {
  return [
    field,
    gutter({
      class: "code-breaks",
      lineMarker: (v, block) => {
        const n = v.state.doc.lineAt(block.from).number;
        return new Dot(v.state.field(field).marks.breaks.includes(n), n);
      },
      lineMarkerChange: (u) => u.startState.field(field).marks !== u.state.field(field).marks,
      domEventHandlers: { mousedown: (v, block) => (toggle(v.state.doc.lineAt(block.from).number), true) },
    }),
    keymap.of([{ key: "F9", run: (v) => (toggle(v.state.doc.lineAt(v.state.selection.main.head).number), true) }]),
  ];
}
