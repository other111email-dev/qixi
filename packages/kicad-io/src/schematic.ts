/**
 * Import KiCad schematics (.kicad_sch, KiCad 6–9 format) into Zhinü's model.
 * Portable (D0019): file access goes through a `readFile` callback supplied by the host.
 */
import {
  type Label,
  type LibGraphic,
  type LibPin,
  type LibSymbol,
  type PinType,
  type Point,
  type Project,
  type Rotation,
  SCHEMA_VERSION,
  flagsToPowered,
  numberSheetBoxes,
  type SheetDoc,
  type SheetRef,
  type SymbolInstance,
  type TextStyle,
  fillKicadOrder,
} from "@zhinu/core";
import { atom, child, children, hasFlag, head, isList, num, parseSExpr, printSExpr, type SList, yesNo } from "./sexpr.ts";

export type ReadFile = (path: string) => Promise<string>;

const tilde = (s: string) => (s === "~" ? "" : s);

/**
 * KiCad escapes some characters in names as {tokens}, e.g. "VPP{slash}MCLR"
 * means "VPP/MCLR". Labels written either way connect, so names are decoded.
 */
const ESCAPES: Record<string, string> = {
  slash: "/", backslash: "\\", lt: "<", gt: ">", colon: ":", dblquote: '"', quote: "'",
  tab: "\t", return: "\n", brace: "{", space: " ",
};
export const unescapeName = (s: string): string =>
  s.replace(/\{(\w+)\}/g, (m, k: string) => ESCAPES[k] ?? m);
const at = (l: SList | undefined): Point => ({ x: num(l, 1), y: num(l, 2) });

function property(l: SList, name: string): string | undefined {
  for (const p of children(l, "property")) if (atom(p, 1) === name) return atom(p, 2);
  return undefined;
}

/**
 * Text style from an (effects …) list, as KiCad 9.0.8 reads it
 * (sch_io_kicad_sexpr_parser.cpp, parseEDA_TEXT): (font (size h w) bold italic),
 * (justify left|right top|bottom mirror), (hide yes) or legacy bare `hide`.
 * `owner` is the item holding (at x y angle) and maybe (hide yes).
 */
function textStyle(owner: SList | undefined, effects = owner ? child(owner, "effects") : undefined): TextStyle {
  const font = effects ? child(effects, "font") : undefined;
  const size = font && child(font, "size") ? num(child(font, "size"), 1) : 1.27;
  const justify = effects ? child(effects, "justify") : undefined;
  const words = new Set((justify?.items.slice(1) ?? []).map((x) => (x.type === "atom" ? x.value : "")));
  const pos = owner ? child(owner, "at") : undefined;
  const hidden =
    (owner ? yesNo(owner, "hide", false) : false) || (effects ? hasFlag(effects, "hide") || yesNo(effects, "hide", false) : false);
  return {
    size,
    angle: pos?.items[3] ? num(pos, 3) : 0,
    h: words.has("left") ? "left" : words.has("right") ? "right" : "center",
    v: words.has("top") ? "top" : words.has("bottom") ? "bottom" : "center",
    hidden,
    bold: font ? hasFlag(font, "bold") || yesNo(font, "bold", false) : false,
    italic: font ? hasFlag(font, "italic") || yesNo(font, "italic", false) : false,
  };
}

const strokeWidth = (l: SList) => {
  const w = child(child(l, "stroke") ?? { type: "list", items: [] }, "width");
  return w ? num(w) : 0;
};
const fillType = (l: SList): LibGraphic["fill"] => {
  const v = atom(child(child(l, "fill") ?? { type: "list", items: [] }, "type"));
  return v === "outline" || v === "background" || v === "color" ? v : "none";
};
/**
 * A shape's fill colour, `(fill (type color) (color r g b a))` (KiCad 9.0.8 sch_io_kicad_sexpr_parser.cpp parseFill:
 * r, g, b as 0–255 integers, alpha a double clamped to 0–1), as "#rrggbb" or "#rrggbbaa" (D0508).
 */
const fillColor = (l: SList): { fillColor?: string } => {
  const f = child(l, "fill");
  const c = f ? child(f, "color") : undefined;
  if (!c || atom(child(f!, "type")) !== "color") return {};
  const hex = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  const a = Math.max(0, Math.min(1, num(c, 4)));
  // KiCad writes (color 0 0 0 0) for "unspecified": the body colour, as no colour here.
  if (a === 0 && num(c, 1) === 0 && num(c, 2) === 0 && num(c, 3) === 0) return {};
  return { fillColor: `#${hex(num(c, 1))}${hex(num(c, 2))}${hex(num(c, 3))}${a >= 1 ? "" : hex(a * 255)}` };
};
const ptsOf = (l: SList) => children(child(l, "pts") ?? { type: "list", items: [] }, "xy").map((xy) => at(xy));

/** Graphics of one unit/body style (KiCad 9.0.8 parseSymbolArc/Circle/PolyLine/Rectangle/Bezier/Text). */
function parseGraphics(sub: SList, unit: number, bodyStyle: number): LibGraphic[] {
  const out: LibGraphic[] = [];
  for (const g of sub.items) {
    if (!isList(g)) continue;
    const base = { unit, bodyStyle, width: strokeWidth(g), fill: fillType(g), ...fillColor(g) };
    switch (head(g)) {
      case "polyline": out.push({ kind: "polyline", pts: ptsOf(g), ...base }); break;
      case "bezier": out.push({ kind: "bezier", pts: ptsOf(g), ...base }); break;
      case "rectangle": out.push({ kind: "rect", a: at(child(g, "start")), b: at(child(g, "end")), ...base }); break;
      case "circle": out.push({ kind: "circle", center: at(child(g, "center")), radius: num(child(g, "radius")), ...base }); break;
      case "arc":
        if (child(g, "mid")) out.push({ kind: "arc", start: at(child(g, "start")), mid: at(child(g, "mid")), end: at(child(g, "end")), ...base });
        break; // legacy (radius …) arcs: not in KiCad 6+ files
      case "text": {
        // Symbol text angles are in tenths of a degree (sch_io_kicad_sexpr_parser.cpp parseSymbolText).
        const style = textStyle(g);
        out.push({ kind: "text", at: at(child(g, "at")), text: atom(g) ?? "", style: { ...style, angle: style.angle / 10 }, ...base });
        break;
      }
    }
  }
  return out;
}

/** KiCad's paper names and sizes in mm, landscape (the reader's table; also what the writer names a size by). */
export const PAPER: Record<string, [number, number]> = {
  A5: [210, 148], A4: [297, 210], A3: [420, 297], A2: [594, 420], A1: [841, 594], A0: [1189, 841],
  A: [279.4, 215.9], B: [431.8, 279.4], C: [558.8, 431.8], D: [863.6, 558.8], E: [1117.6, 863.6],
  USLetter: [279.4, 215.9], USLegal: [355.6, 215.9], USLedger: [431.8, 279.4],
};
function paperSize(root: SList): Point {
  const p = child(root, "paper");
  const name = atom(p) ?? "A4";
  let [w, h] = name === "User" ? [num(p, 2), num(p, 3)] : (PAPER[name] ?? PAPER["A4"]!);
  if (p && hasFlag(p, "portrait")) [w, h] = [h, w];
  return { x: w, y: h };
}

function parsePin(p: SList, unit: number, bodyStyle: number): LibPin {
  const pos = child(p, "at");
  return {
    // KiCad writes empty pin names/numbers as "~".
    number: tilde(atom(child(p, "number")) ?? ""),
    name: tilde(atom(child(p, "name")) ?? ""),
    type: (atom(p, 1) ?? "unspecified") as PinType,
    at: at(pos),
    angle: pos?.items[3] ? num(pos, 3) : 0,
    length: child(p, "length") ? num(child(p, "length")) : 0,
    hidden: hasFlag(p, "hide") || yesNo(p, "hide", false),
    nameSize: textStyle(child(p, "name")).size,
    numberSize: textStyle(child(p, "number")).size,
    unit,
    bodyStyle,
  };
}

function parseLibSymbols(libSymbols: SList | undefined): Record<string, LibSymbol> {
  const raw = new Map<string, SList>();
  for (const s of children(libSymbols ?? { type: "list", items: [] }, "symbol")) raw.set(atom(s)!, s);

  const out: Record<string, LibSymbol> = {};
  const build = (libId: string, seen = new Set<string>()): LibSymbol | undefined => {
    if (out[libId]) return out[libId];
    const s = raw.get(libId);
    if (!s || seen.has(libId)) return undefined;
    seen.add(libId);

    const powerList = child(s, "power");
    const power: LibSymbol["power"] = !powerList ? "none" : atom(powerList) === "local" ? "local" : "global";
    const pins: LibPin[] = [];
    const graphics: LibGraphic[] = [];
    let unitCount = 1;
    for (const sub of children(s, "symbol")) {
      const m = /_(\d+)_(\d+)$/.exec(atom(sub) ?? "");
      const unit = m ? Number(m[1]) : 0;
      const bodyStyle = m ? Number(m[2]) : 0;
      unitCount = Math.max(unitCount, unit);
      for (const p of children(sub, "pin")) pins.push(parsePin(p, unit, bodyStyle));
      graphics.push(...parseGraphics(sub, unit, bodyStyle));
    }
    const pn = child(s, "pin_names");
    const pinNames = {
      offset: pn && child(pn, "offset") ? num(child(pn, "offset")) : 0.508,
      hidden: pn ? hasFlag(pn, "hide") || yesNo(pn, "hide", false) : false,
    };
    const pnum = child(s, "pin_numbers");
    const pinNumbersHidden = pnum ? hasFlag(pnum, "hide") || yesNo(pnum, "hide", false) : false;
    // Derived symbols (extends "Parent") inherit the parent's pins.
    const ext = atom(child(s, "extends"));
    if (ext && pins.length === 0) {
      const prefix = libId.includes(":") ? libId.slice(0, libId.indexOf(":") + 1) : "";
      const parent = build(prefix + ext, seen) ?? build(ext, seen);
      if (parent) {
        pins.push(...parent.pins);
        graphics.push(...parent.graphics);
        unitCount = parent.unitCount;
      }
    }
    const fields: Record<string, string> = {};
    for (const p of children(s, "property")) fields[atom(p, 1)!] = unescapeName(atom(p, 2) ?? "");
    return (out[libId] = { libId, fields, power, unitCount, pins, graphics, pinNames, pinNumbersHidden });
  };
  for (const id of raw.keys()) build(id);
  return out;
}

export interface LibraryEntry {
  /** Zhinü model of the symbol. */
  symbol: LibSymbol;
  /** KiCad text for embedding in a schematic (named "Lib:Name", derived symbols flattened). */
  kicad: string;
}

/**
 * Load a KiCad symbol library (.kicad_sym). Derived symbols (extends "Parent")
 * are flattened the way KiCad embeds them in schematics: the parent's units
 * and pins, with the child's name and properties.
 */
export function parseSymbolLibrary(text: string, libName: string): Map<string, LibraryEntry> {
  const root = parseSExpr(text);
  if (head(root) !== "kicad_symbol_lib") throw new Error(`${libName}: not a KiCad symbol library`);
  const raw = new Map<string, SList>();
  for (const s of children(root, "symbol")) raw.set(atom(s)!, s);

  const flatten = (name: string, seen = new Set<string>()): SList => {
    const s = raw.get(name);
    if (!s) throw new Error(`${libName}: no symbol ${name}`);
    const parentName = atom(child(s, "extends"));
    if (!parentName) return structuredCloneSList(s);
    if (seen.has(name)) throw new Error(`${libName}: circular extends at ${name}`);
    seen.add(name);
    const parent = flatten(parentName, seen);
    const childProps = children(s, "property");
    const out: SList = { type: "list", items: [] };
    for (const item of parent.items) {
      if (isList(item) && head(item) === "property") {
        const override = childProps.find((p) => atom(p, 1) === atom(item, 1));
        out.items.push(override ? structuredCloneSList(override) : item);
      } else if (isList(item) && head(item) === "symbol") {
        // Units are named "<Symbol>_<unit>_<style>"; rename to the child.
        const unitName = (atom(item) ?? "").replace(new RegExp(`^${escapeRe(parentName)}_`), `${name}_`);
        out.items.push({ ...item, items: [item.items[0]!, { type: "atom", value: unitName, quoted: true }, ...item.items.slice(2)] });
      } else out.items.push(item);
    }
    // Child-only properties go after the parent's.
    const lastProp = out.items.reduce((acc, e, i) => (isList(e) && head(e) === "property" ? i : acc), -1);
    const extra = childProps.filter((p) => !children(parent, "property").some((q) => atom(q, 1) === atom(p, 1)));
    out.items.splice(lastProp + 1, 0, ...extra.map(structuredCloneSList));
    return out;
  };

  const out = new Map<string, LibraryEntry>();
  for (const name of raw.keys()) {
    const flat = flatten(name);
    flat.items[1] = { type: "atom", value: `${libName}:${name}`, quoted: true };
    const kicad = printSExpr(flat);
    const symbol = parseLibSymbols({ type: "list", items: [{ type: "atom", value: "lib_symbols", quoted: false }, flat] })[`${libName}:${name}`]!;
    out.set(name, { symbol, kicad });
  }
  return out;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const structuredCloneSList = (l: SList): SList => parseSExpr(printSExpr(l));

function parseSymbolInstance(s: SList): SymbolInstance {
  const pos = child(s, "at");
  const fields: Record<string, string> = {};
  const fieldStyles: SymbolInstance["fieldStyles"] = {};
  for (const p of children(s, "property")) {
    fields[atom(p, 1)!] = unescapeName(atom(p, 2) ?? "");
    if (child(p, "at")) fieldStyles[atom(p, 1)!] = { at: at(child(p, "at")), style: textStyle(p) };
  }
  const annotations: SymbolInstance["annotations"] = [];
  const unit = child(s, "unit") ? num(child(s, "unit")) : 1;
  for (const project of children(child(s, "instances") ?? { type: "list", items: [] }, "project")) {
    for (const path of children(project, "path")) {
      annotations.push({
        path: atom(path)!,
        reference: atom(child(path, "reference")) ?? fields["Reference"] ?? "?",
        unit: child(path, "unit") ? num(child(path, "unit")) : unit,
      });
    }
  }
  const mirror = atom(child(s, "mirror"));
  const bodyStyle = child(s, "body_style") ?? child(s, "convert");
  return {
    uuid: atom(child(s, "uuid")) ?? "",
    libId: atom(child(s, "lib_name")) ?? atom(child(s, "lib_id")) ?? "",
    at: at(pos),
    rotation: (((pos?.items[3] ? num(pos, 3) : 0) % 360 + 360) % 360) as Rotation,
    mirror: mirror === "x" || mirror === "y" ? mirror : null,
    unit,
    bodyStyle: bodyStyle ? num(bodyStyle) : 1,
    fields,
    fieldStyles,
    inBom: yesNo(s, "in_bom", true),
    onBoard: yesNo(s, "on_board", true),
    dnp: yesNo(s, "dnp", false),
    fieldsAutoplaced: yesNo(s, "fields_autoplaced", false),
    annotations,
  };
}

function joinPath(dir: string, file: string): string {
  return dir ? `${dir}/${file}` : file;
}

const HEAD_ITEMS = new Set(["version", "generator", "generator_version", "uuid", "paper", "title_block"]);
/** Modelled items: re-emitted from the model on export (using their original text as a base). */
const MODELLED = new Set(["symbol", "wire", "label", "global_label", "hierarchical_label", "sheet", "bus", "bus_entry"]);
/** Regenerated from the model on export (their extra styling isn't worth keeping). */
const REGENERATED = new Set(["junction", "no_connect", "lib_symbols"]);

function kicadExtras(root: SList, text: string): SheetDoc["kicad"] {
  // The original text of each item, cut straight from the file (fast, and byte-identical).
  const raw = (l: SList) => (l.start !== undefined && l.end !== undefined ? text.slice(l.start, l.end) : printSExpr(l));
  const extras: NonNullable<SheetDoc["kicad"]> = { head: [], libSymbols: {}, items: {}, passthrough: [] };
  for (const s of children(child(root, "lib_symbols") ?? { type: "list", items: [] }, "symbol")) {
    extras.libSymbols[atom(s)!] = raw(s);
  }
  for (const item of root.items.slice(1)) {
    if (!isList(item)) continue;
    const h = head(item) ?? "";
    if (HEAD_ITEMS.has(h)) extras.head.push(raw(item));
    else if (MODELLED.has(h)) {
      const id = atom(child(item, "uuid"));
      if (id) extras.items[id] = raw(item);
    } else if (!REGENERATED.has(h)) extras.passthrough.push(raw(item));
  }
  return extras;
}

export function parseSheet(text: string, file: string, dir = "", warnings: string[] = []): SheetDoc {
  const root = parseSExpr(text);
  if (head(root) !== "kicad_sch") throw new Error(`${file}: not a KiCad schematic`);
  const version = Number(atom(child(root, "version")));
  if (version < 20211014) warnings.push(`${file}: file format ${version} is older than KiCad 6; may not import correctly`);

  const labels: Label[] = [];
  for (const [tag, kind] of [
    ["label", "local"],
    ["global_label", "global"],
    ["hierarchical_label", "hierarchical"],
  ] as const) {
    for (const l of children(root, tag)) {
      const st = textStyle(l);
      labels.push({
        uuid: atom(child(l, "uuid")), kind, text: unescapeName(atom(l)!), at: at(child(l, "at")),
        angle: st.angle, size: st.size, ...(atom(child(l, "shape")) ? { shape: atom(child(l, "shape"))! } : {}),
      });
    }
  }

  const sheets: SheetRef[] = children(root, "sheet").map((s) => ({
    uuid: atom(child(s, "uuid"))!,
    name: property(s, "Sheetname") ?? property(s, "Sheet name") ?? "",
    file: joinPath(dir, property(s, "Sheetfile") ?? property(s, "Sheet file") ?? ""),
    pins: children(s, "pin").map((p) => ({
      name: unescapeName(atom(p)!), at: at(child(p, "at")),
      angle: child(p, "at")?.items[3] ? num(child(p, "at"), 3) : 0,
      ...(atom(p, 2) ? { shape: atom(p, 2)! } : {}),
    })),
    at: at(child(s, "at")),
    size: at(child(s, "size")),
  }));

  for (const tag of ["netclass_flag", "directive_label"]) {
    const n = children(root, tag).length;
    if (n) warnings.push(`${file}: ${n} × ${tag} not supported yet (ignored)`);
  }

  return {
    file,
    uuid: atom(child(root, "uuid")) ?? "",
    kicad: kicadExtras(root, text),
    libSymbols: parseLibSymbols(child(root, "lib_symbols")),
    symbols: children(root, "symbol").map(parseSymbolInstance),
    wires: children(root, "wire").map((w) => {
      const pts = children(child(w, "pts")!, "xy").map((xy) => at(xy));
      return { uuid: atom(child(w, "uuid")), a: pts[0]!, b: pts[pts.length - 1]! };
    }),
    buses: children(root, "bus").map((w) => {
      const pts = children(child(w, "pts")!, "xy").map((xy) => at(xy));
      return { uuid: atom(child(w, "uuid")), a: pts[0]!, b: pts[pts.length - 1]! };
    }),
    // Wire-to-bus entries (sch_io_kicad_sexpr_parser.cpp parseBusEntry: at, size).
    busEntries: children(root, "bus_entry").map((e) => ({ uuid: atom(child(e, "uuid")), at: at(child(e, "at")), size: at(child(e, "size")) })),
    busAliases: Object.fromEntries(
      children(root, "bus_alias").map((a) => [atom(a)!, (child(a, "members")?.items.slice(1) ?? []).map((x) => (x.type === "atom" ? x.value : ""))]),
    ),
    notes: [
      ...children(root, "text").map((x) => ({ kind: "text" as const, at: at(child(x, "at")), text: atom(x) ?? "", style: textStyle(x) })),
      ...children(root, "polyline").map((x) => ({ kind: "polyline" as const, pts: ptsOf(x), width: strokeWidth(x) })),
    ],
    paper: paperSize(root),
    junctions: children(root, "junction").map((j) => at(child(j, "at"))),
    noConnects: children(root, "no_connect").map((j) => at(child(j, "at"))),
    labels,
    sheets,
  };
}

/** Import a whole hierarchical project, starting from the root sheet file. */
export async function importKicadSchematic(rootFile: string, readFile: ReadFile): Promise<Project> {
  const slash = rootFile.lastIndexOf("/");
  const dir = slash >= 0 ? rootFile.slice(0, slash) : "";
  const warnings: string[] = [];
  const sheets: Record<string, SheetDoc> = {};
  // Load sub-sheets in parallel (each file once, even if used by several sheets).
  const pending = new Map<string, Promise<void>>();
  const load = (file: string): Promise<void> => {
    let p = pending.get(file);
    if (!p) {
      p = (async () => {
        const doc = parseSheet(await readFile(file), file, dir, warnings);
        sheets[file] = doc;
        await Promise.all(doc.sheets.map((s) => load(s.file)));
      })();
      pending.set(file, p);
    }
    return p;
  };
  await load(rootFile);
  const base = rootFile.slice(slash + 1).replace(/\.kicad_sch$/, "");
  const project: Project = { schemaVersion: SCHEMA_VERSION, name: base, rootFile, sheets, warnings, provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {} };
  // KiCad's PWR_FLAGs become the "powered" net property (D0332); the symbols stay, for round trips, but aren't drawn.
  flagsToPowered(project, "KiCad import", new Date().toISOString());
  // Sheet boxes get designators A1, A2, … in KiCad's page order (batch 27 e22, D0469 / D0452). KiCad has none (its
  // sheet is a name and a file: eeschema/sch_sheet.h, SCH_SHEET has no reference field in 9.0.8; sch_io_kicad_sexpr
  // writes only Sheetname / Sheetfile properties), so export leaves them out and round trips stay byte-for-byte.
  numberSheetBoxes(project);
  // The file's object order, remembered for schematic.jsonl's KiCad copy (D0482): exports stay byte for byte after a save.
  fillKicadOrder(project);
  return project;
}
