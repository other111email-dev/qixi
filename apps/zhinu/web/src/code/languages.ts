/**
 * Which colours and folds a file gets (D0529). C, C++ and Arduino sketches and JSON use CodeMirror's own grammars; the
 * rest are small rules of ours: enough to colour and fold a file somebody reads, not to check it. Tokens use the
 * shared `tk-` classes (packages/ui/src/style.css).
 */
import { cppLanguage } from "@codemirror/lang-cpp";
import { jsonLanguage } from "@codemirror/lang-json";
import { foldNodeProp, foldService, StreamLanguage, type StreamParser, syntaxHighlighting } from "@codemirror/language";
import type { EditorState, Extension, Text } from "@codemirror/state";
import { tagHighlighter, tags as t } from "@lezer/highlight";

export type Kind = "c" | "json" | "jsonl" | "spice" | "verilog" | "markdown" | "sexpr" | "text";

const BY_ENDING: [RegExp, Kind][] = [
  [/\.(ino|pde|c|cc|cpp|cxx|h|hh|hpp)$/i, "c"],
  [/\.jsonl$/i, "jsonl"],
  [/\.(json|kicad_pro|kicad_prl)$/i, "json"],
  [/\.(cir|sp|spi|spice|net|lib|sub|mod|ckt)$/i, "spice"],
  [/\.(v|sv|vh|svh)$/i, "verilog"],
  [/\.(md|markdown)$/i, "markdown"],
  [/\.kicad_(sch|sym|pcb|mod|wks|dru)$|(^|\/)(sym|fp)-lib-table$/i, "sexpr"],
];

/** The kind a file's name says, else what the explorer said it is. */
export function kindOf(name: string, lang: "json" | "sexpr" | "text" = "text", text = ""): Kind {
  const byName = BY_ENDING.find(([re]) => re.test(name))?.[1];
  // KiCad's netlists are .net too, and old symbol libraries .lib: s-expressions start with "(".
  if (byName === "spice" && /^\s*\(/.test(text.slice(0, 200))) return "sexpr";
  return byName ?? lang;
}

const NUMBER = /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?[a-zµ%]*/i;

const spice: StreamParser<Record<string, never>> = {
  name: "spice",
  startState: () => ({}),
  token(s) {
    if (s.sol()) {
      if (s.match(/^\s*\*.*/)) return "comment";
      if (s.match(/^\s*\.\w+/)) return "keyword";
      if (s.match(/^\+/)) return "keyword";
      if (s.match(/^[a-z]\S*/i)) return "propertyName";
    }
    if (s.eatSpace()) return null;
    if (s.match(/^[;$].*/)) return "comment";
    if (s.match(/^"[^"]*"?/)) return "string";
    if (s.match(/^[A-Za-z_][\w.]*(?=\s*=)/)) return "variableName.function";
    if (s.match(/^[A-Za-z_/][\w./:#-]*/)) return null;
    if (s.match(NUMBER)) return "number";
    s.next();
    return null;
  },
};

const V_WORDS = /^(module|endmodule|input|output|inout|wire|reg|logic|integer|real|parameter|localparam|assign|always|always_ff|always_comb|initial|begin|end|if|else|case|casez|casex|endcase|default|for|while|repeat|forever|posedge|negedge|or|and|not|function|endfunction|task|endtask|generate|endgenerate|genvar|signed|unsigned)\b/;
const verilog: StreamParser<{ comment: boolean }> = {
  name: "verilog",
  startState: () => ({ comment: false }),
  token(s, st) {
    if (st.comment || s.match("/*")) {
      st.comment = !s.match(/^.*?\*\//);
      if (st.comment) s.skipToEnd();
      return "comment";
    }
    if (s.eatSpace()) return null;
    if (s.match(/^\/\/.*/)) return "comment";
    if (s.match(/^"(?:[^"\\]|\\.)*"?/)) return "string";
    if (s.match(/^\d*\s*'s?[bodh][\da-fxz_?]+/i) || s.match(/^\d[\d_.]*(e[-+]?\d+)?/i)) return "number";
    if (s.match(V_WORDS)) return "keyword";
    if (s.match(/^[$`][\w$]+/)) return "variableName.function";
    if (s.match(/^[A-Za-z_][\w$]*/)) return null;
    s.next();
    return null;
  },
};

const jsonl: StreamParser<Record<string, never>> = {
  name: "jsonl",
  startState: () => ({}),
  token(s) {
    if (s.eatSpace()) return null;
    if (s.match(/^"(?:[^"\\]|\\.)*"(?=\s*:)/)) return "propertyName";
    if (s.match(/^"(?:[^"\\]|\\.)*"?/)) return "string";
    if (s.match(/^-?\d+(\.\d+)?(e[-+]?\d+)?/i)) return "number";
    if (s.match(/^(true|false|null)\b/)) return "atom";
    s.next();
    return null;
  },
};

const sexpr: StreamParser<{ head: boolean }> = {
  name: "sexpr",
  startState: () => ({ head: false }),
  token(s, st) {
    if (s.eatSpace()) return null;
    if (s.eat("(")) return (st.head = true), null;
    const head = st.head;
    st.head = false;
    if (s.match(/^"(?:[^"\\]|\\.)*"?/)) return "string";
    if (s.match(/^-?\d+(\.\d+)?(?=[\s()]|$)/)) return "number";
    if (s.match(/^[^\s()"]+/)) return head ? "propertyName" : /^(yes|no)$/.test(s.current()) ? "atom" : null;
    s.next();
    return null;
  },
};

const markdown: StreamParser<{ fence: boolean }> = {
  name: "markdown",
  startState: () => ({ fence: false }),
  token(s, st) {
    if (s.sol()) {
      if (s.match(/^\s*(```|~~~).*/)) return (st.fence = !st.fence), "keyword";
      if (st.fence) return s.skipToEnd(), "string";
      if (s.match(/^#{1,6}\s.*/)) return "propertyName";
      if (s.match(/^\s*([-*+]|\d+[.)])\s/)) return "keyword";
      if (s.match(/^\s*>.*/)) return "comment";
    }
    if (s.match(/^`[^`]+`/)) return "string";
    if (s.match(/^!?\[[^\]]*\]\([^)]*\)/)) return "variableName.function";
    if (s.match(/^\*\*[^*]+\*\*/)) return "propertyName";
    if (s.match(/^<!--.*?(-->|$)/)) return "comment";
    s.next();
    s.eatWhile(/[^`![*<]/);
    return null;
  },
};

// ---------- Folds for the languages without a grammar ----------

/** Folds by what opens and closes: from the end of line `n` to the end of the line that closes it. 1-based lines. */
type Folds = Map<number, number>;
const cache = new WeakMap<Text, Map<Kind, Folds>>();

export function foldsOf(doc: Text, kind: Kind): Folds {
  let kinds = cache.get(doc);
  if (!kinds) cache.set(doc, (kinds = new Map()));
  let f = kinds.get(kind);
  if (!f) kinds.set(kind, (f = findFolds(doc, kind)));
  return f;
}

function findFolds(doc: Text, kind: Kind): Folds {
  const out: Folds = new Map();
  const open: { line: number; level: number }[] = [];
  const add = (from: number, to: number) => to > from && !out.has(from) && out.set(from, to);
  let comment = 0;
  let block = 0;
  let fence = 0;
  let n = 0;
  for (const line of doc.iterLines()) {
    n++;
    if (kind === "spice") {
      if (/^\s*\*/.test(line)) comment ||= n;
      else {
        if (comment && n - comment >= 3) add(comment, n - 1);
        comment = 0;
      }
      if (/^\s*\.(subckt|control)\b/i.test(line)) open.push({ line: n, level: 0 });
      else if (/^\s*\.(ends|endc)\b/i.test(line)) add(open.pop()?.line ?? n, n);
    } else if (kind === "verilog") {
      if (block) {
        if (line.includes("*/")) add(block, n), (block = 0);
        continue;
      }
      const code = line.replace(/\/\*.*?\*\//g, "").replace(/\/\/.*/, "").replace(/"(?:[^"\\]|\\.)*"/g, "");
      if (code.includes("/*")) block = n;
      for (const m of code.replace(/\/\*.*/, "").matchAll(/\b(module|begin|case[zx]?|function|task|generate|end(?:module|case|function|task|generate)?)\b/g)) {
        if (m[1]!.startsWith("end")) add(open.pop()?.line ?? n, n);
        else open.push({ line: n, level: 0 });
      }
    } else if (kind === "sexpr") {
      // KiCad writes a list's closing bracket on its own line, so counting brackets outside strings finds each list's end.
      const code = line.includes('"') ? line.replace(/"(?:[^"\\]|\\.)*"/g, "") : line;
      for (let i = 0; i < code.length; i++) {
        const c = code.charCodeAt(i);
        if (c === 40) open.push({ line: n, level: 0 });
        else if (c === 41) add(open.pop()?.line ?? n, n);
      }
    } else if (kind === "markdown") {
      if (/^\s*(```|~~~)/.test(line)) {
        if (fence) add(fence, n), (fence = 0);
        else fence = n;
      } else if (!fence) {
        const level = /^(#{1,6})\s/.exec(line)?.[1]!.length;
        if (level) {
          while (open.length && open[open.length - 1]!.level >= level) add(open.pop()!.line, n - 1);
          open.push({ line: n, level });
        }
      }
    }
  }
  if (kind === "spice" && comment && n - comment >= 2) add(comment, n);
  if (kind === "markdown") for (const o of open) add(o.line, n);
  return out;
}

const folding = (kind: Kind): Extension =>
  foldService.of((state: EditorState, from: number) => {
    const line = state.doc.lineAt(from);
    const end = foldsOf(state.doc, kind).get(line.number);
    return end ? { from: line.to, to: state.doc.line(end).to } : null;
  });

/** Block comments fold from the end of their first line, so what it says stays readable. */
const sketch = cppLanguage.configure({
  props: [foldNodeProp.add({
    BlockComment: (node, state) => {
      const first = state.doc.lineAt(node.from);
      return node.to > first.to ? { from: first.to, to: node.to } : null;
    },
  })],
});

const LANGUAGES: Record<Kind, Extension> = {
  c: sketch,
  json: jsonLanguage,
  jsonl: StreamLanguage.define(jsonl),
  spice: [StreamLanguage.define(spice), folding("spice")],
  verilog: [StreamLanguage.define(verilog), folding("verilog")],
  markdown: [StreamLanguage.define(markdown), folding("markdown")],
  sexpr: [StreamLanguage.define(sexpr), folding("sexpr")],
  text: [],
};

const colours = syntaxHighlighting(tagHighlighter([
  { tag: [t.comment, t.lineComment, t.blockComment], class: "tk-com" },
  { tag: [t.string, t.character, t.special(t.string)], class: "tk-str" },
  { tag: [t.number, t.integer, t.float], class: "tk-num" },
  { tag: [t.keyword, t.controlKeyword, t.definitionKeyword, t.modifier, t.typeName, t.standard(t.typeName), t.processingInstruction, t.propertyName], class: "tk-key" },
  { tag: [t.atom, t.bool, t.null, t.function(t.variableName), t.function(t.definition(t.variableName)), t.function(t.propertyName)], class: "tk-kw" },
]));

export const languageOf = (kind: Kind): Extension => [LANGUAGES[kind], colours];
