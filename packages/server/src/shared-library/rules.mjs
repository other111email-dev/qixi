// The shared parts library's rules, in one place (CC0-1.0, like everything here).
//
// Used by tools/check.mjs (every pull request) and, as an exact copy, by Qixi before it takes a shared part. No
// dependencies but part-classes.mjs beside it and no Node APIs: the caller gives the files, this says what is wrong with them. Nothing is run here.
//
// Allow lists wherever possible: what isn't known is refused, with the reason in plain words.

import { CHAPTERS, CHAPTER_OF_LAYOUT, CHAPTER_OF_QUANTITY, CHAPTER_OF_RATING, compareClass, nearest, PART_CLASSES, partClassOf, TOPICS } from "./part-classes.mjs";

/** The library folder's format: Qixi's library format (`parts/README.md`, schemaVersion). */
export const LIBRARY_FORMAT = 11;
/** datasheet.jsonl's schemaVersion. */
export const DATASHEET_SCHEMA = 6;
/** What is public today: parts of these are still taken as they are (`opts.released`), and nothing between them and now ever was public. */
const PUBLIC = { library: 9, datasheet: 4 };
/** The library's name, in every id. Fixed: another name could give a shared part the id of a part someone already has. */
export const LIBRARY_NAME = "shared";

/**
 * Size limits in bytes. Chosen, not derived: each is about twice (STEP, 3D records) or five times (the small files)
 * the largest file of the first three parts, measured 2026-12-22 (STEP 4,428,656; 3d.jsonl 1,046,729; entry.json
 * 51,768; datasheet.jsonl 13,346; README 2,994; model 680). Raise one when a real part needs it.
 */
export const LIMITS = {
  step: 9_000_000,
  records: 2_100_000,
  small: 260_000,
  model: 64_000,
  part: 16_000_000,
  filesPerPart: 200,
  /** Letters in a statement said in words. */
  /** A fact that doesn't fit the format yet, whole and in your own words. */
  misfit: 2000,
  statement: 400,
  checksPerModel: 200,
  /** Objects and lists inside each other; the deepest in the first three parts is 6. */
  depth: 40,
};

const SEG = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,79}$/;
const RESERVED = new Set(["models", "functions", "cells", "views", "knowledge", "history", "releases", "derived"]);
const WINDOWS = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;
const ENTRY = /^[a-z0-9][a-z0-9._-]{0,47}$/;

/**
 * Every file a part may have: the one list of its views and their files. A `<name>` stands for any name. CONTRIBUTING.md's
 * table, the folders Qixi's Library window shows and the allow list below are this list, or a test fails where they differ.
 * `waits`: the file has a place and kinds, and isn't taken before the named decision of Qixi's is settled.
 * It is part of the format: see FORMATS.
 */
export const PART_FILES = [
  { path: "README.md", limit: LIMITS.small, kind: "readme", needed: "yes", holds: 'id, maker, who made it, its history, and "Known gaps"' },
  { path: "views/symbol/symbol.json", limit: LIMITS.small, kind: "symbol", needed: "yes", holds: "the schematic symbol" },
  { path: "views/layout/footprint.json", limit: LIMITS.small, kind: "footprint", needed: "if it goes on a board", holds: "a footprint's name, or settings for one of Qixi's generators" },
  { path: "views/models/<name>/entry.json", limit: LIMITS.small, kind: "entry", needed: "no", holds: "about a SPICE model: its checks against the datasheet, and their results" },
  { path: "views/models/<name>/<name>.lib", limit: LIMITS.model, kind: "model", needed: "with entry.json", holds: "the SPICE subcircuit" },
  { path: "views/datasheet/datasheet.jsonl", limit: LIMITS.small, kind: "datasheet", needed: "yes", holds: "what the maker's documents say, each fact with its page" },
  { path: "views/datasheet/data/<name>.csv", limit: LIMITS.small, kind: "csv", needed: "no", holds: "curves and tables that `datasheet.jsonl` names" },
  { path: "views/datasheet/registers.jsonl", limit: LIMITS.small, kind: "registers", needed: "no", holds: "registers, commands and sequences", waits: "Q0594" },
  { path: "views/3d/model3d.json", limit: LIMITS.small, kind: "model3d", needed: "no", holds: "which 3D shape, and who made it" },
  { path: "views/3d/connect.json", limit: LIMITS.small, kind: "connect", needed: "no", holds: "where other parts join it" },
  { path: "views/3d/3d.jsonl", limit: LIMITS.records, kind: "records", needed: "no", holds: "the 3D shape made in Qixi" },
  { path: "views/3d/imported/<name>.step", limit: LIMITS.step, kind: "step", needed: "no", holds: "the shape as a STEP file" },
  { path: "views/assembly/assembly.jsonl", limit: LIMITS.records, kind: "records", needed: "no", holds: "how its pieces go together" },
];
const LAYOUT = PART_FILES.filter((f) => !f.waits).map((f) => [filePattern(f.path), f.limit, f.kind]);
function filePattern(path) {
  return new RegExp(`^${path.replace(/[.]/g, "\\.").replaceAll("<name>", "[^/]+")}$`);
}
/** The folders under views/, in the order Qixi's Library window shows them (its words for them are Qixi's: view-kinds.ts). */
export const VIEWS = [...new Set(PART_FILES.filter((f) => f.path.startsWith("views/")).map((f) => f.path.split("/")[1]))];

/** Why a file outside the layout is refused, for the kinds people are likely to add. */
function whyNotAllowed(path) {
  if (/\.pdf$/i.test(path)) return ["maker-pdf", "a maker's PDF belongs to the maker: give its address, revision and sha256 in datasheet.jsonl instead"];
  if (/\.(kicad_(mod|sym|pcb|sch|pro|dru|wks)|pretty)(\/|$)/i.test(path)) return ["kicad-file", "KiCad files aren't part of the format: name a KiCad footprint in footprint.json, or give a generator's settings"];
  if (/\.(js|mjs|cjs|ts|py|pyc|sh|bash|bat|cmd|ps1|exe|dll|so|dylib|cm|osdi|jar|rb|pl|wasm|app|msi|deb|lnk|desktop)$/i.test(path)) return ["program", "a program: a part holds data only"];
  if (/\.(zip|gz|xz|zst|7z|rar|tar|tgz)$/i.test(path)) return ["archive", "an archive: its content can't be checked"];
  const inside = path.split("/").slice(1).join("/"), later = PART_FILES.find((f) => f.waits && filePattern(f.path).test(inside));
  if (later) return ["layout", `the library doesn't take this file yet (Qixi's ${later.waits})`];
  if (/^[^/]+\/knowledge(\/|$)/.test(path)) return ["layout", "what people found out about a part isn't taken yet: its kinds of record aren't settled (Qixi's Q0595)"];
  const view = /^[^/]+\/views\/([^/]+)\//.exec(path)?.[1];
  if (view && !VIEWS.includes(view)) return ["layout", `"${view.slice(0, 40)}" is no view of a part; the views are ${VIEWS.join(", ")}`];
  return ["layout", "not a file of the part format (see CONTRIBUTING.md, 'What is in a part')"];
}

// ---------- Text ----------

// Direction overrides and invisible characters can make text read differently from what it is.
const HIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u00AD\u061C\u115F\u1160\u180E\u200B-\u200F\u2028\u2029\u202A-\u202E\u2060-\u206F\u3164\uFEFF\uFFA0\uFFF9-\uFFFB\u{E0000}-\u{E0FFF}]/u;

function decode(bytes) {
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return { why: "not UTF-8 text" };
  }
  if (HIDDEN.test(text)) return { why: "has control or invisible characters" };
  if (/\r(?!\n)/.test(text)) return { why: "has a lone carriage return" };
  return { text };
}

/**
 * Paths, keys and addresses that must not be in a shared file. A file can be megabytes of one letter, so none of these
 * (nor any pattern here) may start a long run again at every character.
 */
const PRIVATE = [
  [/(^|[^A-Za-z0-9_.])\/(home|Users|Volumes|private|root|mnt|media|tmp|etc|usr|var|opt|srv|proc)\/[^\s"']/, "a path on someone's computer"],
  [/(^|[^A-Za-z0-9])[A-Za-z]:[\\/]{1,2}[^\s/\\]/, "a path on someone's computer"],
  [/(^|[\s"'(=])(~\/|\\\\[A-Za-z0-9])/, "a path on someone's computer"],
  [/\bfile:/i, "a file: address"],
  [/\$\{|\$ENV|%[A-Z]+%/, "a path with a variable in it"],
  [/(^|[\s"'/\\(=])\.\.[/\\]/, "a path that leaves the folder"],
  [/[A-Za-z0-9._%+-]@[A-Za-z0-9-]{1,63}\.[A-Za-z]{2,}/, "an email address"],
  [/\b(sk-ant-|ghp_|github_pa[t]_|xox[baprs]-|AKIA[0-9A-Z]{12}|AIza[0-9A-Za-z_-]{30})/, "an access key"],
  [/BEGIN ([A-Z]{1,20} ){0,4}PRIVATE KEY/, "a private key"],
  [/\b(session|local)_[0-9a-f]{8}-[0-9a-f]{4}-/i, "a chat session's id"],
];
const privateIn = (text) => PRIVATE.find(([re]) => re.test(text))?.[1];
const webAddress = (u) => typeof u === "string" && /^https?:\/\/[A-Za-z0-9.-]+(:\d+)?(\/[^\s"'<>\\]*)?$/.test(u);

// ---------- README front matter: the plain YAML Qixi writes, and nothing else ----------

class FrontMatterError extends Error {}

function scalar(s, line) {
  if (s === "[]") return [];
  if (s === "{}") return {};
  if (s.startsWith('"')) {
    try {
      const v = JSON.parse(s);
      if (typeof v === "string") return v;
    } catch { /* below */ }
    throw new FrontMatterError(`line ${line}: a quoted text that doesn't end on its line`);
  }
  if (s.startsWith("'")) {
    if (!/^'([^']|'')*'$/.test(s)) throw new FrontMatterError(`line ${line}: a quoted text that doesn't end on its line`);
    return s.slice(1, -1).replace(/''/g, "'");
  }
  if (/^[&*!|>%@`{}[\],#?]|^-( |$)|: | #|:$/.test(s)) throw new FrontMatterError(`line ${line}: only plain values, lists and maps (no anchors, tags, blocks or comments)`);
  if (s === "true") return true;
  if (s === "false") return false;
  if (s === "null" || s === "~") return null;
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  // YAML reads these as numbers or nothing too; Qixi's reader and this one must never see two different values.
  if (/^([-+]?(\.?\d[\d_]*\.?\d*(e[-+]?\d+)?|0x[\da-f]+|0o[0-7]+|\.inf)|\.nan|null|true|false)$/i.test(s)) throw new FrontMatterError(`line ${line}: write "${s}" in quotes`);
  return s;
}

/** The front matter and the text after it. Throws FrontMatterError for YAML beyond maps, lists and one-line values. */
export function frontMatter(text) {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text.replace(/\r\n/g, "\n"));
  if (!m) throw new FrontMatterError("no front matter (--- … ---) at the top");
  const lines = m[1].split("\n").map((raw, i) => ({ raw, n: i + 2, indent: raw.length - raw.trimStart().length, s: raw.trim() })).filter((l) => l.s);
  for (const l of lines) if (/\t/.test(l.raw)) throw new FrontMatterError(`line ${l.n}: a tab`);
  let i = 0;
  const KEY = /^("(?:[^"\\]|\\.)*"|[A-Za-z0-9_.+/ -]*[A-Za-z0-9_.+/-]):(?: (.*))?$/;
  function block(indent) {
    if (lines[i].s === "-" || lines[i].s.startsWith("- ")) {
      const out = [];
      while (i < lines.length && lines[i].indent === indent && (lines[i].s === "-" || lines[i].s.startsWith("- "))) {
        const l = lines[i], rest = l.s.slice(1).trim();
        if (rest && KEY.test(rest) && !/^["']/.test(rest)) {
          // A map whose first key is on the dash's line: read it as if it stood on its own line.
          const at = l.raw.indexOf("-") + 1 + (l.s.slice(1).length - l.s.slice(1).trimStart().length);
          lines[i] = { ...l, indent: at, s: rest };
          out.push(block(at));
        } else if (rest) {
          out.push(scalar(rest, l.n));
          i++;
        } else {
          i++;
          if (i >= lines.length || lines[i].indent <= indent) throw new FrontMatterError(`line ${l.n}: an empty list item`);
          out.push(block(lines[i].indent));
        }
      }
      return out;
    }
    const out = Object.create(null);
    while (i < lines.length && lines[i].indent === indent) {
      const l = lines[i], k = KEY.exec(l.s);
      if (!k) throw new FrontMatterError(`line ${l.n}: not "name: value"`);
      const key = k[1].startsWith('"') ? JSON.parse(k[1]) : k[1];
      if (key in out || key === "__proto__") throw new FrontMatterError(`line ${l.n}: ${key} is there twice`);
      i++;
      if (k[2]) out[key] = scalar(k[2].trim(), l.n);
      else {
        const next = lines[i];
        const deeper = next && (next.indent > indent || (next.indent === indent && /^-( |$)/.test(next.s)));
        out[key] = deeper ? block(next.indent) : null;
      }
    }
    if (i < lines.length && lines[i].indent > indent) throw new FrontMatterError(`line ${lines[i].n}: indented more than the line before`);
    return out;
  }
  const fm = lines.length ? block(lines[0].indent) : {};
  if (i < lines.length || Array.isArray(fm)) throw new FrontMatterError(`line ${lines[i]?.n ?? 2}: not a plain list of "name: value"`);
  return { fm, body: text.replace(/\r\n/g, "\n").slice(m[0].length) };
}

// ---------- SPICE ----------
//
// What ngspice runs from a file it includes (read in ngspice 47's source, tried with ngspice 47 on 2026-12-22):
// - `.control` … `.endc` blocks are commands, and commands reach the shell (`shell`, com_shell.c) and files;
// - a line starting `*#` is a command anywhere, also outside `.control` (frontend/inp.c, inp_spsource); a line starting
//   `##` is turned into one (frontend/inpcom.c, inp_stripcomments_line), also after a byte order mark or after `.end`;
// - a first line `*ng_script` makes every line a command (frontend/inpcom.c, inp_read);
// - `.include`, `.inc`, `.lib` read other files; the code models filesource, table2d, table3d, d_source, d_state read
//   files and d_process starts a program (xspice/icm/*/ifspec.ifs); a V source can read a sound `file` (vsrc.c);
// - N elements and OSDI load compiled code.
// So: an allow list of cards, elements and model types, and none of the characters those tricks need.

const CARDS = /^\.(subckt|ends|param|func|model|if|elseif|else|endif|ic)\b/i;
const OPTION = /^\.options?(\s+(reltol|abstol|vntol|chgtol|trtol|gmin|method|maxord|itl1|itl2|itl4|temp|tnom)\s*=\s*[\w.+-]+)+$/i;
const ELEMENT = /^[abcdefghijklmoqrstvwxz][\w.+#-]*\s/i;
const MODEL_TYPES = new Set((
  "r c l sw csw d npn pnp njf pjf nmf pmf nmos pmos vdmos vdmosn vdmosp urc ltra " +
  "adc_bridge dac_bridge bidi_bridge d_buffer d_inverter d_and d_nand d_or d_nor d_xor d_xnor d_tristate d_open_c d_open_e d_pullup d_pulldown " +
  "d_dff d_jkff d_tff d_srff d_dlatch d_srlatch d_fdiv d_ram d_lut d_genlut d_osc d_pwm gain summer mult divide limit climit pwl int d_dt s_xfer " +
  "slew hyst ilimit sine triangle square oneshot aswitch zener core lcouple capacitor inductor memristor potentiometer sidiode pswitch"
).split(" "));

/**
 * Why SPICE text is refused; undefined when it isn't. `model`: it is a part's model, which ngspice reads into the circuit of
 * whoever uses it, so everything in it must be inside one .subckt; a check's bench is a circuit of its own.
 */
export function spiceProblem(text, { model = false } = {}) {
  const logical = [];
  for (const [i, raw] of text.split(/\r\n|\r|\n/).entries()) {
    const at = `line ${i + 1}`;
    const l = raw.trim();
    if (!l) continue;
    if (l.startsWith("#")) return `${at}: a line can't start with # (ngspice can run it as a command); comments start with *`;
    if (/^\*\s*#/.test(l) || /^\*\s*ng_script/i.test(l)) return `${at}: ngspice runs this comment as a command`;
    if (l.startsWith("*")) {
      if (/copyright|all rights reserved|proprietary|confidential|encrypted/i.test(l)) return `${at}: this looks like a vendor's model; only models you may give away under CC0`;
      continue;
    }
    if (/[`\\]/.test(l)) return `${at}: no backquotes or backslashes (ngspice gives them a meaning of their own)`;
    if (/\b\w*file\w*\b/i.test(l)) return `${at}: no "file" in a model: it must not read other files`;
    if (l.replace(/"[01]+"/g, "").includes('"')) return `${at}: no quoted text (only a table of 0 and 1 for a logic model)`;
    if (l.startsWith("+")) {
      if (!logical.length) return `${at}: a + line with nothing before it`;
      logical[logical.length - 1].text += ` ${l.slice(1).trim()}`;
    } else logical.push({ text: l, at });
  }
  let depth = 0, subckts = 0;
  for (const { text: l, at } of logical) {
    if (/^\.subckt\b/i.test(l)) {
      if (!depth && ++subckts > 1 && model) return `${at}: a second .subckt; put a helper inside the model's own, so it can't replace someone else's`;
      // ngspice ties a port called gnd to the circuit's node 0, whatever is wired to it: wrong as soon as that pin isn't at 0 V.
      if (model && l.split(/\s+/).slice(2).some((t) => /^gnd$/i.test(t))) return `${at}: a port called gnd: ngspice ties it to node 0 whatever it's wired to; call it vss or com`;
      depth++;
    } else if (model && !depth) return `${at}: "${l.slice(0, 40)}" is outside the .subckt, so it would change the circuit of whoever uses the model`;
    else if (model && /^\.options?\b/i.test(l)) return `${at}: no .options in a model: they change the whole simulation of whoever uses it`;
    else if (/^\.ends\b/i.test(l)) depth = Math.max(0, depth - 1);
    if (l.startsWith(".")) {
      if (!CARDS.test(l) && !OPTION.test(l)) {
        const card = l.split(/\s/)[0];
        if (/^\.(control|endc)/i.test(card)) return `${at}: no ${card} blocks (they are commands, and commands reach files and the shell)`;
        if (/^\.(inc|lib)/i.test(card)) return `${at}: no ${card}: a model must hold everything it needs`;
        return `${at}: ${card} isn't allowed here (allowed: .subckt .ends .param .func .model .if .elseif .else .endif .ic .options)`;
      }
      if (/^\.model\b/i.test(l)) {
        // The name is a plain one: ngspice also ends a name at , = and ), so "x,type" would hide the type.
        const type = /^\.model\s+[\w.+-]+\s+([A-Za-z_]\w*)\s*(\(|$|\w+\s*=)/i.exec(l)?.[1]?.toLowerCase();
        if (!type || !MODEL_TYPES.has(type)) return `${at}: model type ${type ?? "?"} isn't on the list of built-in types that read no files and start no programs`;
      }
    } else if (!ELEMENT.test(l)) return `${at}: "${l.slice(0, 40)}" isn't a circuit element`;
  }
  if (depth) return "a .subckt without its .ends";
  return undefined;
}

const NUM = "[-+]?[\\w.+-]+";
const ANALYSIS = new RegExp(`^(op|dc \\w+( ${NUM}){3}( \\w+( ${NUM}){3})?|ac (dec|oct|lin)( ${NUM}){3}|tran( ${NUM}){2,4})$`, "i");
export const analysisProblem = (a) => (typeof a === "string" && ANALYSIS.test(a) ? undefined : "an analysis is one line: op, dc <source> <start> <stop> <step>, ac dec|oct|lin <n> <f1> <f2>, or tran <step> <stop>");
export const vectorProblem = (v) => (typeof v === "string" && /^[A-Za-z0-9_ ().,+\-*/#:^]{1,200}$/.test(v) ? undefined : "a vector is one line of names, numbers and ( ) , + - * / ^ # :");

/** FNV-1a, 64 bit, over UTF-16 code units, as Qixi hashes a model and its checks. */
export function fnv1a64(s) {
  let h = 0xcbf29ce484222325n;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h = BigInt.asUintN(64, (h ^ BigInt(c & 0xff)) * 0x100000001b3n);
    h = BigInt.asUintN(64, (h ^ BigInt(c >> 8)) * 0x100000001b3n);
  }
  return h.toString(16).padStart(16, "0");
}
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
/** The hash a model's `validation` carries: the text, the checks (Qixi's key order) and what names it. */
export function modelHash(doc, text) {
  const checks = doc.checks.map((c) => ({
    ...pick(c, ["id", "quantity", "unit", "bench", "analysis"]),
    measure: pick(c.measure, ["kind", "vector", "level"]),
    points: c.points.map((p) => pick({ ...p, from: p.from ?? "datasheet" }, ["x", "expect", "rel", "abs", "bound", "from", "where"])),
  }));
  return fnv1a64(`${text}\n--checks--\n${JSON.stringify(checks)}\n${doc.form}|${doc.name}|${doc.ports.join(",")}|${doc.vaParams ?? ""}`);
}

// ---------- KiCad's own drawings ----------
//
// KiCad's symbols, footprints and 3D models are CC-BY-SA 4.0, so they can't be given under CC0. tools/kicad-fingerprints.txt
// holds a short hash of each KiCad 9 symbol's drawing and each 3D model's points (not the drawings). It finds copies that were
// moved, turned, mirrored, renamed or whose lines were split; a drawing that was really changed is not found.

const EPS = 0.005;
const mm = (v) => Math.round(v * 1000 + 1e-6);

/** Lines on the same straight line that touch or overlap become one, so a split line reads like a whole one. */
function mergeLines(lines) {
  const groups = [];
  for (const [ax, ay, bx, by] of lines) {
    const len = Math.hypot(bx - ax, by - ay);
    if (len < EPS) continue;
    let dx = (bx - ax) / len, dy = (by - ay) / len;
    if (dx < -1e-6 || (Math.abs(dx) <= 1e-6 && dy < 0)) [dx, dy] = [-dx, -dy];
    const off = ax * dy - ay * dx, s = [ax * dx + ay * dy, bx * dx + by * dy].sort((p, q) => p - q);
    const g = groups.find((x) => Math.abs(x.dx * dy - x.dy * dx) < 1e-4 && Math.abs(x.off - off) < EPS);
    if (g) g.spans.push(s);
    else groups.push({ dx, dy, off, spans: [s] });
  }
  const out = [];
  for (const { dx, dy, off, spans } of groups) {
    spans.sort((a, b) => a[0] - b[0]);
    let cur = [...spans[0]];
    const put = () => out.push([cur[0] * dx + off * dy, cur[0] * dy - off * dx, cur[1] * dx + off * dy, cur[1] * dy - off * dx]);
    for (const s of spans.slice(1)) {
      if (s[0] <= cur[1] + EPS) cur[1] = Math.max(cur[1], s[1]);
      else (put(), (cur = [...s]));
    }
    put();
  }
  return out;
}

const P = (p) => [Number(p.x), Number(p.y)];
/** One symbol unit's drawing as a short hash, the same however it is moved, turned or mirrored; a plain box counts with its pins. */
export function symbolFingerprint(graphics, pins) {
  const lines = [], other = [];
  for (const g of graphics) {
    if (g.kind === "polyline") for (let i = 1; i < g.pts.length; i++) lines.push([...P(g.pts[i - 1]), ...P(g.pts[i])]);
    else if (g.kind === "rect") {
      const [x0, y0] = P(g.a), [x1, y1] = P(g.b);
      lines.push([x0, y0, x1, y0], [x1, y0, x1, y1], [x1, y1, x0, y1], [x0, y1, x0, y0]);
    } else if (g.kind === "circle") other.push(["c", [P(g.center)], Number(g.radius)]);
    else if (g.kind === "arc") other.push(["a", [P(g.start), P(g.mid), P(g.end)], 0]);
    else if (g.kind === "bezier") other.push(["b", g.pts.map(P), 0]);
  }
  const merged = mergeLines(lines);
  const box = merged.length === 4 && !other.length && merged.every(([ax, ay, bx, by]) => Math.abs(ax - bx) < EPS || Math.abs(ay - by) < EPS);
  const plain = box || merged.length + other.length <= 1;
  if (plain && !pins.length) return undefined;
  const shapes = [...merged.map(([ax, ay, bx, by]) => ["l", [[ax, ay], [bx, by]], 0]), ...other];
  if (plain) for (const p of pins) shapes.push([`p${p.number}|${p.name === "~" ? "" : p.name}`, [P(p.at)], Number(p.length)]);
  if (shapes.some(([, pts, r]) => !Number.isFinite(r) || pts.some((p) => !p.every(Number.isFinite)))) return undefined;
  let best;
  for (let k = 0; k < 8; k++) {
    const turn = ([x, y]) => [[x, y], [-x, y], [x, -y], [-x, -y], [y, x], [-y, x], [y, -x], [-y, -x]][k];
    const t = shapes.map(([n, pts, r]) => [n, pts.map(turn), r]);
    let minX = Infinity, minY = Infinity;
    for (const [, pts, r] of t) for (const [x, y] of pts) (minX = Math.min(minX, x - r)), (minY = Math.min(minY, y - r));
    const s = t.map(([n, pts, r]) => {
      const q = pts.map(([x, y]) => `${mm(x - minX)},${mm(y - minY)}`);
      if (n === "a" && q[2] < q[0]) q.reverse();
      return `${n} ${n === "l" ? q.sort().join(" ") : q.join(" ")} ${mm(r)}`;
    }).sort().join(";");
    if (best === undefined || s < best) best = s;
  }
  return fnv1a64(best).slice(0, 12);
}

/** Each drawing of a Qixi symbol.json (every unit and style) with its pins. */
export function symbolDrawings(json) {
  const sym = json.symbol ?? {}, pins = sym.pins ?? [];
  const all = [["", sym.graphics ?? []], ...Object.entries(json.styles ?? {}).map(([k, s]) => [k, s.graphics ?? []])];
  const units = [...new Set([...pins, ...all.flatMap(([, g]) => g)].map((x) => x.unit ?? 1).filter((u) => u > 0))];
  const of = (list, u) => list.filter((x) => (x.unit ?? 1) === u || x.unit === 0);
  return all.flatMap(([style, g]) => (units.length ? units : [1]).map((u) => ({ style, unit: u, graphics: of(g, u), pins: of(pins, u) })));
}

/** A STEP file's points as a short hash, the same wherever the shape was moved; undefined for very few points. */
export function stepFingerprint(text) {
  const pts = [];
  const re = /CARTESIAN_POINT\s*\(\s*'[^']*'\s*,\s*\(\s*([-+\d.Ee]+)\s*,\s*([-+\d.Ee]+)\s*,\s*([-+\d.Ee]+)\s*\)/g;
  for (let m; (m = re.exec(text)); ) pts.push([Number(m[1]), Number(m[2]), Number(m[3])]);
  if (pts.length < 20) return undefined;
  const min = [0, 1, 2].map((k) => pts.reduce((a, p) => Math.min(a, p[k]), Infinity));
  const keys = [...new Set(pts.map((p) => p.map((v, k) => mm(v - min[k])).join(",")))].sort();
  return fnv1a64(keys.join(";")).slice(0, 12);
}

/** tools/kicad-fingerprints.txt as maps. */
export function readFingerprints(text) {
  const out = { libraries: new Set(), symbols: new Map(), models: new Map() };
  for (const l of text.split("\n")) {
    const [kind, a, ...rest] = l.split(" ");
    if (kind === "lib") out.libraries.add(a);
    else if (kind === "sym") out.symbols.set(a, rest.join(" "));
    else if (kind === "step") out.models.set(a, rest.join(" "));
  }
  return out;
}

// ---------- The check ----------

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const SYMBOL_KEYS = new Set(["libId", "fields", "power", "unitCount", "pins", "graphics", "pinNames", "pinNumbersHidden"]);
const ENTRY_KEYS = new Set("aliases cell checks corners datasheet default entry file form id kind language level limits method name numbers part pins ports provenance simModelSchemaVersion sims source title validation whyThisForm".split(" "));
const GENERATORS = new Set(["zhinu.ipc7351b", "zhinu.nport", "zhinu.connector-1xn", "zhinu.generic-symbol", "qixi.fasteners", "qixi.connectors", "niulang.feature-tree"]);

/** What a datasheet number says in words or digits: always text, which is what Qixi and the parts page show. */
const CLAIM_TEXTS = ["id", "quantity", "parameter", "label", "symbol", "min", "typ", "max", "value", "unit", "conditions", "column", "note"];

/** What the page itself has: letter for letter, and only what is seen there. */
const PRINTED = ["symbol", "name", "unit"];
const INVENTORY_WHAT = ["table", "figure", "drawing", "circuit", "block diagram", "note", "section", "page"];
/** The columns of a table with layout "timing": a time between two edges, one a row (Qixi's Q0583). */
const TIMING = ["time", "from", "from edge", "from level", "to", "to edge", "to level", "records"], EDGES = ["rise", "fall", "change", ""];
/** The columns of a table with layout "dimensions": an outline, a tape, a reel, pads; one dimension a row, as printed. */
const DIMENSIONS = ["for", "letter", "what", "min", "nominal", "max", "tolerance", "unit", "note"];
const LAYOUTS = { timing: TIMING, dimensions: DIMENSIONS };
/**
 * The formats so far, the last is this one (Qixi's Q0583). Within a number nothing grows: no file, kind, field, name, unit,
 * layout, topic, class or category. What doesn't fit is a record "misfit", which proposes what it needs; after each group of
 * parts the list of them is gone through once, and what is really new is in the next number. `fingerprint` is over all of that (tools/test.mjs makes it),
 * `decision` is the record in Qixi that says why. Changing any of it is a new line here with the next number and its decision, a
 * step in tools/migrate.mjs, and all parts migrated; a line that was committed never changes.
 */
export const FORMATS = [
  { number: 1, library: 10, datasheet: 5, words: "1", decision: "Q0583", fingerprint: "5766a38d377cd29d" },
  // Chapters and main values for each class, the classes a closed list, a table's topic, "later" in the inventory, a misfit that proposes.
  { number: 2, library: 11, datasheet: 6, words: "2", decision: "Q0583", fingerprint: "a9959ce38c486bc6" },
];
/** This format's number. */
export const FORMAT_NUMBER = FORMATS.at(-1).number;
/** What the format lacks for a fact that is kept as "doesn't fit yet" (kind misfit). */
const LACKS = ["name", "unit", "category", "class", "topic", "value", "layout", "drawing", "relation", "other"];
const TAKEN = ["yes", "part", "facts", "no", "later", "skipped"], HELD = ["yes", "part", "facts"];
/** Where a page's content is kept when it isn't a record here, and what in registers.jsonl a claim belongs to (Qixi's Q0583, Q0594). */
const KEPT = /^(registers\.jsonl|errata\.jsonl|cell:[a-z0-9][a-z0-9._-]{0,79})$/, KEPT_AT = { "registers.jsonl": "views/datasheet/registers.jsonl", "errata.jsonl": "knowledge/errata.jsonl" };
const OF = /^(?:(?:cmd|seq|value|bus):[a-z0-9][a-z0-9._-]{0,79}|reg:[A-Za-z_][\w%[\]-]*(?:\.[A-Za-z_][\w%[\]-]*)*)$/;
/**
 * The records of a datasheet view's files: every kind, and every field it may have; "claim.from" is what stands inside `from`.
 * Anything else is refused. `at`, `columns`, `inputs`, `numbers` and the like hold names that are looked at elsewhere, or the part's own.
 */
const words = (s) => s.split(" "), FROM = words("source page table figure box"), BY = words("kind id at how model");
const SOURCE = words("id name note rev date literature pages sha256 hash url replaced"), PART = words("description manufacturer mpn");
const SVD_DIM = "dim dimIncrement dimIndex dimName dimArrayIndex", SVD_PROPS = "size access protection resetValue resetMask", SVD_WRITE = "modifiedWriteValues writeConstraint readAction";
const MEANINGS = { enumeratedValues: words("derivedFrom name headerEnumName usage enumeratedValue when"), "enumeratedValues.enumeratedValue": words("name description value isDefault") };
const under = (at, o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [`${at}.${k}`, v]));
const OF_A_BIT = "writable worksAfter delivered resetBy absent";
export const RECORDS = {
  datasheet: {
    header: words("kind schemaVersion id title aliases packages part partClass provenance sources secondReadings"),
    "header.part": PART, "header.sources": SOURCE,
    "header.provenance": words("by date model on_behalf_of origin provider verification"), "header.secondReadings": words("by at notRead"), "header.secondReadings.by": BY,
    claim: words("kind id by from pin quantity label parameter value min typ max unit column family variants at conditions note about of printed matched"),
    "claim.pin": words("name numbers type description"), "claim.printed": PRINTED, "claim.matched": [...BY, "list", "from"],
    variants: words("kind id by from family table keys groups role"), "variants.groups": words("id name variants"),
    ordering: words("kind id by from family inputs code"), "ordering.code": words("template fields examples"),
    figure: words("kind id by from title x y data at variants read bound error note"),
    "figure.x": words("name quantity unit log printed"), "figure.y": words("name quantity unit log printed"), "figure.error": words("x y method"),
    table: words("kind id by from title data layout topic columns at note"),
    drawing: words("kind id by from package page title unit dims note"), "drawing.dims": words("id symbol min nom max by"),
    misfit: words("kind id by from title text lacks about proposed isnt proposal"),
    issue: words("kind id by from type about text at status follows variants by_how_much"),
    inventory: words("kind id by from what name taken chapter why pages records kept count heads"),
    "inventory.count": words("numbers rows why"), "inventory.heads": words("says at unless records"),
  },
  // Qixi's Q0594: SVD's own words, then ours. The file waits (PART_FILES); its records are looked at the same way.
  registers: {
    header: words("kind schemaVersion part sources readers device"), "header.part": PART, "header.sources": SOURCE,
    "header.device": words(`vendor vendorID name series version description addressUnitBits width ${SVD_PROPS}`),
    bus: words("kind id by from note bus address registerNumber increment order modes"), "bus.increment": words("read write"),
    peripheral: words(`kind id by from note derivedFrom ${SVD_DIM} name version description alternatePeripheral groupName prependToName appendToName headerStructName disableCondition baseAddress ${SVD_PROPS} addressBlock interrupt bus accessSizes`),
    "peripheral.addressBlock": words("offset size usage protection"), "peripheral.interrupt": words("name description value"), "peripheral.accessSizes": words("read write"),
    cluster: words(`kind id by from note derivedFrom ${SVD_DIM} name description alternateCluster headerStructName addressOffset ${SVD_PROPS}`),
    register: words(`kind id by from note derivedFrom ${SVD_DIM} name displayName description alternateGroup alternateRegister addressOffset ${SVD_PROPS} dataType ${SVD_WRITE} fields readBy writeBy each ${OF_A_BIT}`),
    "register.writeBy": words("command after lasts value"), "register.worksAfter": words("write event when"), "register.absent": FROM,
    "register.fields": words(`from note derivedFrom ${SVD_DIM} name description bitOffset bitWidth lsb msb bitRange resetValue access ${SVD_WRITE} enumeratedValues lasts ${OF_A_BIT}`),
    "register.fields.worksAfter": words("write event when"), "register.fields.absent": FROM, "register.fields.from": FROM, ...under("register.fields", MEANINGS),
    command: words("kind id by from note code lines address dummyClocks data needs does"),
    value: words("kind id by from note parts signed readTogether meaning enumeratedValues table"), ...under("value", MEANINGS),
    sequence: words("kind id by from note steps does"), "sequence.steps": words("write read until wait run value note from"), "sequence.steps.from": FROM,
  },
};
for (const file of Object.values(RECORDS)) for (const k of Object.keys(file)) if (!k.includes(".") && k !== "header") {
  if (file[k].includes("from")) file[`${k}.from`] = FROM;
  file[`${k}.by`] = BY;
}
const DATASHEET_KINDS = Object.keys(RECORDS.datasheet).filter((k) => !k.includes(".") && k !== "header");
/** Fields a schema 4 record may still have, in a part that is already released. */
const ONCE = { "claim": ["symbol"], "figure": ["curve"], "header": ["extraction"] }, ONCE_KINDS = ["edit"];
/** A field that is refused and has a place somewhere else. */
const ELSEWHERE = {
  estimated: "a datasheet has no estimates: leave the value out",
  evidence: "what was measured or simulated is no fact of the datasheet: it belongs in the part's knowledge/",
  checked: "who checked it stays in your own library: a shared part is unverified",
  symbol: "the page's symbol is printed.symbol",
  role: "every source here is the maker's own document",
  extraction: "each record says how it was read (by), and the inventory what was",
};
const FITS_NOWHERE = "What people found out, measured or built with the part belongs in its knowledge/, not in the datasheet. What the datasheet says and no kind or field holds is a record \"misfit\", whole and with its page.";
/** What a record has that the format doesn't know: a sentence, or undefined. `once`: fields of an older schema that are let through. */
export function recordProblem(file, r, { header = false, once = false } = {}) {
  const spec = RECORDS[file], kinds = Object.keys(spec).filter((k) => !k.includes(".") && k !== "header");
  if (!header && once && ONCE_KINDS.includes(r?.kind)) return undefined;
  if (!header && !kinds.includes(r?.kind)) return `"${String(r?.kind).slice(0, 40)}" is no kind of record here (${kinds.join(", ")}); the nearest: ${nearest(String(r?.kind), kinds, 1)[0]}. ${FITS_NOWHERE}`;
  const odd = [], look = (o, path) => {
    for (const x of Array.isArray(o) ? o : [o]) if (isObj(x)) for (const [k, v] of Object.entries(x)) {
      if (!spec[path].includes(k) && !(once && ONCE[path]?.includes(k))) odd.push([path, k]);
      else if (Object.hasOwn(spec, `${path}.${k}`)) look(v, `${path}.${k}`);
    }
  };
  look(r, header ? "header" : r.kind);
  if (!odd.length) return undefined;
  // The fields there are, of the kind it stands in, that look most like it.
  const near = (path, k) => nearest(k, spec[path], 2).join(" or ");
  const names = [...new Set(odd.map(([path, k]) => `${path.split(".").slice(1).map((s) => `${s}.`).join("")}${k}`.slice(0, 60)))], known = [...new Set(odd.map(([, k]) => k).filter((k) => Object.hasOwn(ELSEWHERE, k)).map((k) => `${k}: ${ELSEWHERE[k]}`))];
  return `${names.slice(0, 8).join(", ")} ${names.length > 1 ? "aren't fields" : "is no field"} of ${header ? "the header" : `a ${r.kind}`}. ${known.length === names.length ? `${known.join("; ")}.` : [...known, `the nearest field: ${near(...odd[0])}`].join("; ") + `. ${FITS_NOWHERE}`}`;
}
/** Addresses where people write, not makers: a page there is no source of a datasheet fact. Somebody who reads the part still has to look: a program can't know every maker. */
const PEOPLE = /(^|\.)(github|gitlab|codeberg|bitbucket|sourceforge|reddit|stackexchange|stackoverflow|eevblog|hackaday|hackster|instructables|youtube|youtu|wikipedia|wikimedia|medium|substack|discord|facebook|twitter|oshwlab|easyeda|edaboard|allaboutcircuits|electro-tech-online|mikrocontroller|elektroda|thingiverse|printables|quora)\.[a-z.]+$|^(forums?|community|e2e|wiki|blogs?|discuss|discourse|answers|learn|ez)\./i;
/** Kinds that say where in the maker's document they stand. The others are about the reading, or Qixi's way to choose a variant. */
const PLACED = ["claim", "figure", "table", "drawing", "misfit", "inventory"];
const ISSUE_TYPES = ["contradicts", "unreadable", "missing", "conflicting-sources", "disputes"];
const NUMBER = String.raw`[+-]?\d+(?:\.\d+)?(?:e[+-]?\d+)?`, SYMBOL = String.raw`(?:[A-Za-z]\w*|\([A-Za-z]\w*[+-]\))`;
const PLAIN = new RegExp(`^±?${NUMBER}$`, "i"), RANGE = new RegExp(`^${NUMBER} to ${NUMBER}$`, "i"), TERM = new RegExp(`^(?:(?:${NUMBER}\\*)?(${SYMBOL})|${NUMBER}(?: (\\S+))?)$`, "i");
const TIMED = new RegExp(`^(?:continuous$|[<≤] ?|)(?:$|${NUMBER}(?: to ${NUMBER})? (?:ns|us|ms|s|min|h)\\b)`);
/**
 * Where and how long a limit holds, so that a program can check a circuit against it: pins are this view's pins by name, a name
 * in a formula is a pin or the symbol of another claim, and under absolute maximum a time starts with its number and no
 * number stands in a sentence. A sentence, or undefined.
 */
function limitPlace(r, rows) {
  const claims = rows.filter((x) => x.kind === "claim"), pins = new Set(claims.filter((x) => x.quantity === "pin").map((x) => x.pin?.name)), at = isObj(r.at) ? r.at : {};
  const some = [...pins].slice(0, 12).join(", ");
  if (at.pins !== undefined && at.pins.split(", ").some((x) => !pins.has(x))) return `pins are this part's pins by name, separated by ", " (${some}), not "${at.pins.slice(0, 60)}"`;
  if (at.against !== undefined && !pins.has(at.against)) return `against is one of this part's pins (${some}), not "${at.against.slice(0, 40)}"`;
  const fits = rows.some((m) => m.kind === "misfit" && Array.isArray(m.about) && m.about.includes(r.id));
  const symbols = fits ? [] : ["min", "typ", "max"].flatMap((k) => (r[k] === undefined || PLAIN.test(r[k]) || RANGE.test(r[k]) ? [] : [...r[k].matchAll(/(?<![\w.%])(?:\(([A-Za-z]\w*[+-])\)|([A-Za-z]\w*))/g)].map((m) => m[1] ?? m[2]).filter((x) => unitProblem(x))));
  const lost = symbols.find((x) => !pins.has(x) && !claims.some((c) => c !== r && c.printed?.symbol === x));
  if (lost) return `${lost} in its formula is neither a pin (${some}) nor the printed symbol of another claim`;
  if (at.rating !== "absolute maximum") return undefined;
  const time = ["duration", "pulse"].find((k) => at[k] !== undefined && !TIMED.test(at[k]));
  if (time) return `${time} starts with a number and its unit ("50 ms, non-repetitive", "< 20 ns"), or is "continuous", not "${at[time].slice(0, 40)}"`;
  if (typeof r.value === "string" && !PLAIN.test(r.value) && /\d/.test(r.value)) return "a limit with a number in it is min or max, one claim for each group of pins, not a sentence";
  return undefined;
}
/** A CSV's cells, quotes understood. */
export const csvRows = (text) => text.replace(/\r/g, "").split("\n").filter((l) => l.trim()).map((l) => {
  const cells = [...l.matchAll(/("(?:[^"]|"")*"|[^,]*)(?:,|$)/g)].map((m) => m[1].replace(/^"(.*)"$/, "$1").replaceAll('""', '"'));
  return l.endsWith(",") ? cells : cells.slice(0, -1); // the match at the line's end is no cell
});
/** Why a min, typ or max isn't written the one way numbers and formulas are: "4.5", "±20", "0.7*VCC", "(VCC-) + 1.5", "±(1.0 % + 0.05 Ohm)". */
function limitProblem(text, which, unit) {
  if (PLAIN.test(text) || (which === "typ" && RANGE.test(text))) return undefined;
  const inner = /^±\((.*)\)$/.exec(text)?.[1] ?? text, terms = inner.split(/ [+-] /).map((t) => TERM.exec(t));
  if (terms.some((t) => !t)) return `"${text.slice(0, 40)}" is neither a number nor a formula as the guide writes them (0.7*VCC, VCC - 0.2, (VCC-) + 1.5, ±(1.0 % + 0.05 Ohm))`;
  for (const t of terms) if (t[2] !== undefined && unitProblem(t[2])) return unitProblem(t[2]);
  if (terms.some((t) => t[1]) && typeof unit !== "string") return `"${text.slice(0, 40)}" is a formula, so it says its unit`;
  return terms.length === 1 && !terms[0][1] && text !== inner ? undefined : terms.every((t) => t[1] === undefined && t[2] === undefined) ? `"${text.slice(0, 40)}" is a sum of numbers: give the number the page has` : undefined;
}

// Written by Qixi's scripts/shared-library-words.mjs from its list of quantities; change them there.
export const WORDS = {
  version: "2",
  /** Names a number can have. */
  quantities: new Set(`
  adjustment_pin_current adjustment_pin_current_change ambient_temperature angle application application_advice
  application_circuit average_forward_current base_cutoff_current base_emitter_saturation_voltage base_emitter_voltage
  boot_voltage breakdown_voltage breakdown_voltage_temperature_coefficient bus_input_current bus_voltage capacitance
  capacitance_change case_temperature category_voltage cathode_current cathode_voltage channel_separation
  charge_pump_voltage chip_select_high_time clamping_voltage collector_base_breakdown_voltage collector_base_voltage
  collector_current collector_cutoff_current collector_emitter_breakdown_voltage collector_emitter_saturation_voltage
  collector_emitter_voltage colour colour_temperature common_mode_output_voltage common_mode_rejection
  common_mode_voltage common_mode_voltage_beyond_supply contact_resistance control_voltage current_limit
  current_transfer_ratio cutoff_frequency dark_resistance data_rate data_retention dc_current_gain dc_resistance
  delay_time derating differential_input_threshold differential_input_voltage differential_output_voltage
  differential_output_voltage_change diode_forward_current diode_forward_voltage diode_pulsed_current disable_time
  discharge_leakage_current discharge_saturation_voltage dissipation_factor dominant_wavelength drain_current
  drain_gate_voltage drain_leakage_current drain_source_breakdown_voltage drain_source_on_voltage drain_source_voltage
  drive_level dropout_voltage dynamic_impedance efficiency emi_rejection emitter_base_breakdown_voltage
  emitter_base_voltage emitter_collector_breakdown_voltage emitter_collector_voltage emitter_cutoff_current
  emitter_terminal_current enable_hysteresis enable_input_current enable_threshold_voltage enable_time enable_voltage
  endurance equation erase_time esd_air esd_cdm esd_contact esd_hbm esd_mm fall_time feature feedback_voltage
  figure_number flammability forward_current forward_voltage frequency frequency_aging frequency_stability
  frequency_tolerance function fusing_rating gain_bandwidth gamma gate_charge gate_drain_charge gate_leakage_current
  gate_resistance gate_source_charge gate_source_voltage gate_threshold_voltage ground_current halogen_free handling
  height high_level_input_voltage high_level_output_current high_level_output_voltage hold_time hysteresis_voltage
  impedance inductance input_bias_current input_capacitance input_clamp_current input_current input_impedance
  input_leakage_current input_noise_current input_noise_voltage input_noise_voltage_rms input_offset_current
  input_offset_current_drift input_offset_voltage input_offset_voltage_drift input_on_voltage input_output_voltage
  input_resistance input_transition_rate input_voltage insulation_rc insulation_resistance isolation_capacitance
  isolation_resistance isolation_voltage junction_capacitance junction_temperature lead_free lead_temperature
  leakage_current length light_resistance line_regulation load_capacitance load_regulation long_term_stability
  low_level_input_voltage low_level_output_current low_level_output_voltage luminous_intensity marking material
  max_clock_frequency max_current max_drive_level max_duty_cycle max_power max_pulse_power max_voltage memory_size
  min_on_time minimum_cathode_current minimum_load_current moisture_sensitivity motional_capacitance motional_inductance
  negative_charge_pump_voltage negative_going_threshold_voltage negative_supply_voltage noise_figure nominal_frequency
  non_repetitive_peak_reverse_voltage normalized_on_resistance normalized_phase_shift normalized_slew_rate
  normalized_thermal_impedance normalized_unity_gain_bandwidth off_state_current on_resistance on_state_drain_current
  open_loop_gain open_loop_output_impedance operating_force operating_temperature ordering_code output_admittance
  output_capacitance output_clamp_current output_current output_impedance output_leakage_current output_noise_voltage
  output_power output_resistance output_sink_current output_source_current output_voltage output_voltage_change
  output_voltage_swing overload_current overload_recovery_time overload_voltage overshoot packing packing_quantity
  parabolic_coefficient peak_collector_current peak_forward_current peak_forward_recovery_voltage peak_pulse_current
  peak_surge_current peak_wavelength phase_angle phase_margin phase_shift pin positive_going_threshold_voltage power
  power_dissipation_capacitance power_down_current power_supply_rejection product_status program_time propagation_delay
  pulse_width pulsed_drain_current qualification quality_factor quiescent_current quiescent_current_change rated_voltage
  reach recovery_time rectification_efficiency reference_current reference_current_deviation reference_voltage
  reference_voltage_deviation reference_voltage_ratio relative_intensity relative_power relative_resistance
  relative_response reliability repetitive_peak_forward_current repetitive_peak_reverse_voltage reset_current reset_time
  reset_voltage resistance resistance_change response_time reverse_current reverse_recovery_charge reverse_recovery_time
  reverse_transfer_capacitance reverse_voltage ripple_current ripple_rejection rise_time rms_voltage rohs
  safety_approval self_resonant_frequency series_resistance settling_time setup_time short_circuit_current
  short_circuit_duration short_circuit_peak_current shunt_capacitance shutdown_current skew slew_rate
  small_signal_current_gain soft_start_time soldering soldering_temperature soldering_time spectral_peak spectral_width
  standby_current storage_conditions storage_temperature storage_time supply_current supply_power supply_voltage
  surge_voltage switch_saturation_voltage switch_voltage switching_frequency temperature temperature_coefficient
  temperature_ramp_rate temperature_stability terminal_gap terminal_length test_method
  thermal_characterization_junction_board thermal_characterization_junction_top thermal_regulation thermal_resistance
  thermal_resistance_junction_ambient thermal_resistance_junction_board thermal_resistance_junction_case
  thermal_resistance_junction_lead thermal_resistance_junction_solder_point thermal_shutdown threshold_current
  threshold_voltage threshold_voltage_temperature_coefficient timing_error timing_supply_sensitivity
  timing_temperature_coefficient tolerance total_harmonic_distortion transconductance transition_frequency
  transition_time travel trigger_current trigger_voltage turn_off_delay_time turn_off_time turn_on_delay_time
  turn_on_time turnover_temperature undervoltage_lockout undervoltage_lockout_hysteresis use_restriction viewing_angle
  voltage_feedback_ratio voltage_rate_of_change wavelength weight width withstand_voltage working_voltage write_time
  `.trim().split(/\s+/)),
  /** Names only a condition has. */
  conditions: new Set(`
  against base_current base_current_off base_current_on base_emitter_off_voltage channels current_slope cycles distance
  drive_voltage duration duty emitter_current exemption from_signal gain gain_forced gate_source_resistance headroom
  illuminance irradiance lead_length load load_resistance measured_at mode mounting order_code output_capacitor package
  pins preconditioning pulse rating relative_humidity signal solder_temperature source_current source_resistance
  standard state supply time time_after_light_off to_signal waveform which
  `.trim().split(/\s+/)),
  /** The unit each name usually has, one unit a line: which names are near to one that isn't here. */
  usually: new Map(`
  % capacitance_change current_transfer_ratio dissipation_factor duty efficiency long_term_stability max_duty_cycle output_voltage_change overshoot rectification_efficiency relative_humidity relative_power relative_resistance relative_response resistance_change temperature_stability timing_error tolerance total_harmonic_distortion
  %/V timing_supply_sensitivity
  %/W thermal_regulation
  1 cycles dc_current_gain endurance gain gain_forced gamma normalized_on_resistance normalized_phase_shift normalized_slew_rate normalized_thermal_impedance normalized_unity_gain_bandwidth packing_quantity pin quality_factor relative_intensity small_signal_current_gain voltage_feedback_ratio
  A adjustment_pin_current adjustment_pin_current_change average_forward_current base_current base_current_off base_current_on base_cutoff_current bus_input_current cathode_current collector_current collector_cutoff_current current_limit diode_forward_current diode_pulsed_current discharge_leakage_current drain_current drain_leakage_current emitter_current emitter_cutoff_current emitter_terminal_current enable_input_current forward_current gate_leakage_current ground_current high_level_output_current input_bias_current input_clamp_current input_current input_leakage_current input_offset_current leakage_current low_level_output_current max_current minimum_cathode_current minimum_load_current off_state_current on_state_drain_current output_clamp_current output_current output_leakage_current output_sink_current output_source_current overload_current peak_collector_current peak_forward_current peak_pulse_current peak_surge_current power_down_current pulsed_drain_current quiescent_current quiescent_current_change reference_current reference_current_deviation repetitive_peak_forward_current reset_current reverse_current ripple_current short_circuit_current short_circuit_peak_current shutdown_current source_current standby_current supply_current threshold_current trigger_current
  A/K input_offset_current_drift
  A/us current_slope
  A2.s fusing_rating
  C gate_charge gate_drain_charge gate_source_charge reverse_recovery_charge
  Cel ambient_temperature case_temperature junction_temperature lead_temperature operating_temperature solder_temperature soldering_temperature storage_temperature temperature thermal_shutdown turnover_temperature
  F capacitance input_capacitance isolation_capacitance junction_capacitance load_capacitance motional_capacitance output_capacitance output_capacitor power_dissipation_capacitance reverse_transfer_capacitance shunt_capacitance
  H inductance motional_inductance
  Hz cutoff_frequency frequency gain_bandwidth max_clock_frequency nominal_frequency self_resonant_frequency switching_frequency transition_frequency
  K colour_temperature
  K/W thermal_characterization_junction_board thermal_characterization_junction_top thermal_resistance thermal_resistance_junction_ambient thermal_resistance_junction_board thermal_resistance_junction_case thermal_resistance_junction_lead thermal_resistance_junction_solder_point
  K/s temperature_ramp_rate
  Ohm contact_resistance dark_resistance dc_resistance dynamic_impedance gate_resistance gate_source_resistance impedance input_impedance input_resistance insulation_resistance isolation_resistance light_resistance load_resistance on_resistance open_loop_output_impedance output_impedance output_resistance resistance series_resistance source_resistance
  Ohm.F insulation_rc
  S output_admittance transconductance
  V base_emitter_off_voltage base_emitter_saturation_voltage base_emitter_voltage boot_voltage breakdown_voltage bus_voltage category_voltage cathode_voltage charge_pump_voltage clamping_voltage collector_base_breakdown_voltage collector_base_voltage collector_emitter_breakdown_voltage collector_emitter_saturation_voltage collector_emitter_voltage common_mode_output_voltage common_mode_voltage common_mode_voltage_beyond_supply control_voltage differential_input_threshold differential_input_voltage differential_output_voltage differential_output_voltage_change diode_forward_voltage discharge_saturation_voltage drain_gate_voltage drain_source_breakdown_voltage drain_source_on_voltage drain_source_voltage drive_voltage dropout_voltage emitter_base_breakdown_voltage emitter_base_voltage emitter_collector_breakdown_voltage emitter_collector_voltage enable_hysteresis enable_threshold_voltage enable_voltage esd_air esd_cdm esd_contact esd_hbm esd_mm feedback_voltage forward_voltage gate_source_voltage gate_threshold_voltage headroom high_level_input_voltage high_level_output_voltage hysteresis_voltage input_noise_voltage_rms input_offset_voltage input_on_voltage input_output_voltage input_voltage isolation_voltage line_regulation load_regulation low_level_input_voltage low_level_output_voltage max_voltage negative_charge_pump_voltage negative_going_threshold_voltage negative_supply_voltage non_repetitive_peak_reverse_voltage output_noise_voltage output_voltage output_voltage_swing overload_voltage peak_forward_recovery_voltage positive_going_threshold_voltage rated_voltage reference_voltage reference_voltage_deviation repetitive_peak_reverse_voltage reset_voltage reverse_voltage rms_voltage signal supply_voltage surge_voltage switch_saturation_voltage switch_voltage threshold_voltage trigger_voltage undervoltage_lockout undervoltage_lockout_hysteresis withstand_voltage working_voltage
  V/K breakdown_voltage_temperature_coefficient input_offset_voltage_drift threshold_voltage_temperature_coefficient
  V/mV open_loop_gain
  V/s slew_rate
  V/us voltage_rate_of_change
  W drive_level max_drive_level max_power max_pulse_power output_power power supply_power
  W/K derating
  W/m2 irradiance
  bit memory_size
  bit/s data_rate
  cd luminous_intensity
  dB channel_separation common_mode_rejection emi_rejection noise_figure power_supply_rejection ripple_rejection
  deg angle phase_angle phase_margin phase_shift viewing_angle
  g weight
  gf operating_force
  lx illuminance
  mV/V reference_voltage_ratio
  mm distance height lead_length length terminal_gap terminal_length travel width
  nV/sqrt(Hz) input_noise_voltage
  nm dominant_wavelength peak_wavelength spectral_peak spectral_width wavelength
  ns/V input_transition_rate
  pA/sqrt(Hz) input_noise_current
  ppm frequency_stability frequency_tolerance
  ppm/K temperature_coefficient timing_temperature_coefficient
  ppm/K2 parabolic_coefficient
  ppm/year frequency_aging
  s chip_select_high_time delay_time disable_time duration enable_time erase_time fall_time hold_time min_on_time overload_recovery_time program_time propagation_delay pulse pulse_width recovery_time reset_time response_time reverse_recovery_time rise_time settling_time setup_time short_circuit_duration skew soft_start_time soldering_time storage_time time time_after_light_off transition_time turn_off_delay_time turn_off_time turn_on_delay_time turn_on_time write_time
  year data_retention
  `.trim().split("\n").flatMap((l) => l.trim().split(" ").slice(1).map((n) => [n, l.trim().split(" ")[0]]))),
  /** What a unit is made of, with its prefix. */
  units: new Set(`
  % A B Bd C Cel F GA GC GF GH GHz GJ GN GOhm GPa GS GT GV GW Gbit Gcd Gg Glm Glx Gm Gs Gsqrt(Hz) H Hz J K MA MC MF MH
  MHz MJ MN MOhm MPa MS MT MV MW Mbit Mcd Mg Mlm Mlx Mm Ms Msqrt(Hz) N Ohm Pa S T TA TC TF TH THz TJ TN TOhm TPa TS TT
  TV TW Tbit Tcd Tg Tlm Tlx Tm Ts Tsqrt(Hz) V W bit cd cm dB dBm deg fA fC fF fH fHz fJ fN fOhm fPa fS fT fV fW fbit fcd
  fg flm flx fm fs fsqrt(Hz) g gf h in kA kC kF kH kHz kJ kN kOhm kPa kS kT kV kW kbit kcd kg kgf klm klx km ks
  ksqrt(Hz) lm lx m mA mC mF mH mHz mJ mN mOhm mPa mS mT mV mW mbit mcd mg mil min mlm mlx mm ms msqrt(Hz) nA nC nF nH
  nHz nJ nN nOhm nPa nS nT nV nW nbit ncd ng nlm nlx nm ns nsqrt(Hz) oz pA pC pF pH pHz pJ pN pOhm pPa pS pT pV pW pbit
  pcd pg plm plx pm ppb ppm ps psqrt(Hz) s sqrt(Hz) uA uC uF uH uHz uJ uN uOhm uPa uS uT uV uW ubit ucd ug ulm ulx um us
  usqrt(Hz) year
  `.trim().split(/\s+/)),
  /** Said in words, one of a few. */
  values: {
    "rohs": [ "compliant", "compliant with exemptions", "not compliant", "not stated" ],
    "reach": [ "compliant", "contains listed substances", "not compliant", "not stated" ],
    "halogen_free": [ "yes", "no", "not stated" ],
    "lead_free": [ "yes", "no", "not stated" ],
    "moisture_sensitivity": [ "1", "2", "2a", "3", "4", "5", "5a", "6", "not stated" ]
  },
  /** What a part can be found under (Q0580). */
  categories: new Set(`
  actuator battery bjt-npn bjt-pnp bridge-rectifier capacitor ceramic-capacitor comparator connector crystal diode
  driver ferrite-bead fuse ic inductor led linear-regulator logic memory module mosfet-n mosfet-p nport opamp
  optocoupler other potentiometer power rectifier reference resistor resistor-array schottky sensor solar-panel source
  switch switching-diode switching-regulator tantalum-capacitor timer transceiver tvs zener
  `.trim().split(/\s+/)),
};
// (end of the written words)

/** The cells of one column of a CSV, by its name without the unit. */
export function columnCells(text, name) {
  const [head, ...rows] = csvRows(text ?? ""), i = (head ?? []).findIndex((h) => h.replace(/\s*\[.*$/, "") === name);
  return i < 0 ? undefined : rows.map((r) => r[i] ?? "");
}
/** JLCPCB's classes of a part number, as Qixi writes them (`identity.jlc`; packages/core library.ts JlcClass). */
export const JLC_CLASSES = ["basic", "preferred", "extended"];
/**
 * A check's recorded results: "whole" with all that Qixi reads, "older" when a field is only missing, "wrong" when one is
 * there and isn't what it should be.
 */
function resultForm(c) {
  if (typeof c.pass !== "boolean") return "wrong";
  const number = (v) => v === null || typeof v === "number", fits = { got: number, error: number, relError: number, allowed: (v) => typeof v === "number", pass: (v) => typeof v === "boolean", from: (v) => ["datasheet", "FITTED"].includes(v) };
  const each = c.points.flatMap((q) => (isObj(q) ? Object.entries(fits).map(([k, ok]) => (q[k] === undefined ? "older" : ok(q[k]) ? "whole" : "wrong")) : ["wrong"]));
  return ["wrong", "older"].find((w) => each.includes(w)) ?? "whole";
}
/** One spelling for each unit, as Qixi writes it: "uA", "kOhm", "Cel", "K/W", "nV/sqrt(Hz)". */
export function unitProblem(unit) {
  if (unit === "") return undefined;
  if (unit === "1") return undefined; // a plain count or ratio
  const sides = unit.split("/"), atoms = sides.map((s) => s.split(".").map((a) => (WORDS.units.has(a) ? a : a.replace(/[23]$/, ""))));
  if (sides.length > 2 || atoms.some((s) => s.some((a) => !WORDS.units.has(a)))) return `the unit "${unit.slice(0, 30)}" isn't in Qixi's list ("uA", "Ohm", "Cel", "K/W"); the nearest: ${nearest(unit, WORDS.units, 3).join(", ")}. What the page has goes in printed.unit`;
  if (atoms[1]?.includes("Cel") || (atoms[0].includes("Cel") && atoms[1]?.some((a) => /^[fpnumkMGT]?W$/.test(a)))) return `"${unit}": a step of one degree is written K ("K/W", "mV/K")`;
  return undefined;
}
/** The size of a printed unit, where its letters say it plainly: "µA" is "uA", never "mA". */
function otherSize(printed, unit) {
  const p = printed.replace(/\s+/g, "").replace(/[µμ]/g, "u").replace(/[Ωω\u2126]/g, "Ohm").replace(/ohms?/gi, "Ohm").replace(/℃|[°º]C/g, "Cel").replace(/\/(Cel|C)$/, "/K").replace(/^(Cel|C)\/(?=[a-zA-Z]*W$)/, "K/").replace(/^K(?=Ohm|Hz)/, "k").replace(/²/g, "2");
  return p !== unit && unitProblem(p) === undefined;
}
/** Which classes of datasheet go with which kind of part (part-classes.mjs). An IC is anything but a single diode, transistor or passive. */
const CLASSES = Object.fromEntries([...new Set(Object.values(PART_CLASSES).flatMap((c) => c.kinds ?? []))].map((kind) => [kind, Object.entries(PART_CLASSES).filter(([, c]) => c.kinds?.includes(kind)).map(([name]) => name)]));
/** What a number of the format holds, besides WORDS: tools/test.mjs takes its fingerprint. */
export const FORMAT = {
  files: PART_FILES.map(({ path, kind, needed, waits }) => [path, kind, needed, waits ?? ""]), records: RECORDS, layouts: LAYOUTS, lacks: LACKS, claim: CLAIM_TEXTS,
  inventory: INVENTORY_WHAT, issues: ISSUE_TYPES, placed: PLACED, kept: KEPT.source, of: OF.source, classes: PART_CLASSES, topics: TOPICS, taken: TAKEN, chapters: CHAPTERS, chapterOf: [...CHAPTER_OF_QUANTITY], chapterOfRating: CHAPTER_OF_RATING, chapterOfLayout: CHAPTER_OF_LAYOUT,
};
const SINGLE = new Set(Object.entries(CLASSES).flatMap(([k, v]) => (k === "opamp" ? [] : v)));
function classProblem(partClass, partKind, proposes) {
  if (typeof partClass !== "string") return "the header says what class of part this is (partClass)";
  if (partClass === "other") return proposes ? undefined : `partClass is "other": one of ${Object.keys(PART_CLASSES).join(", ")}, or a record "misfit" that lacks a class and proposes one`;
  if (!Object.hasOwn(PART_CLASSES, partClass)) return `"${partClass.slice(0, 40)}" is no class of part${partClassOf(partClass) ? `; today it is ${nearestClass(partClass)}` : `; the nearest: ${nearest(partClass, Object.keys(PART_CLASSES), 3).map((c) => `${c} (${PART_CLASSES[c].says})`).join(", ")}. None of them: "other", with a record "misfit" that lacks a class and proposes one`}`;
  if (partKind === "other" || partKind === undefined) return undefined;
  const fits = CLASSES[partKind];
  return (fits ? fits.includes(partClass) : partKind !== "ic" || !SINGLE.has(partClass)) ? undefined : `partClass ${partClass} doesn't go with a part of kind ${partKind}${fits ? ` (${fits.join(", ")})` : ""}`;
}
const nearestClass = (old) => Object.entries(PART_CLASSES).find(([, c]) => c.was?.includes(old))?.[0];

/** What exists of each thing a misfit can propose more of. */
const EXISTING = {
  name: () => [...WORDS.quantities, ...WORDS.conditions], unit: () => WORDS.units, category: () => WORDS.categories, class: () => Object.keys(PART_CLASSES), topic: () => Object.keys(TOPICS),
};
/** The names nearest to one that isn't there, those of the same unit first, as they are said in a refusal. */
function nearNames(name, unit, n = 3) {
  return nearest(name, EXISTING.name(), n, (w) => !!unit && WORDS.usually.get(w) === unit).map((w) => `${w}${WORDS.usually.get(w) ? ` (${WORDS.usually.get(w)})` : ""}`).join(", ");
}
const NEW_NAME = 'If it really is none of them: a label instead, and a record "misfit" that proposes a name and says why not these.';
/** Something new is proposed only with its name, and a reason against each of the existing ones that look most like it. */
function proposalProblem(r) {
  const list = EXISTING[r.lacks]?.();
  if (typeof r.proposal !== "string" || !r.proposal.trim()) return "says what would hold it (proposal)";
  if (!list) return r.isnt === undefined && r.proposed === undefined ? undefined : `proposed and isnt go with a missing ${Object.keys(EXISTING).join(", ")}`;
  const has = new Set(list), pattern = r.lacks === "unit" ? /^[A-Za-z0-9%/.()]{1,24}$/ : r.lacks === "category" ? /^[a-z][a-z0-9-]{1,40}$/ : /^[a-z][a-z0-9_]{1,60}$/;
  if (typeof r.proposed !== "string" || !pattern.test(r.proposed)) return `proposes a ${r.lacks} (proposed), written like the others`;
  if (has.has(r.proposed)) return `${r.proposed} is there already: use it`;
  const isnt = isObj(r.isnt) ? r.isnt : {}, strange = Object.keys(isnt).filter((k) => !has.has(k) || typeof isnt[k] !== "string" || !isnt[k].trim()), open = nearest(r.proposed, has, 2).filter((w) => !Object.hasOwn(isnt, w));
  if (strange.length) return `isnt says for existing ones why they aren't it; ${strange.slice(0, 3).join(", ")} isn't one, or has no reason`;
  return open.length ? `says why it isn't ${open.join(" or ")} (isnt: { "${open[0]}": "why not" })` : undefined;
}

/** What a part's README may say about it. The rest of a part is in its own files, where it is checked. */
const README_KEYS = new Set("id kind schemaVersion title library name partKind role implements source keywords categories datasheet sourcing board plugsInto proposal revision revisions provenance".split(" "));
const LIBRARY_KEYS = new Set(["format", "schemaVersion", "id", "kind", "name", "title"]);
const GRAPHICS = { polyline: (g) => g.pts, bezier: (g) => g.pts, rect: (g) => [g.a, g.b], circle: (g) => [g.center, { x: g.radius, y: 0 }], arc: (g) => [g.start, g.mid, g.end], text: (g) => [g.at] };

/** Every text in a JSON value, with the key it is under. */
function texts(v) {
  const out = [], todo = [["", v]];
  while (todo.length) {
    const [key, x] = todo.pop();
    if (typeof x === "string") out.push([key, x]);
    else if (Array.isArray(x)) for (const y of x) todo.push([key, y]);
    else if (isObj(x)) for (const [k, y] of Object.entries(x)) (out.push(["", k]), todo.push([k, y]));
  }
  return out;
}

/** What is wrong with any JSON or front matter, whatever file it is in: [rule, message]s. */
function* valueProblems(v) {
  const todo = [[v, 0]];
  while (todo.length) {
    const [x, depth] = todo.pop();
    if (typeof x === "number" && !Number.isFinite(x)) yield ["format", "a number too big to be one"];
    if (x === null || typeof x !== "object") continue;
    if (depth > LIMITS.depth) return void (yield ["size", `lists or objects more than ${LIMITS.depth} deep`]);
    // Wherever provenance is (`verification`, or `ver` in 3D records): nobody's check can be shown here.
    for (const k of ["verification", "ver"]) {
      const c = Array.isArray(x) ? undefined : x[k];
      if (isObj(c) && (!["unverified", "disputed", undefined].includes(c.level) || (c.history !== undefined && !(Array.isArray(c.history) && !c.history.length)))) yield ["label", "carries someone's check: a shared part is \"unverified\" until the library's owner records one"];
    }
    for (const y of Array.isArray(x) ? x : Object.values(x)) todo.push([y, depth + 1]);
  }
  for (const [key, t] of texts(v)) {
    if (key === "" && /^(__proto__|constructor|prototype)$/.test(t)) yield ["format", `a field named ${t}`];
    if (/^(url|href)$/i.test(key) && !webAddress(t)) yield ["link", `${t.slice(0, 60)} isn't an http(s) address`];
    else if (/\b(javascript|data|vbscript):/i.test(t)) yield ["link", "an address that could run or hide something"];
  }
}

/** Links, pictures and HTML in a README's text. */
function* bodyProblems(body) {
  const tag = /<[a-z!/?]/i.exec(body);
  if (tag && body.indexOf(">", tag.index) > 0) yield "no HTML in a README";
  if (/!\[/.test(body)) yield "no pictures in a README";
  if (/\]:/.test(body)) yield "write a link as [text](address), not as a reference";
  if (/\b(javascript|vbscript):/i.test(body)) yield "an address that could run something";
  for (let i = body.indexOf("]("); i >= 0; ) {
    const end = body.indexOf(")", i);
    if (end < 0) break;
    const to = body.slice(i + 2, end);
    if (!webAddress(to)) return void (yield `a link must be an http(s) address: ${to.slice(0, 60)}`);
    i = body.indexOf("](", end);
  }
}

/**
 * Check a library folder. `entries`: every item in it, `{ path, type: "file" | "dir" | "link" | "other", executable?,
 * size, read() → Uint8Array }`, paths relative to the folder with `/`. `opts.kicad`: readFingerprints' result.
 * Gives `problems` ({ path, rule, message }; empty: fine), `notes` (true but worth seeing) and `parts` with their models,
 * which may be simulated only when there are no problems.
 */
export function checkLibrary(entries, opts = {}) {
  const problems = [], notes = [], parts = new Map(), subcircuits = new Map();
  const bad = (path, rule, message) => problems.push({ path, rule, message });

  // 1. Names, kinds and sizes, before anything is read.
  const files = new Map(), lower = new Map();
  for (const e of entries) {
    const segs = e.path.split("/");
    if (e.path.startsWith("/") || e.path.includes("\\") || segs.some((s) => s === ".." || s === "." || s === "")) {
      bad(e.path, "path", "a path that leaves the folder");
      continue;
    }
    if (e.type === "link") bad(e.path, "link", "a link: it can point outside the part");
    else if (e.type === "other") bad(e.path, "link", "not an ordinary file");
    if (e.type === "link" || e.type === "other") continue;
    if (segs.some((s) => !SEG.test(s) || WINDOWS.test(s) || s.endsWith("."))) {
      bad(e.path, "name", "names use letters, digits and . _ + - only, start with a letter or digit, and must work on Windows");
      continue;
    }
    const twin = lower.get(e.path.toLowerCase());
    if (twin && twin !== e.path) bad(e.path, "name", `differs from ${twin} only in capital letters`);
    lower.set(e.path.toLowerCase(), e.path);
    if (e.type === "dir") continue;
    if (e.executable) bad(e.path, "program", "is marked as a program (executable)");
    if (e.path === "README.md") {
      files.set(e.path, { ...e, kind: "library" });
      if (e.size > LIMITS.small) bad(e.path, "size", `${e.size} bytes; the limit is ${LIMITS.small}`);
      continue;
    }
    const part = segs[0], inside = segs.slice(1).join("/");
    if (segs.length < 2 || RESERVED.has(part.toLowerCase())) {
      bad(e.path, ...(segs.length < 2 ? whyNotAllowed(e.path) : ["layout", `${part} can't be a part's name`]));
      continue;
    }
    if (!parts.has(part)) parts.set(part, { name: part, bytes: 0, files: 0, models: [], misfits: [] });
    const p = parts.get(part);
    p.bytes += e.size;
    p.files++;
    const rule = LAYOUT.find(([re]) => re.test(inside));
    if (!rule) {
      bad(e.path, ...whyNotAllowed(e.path));
      continue;
    }
    if (e.size > rule[1]) {
      bad(e.path, "size", `${e.size} bytes; the limit for this file is ${rule[1]}`);
      continue;
    }
    files.set(e.path, { ...e, kind: rule[2], part, inside });
  }
  for (const path of files.keys()) for (let i = path.indexOf("/"); i > 0; i = path.indexOf("/", i + 1)) {
    const over = lower.get(path.slice(0, i).toLowerCase());
    if (over !== undefined && files.has(over)) bad(path, "name", `${over} is a file, not a folder`);
  }
  for (const p of parts.values()) {
    if (p.bytes > LIMITS.part) bad(p.name, "size", `${p.bytes} bytes in all; the limit for a part is ${LIMITS.part}`);
    if (p.files > LIMITS.filesPerPart) bad(p.name, "size", `${p.files} files; the limit for a part is ${LIMITS.filesPerPart}`);
  }

  // 2. Text, privacy, JSON.
  const clash = new Set(problems.map((p) => p.path));
  for (const [path, f] of files) {
    if (clash.has(path)) continue;
    const d = decode(f.read());
    if (d.why) {
      bad(path, "text", d.why);
      continue;
    }
    f.text = d.text;
    const priv = privateIn(f.kind === "step" ? d.text.slice(0, d.text.indexOf("DATA;") + 1 || 4000) : d.text);
    if (priv) bad(path, "private", `has ${priv}`);
    try {
      if (path.endsWith(".json")) f.json = JSON.parse(d.text);
      else if (path.endsWith(".jsonl")) f.json = d.text.split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
      else if (f.kind === "readme" || f.kind === "library") Object.assign(f, frontMatter(d.text));
    } catch (e) {
      bad(path, "format", e instanceof FrontMatterError ? e.message : `not valid JSON (${e.message})`);
      continue;
    }
    if (f.json !== undefined) {
      const rows = path.endsWith(".jsonl") ? f.json : [f.json];
      if (!rows.length || !rows.every(isObj)) {
        bad(path, "format", "holds something other than JSON objects");
        f.json = undefined;
        continue;
      }
    }
    const wrong = [...valueProblems(f.json ?? f.fm)];
    for (const [rule, message] of wrong.slice(0, 20)) bad(path, rule, message);
    if (wrong.some(([rule]) => rule === "size" || rule === "format")) f.json = f.fm = undefined;
    if (f.body !== undefined) for (const message of bodyProblems(f.body)) bad(path, "link", message);
  }

  // 3. The library's own README.
  const lib = files.get("README.md");
  const library = typeof lib?.fm?.name === "string" ? lib.fm.name : undefined;
  if (!lib) bad("README.md", "format", "the library's README is missing");
  else if (lib.fm && (lib.fm.format !== "zhinu-library" || lib.fm.kind !== "library" || !library)) bad("README.md", "format", "isn't a Qixi library's README (format: zhinu-library, kind: library, name)");
  else if (lib.fm && library !== LIBRARY_NAME) bad("README.md", "id", `the library's name is ${LIBRARY_NAME}, not ${String(library).slice(0, 60)}`);
  else if (lib.fm && Object.keys(lib.fm).some((k) => !LIBRARY_KEYS.has(k))) bad("README.md", "format", `unknown fields: ${Object.keys(lib.fm).filter((k) => !LIBRARY_KEYS.has(k)).join(", ")}`);
  else if (lib.fm && lib.fm.schemaVersion !== LIBRARY_FORMAT && !(opts.released && lib.fm.schemaVersion === PUBLIC.library)) bad("README.md", "format", `library format ${lib.fm.schemaVersion}; this check knows ${LIBRARY_FORMAT}`);

  // 4. Each part.
  const ids = new Map(), partIds = new Set();
  for (const p of parts.values()) partIds.add(`${library}-${p.name}`.toLowerCase());
  for (const p of parts.values()) {
    const get = (rel) => files.get(`${p.name}/${rel}`);
    const at = (rel) => `${p.name}/${rel}`;
    p.id = `${library}-${p.name}`.toLowerCase();
    const readme = get("README.md");
    if (!readme) bad(at("README.md"), "format", "a part has a README.md");
    if (!get("views/symbol/symbol.json")) bad(at("views/symbol/symbol.json"), "format", "a part has a symbol");
    if (!get("views/datasheet/datasheet.jsonl")) bad(at("views/datasheet/datasheet.jsonl"), "source", "a part says where its numbers come from (datasheet.jsonl)");
    // A field of another kind than expected (null, a number, a list) must not stop the check of the other parts.
    const safely = (path, check) => {
      try {
        check();
      } catch {
        bad(path, "format", "a field isn't what the format says it is");
      }
    };
    if (readme?.fm) safely(readme.path, () => checkReadme(p, readme.fm, readme.body, at("README.md")));
    for (const f of files.values()) if (f.part === p.name) safely(f.path, () => checkFile(p, f, get));
    const failed = p.models.flatMap((m) => (m.doc.validation?.checks ?? []).filter((c) => c.pass === false));
    if (failed.length && readme?.body && !/\bfail/i.test(/## Known gaps\n([\s\S]*)/.exec(readme.body)?.[1] ?? "")) bad(at("README.md"), "gaps", `${failed.length} of the model's checks fail; "Known gaps" must say so`);
    if (failed.length) notes.push({ path: p.name, message: `${failed.length} checks fail and are recorded as failing` });
  }

  function claim(path, id) {
    if (ids.has(id)) bad(path, "id", `${id} is also in ${ids.get(id)}`);
    else ids.set(id, path);
  }

  /** Who made it, and no label better than what can be shown here. */
  function checkProvenance(path, v) {
    if (!isObj(v) || !["ai", "human", "joint", "imported"].includes(v.origin)) return bad(path, "provenance", "says who made it (provenance: origin ai, human, joint or imported)");
    const by = v.createdBy ?? v;
    if (v.origin === "ai" && !(typeof by.model === "string" && by.model)) bad(path, "provenance", 'made by an AI but no model named (write "model not reported" if it isn\'t known)');
    const level = isObj(v.verification) ? v.verification.level : undefined;
    if (level !== "unverified" && level !== "disputed") bad(path, "label", `verification is ${level ?? "missing"}: a shared part is "unverified" until the library's owner records a person's check`);
  }

  function checkReadme(p, fm, body, path) {
    const odd = Object.keys(fm).filter((k) => !README_KEYS.has(k));
    if (odd.length) bad(path, "format", `unknown fields: ${odd.join(", ")} (a part's symbol, footprint, numbers and models are in their own files)`);
    if (fm.kind !== "cell" || fm.schemaVersion !== 3) bad(path, "format", "a part's README has kind: cell and schemaVersion: 3");
    if (fm.id !== p.id) bad(path, "id", `id is ${fm.id}; it must be ${p.id} (library and folder name)`);
    else claim(path, fm.id);
    if (fm.library !== library || fm.name !== p.name) bad(path, "id", `library and name must be ${library} and ${p.name}`);
    checkProvenance(path, fm.provenance);
    p.partKind = fm.partKind;
    if (typeof fm.partKind !== "string" || !fm.partKind) bad(path, "format", "says what kind of part it is (partKind)");
    if (!isObj(fm.sourcing) || !fm.sourcing.manufacturer) bad(path, "source", "names the maker (sourcing: manufacturer)");
    for (const k of ["manufacturer", "mpn"]) if (fm.sourcing?.[k] !== undefined && typeof fm.sourcing[k] !== "string") bad(path, "format", `sourcing: ${k} is text (in quotes if it is all digits)`);
    if (fm.keywords !== undefined && !(Array.isArray(fm.keywords) && fm.keywords.every((k) => typeof k === "string"))) bad(path, "format", "keywords is a list of words (in quotes if all digits)");
    if (fm.categories !== undefined) {
      const c = fm.categories, strange = Array.isArray(c) ? c.filter((k) => !WORDS.categories.has(k)) : [];
      if (!Array.isArray(c) || !c.length || new Set(c).size !== c.length || c.some((k) => typeof k !== "string")) bad(path, "category", "categories is a list of names, each once");
      else if (strange.length && !opts.released) bad(path, "category", `${strange.map((k) => `"${k.slice(0, 40)}"`).join(", ")} isn't one of Qixi's categories`);
    } else if (["ic", "other", "diode"].includes(fm.partKind)) notes.push({ path: p.name, message: `no categories: people find it only under ${fm.partKind}` });
    if (fm.datasheet !== undefined && !webAddress(fm.datasheet)) bad(path, "link", "datasheet is an http(s) address");
    if (fm.datasheetFile !== undefined) bad(path, "maker-pdf", "names a kept PDF; give its address instead");
    if (!/^## Known gaps\n\s*\S/m.test(body)) bad(path, "gaps", 'has a "## Known gaps" section saying what is missing or unsure');
    const known = new Set(["generic", library]);
    for (const x of Array.isArray(fm.implements) ? fm.implements : []) if (!isObj(x) || !known.has(x.library)) bad(path, "outside", `implements a cell of ${x?.library}, which isn't shared here`);
    if (isObj(fm.plugsInto?.mate) && fm.plugsInto.mate.library !== library) bad(path, "outside", `plugs into a cell of ${fm.plugsInto.mate.library}, which isn't shared here`);
  }

  function checkFile(p, f, get) {
    if (f.kind === "csv" && f.text !== undefined) {
      const rows = f.text.trim().split(/\r?\n/);
      if (rows.length < 2) bad(f.path, "format", "a table has a header and rows");
      // + and - start numbers and words like "+/-5" too: refused only with what a formula needs to call something.
      if (rows.some((r) => r.split(/[,;\t]/).some((c) => /^["'\s]*([=@]|[+-].*[|!(])/.test(c)))) bad(f.path, "program", "a cell starts like a formula (=, @, or + and - with a call), which a spreadsheet runs");
    }
    if (f.kind === "step" && f.text !== undefined) checkStep(f);
    if (!f.json) return;
    if (f.kind === "symbol") checkSymbol(f);
    if (f.kind === "footprint") checkFootprint(f);
    if (f.kind === "model3d") {
      const { stored, generator } = f.json;
      if (generator !== undefined && !GENERATORS.has(generator?.id)) bad(f.path, "program", `generator ${generator?.id} isn't one of Qixi's`);
      if (stored !== undefined && (typeof stored?.file !== "string" || !stored.file.startsWith(`${p.name}/views/3d/imported/`) || !files.has(stored.file))) bad(f.path, "outside", "the stored 3D model is one of this part's own files");
    }
    if (f.kind === "connect") checkConnect(p, f, get);
    if (f.kind === "records") for (const row of f.json) for (const [key, t] of texts(row)) {
      const other = key === "cell" || (key === "item" && t.startsWith(`${library}-`)) ? t : /^cell:(.+)$/.exec(t)?.[1];
      if (other !== undefined && !partIds.has(other.toLowerCase())) bad(f.path, "outside", `points at ${other}, which isn't shared here`);
      // `path` is also a sweep's path: a sketch's id, which has no folder or ending.
      if (/^(file|path|src|step|mesh|image)$/i.test(key) && !files.has(t.replace(`libraries/${LIBRARY_NAME}/`, "")) && (!/^(path|step)$/i.test(key) || /[/\\]|\.[a-z]/i.test(t))) bad(f.path, "outside", `reads ${t.slice(0, 60)}, which isn't one of the library's files`);
    }
    if (f.kind === "datasheet") checkDatasheet(p, f, get);
    if (f.kind === "entry") checkEntry(p, f, get);
  }

  /** Where wires and legs go on the 3D shape, and which of its bodies moves or lights (Qixi's Q0061). */
  function checkConnect(p, f, get) {
    const { schemaVersion, points, moving, light, ...rest } = f.json;
    if (Object.keys(rest).length) bad(f.path, "format", `unknown fields: ${Object.keys(rest).join(", ")}`);
    if (schemaVersion !== 1) bad(f.path, "format", "schemaVersion is 1");
    const place = (v) => Array.isArray(v) && v.length === 3 && v.every((n) => Number.isFinite(n) && Math.abs(n) <= 10_000);
    const way = (v) => place(v) && v.some((n) => n !== 0);
    const only = (o, keys) => isObj(o) && Object.keys(o).every((k) => keys.includes(k));
    if (!isObj(points) || !Object.keys(points).length) return bad(f.path, "format", "names at least one point a wire or leg goes to (points)");
    for (const [name, v] of Object.entries(points)) {
      if (!/^[A-Za-z0-9_+.~/-]{1,24}$/.test(name)) bad(f.path, "format", `a point's name is a pin's name, not ${name.slice(0, 40)}`);
      else if (!only(v, ["at", "out"]) || !place(v.at) || !way(v.out)) bad(f.path, "format", `the point ${name} has a place and the way a wire leaves (at and out, x y z in mm)`);
    }
    const bodies = get("views/3d/3d.jsonl")?.json?.[0]?.bodies;
    const body = (b) => typeof b === "string" && isObj(bodies) && Object.hasOwn(bodies, b) || void bad(f.path, "outside", `names the body ${String(b).slice(0, 60)}, which isn't in this part's 3D shape`);
    if (moving !== undefined && !Array.isArray(moving)) bad(f.path, "format", "moving is a list");
    else for (const m of moving ?? []) {
      if (!only(m, ["body", "kind", "origin", "axis", "from", "to"]) || !["turn", "slide"].includes(m.kind) || !place(m.origin) || !way(m.axis) || !Number.isFinite(m.from) || !Number.isFinite(m.to)) bad(f.path, "format", "what moves has body, kind (turn or slide), origin, axis, from and to");
      else body(m.body);
    }
    if (light !== undefined) {
      if (!only(light, ["body", "colour"]) || !/^#[0-9a-f]{6}$/i.test(light.colour)) bad(f.path, "format", "a light has body and colour (#rrggbb)");
      else body(light.body);
    }
  }

  function checkSymbol(f) {
    const { symbol, ...rest } = f.json;
    const odd = Object.keys(rest).filter((k) => k !== "styles" && k !== "generator");
    if (!isObj(symbol) || !Array.isArray(symbol.pins) || !Array.isArray(symbol.graphics) || typeof symbol.libId !== "string") return bad(f.path, "format", "a symbol has libId, pins and graphics");
    odd.push(...Object.keys(symbol).filter((k) => !SYMBOL_KEYS.has(k)));
    if (odd.length) bad(f.path, "format", `unknown fields: ${odd.join(", ")}`);
    if (rest.generator !== undefined && !GENERATORS.has(rest.generator?.id)) bad(f.path, "program", `generator ${rest.generator?.id} isn't one of Qixi's`);
    for (const k of Object.keys(symbol.fields ?? {})) if (/^sim\./i.test(k)) bad(f.path, "format", `the field ${k}: a simulation model goes in views/models/`);
    if (symbol.libId !== `${library}:${f.part}`) bad(f.path, "id", `libId must be ${library}:${f.part}`);
    const drawn = [...symbol.graphics, ...Object.values(rest.styles ?? {}).flatMap((s) => s.graphics)];
    const point = (p) => typeof p?.x === "number" && typeof p.y === "number";
    if (!drawn.every((g) => Object.hasOwn(GRAPHICS, g.kind) && GRAPHICS[g.kind](g).every(point)) || !symbol.pins.every((p) => point(p.at) && typeof p.length === "number")) return bad(f.path, "format", "a graphic or pin of an unknown kind, or without its points");
    if (!opts.kicad) return;
    const nick = symbol.libId.split(":")[0];
    if (opts.kicad.libraries.has(nick)) bad(f.path, "kicad-symbol", `libId names KiCad's library ${nick}`);
    const drawings = symbolDrawings(f.json).map((d) => ({ ...d, hash: symbolFingerprint(d.graphics, d.pins) }));
    for (const d of drawings) {
      const same = d.hash && opts.kicad.symbols.get(d.hash);
      if (same) bad(f.path, "kicad-symbol", `${d.style ? `the ${d.style} drawing` : "the drawing"} is the same as KiCad's ${same}, which is CC-BY-SA 4.0 and can't be given under CC0: draw your own`);
    }
  }

  function checkFootprint(f) {
    const { byPackage, generator, ...rest } = f.json;
    if (Object.keys(rest).length) bad(f.path, "format", `unknown fields: ${Object.keys(rest).join(", ")} (a footprint is a name or a generator's settings, never a copied drawing)`);
    if (generator !== undefined && !GENERATORS.has(generator?.id)) bad(f.path, "program", `generator ${generator?.id} isn't one of Qixi's`);
    for (const [k, v] of Object.entries(byPackage ?? {})) {
      const odd = isObj(v) ? Object.keys(v).filter((x) => !["footprint", "description", "pinMap"].includes(x)) : ["?"];
      if (odd.length) bad(f.path, "format", `${k}: unknown fields ${odd.join(", ")} (a footprint is a name, never a copied drawing)`);
      else if (!/^[A-Za-z0-9_.+-]+:[A-Za-z0-9_.,+=()-]+$/.test(v.footprint ?? "")) bad(f.path, "format", `${k}: a footprint is named library:name`);
    }
  }

  function checkStep(f) {
    if (!/^ISO-10303-21;/.test(f.text)) return bad(f.path, "format", "isn't a STEP file");
    const head = f.text.slice(0, 6000);
    if (/kicad|ksu mcad|packages3d/i.test(head)) return bad(f.path, "kicad-model", "its header says it comes from KiCad's 3D models, which are CC-BY-SA 4.0 and can't be given under CC0");
    if (/copyright|all rights reserved|licen[sc]e/i.test(head)) bad(f.path, "vendor", "its header carries someone's copyright or licence");
    if (/\b(DOCUMENT_FILE|EXTERNAL_SOURCE|EXTERNALLY_DEFINED_\w+|APPLIED_EXTERNAL_IDENTIFICATION_ASSIGNMENT)\b/i.test(f.text)) bad(f.path, "outside", "refers to another file");
    const hash = opts.kicad && stepFingerprint(f.text);
    const same = hash && opts.kicad.models.get(hash);
    if (same) bad(f.path, "kicad-model", `has the same points as KiCad's ${same}, which is CC-BY-SA 4.0 and can't be given under CC0`);
  }

  /** The page's words beside ours, and who matched them (Qixi's Q0579). */
  function checkWords(r, name, path, word) {
    if (r.quantity === undefined && r.label === undefined && r.column === undefined) word("word", `${name} has no name: a quantity from Qixi's list, or a label where the list has none`);
    if (typeof r.quantity === "string" && r.quantity !== "pin" && !WORDS.quantities.has(r.quantity)) word("word", `${name}: "${r.quantity.slice(0, 60)}" isn't one of Qixi's names for a quantity; the nearest: ${nearNames(r.quantity, r.unit)}. ${NEW_NAME}`);
    for (const k of isObj(r.at) ? Object.keys(r.at) : []) {
      if (!WORDS.quantities.has(k) && !WORDS.conditions.has(k)) word("word", `${name}: the condition "${k.slice(0, 60)}" isn't one of Qixi's names; the nearest: ${nearNames(k, /[^\d\s]\S*$/.exec(String(r.at[k]))?.[0])}. None of them: leave it in conditions, and a record "misfit" that proposes a name.`);
      if (/[µμΩ\u2126°º℃]|deg ?C/.test(r.at[k])) word("unit", `${name}: at.${k} is written with Qixi's units ("25 Cel", "10 uA"); the page's own sentence goes in conditions`);
    }
    const few = Object.hasOwn(WORDS.values, r.quantity ?? "") ? WORDS.values[r.quantity] : undefined;
    if (few && !few.includes(r.value)) word("word", `${name}: ${r.quantity} is one of ${few.join(", ")}`);
    const unit = typeof r.unit === "string" ? unitProblem(r.unit) : undefined;
    if (unit) word("unit", `${name}: ${unit}`);
    const { printed, matched } = r;
    if (printed !== undefined) {
      if (!isObj(printed) || !Object.keys(printed).length || Object.entries(printed).some(([k, v]) => !PRINTED.includes(k) || typeof v !== "string" || !v.trim())) return bad(path, "format", `${name}: printed has the page's symbol, name and unit as text; leave out what isn't seen there`);
      if (printed.unit !== undefined && typeof r.unit === "string" && !unit && otherSize(printed.unit, r.unit)) bad(path, "unit", `${name}: the page has ${printed.unit.slice(0, 30)}, the unit is ${r.unit}; the numbers stay in the printed unit`);
      if (r.quantity !== undefined && r.quantity !== "pin" && matched === undefined) bad(path, "provenance", `${name}: says who matched the page's words with ${r.quantity} (matched: kind, id, at, list)`);
    }
    if (matched !== undefined && (!isObj(matched) || !["agent", "human", "extracted"].includes(matched.kind) || ["id", "at"].some((k) => typeof matched[k] !== "string" || !matched[k]))) bad(path, "provenance", `${name}: matched says who (kind, id) and when (at)`);
  }

  /**
   * A table or drawing that was taken: what stands over its rows is on each of them (`heads`), and as many numbers, pins and
   * rows are recorded as the page has for this part (`count`). Lost conditions and lost rows were the second readers' findings.
   */
  function checkTable(l, name, held, path, open, data) {
    const rows = held.filter((r) => r.kind === "claim" && r.quantity !== "pin"), { heads, count } = l;
    if (heads === undefined) {
      if (l.what === "table" && rows.length) open(`${name}: doesn't say what stands over its rows (heads; [] when nothing does)`);
    } else if (!Array.isArray(heads) || heads.some((h) => !isObj(h) || typeof h.says !== "string" || !h.says.trim() || (h.at !== undefined && (!isObj(h.at) || !Object.keys(h.at).length)) || (h.unless !== undefined && typeof h.unless !== "boolean") || (h.records !== undefined && !(Array.isArray(h.records) && h.records.length && h.records.every((x) => typeof x === "string"))))) {
      bad(path, "format", `${name}: heads is a list of { says, at, unless, records }`);
    } else for (const h of heads) {
      const mine = new Map(held.map((r) => [r.id, r])), flat = (t) => String(t ?? "").replace(/\s+/g, " ").toLowerCase(), says = h.says.slice(0, 50);
      const strange = (h.records ?? []).filter((x) => !mine.has(x));
      if (strange.length) bad(path, "inventory", `${name}: "${says}" stands over ${strange.slice(0, 5).join(", ")}, which the line doesn't name`);
      const lost = (h.records ? h.records.map((x) => mine.get(x)).filter(Boolean) : rows).filter((r) => (h.at ? Object.entries(h.at).some(([k, v]) => r.at?.[k] === undefined || (!h.unless && r.at[k] !== v)) : !flat(r.conditions).includes(flat(h.says))));
      if (lost.length) open(`${name}: "${says}" stands over ${lost.slice(0, 12).map((r) => r.id).join(", ")}${lost.length > 12 ? ` and ${lost.length - 12} more` : ""}, which ${lost.length > 1 ? "don't" : "doesn't"} say it`);
    }
    const filled = (o, keys) => keys.filter((k) => o[k] !== undefined && o[k] !== "").length, cells = (text, column) => csvRows(text).filter((r, i) => i && (column === undefined || (r[csvRows(text)[0].findIndex((h) => h.replace(/\s*\[.*$/, "") === column)] ?? "").trim())).length;
    let numbers = 0, lines = 0;
    for (const r of held) {
      if (r.kind === "claim") numbers += r.quantity === "pin" ? 1 : typeof r.column === "string" ? cells(data(r.column.split("#")[0]), r.column.split("#")[1]) : filled(r, ["min", "typ", "max"]) + (PLAIN.test(r.value ?? "") || RANGE.test(r.value ?? "") ? 1 : 0);
      if (r.kind === "drawing") for (const d of r.dims ?? []) numbers += filled(d, ["min", "nom", "max"]);
      if (r.kind === "table") lines += cells(data(r.data));
    }
    if (count === undefined) return void ((numbers || lines) && open(`${name}: doesn't say how many numbers and rows the page has (count)`));
    const whole = (n) => n === undefined || (Number.isInteger(n) && n >= 0);
    if (!isObj(count) || Object.keys(count).some((k) => !["numbers", "rows", "why"].includes(k)) || !whole(count.numbers) || !whole(count.rows) || (count.why !== undefined && typeof count.why !== "string")) return bad(path, "format", `${name}: count is { numbers, rows, why }`);
    for (const [what, page, here] of [["numbers", count.numbers ?? 0, numbers], ["rows", count.rows ?? 0, lines]]) if (page !== here && !count.why?.trim()) open(`${name}: the page has ${page} ${what} for this part, ${here} are recorded; if that is right, count says why`);
  }

  /** Each page of each source has a line that says what was taken and what wasn't (Qixi's Q0583). `open` gets what is missing. */
  function checkInventory(head, rows, path, open, data, there) {
    const lines = rows.filter((r) => r.kind === "inventory"), records = new Map(rows.filter((r) => r.kind !== "inventory").map((r) => [r.id, r])), named = new Set();
    for (const l of lines) {
      const name = `inventory ${l.id}`, { from, pages, records: by } = l;
      if (!INVENTORY_WHAT.includes(l.what) || typeof l.name !== "string" || !l.name || !TAKEN.includes(l.taken) || !Number.isInteger(from?.page) || (pages !== undefined && !(Array.isArray(pages) && pages.every(Number.isInteger))) || (by !== undefined && !(Array.isArray(by) && by.every((x) => typeof x === "string")))) {
        bad(path, "format", `${name}: says what (${INVENTORY_WHAT.join(", ")}), its name on the page, taken (${TAKEN.join(", ")}) and from (source, page)`);
        continue;
      }
      if (l.kept !== undefined && !(Array.isArray(l.kept) && l.kept.length && l.kept.every((x) => typeof x === "string" && KEPT.test(x)))) bad(path, "format", `${name}: kept is a list of registers.jsonl, errata.jsonl, cell:<id>`);
      else for (const x of l.kept ?? []) if (!there(x)) bad(path, "inventory", `${name}: kept in ${x}, which isn't there`);
      if (l.chapter !== undefined ? !CHAPTERS.some(([id]) => id === l.chapter) || !["later", "skipped"].includes(l.taken) : l.taken === "skipped") bad(path, "inventory", `${name}: what is skipped (or left for later) says the chapter it would be in: ${CHAPTERS.map(([id]) => id).join(", ")}`);
      if (HELD.includes(l.taken) && !by?.length && !l.kept) bad(path, "inventory", `${name}: taken, so it names the records that hold it, or where else it is kept`);
      if (!["yes", "facts"].includes(l.taken) && !(typeof l.why === "string" && l.why.trim())) bad(path, "inventory", `${name}: not taken in full, so it says why`);
      for (const x of by ?? []) records.has(x) ? named.add(x) : bad(path, "inventory", `${name}: names ${x.slice(0, 40)}, which isn't there`);
      if (["yes", "part"].includes(l.taken) && by?.length && ["table", "drawing"].includes(l.what)) checkTable(l, name, (by ?? []).map((x) => records.get(x)).filter(Boolean), path, open, data);
    }
    const later = lines.filter((l) => l.taken === "later");
    if (later.length) notes.push({ path: path.split("/")[0], message: `left for later: ${later.slice(0, 20).map((l) => `${String(l.name).slice(0, 50)} (page ${l.from.page})`).join(", ")}` });
    for (const s of head.sources) {
      if (!Number.isInteger(s.pages) || s.pages < 1) { open(`source ${s.id} doesn't say how many pages it has`); continue; }
      const seen = new Set(lines.filter((l) => l.from?.source === s.id).flatMap((l) => [l.from.page, ...(Array.isArray(l.pages) ? l.pages : [])])), none = [];
      for (let i = 1; i <= Math.min(s.pages, 5000); i++) if (!seen.has(i)) none.push(i);
      if (none.length) open(`source ${s.id}: nothing says what was taken from page ${none.slice(0, 30).join(", ")}${none.length > 30 ? " ..." : ""} (kind inventory)`);
    }
    const loose = [...records.values()].filter((r) => ["claim", "figure", "table", "drawing", "misfit"].includes(r.kind) && r.from?.page && !named.has(r.id)).map((r) => r.id);
    if (loose.length) open(`no inventory line names ${loose.slice(0, 20).join(", ")}${loose.length > 20 ? ` and ${loose.length - 20} more` : ""}`);
    if (!rows.some((r) => r.kind === "claim" && r.quantity === "rohs")) open('says nothing about RoHS: a claim rohs with what the page states, or "not stated"');
  }

  function checkDatasheet(p, f, get) {
    const [head, ...rows] = f.json;
    if (head.kind !== "datasheet" || !(head.schemaVersion === DATASHEET_SCHEMA || (head.schemaVersion === PUBLIC.datasheet && opts.released)) || !Array.isArray(head.sources)) return bad(f.path, "format", `line 1 is the header (kind: datasheet, schemaVersion: ${DATASHEET_SCHEMA}, part, sources)`);
    // Names and units: refused here; in a part that is already released, a word this copy of the list doesn't have is only noted.
    const word = (rule, message) => (opts.released ? notes.push({ path: p.name, message }) : bad(f.path, rule, message));
    if (head.schemaVersion === DATASHEET_SCHEMA) {
      const why = classProblem(head.partClass, p.partKind, rows.some((r) => r.kind === "misfit" && r.lacks === "class"));
      if (why) word("class", why);
    }
    checkProvenance(f.path, head.provenance);
    const once = head.schemaVersion === PUBLIC.datasheet, { sources: given, ...own } = head;
    const strange = recordProblem("datasheet", { ...own, sources: given.map((s) => (isObj(s) ? Object.fromEntries(Object.entries(s).filter(([k]) => !["file", "kept", "origin"].includes(k))) : s)) }, { header: true, once });
    if (strange) bad(f.path, "record", strange);
    const sources = new Map(), csv = new Set();
    for (const s of head.sources) {
      if (!isObj(s)) { bad(f.path, "format", "sources is a list of { id, name, url, sha256, pages }"); continue; }
      sources.set(s.id, s);
      let host = "";
      try { host = new URL(s.url).hostname; } catch { /* said below */ }
      if (PEOPLE.test(host) || /\/(forums?|community|blog)\//i.test(String(s.url))) bad(f.path, "place", `source ${s.id} is a page where people write (${host}), not the maker's document. ${FITS_NOWHERE}`);
      else if (host && !/\.pdf\b/i.test(s.url)) notes.push({ path: p.name, message: `source ${s.id}: ${s.url.slice(0, 100)} doesn't look like the address of a document; is it the maker's own?` });
      if (!webAddress(s.url)) bad(f.path, "source", `source ${s.id} has no web address`);
      if (!/^[0-9a-f]{64}$/.test(s.sha256 ?? "")) bad(f.path, "source", `source ${s.id} has no sha256 of the file that was read`);
      for (const k of ["file", "kept", "origin"]) if (s[k] !== undefined) bad(f.path, "maker-pdf", `source ${s.id} names a kept file (${k}); give its address instead`);
    }
    if (!sources.size) bad(f.path, "source", "names no datasheet (sources)");
    if (head.schemaVersion === DATASHEET_SCHEMA) checkInventory({ ...head, sources: [...sources.values()] }, rows, f.path, (message) => word("inventory", message), (t) => get(`views/datasheet/${t}`)?.text ?? "", (x) => (x.startsWith("cell:") ? partIds.has(x.slice(5)) : !!get(KEPT_AT[x])));
    const readings = head.secondReadings;
    if (readings !== undefined && !(Array.isArray(readings) && readings.every((x) => isObj(x) && isObj(x.by) && ["agent", "human"].includes(x.by.kind) && typeof x.by.id === "string" && x.by.id && typeof x.at === "string" && (x.notRead === undefined || typeof x.notRead === "string")))) bad(f.path, "provenance", "secondReadings is a list of { by: { kind, id }, at, notRead }");
    else if (head.schemaVersion === DATASHEET_SCHEMA && !readings?.length) notes.push({ path: p.name, message: "nobody who didn't make it has read it against the datasheet yet (secondReadings)" });
    const seen = new Set(), fits = new Set(rows.filter((r) => r.kind === "misfit" && Array.isArray(r.about)).flatMap((r) => r.about));
    for (const r of rows) {
      const name = `${r.kind} ${r.id}`;
      const odd = recordProblem("datasheet", r, { once });
      if (odd) bad(f.path, "record", `${name.slice(0, 80)}: ${odd}`);
      // Where the maker says it. A thing the document doesn't say has no page; the inventory shows that every page was read.
      if (PLACED.includes(r.kind) && !(r.kind === "claim" && r.value === "not stated")) {
        const page = r.from?.page, pages = sources.get(r.from?.source)?.pages;
        if (!sources.has(r.from?.source)) bad(f.path, "place", `${name} doesn't say which of the maker's documents it is from (from.source)`);
        else if (!Number.isInteger(page) || page < 1) (once ? (m) => notes.push({ path: p.name, message: m }) : (m) => bad(f.path, "place", m))(`${name} doesn't say the page it stands on (from.page). ${FITS_NOWHERE}`);
        else if (Number.isInteger(pages) && page > pages) bad(f.path, "place", `${name}: page ${page} of a document of ${pages} pages`);
      }
      if (r.kind === "issue") {
        const about = Array.isArray(r.about) ? r.about : [], gone = about.filter((x) => !rows.some((o) => o.id === x));
        const wrong = !ISSUE_TYPES.includes(r.type) ? `type is one of ${ISSUE_TYPES.join(", ")}` : gone.length || (!about.length && r.type !== "missing") ? `about names this datasheet's records${gone.length ? `; ${gone.slice(0, 3).join(", ")} isn't there` : ""}` : undefined;
        if (wrong) (once ? (m) => notes.push({ path: p.name, message: m }) : (m) => bad(f.path, "record", m))(`${name}: an issue is a datasheet that disagrees with itself or lacks something; ${wrong}. ${FITS_NOWHERE}`);
      }
      for (const t of [r.column?.split?.("#")[0], r.table, r.data]) if (typeof t === "string") csv.add(`views/datasheet/${t}`);
      if (r.kind === "variants") {
        const head = csvRows(get(`views/datasheet/${r.table}`)?.text ?? "")[0] ?? [], keys = Array.isArray(r.keys) ? r.keys : [];
        const loose = head.map((h) => h.replace(/\s*\[.*$/, "")).filter((h) => !keys.includes(h) && !/^(when\.[\w-]+|identity\.(mpn|lcsc|manufacturer|jlc))$/.test(h) && !rows.some((o) => o.column === `${r.table}#${h}`));
        if (loose.length) bad(f.path, "record", `${name}: no claim names the column ${loose.slice(0, 5).join(", ")} of ${r.table}, so nothing says what it is or where it stands`);
        const odd = [...new Set(columnCells(get(`views/datasheet/${r.table}`)?.text, "identity.jlc") ?? [])].filter((c) => c && !JLC_CLASSES.includes(c));
        if (odd.length) word("record", `${name}: identity.jlc is JLCPCB's class of a row, ${JLC_CLASSES.join(", ")} or blank, not ${odd.slice(0, 3).map((c) => `"${c.slice(0, 20)}"`).join(", ")}`);
      }
      if (head.schemaVersion === DATASHEET_SCHEMA && r.kind === "claim" && r.quantity === undefined && !fits.has(r.id)) word("word", `${name}: has a label and no name from Qixi's list, so a record "doesn't fit yet" (misfit) is about it`);
      if (r.kind === "misfit") {
        if (typeof r.title !== "string" || !r.title.trim() || typeof r.text !== "string" || !r.text.trim() || !LACKS.includes(r.lacks) || !Number.isInteger(r.from?.page)) bad(f.path, "format", `${name}: has a title, the whole fact in your own words (text), what the format lacks (${LACKS.join(", ")}) and from (source, page)`);
        else if (r.text.length > LIMITS.misfit) bad(f.path, "vendor", `${name}: ${r.text.length} letters; at most ${LIMITS.misfit}, in your own words`);
        if (r.about !== undefined && !(Array.isArray(r.about) && r.about.length && r.about.every((x) => rows.some((o) => o.id === x && o !== r)))) bad(f.path, "format", `${name}: about is a list of this datasheet's records`);
        else {
          const why = LACKS.includes(r.lacks) ? proposalProblem(r) : undefined;
          if (why) bad(f.path, "proposal", `${name}: ${why}`);
        }
      }
      if (r.kind === "claim") {
        const odd = CLAIM_TEXTS.filter((k) => r[k] !== undefined && typeof r[k] !== "string");
        if (isObj(r.at)) odd.push(...Object.keys(r.at).filter((k) => typeof r.at[k] !== "string").map((k) => `at.${k}`));
        else if (r.at !== undefined) odd.push("at");
        if (odd.length) bad(f.path, "format", `${name}: ${odd.join(", ")} must be text ("min": "4.5")`);
        if (!odd.length && head.schemaVersion === DATASHEET_SCHEMA) checkWords(r, name, f.path, word);
        for (const k of head.schemaVersion === DATASHEET_SCHEMA && !odd.length ? ["min", "typ", "max"] : []) {
          const why = r[k] === undefined ? undefined : limitProblem(r[k], k, r.unit);
          if (why) word("limit", `${name}: ${k}: ${why}`);
        }
        if (!odd.length && !once) { const why = limitPlace(r, rows); if (why) word("limit", `${name}: ${why}`); }
        if (r.about !== undefined && !(Array.isArray(r.about) && r.about.length && r.about.every((x) => rows.some((o) => o.id === x)))) bad(f.path, "format", `${name}: about is a list of this datasheet's records`);
        if (r.of !== undefined && !(Array.isArray(r.of) && r.of.length && r.of.every((x) => typeof x === "string" && OF.test(x)))) bad(f.path, "format", `${name}: of is a list of what it belongs to in registers.jsonl ("cmd:sector-erase", "reg:RCC.CFGR.HPRE")`);
        else if (r.of && !get(KEPT_AT["registers.jsonl"])) bad(f.path, "format", `${name}: belongs to ${r.of.join(", ")}, and the part has no registers.jsonl`);
        // Facts in our own words, with the page: not the maker's text.
        if (typeof r.value === "string" && r.value.length > LIMITS.statement) bad(f.path, "vendor", `${name}: ${r.value.length} letters; a statement is short and in your own words (at most ${LIMITS.statement})`);
      }
      if (seen.has(name)) bad(f.path, "id", `${name} is there twice`);
      seen.add(name);
      if (r.kind === "table" && (typeof r.title !== "string" || !r.title || typeof r.data !== "string")) bad(f.path, "format", `${name}: a table has a title and its cells (data: data/<file>.csv)`);
      if (r.kind === "table" && !once) {
        const lacks = rows.some((m) => m.kind === "misfit" && m.lacks === "topic" && m.about?.includes(r.id));
        if (r.layout !== undefined ? r.topic !== undefined : !(typeof r.topic === "string" && Object.hasOwn(TOPICS, r.topic)) && !(r.topic === undefined && lacks)) bad(f.path, "topic", `${name}: ${r.layout !== undefined ? "its layout says what it is, so it has no topic" : `says what it is about (topic): ${Object.entries(TOPICS).map(([k, [, says]]) => `${k} (${says})`).join("; ")}. None of them: a record "misfit" that lacks a topic and proposes one`}`);
      }
      if (r.kind === "table" && r.layout !== undefined) {
        const t = csvRows(get(`views/datasheet/${r.data}`)?.text ?? "");
        if (!Object.hasOwn(LAYOUTS, r.layout) || t[0]?.join() !== LAYOUTS[r.layout].join()) bad(f.path, "format", `${name}: a layout is one of ${Object.entries(LAYOUTS).map(([k, c]) => `${k} (columns ${c.join(", ")})`).join("; ")}`);
        else if (r.layout === "dimensions") for (const c of t.slice(1)) {
          const at = `${name}: ${c[1] || c[2] || "a row"}`, [min, nominal, max, tolerance] = c.slice(3, 7), odd = [min, nominal, max].find((x) => x && !PLAIN.test(x));
          if (!c[1] && !c[2]) bad(f.path, "format", `${at}: has a letter or says what it is`);
          if (odd || !(min || nominal || max)) bad(f.path, "limit", `${at}: min, nominal and max are numbers, and one of them is there`);
          if (tolerance && !(nominal && /^(±\d+(\.\d+)?|\+\d+(\.\d+)?\/-\d+(\.\d+)?)$/.test(tolerance))) bad(f.path, "limit", `${at}: a tolerance goes with a nominal, as ±0.1 or +0.1/-0`);
          if (!c[7] || unitProblem(c[7])) word("unit", `${at}: ${c[7] ? unitProblem(c[7]) : "has no unit"}`);
        }
        else for (const c of t.slice(1)) {
          const gone = (c[7] ?? "").split(";").map((x) => x.trim()).filter((x) => x && !rows.some((o) => o.id === x));
          if (!c[0] || !c[1] || !c[4] || !EDGES.includes(c[2]) || !EDGES.includes(c[5]) || gone.length) bad(f.path, "format", `${name}: ${c[0] || "a row"}: a time from a signal's edge (rise, fall, change) to another's${gone.length ? `; ${gone.join(", ")} isn't there` : ""}`);
        }
      }
      if (r.kind === "figure" && head.schemaVersion === DATASHEET_SCHEMA && r.data !== undefined && !["vectors", "pixels", "eye"].includes(r.read)) bad(f.path, "source", `${name}: says how its points were read (read: vectors, pixels or eye)`);
      if (r.kind === "figure" && r.bound !== undefined && !["max", "min"].includes(r.bound)) bad(f.path, "format", `${name}: bound says that the curve is a limit: max or min`);
      if (r.kind === "figure" && head.schemaVersion === DATASHEET_SCHEMA) for (const k of ["x", "y"]) { 
        const q = r[k]?.quantity, wrong = typeof r[k]?.unit === "string" ? unitProblem(r[k].unit) : undefined;
        if (wrong) word("unit", `${name}: ${k}: ${wrong}`);
        if (typeof q !== "string" || !(WORDS.quantities.has(q) || WORDS.conditions.has(q))) word("word", `${name}: ${k}: "${String(q).slice(0, 40)}" isn't one of Qixi's names; the nearest: ${nearNames(String(q), r[k]?.unit)}`);
      }
      if (r.kind === "claim" && r.value === "not stated" && !sources.has(r.from?.source)) bad(f.path, "place", `${name} doesn't say which document was looked through (from.source)`);
      for (const t of [r.column?.split?.("#")[0], r.kind === "variants" ? r.table : undefined, ["figure", "table"].includes(r.kind) ? r.data : undefined]) {
        if (t !== undefined && !get(`views/datasheet/${t}`)) bad(f.path, "outside", `${name} reads ${t}, which isn't there`);
      }
      if (r.kind === "misfit") p.misfits.push({ id: String(r.id), title: String(r.title), lacks: String(r.lacks), page: r.from?.page, ...(typeof r.proposed === "string" ? { proposed: r.proposed } : {}) });
    }
    // The values parts of this class are compared by: each is there as a number, or said to be missing.
    if (!once) for (const row of compareClass(head.partClass, [{ name: p.name, records: rows, columnOf: (ref) => columnCells(get(`views/datasheet/${ref.split("#")[0]}`)?.text, ref.split("#")[1]) }])) for (const why of row.problems) word("compare", `a ${head.partClass} is compared by its ${row.label.toLowerCase()}: ${why.slice(p.name.length + 2)}`);
    for (const g of files.values()) if (g.part === p.name && g.kind === "csv" && !csv.has(g.inside)) bad(`${p.name}/${g.inside}`, "record", "no record of datasheet.jsonl names this file, so nothing says what it is or where it stands");
  }

  function checkEntry(p, f, get) {
    const d = f.json, entry = f.inside.split("/")[2];
    const odd = Object.keys(d).filter((k) => !ENTRY_KEYS.has(k));
    if (d.review !== undefined) bad(f.path, "label", "carries someone's review; a shared model has none");
    if (d.link !== undefined || (typeof d.form === "string" && !["subckt", "behavioural"].includes(d.form))) return bad(f.path, "format", `only a SPICE subcircuit of the part's own is taken (form subckt or behavioural), not ${d.link ? "a link" : d.form}`);
    if (odd.length) bad(f.path, "format", `unknown fields: ${odd.join(", ")}`);
    if (!ENTRY.test(entry) || d.entry !== entry || d.kind !== "sim-model" || d.simModelSchemaVersion !== 2) bad(f.path, "format", "kind sim-model, simModelSchemaVersion 2, entry named as its folder");
    if (d.cell !== p.id || d.id !== `model:${p.id}:${entry}`) bad(f.path, "id", `cell must be ${p.id} and id model:${p.id}:${entry}`);
    else claim(f.path, d.id);
    if (d.source?.kind === "vendor") bad(f.path, "vendor", "a vendor's model belongs to the vendor");
    checkProvenance(f.path, d.provenance);
    const model = typeof d.file === "string" ? get(`views/models/${entry}/${d.file}`) : undefined;
    if (d.file !== `${entry}.lib` || !model?.text) return bad(f.path, "outside", `the model file is ${entry}.lib, beside it`);
    const why = spiceProblem(model.text, { model: true });
    if (why) bad(model.path, "simulation", why);
    if (!/^[A-Za-z_][\w.$-]{0,60}$/.test(d.name ?? "") || !Array.isArray(d.ports) || !d.ports.length || !d.ports.every((x) => /^[\w.+-]{1,30}$/.test(x))) return bad(f.path, "format", "name and ports are plain names");
    // ngspice mixes up two models' helpers of the same name when they take parameters, and then runs neither (seen with ngspice-47).
    for (const [, n] of model.text.matchAll(/^[ \t]*\.subckt[ \t]+(\S+)/gim)) {
      const low = n.toLowerCase(), own = d.name.toLowerCase();
      if (low !== own && !low.startsWith(`${own}_`)) bad(model.path, "simulation", `the helper ${n} needs a name of its own, ${d.name}_${n}: another model's helper of the same name would break both`);
      if (low === own && subcircuits.has(low)) bad(model.path, "simulation", `${n} is also the model of ${subcircuits.get(low)}`);
      if (low === own) subcircuits.set(low, p.name);
    }
    const sub = model.text.split(/\r?\n/).map((l) => l.trim().split(/\s+/)).find((l) => /^\.subckt$/i.test(l[0]) && l[1]?.toLowerCase() === d.name.toLowerCase());
    if (!sub) return bad(model.path, "format", `no .subckt ${d.name}`);
    const ports = sub.slice(2, sub.findIndex((t, i) => i > 1 && (/^params:$/i.test(t) || t.includes("="))) >>> 0);
    if (ports.join(" ").toLowerCase() !== d.ports.join(" ").toLowerCase()) bad(f.path, "format", `ports are ${d.ports.join(" ")}, but the .subckt has ${ports.join(" ")}`);
    if (typeof d.limits !== "string" || !d.limits || typeof d.method !== "string" || !d.method) bad(f.path, "source", "says how the model was made (method) and what it leaves out (limits)");
    if (!Array.isArray(d.numbers) || !d.numbers.length) bad(f.path, "source", "lists the numbers it was built from (numbers)");
    for (const n of d.numbers ?? []) if (!["datasheet", "FITTED"].includes(n?.from) || !n.where) bad(f.path, "source", `number ${n?.name}: from is "datasheet" or "FITTED" (an estimate), and where says which page or why`);
    if (!Array.isArray(d.checks) || !d.checks.length) return bad(f.path, "source", "has no checks against the datasheet");
    if (d.checks.length > LIMITS.checksPerModel) return bad(f.path, "size", `${d.checks.length} checks; the limit is ${LIMITS.checksPerModel}`);
    const seen = new Set();
    let fine = !why;
    for (const c of d.checks) {
      const name = `check ${c?.id}`;
      const w = !isObj(c) || !/^[\w.-]{1,40}$/.test(c.id ?? "") || seen.has(c.id) ? "needs an id of its own"
        : typeof c.bench !== "string" || !c.bench.includes("{model}") ? "its bench doesn't use the model (XDUT <nodes> {model})"
        : spiceProblem(c.bench.replaceAll("{model}", d.name)) ?? analysisProblem(c.analysis) ?? vectorProblem(c.measure?.vector)
        ?? (["at", "max", "min", "x_at_max", "x_at_min", "x_at_level"].includes(c.measure.kind) ? undefined : `unknown measure ${c.measure.kind}`)
        ?? (Array.isArray(c.points) && c.points.length && c.points.every((q) => typeof q?.expect === "number" && [q.rel, q.abs].every((t) => t === undefined || (typeof t === "number" && t >= 0))) ? undefined : "has no points with a number to expect, or a tolerance that isn't one");
      seen.add(c?.id);
      if (w) (bad(f.path, "simulation", `${name}: ${w}`), (fine = false));
      else for (const q of c.points) if ((q.from !== undefined && !["datasheet", "FITTED"].includes(q.from)) || !q.where) bad(f.path, "source", `${name}: each point says where it comes from (from, where)`);
    }
    if (!fine) return;
    // A tolerance as large as the value itself also passes a model that gives nothing.
    const loose = d.checks.filter((c) => c.points.some((q) => !q.bound && q.expect !== 0 && Math.max((q.rel ?? 0) * Math.abs(q.expect), q.abs ?? 0) >= Math.abs(q.expect)));
    if (loose.length) notes.push({ path: p.name, message: `${loose.length} checks allow an error as large as the value itself (${loose.slice(0, 5).map((c) => c.id).join(", ")})` });
    const v = d.validation;
    if (!isObj(v) || !Array.isArray(v.checks)) return bad(f.path, "results", "the checks haven't been run (no validation)");
    if (v.modelHash !== modelHash(d, model.text)) bad(f.path, "results", "the recorded results are for another version of the model or its checks: run them again");
    if (v.checks.map((c) => c.id).join() !== d.checks.map((c) => c.id).join()) bad(f.path, "results", "the recorded results aren't for these checks");
    else if (v.checks.some((c, i) => !Array.isArray(c.points) || c.points.length !== d.checks[i].points.length || c.points.some((q, j) => q.expect !== d.checks[i].points[j].expect))) bad(f.path, "results", "the recorded results aren't for these checks' points");
    else {
      const form = v.checks.map(resultForm);
      if (form.includes("wrong") || (form.includes("older") && !opts.released)) bad(f.path, "results", "the recorded results lack what Qixi reads: each point has got, error, relError, allowed, from and pass. Run them again");
      // Out already, in the form before: Qixi works out what is missing from the checks and what was measured, and passes nothing without it.
      else if (form.includes("older")) notes.push({ path: p.name, message: "recorded results in an older form, without all that Qixi reads (got, error, relError, allowed, from, pass): the next version has them" });
    }
    if (v.pass !== v.checks.every((c) => c.pass === true)) bad(f.path, "label", "says the checks pass, but some don't");
    if (d.default === true && v.pass !== true) bad(f.path, "label", "is the part's default model although its checks don't all pass");
    p.models.push({ path: f.path, file: model.path, doc: d, text: model.text });
  }

  return { library, problems, notes, parts: [...parts.values()] };
}
