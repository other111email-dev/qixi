/**
 * The English in the source, made translatable while the pages are built (Qixi Q0560). The source stays as it is read:
 *
 *   <button title="Close this window">Delete {n} parts</button>
 *
 * becomes, for the browser only,
 *
 *   <button title={__s("Close this window")}>{__x("Delete {0} parts", n)}</button>
 *
 * where `__s` and `__x` (packages/ui/src/words-jsx.ts) look the English up in the page's dictionary, and give it back as it
 * is where there is none. Pure: the syntax tree comes from Vite's own parser, which the caller passes in. Used by the
 * Vite plugin (plugin.ts) and by the list of what is not translated (list.ts), so the two can't disagree.
 *
 * What is taken: words between tags; the attributes and properties a person reads (`ATTRS`, `PROPS`); the first argument
 * of the calls that show a message (`CALLS`). In each of them also the arms of `a ? "x" : "y"`, `a && "x"`, `"x" + b`,
 * `${…}` and `[a, b].join(" · ")`. Everything else needs `t("…")` (@zhinu/core/words), which the list finds too.
 * What a person typed is a value, never a literal, so it is never translated.
 */

export interface Node { type: string; start: number; end: number; [k: string]: unknown }
export interface Found { text: string; start: number; how: "jsx" | "attr" | "prop" | "call" | "t" }

export const ATTRS = new Set(["title", "aria-label", "aria-description", "aria-valuetext", "aria-roledescription", "aria-placeholder", "placeholder", "alt", "label", "hint", "locked", "note", "empty", "caption", "summary", "heading", "tip", "what", "why", "name"]);
export const PROPS = new Set(["title", "label", "aria", "aria-label", "ariaLabel", "placeholder", "hint", "tip", "tooltip", "short", "where", "group", "note", "description", "line", "caption", "heading", "empty", "help", "badge", "news"]);
export const CALLS = new Set(["toast", "say", "setErr", "setError", "setSaid", "setNote", "setMsg", "setMessage", "setWhy", "setProblem", "chip", "confirm", "alert", "prompt", "notify", "flash", "fail"]);

/** Endings that make an English plural: a translation leaves them out, so nobody has to translate them. */
export const ENDINGS = new Set(["s", "es", "y", "ies", "is", "are", "was", "were", "has", "have", "it", "them", "its", "their", "a ", "an ", "this", "these"]);
/** One word in small letters under these names is a code ("where: "kb""), not something to read. */
const CODES = new Set(["where", "group", "name", "line", "note", "what", "why", "badge", "news", "tip", "empty", "summary"]);
/** Has something to translate: two letters in a row, or one Chinese reader would not know. */
export const isWords = (s: string): boolean => /\p{L}{2}|'s\b/u.test(s.replace(/\{\d+\}/g, ""));

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", hellip: "…", mdash: "—", ndash: "–", times: "×", rarr: "→", larr: "←", middot: "·", deg: "°", micro: "µ", Omega: "Ω", ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’", thinsp: "\u2009" };
export const decode = (s: string): string => s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (m, e: string) => {
  if (e[0] === "#") return String.fromCodePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
  return ENTITIES[e] ?? m;
});

/** What React draws of the words between two tags: lines trimmed, line ends gone. */
export function jsxText(raw: string): string {
  const lines = raw.split(/\r\n|\n|\r/);
  let out = "";
  lines.forEach((l, i) => {
    let x = l.replace(/\t/g, " ");
    if (i > 0) x = x.replace(/^ +/, "");
    if (i < lines.length - 1) x = x.replace(/ +$/, "");
    if (x) out += (out && i > 0 ? " " : "") + x;
  });
  return decode(out);
}

const isNode = (x: unknown): x is Node => !!x && typeof x === "object" && typeof (x as Node).type === "string";
const child = (n: Node, k: string): Node | undefined => (isNode(n[k]) ? (n[k] as Node) : undefined);
const kids = (n: Node, k: string): Node[] => (Array.isArray(n[k]) ? (n[k] as unknown[]).filter(isNode) : []);
const isStr = (n: Node | undefined): n is Node & { value: string } => n?.type === "Literal" && typeof n.value === "string";
const nameOf = (n: Node | undefined): string | undefined => (n?.type === "Identifier" || n?.type === "JSXIdentifier" ? (n.name as string) : isStr(n) ? n.value : undefined);
const unwrap = (n: Node | undefined): Node | undefined => (n && /^(Parenthesized|TSAs|TSSatisfies|TSNonNull)Expression$/.test(n.type) ? unwrap(child(n, "expression")) : n);

/** Draws an element, or nothing: a badge beside a word is no part of the sentence. */
function isElement(n: Node | undefined): boolean {
  const x = unwrap(n);
  if (!x) return false;
  if (x.type === "JSXElement" || x.type === "JSXFragment") return true;
  if (x.type === "LogicalExpression") return isElement(child(x, "right"));
  if (x.type === "ConditionalExpression") return [child(x, "consequent"), child(x, "alternate")].every((a) => isElement(a) || (unwrap(a)?.type === "Literal" && (unwrap(a) as Node).value === null) || nameOf(unwrap(a)) === "undefined");
  return x.type === "CallExpression" && nameOf(child(child(x, "callee") ?? x, "property")) === "map";
}

export interface Options {
  /** Also these texts, wherever they stand in the file (dictionaries' `picked.json`): read, and seen to be only shown. */
  picked?: ReadonlySet<string>;
  /** The key a message is looked up by: itself, or with a place after "||" where the dictionary has one word for this file alone. */
  key?: (text: string) => string;
}

/** The changed code, and every message in it. `code` is undefined when nothing changed. */
export function transformWords(code: string, program: Node, o: Options = {}): { code?: string; found: Found[]; loose: Found[] } {
  const found: Found[] = [], loose: Found[] = [], edits: { at: number; end: number; put: string }[] = [], done = new Set<Node>();
  const key = o.key ?? ((s) => s);
  const say = (text: string, start: number, how: Found["how"]) => (found.push({ text, start, how }), JSON.stringify(key(text)));
  const put = (at: number, end: number, s: string) => edits.push({ at, end, put: s });

  /** A list of codes: none of them is a text. */
  const codes = (n: Node | undefined): void => { const l = unwrap(n) ?? n; if (l?.type === "ArrayExpression") for (const e of kids(l, "elements")) if (isStr(e)) done.add(e); };

  /** A place whose value a person reads. */
  function value(n: Node | undefined, how: Found["how"], inJsxAttr = false): void {
    if (!n || done.has(n)) return;
    switch (n.type) {
      case "Literal":
        if (!isStr(n)) return;
        done.add(n);
        // In an attribute the source has no escapes but HTML's; elsewhere the parser has read them.
        { const text = inJsxAttr ? decode(n.value) : n.value;
          if (!isWords(text) || ENDINGS.has(text.trim())) return;
          put(n.start, n.end, inJsxAttr ? `{__s(${say(text, n.start, how)})}` : `__s(${say(text, n.start, how)})`); }
        return;
      case "TemplateLiteral": {
        done.add(n);
        const quasis = kids(n, "quasis"), ex = kids(n, "expressions");
        const text = quasis.map((q, i) => ((q.value as { cooked: string }).cooked ?? "") + (i < ex.length ? `{${i}}` : "")).join("");
        for (const e of ex) value(e, how);
        if (!isWords(text)) return;
        // `a${b}c` → __s("a{0}c", b): the pieces of text go, what is between them stays where it is.
        put(n.start, ex[0]?.start ?? n.end, `__s(${say(text, n.start, how)}${ex.length ? ", (" : ")"}`);
        ex.forEach((e, i) => put(e.end, ex[i + 1]?.start ?? n.end, i + 1 < ex.length ? "), (" : "))"));
        return;
      }
      case "ConditionalExpression": value(child(n, "consequent"), how); value(child(n, "alternate"), how); return;
      case "LogicalExpression": if (n.operator !== "&&") value(child(n, "left"), how); value(child(n, "right"), how); return;
      case "BinaryExpression": if (n.operator === "+") { value(child(n, "left"), how); value(child(n, "right"), how); } return;
      case "ParenthesizedExpression": case "TSAsExpression": case "TSSatisfiesExpression": case "TSNonNullExpression": value(child(n, "expression"), how); return;
      case "ArrayExpression": for (const e of kids(n, "elements")) value(e.type === "SpreadElement" ? child(e, "argument") : e, how); return;
      case "CallExpression": {
        const c = child(n, "callee"), m = nameOf(child(c ?? n, "property"));
        if (c?.type !== "MemberExpression") return;
        if (m === "join" || m === "filter" || m === "trim" || m === "slice") value(child(c, "object"), how);
        else if (m === "map") { const f = kids(n, "arguments")[0]; if (f?.type === "ArrowFunctionExpression") { const b = child(f, "body"); value(b?.type === "ExpressionStatement" ? child(b, "expression") : b, how); } }
        return;
      }
    }
  }

  /** Words between tags, with what stands among them: one message, so that a translation can put them in its own order. */
  function children(n: Node): void {
    const all = kids(n, "children").filter((c) => !(c.type === "JSXText" && !jsxText(c.value as string)));
    const real = all.filter((c) => !(c.type === "JSXExpressionContainer" && child(c, "expression")?.type === "JSXEmptyExpression"));
    const isText = (c: Node) => c.type === "JSXText" && isWords(jsxText(c.value as string));
    const expr = (c: Node | undefined) => (c?.type === "JSXExpressionContainer" ? child(c, "expression") : c);
    for (const c of real) if (c.type === "JSXExpressionContainer") value(child(c, "expression"), "jsx");
    if (!real.some(isText) || real.some((c) => c.type === "JSXSpreadChild")) return;
    let from = 0, to = real.length;
    const touches = (a: Node | undefined, side: "start" | "end") => { if (a?.type !== "JSXText") return true; const s = jsxText(a.value as string); return side === "start" ? /^\s/.test(s) : /\s$/.test(s); };
    while (from < to && real[from]!.type !== "JSXText" && isElement(expr(real[from])) && !(real[from + 1]?.type === "JSXText" && touches(real[from + 1], "start"))) from++;
    while (to > from && real[to - 1]!.type !== "JSXText" && isElement(expr(real[to - 1])) && !(real[to - 2]?.type === "JSXText" && touches(real[to - 2], "end"))) to--;
    const part = real.slice(from, to);
    if (!part.some(isText)) return;
    let text = "", i = 0;
    for (const c of part) text += c.type === "JSXText" ? jsxText(c.value as string) : `{${i++}}`;
    const first = part[0]!, last = part.at(-1)!, lines = (c: Node) => "\n".repeat((code.slice(c.start, c.end).match(/\n/g) ?? []).length);
    const open = `{${i ? "__x" : "__s"}(${say(text, first.start, "jsx")}`;
    for (const c of all.slice(all.indexOf(first), all.indexOf(last) + 1)) {
      const o1 = c === first ? open : "", o2 = c === last ? ")}" : "";
      if (c.type === "JSXText") put(c.start, c.end, o1 + lines(c) + o2);
      else if (c.type === "JSXExpressionContainer") {
        const e = child(c, "expression")!;
        if (e.type === "JSXEmptyExpression") put(c.start, c.end, lines(c));
        else (put(c.start, e.start, `${o1}, (`), put(e.end, c.end, `${code.slice(e.end, c.end - 1)})${o2}`));
      } else (put(c.start, c.start, `${o1}, `), o2 && put(c.end, c.end, o2));
    }
  }

  const words = (n: Node) => {
    const text = isStr(n) ? n.value : n.type === "TemplateLiteral" ? kids(n, "quasis").map((q, i, a) => (q.value as { cooked: string }).cooked + (i < a.length - 1 ? `{${i}}` : "")).join("") : undefined;
    return text;
  };

  const isCode = (n: Node | undefined, name: string) => CODES.has(name) && isStr(n) && /^[a-z][\w:-]*$/.test(n.value);

  /** `sent`: inside what goes to the server or is no text at all; nothing there is taken. */
  function walk(n: Node, parent?: Node, sent = false): void {
    if (done.has(n) && n.type === "Literal") return;
    switch (n.type) {
      case "ImportDeclaration": case "ExportAllDeclaration": case "TSTypeAliasDeclaration": case "TSInterfaceDeclaration": case "TSTypeAnnotation": case "TSTypeParameterInstantiation": case "TSLiteralType": return;
      case "JSXElement": case "JSXFragment": {
        const tag = nameOf(child(child(n, "openingElement") ?? n, "name"));
        if (tag !== "code" && tag !== "kbd" && tag !== "style" && tag !== "script") children(n);
        break;
      }
      case "JSXAttribute": {
        const a = nameOf(child(n, "name")), v = child(n, "value");
        // A picked text straight in another attribute needs its braces.
        if (a && isStr(v) && !ATTRS.has(a) && o.picked?.has(decode(v.value))) value(v, "attr", true);
        if (a && /^(className|id|key|type|role|data-.*|style|value|ref|href|src|d|viewBox|pattern|tab|testid|inputMode|autoComplete|aria-haspopup)$/.test(a) && v) return walk(v, n, true);
        if (a && v && ATTRS.has(a) && !isCode(v, a)) v.type === "JSXExpressionContainer" ? value(child(v, "expression"), "attr") : value(v, "attr", true);
        break;
      }
      case "Property": {
        const k = nameOf(child(n, "key"));
        if (!sent && k && !n.computed && parent?.type === "ObjectExpression" && PROPS.has(k) && !isCode(child(n, "value"), k)) value(child(n, "value"), "prop");
        break;
      }
      case "CallExpression": {
        const c = child(n, "callee"), f = nameOf(c) ?? (c?.type === "MemberExpression" ? nameOf(child(c, "property")) : undefined), a = kids(n, "arguments")[0];
        if (f === "t" && a) { const s = words(a); if (s !== undefined && a.type === "Literal") { done.add(a); const k = key(s); found.push({ text: s, start: a.start, how: "t" }); if (k !== s) put(a.start, a.end, JSON.stringify(k)); } }
        else if (f && a && CALLS.has(f)) value(a, "call");
        else if (f && isStr(a) && c?.type === "MemberExpression" && /^(has|get|set|delete|includes|indexOf|startsWith|endsWith|split|getItem|setItem)$/.test(f)) done.add(a!);
        if (f === "includes" && c?.type === "MemberExpression") codes(child(c, "object"));
        // Dates and numbers in the browser's own way: in the page's language, where it isn't the browser's.
        if (f && /^toLocale(Date|Time)?String$/.test(f) && c?.type === "MemberExpression") {
          if (!a) put(n.end - 1, n.end - 1, "__l()");
          else if (nameOf(a) === "undefined" || (a.type === "ArrayExpression" && !kids(a, "elements").length)) put(a.start, a.end, "__l()");
        }
        // What goes to the server stays in English: it is kept there, for everybody.
        if (f === "call" || f === "dispatch" || f === "ask" && c?.type === "MemberExpression") { if (c) walk(c, n, sent); for (const x of kids(n, "arguments")) walk(x, n, true); return; }
        break;
      }
      case "VariableDeclarator": {
        // `const LABEL: Record<Kind, string> = { fields: "Fields" }`: a table of words.
        const id = child(n, "id"), v = unwrap(child(n, "init")), type = id && code.slice(id.start, id.end);
        if (type && /^[A-Z][A-Z\d_]+\s*:\s*(Readonly<)?(Partial<)?Record<.*, string>+$/s.test(type) && v?.type === "ObjectExpression") {
          for (const p of kids(v, "properties")) { const x = child(p, "value"); if (isStr(x) && /^[A-Z]|\s/.test(x.value)) value(x, "prop"); else if (x?.type === "TemplateLiteral") value(x, "prop"); }
        }
        break;
      }
      // x["Value"], and fields.has("Value") above: the name something is kept under, never its words.
      case "MemberExpression": { const p = child(n, "property"); if (n.computed && isStr(p)) done.add(p); break; }
      // `["Reference", "Value"] as const`: a list of codes. One that is also shown is looked up where it is shown (`said`).
      case "TSAsExpression": if (code.slice(n.end - 9, n.end).endsWith(" as const")) codes(child(n, "expression")); break;
      case "BinaryExpression": if (/^[!=]==?$/.test(n.operator as string)) for (const s of [child(n, "left"), child(n, "right")]) if (isStr(s)) done.add(s);
        break;
      case "Literal": case "TemplateLiteral": {
        const s = words(n);
        if (s !== undefined && !done.has(n) && !sent && o.picked?.has(s)) { value(n, "prop"); break; }
        if (sent) break;
        // Reads like a sentence or a name on a button, and nothing above took it: for the list, to look at.
        if (s !== undefined && !done.has(n) && /^[A-Z][a-z]+…?$|^[A-Z“][a-z]+.*[a-z]{2}|[a-z]{2,} [a-z]{2,}/.test(s) && !/^(Escape|Enter|Delete|Backspace|Tab|Arrow\w+|Control|Shift|Alt|Meta|Page\w+|Home|End|Error)$|^[\w./:-]+\/|^(M|m)\d|^[.#[]|^\(|px|rgba?\(|^(translate|rotate)/.test(s)) loose.push({ text: s, start: n.start, how: "prop" });
        // "{0} pins", "net {0}": one small word beside what stands in it.
        else if (s !== undefined && !done.has(n) && /^[a-z]{3,} \{0\}|^(\{0\} )?(· )?[a-z]{3,}(\{\d\})?$|\} (and|to|of) \{/.test(s) && s.includes("{0}")) loose.push({ text: s, start: n.start, how: "prop" });
        break;
      }
    }
    for (const k in n) {
      if (k === "parent") continue;
      const v = n[k];
      // `words:` are what a command is also found by, `why:` what is written down with a change.
      const out = sent || (n.type === "Property" && k === "value" && /^(words|why|className|key|id|kind|type|cmd|args|testid|role)$/.test(nameOf(child(n, "key")) ?? "")) || (n.type === "Property" && k === "key");
      if (isNode(v)) walk(v, n, out);
      else if (Array.isArray(v)) for (const x of v) if (isNode(x)) walk(x, n, out);
    }
  }
  walk(program);
  if (!edits.length) return { found, loose };
  // Same place: what closes comes before what opens, an outer opening before an inner one. Edits were made outside in for
  // openings; closings at one place are told apart by the order they were asked for, the inner ones later.
  const order = edits.map((e, i) => ({ ...e, i })).sort((a, b) => a.at - b.at || a.end - b.end || a.i - b.i);
  let out = "", at = 0;
  for (const e of order) {
    if (e.at < at) throw new Error(`words: two changes at one place: ${code.slice(e.at - 40, e.at + 60)}`);
    out += code.slice(at, e.at) + e.put;
    at = e.end;
  }
  return { code: out + code.slice(at), found, loose };
}
