/**
 * Export Zhinü projects to KiCad schematics (.kicad_sch, KiCad 9 format).
 *
 * Objects imported from KiCad are written back from their original text
 * (kept in SheetDoc.kicad) with the modelled values updated: position,
 * orientation, unit, field values, designators, wire ends, label text.
 * Objects created in Zhinü are generated from scratch. Items Zhinü doesn't
 * model yet (graphics, text, buses, …) pass through unchanged.
 */
import { libSymbolKicad } from "./symbol-writer.ts";
import type { BusEntry, Label, LibSymbol, Project, SheetDoc, SheetRef, SymbolInstance, TextStyle, Wire, ShownNote } from "@zhinu/core";
import { adaptPages, computeNetlist, expandBundles, flaggedNets, noteAsKicad, noteUnchanged, notesForExport, readKicadText, pageNumbers, poweredNets, sheetInstances } from "@zhinu/core";

const pageNumberCache = new WeakMap<Project, Map<string, number>>();
import { PAPER, unescapeName } from "./schematic.ts";
import { atom, child, children, head, L, parseSExpr, printSExpr, S, type SExpr, type SList, yesNo } from "./sexpr.ts";

export type ExportedFiles = Record<string, string>;

/** A stable uuid for a note (notes carry none): FNV-1a of the sheet, its position and text. */
function noteUuid(sheet: string, at: { x: number; y: number }, text: string): string {
  const seed = `${sheet}:${at.x},${at.y}:${text}`;
  let h = "";
  for (let k = 0; k < 4; k++) {
    let x = 0x811c9dc5 ^ k;
    for (let i = 0; i < seed.length; i++) x = Math.imul(x ^ seed.charCodeAt(i), 0x01000193) >>> 0;
    h += x.toString(16).padStart(8, "0");
  }
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** KiCad escapes "/" and a few other characters in names; inverse of unescapeName. */
const escapeName = (s: string) => s.replace(/\//g, "{slash}");

/** Keep the original spelling if it means the same thing (e.g. "VPP{slash}MCLR"). */
function nameAtom(original: string | undefined, value: string): SExpr {
  return S(original !== undefined && unescapeName(original) === value ? original : escapeName(value));
}

function setChild(l: SList, name: string, replacement: SList | undefined): void {
  const i = l.items.findIndex((e) => e.type === "list" && head(e) === name);
  if (replacement === undefined) {
    if (i >= 0) l.items.splice(i, 1);
  } else if (i >= 0) l.items[i] = replacement;
  else l.items.push(replacement);
}

/** Insert `item` right after the child named `after` (or at the end). */
function insertAfter(l: SList, after: string, item: SList): void {
  const i = l.items.findIndex((e) => e.type === "list" && head(e) === after);
  l.items.splice(i >= 0 ? i + 1 : l.items.length, 0, item);
}

const font = () => L("effects", L("font", L("size", 1.27, 1.27)));

/** (justify …) for a text style, or nothing when centred both ways. */
const justify = (st: TextStyle) => {
  const words = [st.h !== "center" ? st.h : undefined, st.v !== "center" ? st.v : undefined].filter((w) => w !== undefined) as string[];
  return words.length ? L("justify", ...words) : undefined;
};

function exportSymbol(s: SymbolInstance, raw: string | undefined, projectName: string): SList {
  const l: SList = raw ? parseSExpr(raw) : L("symbol", L("lib_id", S(s.libId)), L("uuid", S(s.uuid)));
  setChild(l, "at", L("at", s.at.x, s.at.y, s.rotation));
  if (s.mirror) {
    if (!child(l, "mirror")) insertAfter(l, "at", L("mirror", s.mirror));
    else setChild(l, "mirror", L("mirror", s.mirror));
  } else setChild(l, "mirror", undefined);
  setChild(l, "unit", L("unit", s.unit));
  if (!raw) {
    insertAfter(l, "unit", L("in_bom", s.inBom ? "yes" : "no"));
    insertAfter(l, "in_bom", L("on_board", s.onBoard ? "yes" : "no"));
    insertAfter(l, "on_board", L("dnp", s.dnp ? "yes" : "no"));
  } else {
    // A symbol read from KiCad keeps its own text; a flag changed since (a cell table row's DNP, Qixi Q0007) is
    // written, as SCH_IO_KICAD_SEXPR::saveSymbol does (`in_bom`, `on_board`, `dnp`). Unchanged flags stay as read.
    const flag = (name: string, on: boolean, dflt: boolean, after: string) => {
      if (yesNo(l, name, dflt) === on) return;
      if (child(l, name)) setChild(l, name, L(name, on ? "yes" : "no"));
      else insertAfter(l, child(l, after) ? after : "unit", L(name, on ? "yes" : "no"));
    };
    flag("in_bom", s.inBom, true, "unit");
    flag("on_board", s.onBoard, true, "in_bom");
    flag("dnp", s.dnp, false, "on_board");
  }

  // fields_autoplaced (D0048): KiCad re-places such fields when the part turns.
  if (s.fieldsAutoplaced) {
    if (!child(l, "fields_autoplaced")) insertAfter(l, child(l, "dnp") ? "dnp" : "unit", L("fields_autoplaced", "yes"));
  } else setChild(l, "fields_autoplaced", undefined);

  // Field values and placement from the model: update existing properties, add new ones after the last property.
  const props = children(l, "property");
  for (const [name, value] of Object.entries(s.fields)) {
    const fs = s.fieldStyles[name];
    const p = props.find((x) => atom(x, 1) === name);
    if (p) {
      p.items[2] = nameAtom(atom(p, 2), value);
      if (fs) {
        setChild(p, "at", L("at", fs.at.x, fs.at.y, fs.style.angle));
        const effects = child(p, "effects") ?? L("effects", L("font", L("size", fs.style.size, fs.style.size)));
        setChild(effects, "justify", justify(fs.style));
        if (!child(p, "effects")) p.items.push(effects);
      }
    } else {
      const st = fs?.style;
      const np = L("property", S(name), S(value), L("at", fs?.at.x ?? s.at.x, fs?.at.y ?? s.at.y, st?.angle ?? 0),
        L("effects", L("font", L("size", st?.size ?? 1.27, st?.size ?? 1.27)), st ? justify(st) : undefined, !st || st.hidden ? L("hide", "yes") : undefined));
      const last = l.items.reduce((acc, e, i) => (e.type === "list" && head(e) === "property" ? i : acc), -1);
      l.items.splice(last >= 0 ? last + 1 : l.items.length, 0, np);
    }
  }

  // Designators per sheet instance, from the model.
  const oldInstances = child(l, "instances");
  const project = atom(child(oldInstances ?? L("instances"), "project")) ?? projectName;
  setChild(l, "instances", L("instances", L("project", S(project),
    ...s.annotations.map((a) => L("path", S(a.path), L("reference", S(a.reference)), L("unit", a.unit))))));
  return l;
}

function exportWire(w: Wire, raw: string | undefined): SList {
  const l: SList = raw ? parseSExpr(raw) : L("wire", L("pts"), L("stroke", L("width", 0), L("type", "default")), L("uuid", S(w.uuid ?? "")));
  setChild(l, "pts", L("pts", L("xy", w.a.x, w.a.y), L("xy", w.b.x, w.b.y)));
  // A piece of a split wire keeps the read text (its stroke) under its own uuid (batch 32 review, Y finding 2).
  if (raw && w.uuid) setChild(l, "uuid", L("uuid", S(w.uuid)));
  return l;
}

/** A segment cut at the points lying strictly inside it, in order from a to b. */
function splitAt(w: Wire, points: { x: number; y: number }[]): Wire[] {
  const dx = w.b.x - w.a.x, dy = w.b.y - w.a.y, len = dx * dx + dy * dy;
  if (!len) return [w];
  const inside = points
    .filter((p) => Math.abs(dx * (p.y - w.a.y) - dy * (p.x - w.a.x)) < 1e-6)
    .map((p) => ({ p, t: ((p.x - w.a.x) * dx + (p.y - w.a.y) * dy) / len }))
    .filter(({ t }) => t > 1e-9 && t < 1 - 1e-9)
    .sort((x, y) => x.t - y.t);
  const cuts = [w.a, ...inside.map((x) => x.p).filter((p, i, all) => !i || p.x !== all[i - 1]!.x || p.y !== all[i - 1]!.y), w.b];
  return cuts.slice(1).map((b, i) => ({ a: cuts[i]!, b }));
}

/** A stable uuid for piece `i` of a split bus. */
const pieceUuid = (uuid: string, i: number) => `${uuid.slice(0, 24)}${hash12(`${uuid}/${i}`)}`;

/** A bus wire, as KiCad writes one (sch_io_kicad_sexpr.cpp saveLine on LAYER_BUS: "bus"). */
function exportBus(b: Wire, raw: string | undefined): SList {
  const l: SList = raw ? parseSExpr(raw) : L("bus", L("pts"), L("stroke", L("width", 0), L("type", "default")), L("uuid", S(b.uuid ?? "")));
  setChild(l, "pts", L("pts", L("xy", b.a.x, b.a.y), L("xy", b.b.x, b.b.y)));
  if (raw && b.uuid) setChild(l, "uuid", L("uuid", S(b.uuid)));
  return l;
}

/** A wire-to-bus entry (sch_io_kicad_sexpr.cpp saveBusEntry: at, size, stroke, uuid). */
function exportBusEntry(e: BusEntry, raw: string | undefined): SList {
  const l: SList = raw ? parseSExpr(raw) : L("bus_entry", L("at"), L("size"), L("stroke", L("width", 0), L("type", "default")), L("uuid", S(e.uuid ?? "")));
  setChild(l, "at", L("at", e.at.x, e.at.y));
  setChild(l, "size", L("size", e.size.x, e.size.y));
  return l;
}

const LABEL_TAG = { local: "label", global: "global_label", hierarchical: "hierarchical_label" } as const;

function exportLabel(lb: Label, raw: string | undefined): SList {
  if (!raw) {
    return L(LABEL_TAG[lb.kind], S(escapeName(lb.text)),
      lb.kind !== "local" ? L("shape", lb.shape ?? "bidirectional") : undefined,
      L("at", lb.at.x, lb.at.y, lb.angle),
      // KiCad right-justifies labels that run left or down (sch_label.cpp SCH_LABEL_BASE::SetSpinStyle).
      lb.angle === 180 || lb.angle === 270 ? L("effects", L("font", L("size", 1.27, 1.27)), L("justify", "right")) : font(),
      L("uuid", S(lb.uuid ?? "")));
  }
  const l = parseSExpr(raw);
  l.items[1] = nameAtom(atom(l, 1), lb.text);
  const at = child(l, "at");
  setChild(l, "at", L("at", lb.at.x, lb.at.y, at?.items[3] ? Number(atom(at, 3)) : 0));
  return l;
}

const ORDER_TAIL = ["sheet_instances", "embedded_fonts"];

/**
 * A sheet box made in Zhinü (D0042), in KiCad 9's format (as in KiCad's own
 * files and sch_io_kicad_sexpr_parser.cpp parseSheet): box, Sheetname and
 * Sheetfile properties, pins (left edge 180°, right edge 0°), and one instance
 * per copy of the parent sheet with a page number.
 */
function exportNewSheet(sh: SheetRef, project: Project): SList {
  const insts = sheetInstances(project);
  // The numbers Zhinü shows (D0469): KiCad's own boxes keep theirs, these take the next free ones in hierarchy order.
  let numbers = pageNumberCache.get(project);
  if (!numbers) pageNumberCache.set(project, (numbers = pageNumbers(project)));
  const pageOf = (path: string) => String(numbers.get(path) ?? insts.findIndex((i) => i.path === path) + 1);
  const mine = insts.filter((i) => i.parent?.sheetUuid === sh.uuid);
  const prop = (name: string, value: string, x: number, y: number, v: "bottom" | "top") =>
    L("property", S(name), S(value), L("at", x, y, 0), L("effects", L("font", L("size", 1.27, 1.27)), L("justify", "left", v)));
  return L("sheet",
    L("at", sh.at.x, sh.at.y), L("size", sh.size.x, sh.size.y),
    L("exclude_from_sim", "no"), L("in_bom", "yes"), L("on_board", "yes"), L("dnp", "no"), L("fields_autoplaced", "yes"),
    L("stroke", L("width", 0.1524), L("type", "solid")), L("fill", L("color", 0, 0, 0, 0)),
    L("uuid", S(sh.uuid)),
    prop("Sheetname", sh.name, sh.at.x, Math.round((sh.at.y - 0.7116) * 1e4) / 1e4, "bottom"),
    prop("Sheetfile", sh.file, sh.at.x, Math.round((sh.at.y + sh.size.y + 0.5754) * 1e4) / 1e4, "top"),
    ...sh.pins.map((p) => sheetPin(sh, p)),
    L("instances", L("project", S(project.name), ...mine.map((i) => L("path", S(i.parent!.path), L("page", S(pageOf(i.path))))))),
  );
}

/** A pin on a sheet box, in KiCad 9's format (left edge 180°, right 0°, top 90°, bottom 270°: sch_io_kicad_sexpr_parser.cpp parseSchSheetPin). */
const sheetPin = (sh: SheetRef, p: SheetRef["pins"][number]) =>
  L("pin", S(escapeName(p.name)), p.shape ?? "passive", L("at", p.at.x, p.at.y, p.angle), L("uuid", S(`${sh.uuid.slice(0, 24)}${hash12(p.name)}`)),
    L("effects", L("font", L("size", 1.27, 1.27)), L("justify", p.angle === 180 || p.angle === 270 ? "left" : "right")));

/**
 * A sheet box that came from KiCad: its own text, with the box position and
 * size from the model and pins added in Zhinü appended (existing pins keep
 * their text, at the model's position).
 */
function exportExistingSheet(sh: SheetRef, raw: string): SList {
  const l = parseSExpr(raw);
  setChild(l, "at", L("at", sh.at.x, sh.at.y));
  setChild(l, "size", L("size", sh.size.x, sh.size.y));
  const pins = children(l, "pin");
  for (const p of sh.pins) {
    const old = pins.find((x) => unescapeName(atom(x, 1) ?? "") === p.name);
    if (old) setChild(old, "at", L("at", p.at.x, p.at.y, p.angle));
    else {
      const last = l.items.reduce((acc, e, i) => (e.type === "list" && (head(e) === "pin" || head(e) === "property") ? i : acc), -1);
      l.items.splice(last >= 0 ? last + 1 : l.items.length, 0, sheetPin(sh, p));
    }
  }
  return l;
}

/** Stable 12 hex digits from a string (for pin uuids that don't change between exports). */
function hash12(s: string): string {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (const c of s) {
    h1 = Math.imul(h1 ^ c.charCodeAt(0), 16777619) >>> 0;
    h2 = Math.imul(h2 ^ c.charCodeAt(0), 2246822519) >>> 0;
  }
  return (h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0")).slice(0, 12);
}

/** `(paper "A3")`, `(paper "A4" portrait)` or `(paper "User" w h)`, as KiCad's reader takes them (schematic.ts paperSize). */
function paperItem(p: { x: number; y: number }): SList {
  const near = (a: number, b: number) => Math.abs(a - b) < 0.05;
  for (const [name, [w, h]] of Object.entries(PAPER)) {
    if (name.startsWith("US")) continue;
    if (near(p.x, w) && near(p.y, h)) return L("paper", S(name));
    if (near(p.x, h) && near(p.y, w)) return L("paper", S(name), "portrait");
  }
  return L("paper", S("User"), Math.round(p.x * 100) / 100, Math.round(p.y * 100) / 100);
}

function samePaper(item: SList, p: { x: number; y: number }): boolean {
  const name = atom(item) ?? "A4";
  if (name === "User") return Math.abs(Number(atom(item, 2)) - p.x) < 0.05 && Math.abs(Number(atom(item, 3)) - p.y) < 0.05;
  const size = PAPER[name];
  if (!size) return true; // a name we don't know: keep what was read
  const [w, h] = item.items.some((x) => x.type === "atom" && x.value === "portrait") ? [size[1], size[0]] : size;
  return Math.abs(w - p.x) < 0.05 && Math.abs(h - p.y) < 0.05;
}

/**
 * One page as a .kicad_sch file. `notes`: the notes picked for this export that are on this page (Qixi Q0026),
 * written as KiCad text items derived from their nodes (sheet-notes.ts noteAsKicad); a page's own sheet text, read
 * before v30, is gone from its pass-through copy, so nothing else writes text.
 */
export function exportSheet(doc: SheetDoc, project: Project, notes: readonly ShownNote[] = []): string {
  const k = doc.kicad;
  const items: (SList | string)[] = [];
  // The page's paper as KiCad names it (a page set to another size, D0509, writes that size, not the read one).
  if (k?.head.length) items.push(...k.head.map((x) => (typeof x !== "string" && head(x) === "paper" && !samePaper(x, doc.paper) ? paperItem(doc.paper) : x)));
  else items.push(L("version", 20250114), L("generator", S("zhinu")), L("generator_version", S("9.0")), L("uuid", S(doc.uuid)), paperItem(doc.paper));

  const libIds = [...new Set(doc.symbols.map((s) => s.libId))];
  // A symbol with no KiCad text (a Zhinü library cell placed without it, D0207) is written from its model.
  const text = (id: string) => k?.libSymbols[id] ?? (doc.libSymbols[id] ? libSymbolKicad(doc.libSymbols[id]) : undefined);
  const missing = libIds.filter((id) => !text(id));
  if (missing.length) throw new Error(`${doc.file}: no KiCad definition for ${missing.join(", ")}`);
  items.push(`(lib_symbols\n${libIds.map((id) => text(id)!.replace(/^/gm, "\t")).join("\n")}\n)`);

  for (const j of doc.junctions) items.push(L("junction", L("at", j.x, j.y), L("diameter", 0), L("color", 0, 0, 0, 0)));
  for (const n of doc.noConnects) items.push(L("no_connect", L("at", n.x, n.y)));
  // Wires are written broken at junctions and at both ends of every bus entry, as KiCad's editor saves them
  // (schematic.cpp SCHEMATIC::BreakSegmentsOnJunctions, run by CleanUp), and as Zhinü's connectivity reads them.
  // An unbroken wire there loses its far piece in kicad-cli: its loader runs the same clean-up (eeschema_helpers.cpp
  // LoadSchematic → RecalculateConnections GLOBAL_CLEANUP) with no editor, and SCHEMATIC::BreakSegment adds the new
  // piece only through m_schematicHolder (batch 32 g11, D0509; checked in tests/kicad-oracle/oracle.test.ts with
  // fixtures/kicad/wire_breaks). Each piece keeps the read text (a custom stroke) under its own uuid.
  const breaks = [...doc.junctions, ...(doc.busEntries ?? []).flatMap((e) => [e.at, { x: e.at.x + e.size.x, y: e.at.y + e.size.y }])];
  for (const w of doc.wires) {
    const pieces = splitAt(w, breaks);
    pieces.forEach((piece, i) => items.push(exportWire({ ...piece, ...(w.uuid ? { uuid: i ? pieceUuid(w.uuid, i) : w.uuid } : {}) }, w.uuid ? k?.items[w.uuid] : undefined)));
  }
  // Buses and bus entries come from the model, on their original text when they came from KiCad (D0089).
  const carried = (k?.passthrough ?? []).join("\n");
  const carriedText = (k?.passthrough ?? []).map(readKicadText).filter((t) => !!t);
  for (const b of doc.buses) {
    // KiCad breaks a bus where a bus entry sits on it (schematic.cpp SCHEMATIC::BreakSegmentsOnJunctions,
    // run by its editor's clean-up), so its files never have an entry in the middle of a bus segment;
    // kicad-cli reads one there as cutting the bus off from its labels. Written the way KiCad saves it.
    const pieces = splitAt(b, (doc.busEntries ?? []).map((e) => e.at));
    pieces.forEach((piece, i) => items.push(exportBus({ ...piece, ...(b.uuid ? { uuid: i ? pieceUuid(b.uuid, i) : b.uuid } : {}) }, b.uuid ? k?.items[b.uuid] : undefined)));
  }
  for (const e of doc.busEntries ?? []) items.push(exportBusEntry(e, e.uuid ? k?.items[e.uuid] : undefined));
  // Notes (free text, drawings) not already carried as KiCad text (e.g. from Altium or PADS) too.
  for (const n of doc.notes ?? []) {
    if (n.kind === "text") {
      // Carried when a pass-through text item has the same words at the same place, read as the lift reads it
      // (sheet-notes.ts readKicadText: KiCad's escaping undone). A raw search missed text with `"` or `\` in it and
      // wrote it twice (video demo's bus_pci "Decoupling for \"S5933\"", batch 33 oracle fix).
      if (carriedText.some((t) => t.text === n.text && Math.abs(t.at.x - n.at.x) < 1e-6 && Math.abs(t.at.y - n.at.y) < 1e-6)) continue;
      const justify = [n.style.h === "center" ? "" : n.style.h, n.style.v === "center" ? "" : n.style.v].filter(Boolean);
      items.push(L("text", S(n.text), L("exclude_from_sim", "no"), L("at", n.at.x, n.at.y, n.style.angle), L("effects", L("font", L("size", n.style.size, n.style.size)), ...(justify.length ? [L("justify", ...justify)] : [])), L("uuid", S(noteUuid(doc.uuid, n.at, n.text)))));
    } else if (n.pts.length >= 2) {
      if (carried.includes(n.pts.slice(0, 2).map((p) => `(xy ${p.x} ${p.y})`).join(" "))) continue;
      items.push(L("polyline", L("pts", ...n.pts.map((p) => L("xy", p.x, p.y))), L("stroke", L("width", n.width), L("type", "default")), L("uuid", S(noteUuid(doc.uuid, n.pts[0]!, `${n.pts.length}`)))));
    }
  }
  // A note read from this page's KiCad text and unchanged goes back where it stood among the pass-through items (its
  // `kicad.index`), so an untouched round trip is byte for byte (D0482); an edited, moved or new note goes before the labels.
  const inPlace = notes.filter((n) => noteUnchanged(n) && n.kicad!.index !== undefined && k).sort((a, b) => a.kicad!.index! - b.kicad!.index!);
  for (const n of notes) if (!inPlace.includes(n)) items.push(noteAsKicad(n));
  for (const lb of doc.labels) items.push(exportLabel(lb, lb.uuid ? k?.items[lb.uuid] : undefined));
  const passthrough = [...(k?.passthrough ?? [])];
  for (const n of inPlace) passthrough.splice(Math.min(n.kicad!.index!, passthrough.length), 0, n.kicad!.raw);
  const tail = passthrough.filter((p) => ORDER_TAIL.some((t) => p.startsWith(`(${t}`)));
  items.push(...passthrough.filter((p) => !tail.includes(p)));
  for (const s of doc.symbols) items.push(exportSymbol(s, k?.items[s.uuid], project.name));
  for (const sh of doc.sheets) {
    const raw = k?.items[sh.uuid];
    items.push(raw ? exportExistingSheet(sh, raw) : exportNewSheet(sh, project));
  }
  items.push(...tail);
  if (!k) {
    // Only the root file lists sheet instances (KiCad 9 files).
    if (doc.file === project.rootFile) items.push(L("sheet_instances", L("path", S("/"), L("page", S("1")))));
    items.push(L("embedded_fonts", "no"));
  }

  const body = items.map((x) => (typeof x === "string" ? x : printSExpr(x))).map((t) => t.replace(/^/gm, "\t")).join("\n");
  return `(kicad_sch\n${body}\n)\n`;
}

/**
 * Export every sheet file of a project, keyed by its project-relative path. Powered nets get their PWR_FLAG (D0332).
 * Multi-page cells become one KiCad sub-sheet per extra page (D0461, `adaptPages`; callers that report
 * what changed run it first, and it does nothing the second time).
 */
/**
 * The design as KiCad files. Notes (Qixi Q0026): `opts.notes` are the ids picked for this export; without it, the
 * KiCad pick remembered in the design (`export-notes-kicad`), else none. Nothing goes out unless picked.
 */
export function exportKicadSchematic(project0: Project, opts: { notes?: readonly string[] } = {}): ExportedFiles {
  // Connector pins (D0508): KiCad symbols have no bus pins, so every part is written with its contacts, each link as a
  // bus with an entry, a wire and a member label per contact (bundles.ts expandBundles; the same nets).
  const project = withPowerFlags(adaptPages(expandBundles(project0)).project);
  const picked = notesForExport(project0, "kicad", opts.notes).notes;
  const files: ExportedFiles = {};
  for (const [file, doc] of Object.entries(project.sheets)) files[file] = exportSheet(doc, project, picked.filter((n) => n.place.page === file));
  return files;
}

/**
 * KiCad's PWR_FLAG, drawn for Zhinü (a diamond on a short stem, one hidden power-output pin, value
 * "PWR_FLAG"), as KiCad's power.kicad_sym defines its pins and fields; the drawing is ours.
 */
export const PWR_FLAG: LibSymbol = {
  libId: "power:PWR_FLAG", fields: { Reference: "#FLG", Value: "PWR_FLAG", Footprint: "", Datasheet: "~", Description: "Special symbol for telling ERC where power comes from" },
  power: "global", unitCount: 1, pinNames: { offset: 0, hidden: true }, pinNumbersHidden: true,
  pins: [{ number: "1", name: "pwr", type: "power_out", at: { x: 0, y: 0 }, angle: 90, length: 0, hidden: true, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 }],
  graphics: [{ kind: "polyline", pts: [{ x: 0, y: 0 }, { x: 0, y: 1.27 }, { x: -1.016, y: 1.905 }, { x: 0, y: 2.54 }, { x: 1.016, y: 1.905 }, { x: 0, y: 1.27 }], width: 0, fill: "none", unit: 0, bodyStyle: 0 }],
};

/**
 * The project with a PWR_FLAG on every net marked powered that has none (D0332), so `kicad-cli sch erc`
 * agrees with Zhinü's ERC: KiCad 9.0.8 eeschema/erc/erc.cpp, ERC_TESTER::TestPinToPin, reports a net
 * whose power-input pins have no power-output pin ("Input Power pin not driven by any Output Power
 * pins"); PWR_FLAG's pin is a power output, so it counts as one (and, by the pin conflict map, a power
 * output on a passive or power-input net is no conflict). The flag sits on one of the net's pins, a
 * power symbol's first (KiCad's own habit), else a connector's or any part's. Its uuid is from the net
 * name, so exports don't change between runs.
 */
export function withPowerFlags(project: Project): Project {
  const powered = [...poweredNets(project)];
  if (!powered.length) return project;
  const flagged = flaggedNets(project);
  const want = powered.filter((n) => !flagged.has(n));
  if (!want.length) return project;
  const pins = computeNetlist(project).ercPins;
  const insts = sheetInstances(project);
  const out: Project = { ...project, sheets: { ...project.sheets } };
  let n = 0;
  for (const net of want) {
    const on = pins.filter((p) => p.netName === net);
    const pin = on.find((p) => p.onPowerSymbol) ?? on.find((p) => /^J\d/.test(p.node.ref)) ?? on[0];
    if (!pin) continue;
    const file = insts.find((i) => i.path === pin.sheetPath)?.file;
    if (!file) continue;
    const doc = (out.sheets[file] = { ...out.sheets[file]!, symbols: [...out.sheets[file]!.symbols], libSymbols: { ...out.sheets[file]!.libSymbols } });
    doc.libSymbols[PWR_FLAG.libId] ??= PWR_FLAG;
    const h = hash12(`pwr-flag:${net}`);
    const paths = insts.filter((i) => i.file === file).map((i) => i.path);
    const refs = paths.map(() => `#FLG${String(++n + 900).padStart(4, "0")}`);
    const style = (hidden: boolean, dy: number) => ({ at: { x: pin.at.x, y: pin.at.y + dy }, style: { size: 1.27, angle: 0, h: "center" as const, v: "center" as const, hidden, bold: false, italic: false } });
    doc.symbols.push({
      uuid: `${h.slice(0, 8)}-${h.slice(8, 12)}-4000-8000-${hash12(`pwr-flag-2:${net}`)}`, libId: PWR_FLAG.libId, at: pin.at, rotation: 0, mirror: null, unit: 1, bodyStyle: 1,
      fields: { ...PWR_FLAG.fields, Reference: refs[0]! },
      fieldStyles: { Reference: style(true, -2.54), Value: style(true, -3.81), Footprint: style(true, 0), Datasheet: style(true, 0), Description: style(true, 0) },
      inBom: false, onBoard: true, dnp: false, fieldsAutoplaced: true,
      annotations: paths.map((path, i) => ({ path, reference: refs[i]!, unit: 1 })),
    });
  }
  return out;
}

