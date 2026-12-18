/**
 * Symbols with a schematic behind them (D0166, item 27): Cadence Virtuoso's "symbol view + schematic
 * view" of one cell, in Zhinü's own model. Any placed symbol whose `Zhinu_Schematic` field names a
 * sheet file of the design is a hierarchical block: each of its pins joins the hierarchical label of
 * the same name (the pin's name, else its number) inside that sheet, exactly as a sheet box's pin
 * does, and the sheet is a sub-sheet instance at path `<parent path>/<symbol uuid>`. Its pins may be
 * anywhere (on the body's edge, inside it, outside it): connectivity only looks at where the pin's
 * connection point is, as for any pin.
 *
 * Such a symbol is not a part: its pins are not netlist nodes (the parts inside are), and it is not
 * in the BOM. It generalizes D0114's blocks (a symbol standing for another *design*, through
 * `Zhinu_Item`) to a symbol standing for a sheet of the *same* design.
 *
 * KiCad can't express this (a KiCad sheet's pins sit on its box's edges, and a symbol can't have a
 * schematic), so a KiCad export adapts (`adaptSymbolViews`): by default each such symbol becomes a
 * KiCad sheet box with the same pins on its edges (a wire stub from where a pin was inside to the
 * edge), or, on request, its contents are flattened onto the parent sheet. The report says which
 * symbols changed and how. Zhinü's own model is the reference; KiCad is an export target (D0166).
 */
import type { Box } from "./bounds.ts";
import { applyTransform, onSegment, pointKey, symbolTransform } from "./geometry.ts";
import type { Label, LibPin, LibSymbol, Point, Project, SheetDoc, SheetRef, SymbolInstance } from "./model.ts";
import { SHEET_PIN_ANGLE, type SheetSide } from "./model.ts";

/** The field naming the sheet file behind a symbol (project-relative, e.g. "Lamps.kicad_sch"). */
export const SCHEMATIC_FIELD = "Zhinu_Schematic";

/** The sheet file a symbol stands for, if any (the field may be set before the sheet exists). */
export const schematicOf = (s: Pick<SymbolInstance, "fields">): string | undefined => s.fields[SCHEMATIC_FIELD]?.trim() || undefined;

/** The name a symbol pin joins inside: its name, else its number (KiCad writes no name as "~"). */
export const viewPinName = (p: Pick<LibPin, "name" | "number">): string => (p.name && p.name !== "~" ? p.name : p.number);

/** A symbol's pins for one unit and body style, placed on the sheet. */
export function placedLibPins(lib: LibSymbol, s: SymbolInstance): { pin: LibPin; at: Point; side: SheetSide }[] {
  const t = symbolTransform(s.rotation, s.mirror);
  return lib.pins
    .filter((p) => (p.unit === 0 || p.unit === s.unit) && (p.bodyStyle === 0 || p.bodyStyle === s.bodyStyle))
    .map((p) => {
      const at = applyTransform(s.at, t, p.at);
      // The pin points from its connection point towards the body: a pin pointing right is on the left.
      const a = (p.angle * Math.PI) / 180;
      const tip = applyTransform(s.at, t, { x: p.at.x + Math.cos(a), y: p.at.y + Math.sin(a) });
      const dx = tip.x - at.x, dy = tip.y - at.y;
      const side: SheetSide = Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? "left" : "right") : dy > 0 ? "top" : "bottom";
      return { pin: p, at, side };
    });
}

/** The box a symbol's body covers on the sheet (its drawings; its pins when it has none). */
export function symbolBodyBox(lib: LibSymbol, s: SymbolInstance): Box {
  const t = symbolTransform(s.rotation, s.mirror);
  const P = (p: Point) => applyTransform(s.at, t, p);
  let min = { x: Infinity, y: Infinity }, max = { x: -Infinity, y: -Infinity };
  const grow = (p: Point) => ((min = { x: Math.min(min.x, p.x), y: Math.min(min.y, p.y) }), (max = { x: Math.max(max.x, p.x), y: Math.max(max.y, p.y) }));
  const inUnit = (u: number) => u === 0 || u === s.unit;
  for (const g of lib.graphics) {
    if (!inUnit(g.unit) || g.kind === "text") continue;
    if (g.kind === "rect") (grow(P(g.a)), grow(P(g.b)));
    else if (g.kind === "circle") (grow(P({ x: g.center.x - g.radius, y: g.center.y - g.radius })), grow(P({ x: g.center.x + g.radius, y: g.center.y + g.radius })));
    else if (g.kind === "arc") [g.start, g.mid, g.end].forEach((p) => grow(P(p)));
    else g.pts.forEach((p) => grow(P(p)));
  }
  if (!Number.isFinite(min.x)) for (const p of placedLibPins(lib, s)) grow(p.at);
  return Number.isFinite(min.x) ? { min, max } : { min: { ...s.at }, max: { ...s.at } };
}

/** The designator a symbol shows on one copy of its sheet. */
const refOn = (s: SymbolInstance, path?: string) => (path ? s.annotations.find((a) => a.path === path)?.reference : undefined) ?? s.annotations[0]?.reference ?? s.fields["Reference"] ?? s.uuid.slice(0, 8);

/** One symbol with a schematic behind it, seen as a sheet box: its pins where they are, its body as the box. */
export interface SymbolView {
  symbol: SymbolInstance;
  lib: LibSymbol;
  file: string;
  /** The designator on this copy of the parent sheet: the sub-sheet's name in net names ("/X1/IN"). */
  name: string;
  box: Box;
  pins: { name: string; number: string; at: Point; side: SheetSide; shape: string }[];
}

const SHAPE: Partial<Record<LibPin["type"], string>> = { input: "input", output: "output", bidirectional: "bidirectional", tri_state: "tri_state" };

/**
 * The symbols on a sheet that stand for a sheet of the design (the file exists in `project`, when
 * given). `path` picks the designator of a reused parent sheet's copy.
 */
export function symbolViews(doc: SheetDoc, project?: Pick<Project, "sheets">, path?: string): SymbolView[] {
  const out: SymbolView[] = [];
  for (const s of doc.symbols) {
    const file = schematicOf(s);
    const lib = doc.libSymbols[s.libId];
    if (!file || !lib || (project && !project.sheets[file])) continue;
    const pins = placedLibPins(lib, s).map(({ pin, at, side }) => ({ name: viewPinName(pin), number: pin.number, at, side, shape: SHAPE[pin.type] ?? "passive" }));
    out.push({ symbol: s, lib, file, name: refOn(s, path), box: symbolBodyBox(lib, s), pins });
  }
  return out;
}

/** A symbol view as a sheet reference (same uuid, so instance paths and annotations are the same). */
export const viewAsSheetRef = (v: SymbolView): SheetRef => ({
  uuid: v.symbol.uuid,
  name: v.name,
  file: v.file,
  pins: v.pins.map((p) => ({ name: p.name, at: p.at, angle: SHEET_PIN_ANGLE[p.side], shape: p.shape })),
  at: { ...v.box.min },
  size: { x: v.box.max.x - v.box.min.x, y: v.box.max.y - v.box.min.y },
});

/** Every child of a sheet: its sheet boxes, then its symbols with a schematic behind them. */
export const childSheets = (doc: SheetDoc, project?: Pick<Project, "sheets">, path?: string): SheetRef[] => [...doc.sheets, ...symbolViews(doc, project, path).map(viewAsSheetRef)];

// ---------- Export to a less flexible tool (KiCad) ----------

export type SymbolViewExport = "sheet" | "flatten";

/** What an export did to one symbol with a schematic behind it. */
export interface SymbolViewChange {
  /** Designator, e.g. "X1". */
  reference: string;
  /** The parent sheet file it is on. */
  sheet: string;
  libId: string;
  /** The sheet file behind it. */
  file: string;
  how: SymbolViewExport;
  /** One sentence for the export report. */
  message: string;
}

const G = 2.54;
const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/** A stable id from a string (FNV-1a, 32 bits, as hex), for the uuids an export makes. */
function hash8(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, "0");
}
/** A uuid-shaped id derived from `seed` (same seed, same id: exports don't churn). */
export const derivedUuid = (seed: string) => {
  const h = [0, 1, 2, 3].map((i) => hash8(`${i}:${seed}`)).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

/**
 * The project as a less flexible tool can take it: no symbol has a schematic behind it. `sheet`
 * (the default) turns each into a sheet box with the same pins on its edges; `flatten` copies its
 * contents onto the parent sheet. The design itself doesn't change (a copy is returned).
 */
export function adaptSymbolViews(project: Project, mode: SymbolViewExport = "sheet"): { project: Project; changes: SymbolViewChange[] } {
  const p = clone(project);
  const changes: SymbolViewChange[] = [];
  if (mode === "sheet") {
    for (const doc of Object.values(p.sheets)) for (const v of symbolViews(doc, p)) changes.push(asSheetBox(doc, v));
    return { project: p, changes };
  }
  // Flatten one level at a time: what was nested comes up a level each round.
  for (let round = 0; round < 32; round++) {
    const todo = Object.values(p.sheets).flatMap((doc) => symbolViews(doc, p).map((v) => ({ doc, v })));
    if (!todo.length) break;
    for (const { doc, v } of todo) changes.push(flatten(p, doc, v));
    // Sheets nothing uses any more aren't exported.
    const used = new Set<string>([p.rootFile]);
    for (const d of Object.values(p.sheets)) for (const s of childSheets(d, p)) used.add(s.file);
    for (const f of Object.keys(p.sheets)) if (!used.has(f)) delete p.sheets[f];
  }
  return { project: p, changes };
}

/** Replace a symbol view with a sheet box: the body (and every pin) inside the box, pins moved to its edges with a wire. */
function asSheetBox(doc: SheetDoc, v: SymbolView): SymbolViewChange {
  let min = { ...v.box.min }, max = { ...v.box.max };
  for (const q of v.pins) (min = { x: Math.min(min.x, q.at.x), y: Math.min(min.y, q.at.y) }), (max = { x: Math.max(max.x, q.at.x), y: Math.max(max.y, q.at.y) });
  if (max.x - min.x < G) max = { ...max, x: min.x + 2 * G };
  if (max.y - min.y < G) max = { ...max, y: min.y + 2 * G };
  min = { x: r4(min.x), y: r4(min.y) };
  max = { x: r4(max.x), y: r4(max.y) };
  const eq = (a: number, b: number) => Math.abs(a - b) < 1e-4;
  const edgePoint = (q: Point, side: SheetSide): Point => (side === "left" ? { x: min.x, y: q.y } : side === "right" ? { x: max.x, y: q.y } : side === "top" ? { x: q.x, y: min.y } : { x: q.x, y: max.y });
  const taken = new Set<string>();
  const others = v.pins.map((q) => q.at);
  // Anything a stub must not run through: other pins' points, labels and junctions (they'd join it), other wires' ends.
  const blockers = [...doc.labels.map((l) => l.at), ...doc.junctions];
  const clear = (a: Point, b: Point) => ![...others, ...blockers].some((x) => pointKey(x) !== pointKey(a) && onSegment(x, a, b)) && !doc.wires.some((w) => [w.a, w.b].some((x) => pointKey(x) !== pointKey(a) && onSegment(x, a, b)));
  const moved: string[] = [];
  const pins: SheetRef["pins"] = [];
  for (const q of v.pins) {
    const onEdge: SheetSide[] = [...(eq(q.at.x, min.x) ? ["left" as const] : []), ...(eq(q.at.x, max.x) ? ["right" as const] : []), ...(eq(q.at.y, min.y) ? ["top" as const] : []), ...(eq(q.at.y, max.y) ? ["bottom" as const] : [])];
    let side: SheetSide | undefined = onEdge.includes(q.side) ? q.side : onEdge[0];
    let at = q.at;
    if (!side) {
      // Inside the box: to the nearest edge (its own side first) where the stub runs clear.
      const dist: Record<SheetSide, number> = { left: q.at.x - min.x, right: max.x - q.at.x, top: q.at.y - min.y, bottom: max.y - q.at.y };
      const order = (Object.keys(dist) as SheetSide[]).sort((a, b) => (a === q.side ? -1 : b === q.side ? 1 : dist[a] - dist[b]));
      side = order.find((s) => !taken.has(pointKey(edgePoint(q.at, s))) && clear(q.at, edgePoint(q.at, s))) ?? order[0]!;
      at = edgePoint(q.at, side);
      doc.wires.push({ uuid: derivedUuid(`${v.symbol.uuid}/stub/${q.name}`), a: { ...q.at }, b: { ...at } });
      moved.push(q.name);
    }
    taken.add(pointKey(at));
    pins.push({ name: q.name, at: { x: r4(at.x), y: r4(at.y) }, angle: SHEET_PIN_ANGLE[side], shape: q.shape });
  }
  doc.symbols = doc.symbols.filter((s) => s.uuid !== v.symbol.uuid);
  doc.sheets.push({ uuid: v.symbol.uuid, name: v.name, file: v.file, pins, at: min, size: { x: r4(max.x - min.x), y: r4(max.y - min.y) } });
  const how = moved.length ? `; pin${moved.length > 1 ? "s" : ""} ${moved.join(", ")} moved from inside the body to the box's edge with a wire` : "";
  return { reference: v.name, sheet: doc.file, libId: v.symbol.libId, file: v.file, how: "sheet", message: `${v.name} (${v.symbol.libId}) became a KiCad sheet box "${v.name}" for ${v.file} with the same ${v.pins.length} pin${v.pins.length === 1 ? "" : "s"}; its own drawing is not kept${how}.` };
}

/**
 * Copy a symbol view's sheet onto its parent: its contents to the right of what's there, its local
 * and hierarchical labels renamed `<ref>_<name>` (so two copies don't join), a local label of the
 * same name on each of the symbol's pins. Parts inside keep their designators.
 */
function flatten(p: Project, doc: SheetDoc, v: SymbolView): SymbolViewChange {
  const child = p.sheets[v.file]!;
  const paths = sheetPathsOf(p, doc.file);
  const prefix = `${v.name}_`;
  const rename = (t: string) => `${prefix}${t}`;
  // Where the copy goes: right of everything on the parent, tops aligned, on the 2.54 grid.
  const pb = drawnBox(doc), cb = drawnBox(child) ?? { min: { x: 0, y: 0 }, max: { x: 0, y: 0 } };
  const dx = Math.round(((pb?.max.x ?? 0) + 4 * G - cb.min.x) / G) * G, dy = Math.round(((pb?.min.y ?? cb.min.y) - cb.min.y) / G) * G;
  const mv = (q: Point): Point => ({ x: r4(q.x + dx), y: r4(q.y + dy) });
  const id = (u: string | undefined, what: string) => derivedUuid(`${v.symbol.uuid}/${u ?? what}`);
  // Instance paths below the copied items: <P>/<symbol>/<item> → <P>/<new item>.
  const remap: [string, string][] = [];
  for (const s of child.symbols) {
    const nu = id(s.uuid, "s");
    for (const P of paths) remap.push([`${P}/${v.symbol.uuid}/${s.uuid}`, `${P}/${nu}`]);
    const anns = paths.flatMap((P) => s.annotations.filter((a) => a.path === `${P}/${v.symbol.uuid}`).map((a) => ({ ...a, path: P })));
    const copy: SymbolInstance = { ...clone(s), uuid: nu, at: mv(s.at), annotations: anns, fieldStyles: Object.fromEntries(Object.entries(s.fieldStyles).map(([k, f]) => [k, { ...f, at: mv(f.at) }])) };
    doc.symbols.push(copy);
  }
  for (const sh of child.sheets) {
    const nu = id(sh.uuid, "sh");
    for (const P of paths) remap.push([`${P}/${v.symbol.uuid}/${sh.uuid}`, `${P}/${nu}`]);
    const copy: SheetRef = { ...clone(sh), uuid: nu, name: rename(sh.name), at: mv(sh.at), pins: sh.pins.map((q) => ({ ...q, at: mv(q.at) })) };
    // Its designator (D0469) is renumbered when the parent already uses it (two A1s on one sheet otherwise).
    if (copy.ref) {
      delete copy.ref;
      const used = new Set([...doc.sheets.map((s) => s.ref ?? ""), ...doc.symbols.flatMap((s) => s.annotations.map((a) => a.reference))]);
      let ref = sh.ref!;
      for (let n = 1; used.has(ref); n++) ref = `A${n}`; // pages.ts nextSheetRef's rule (not imported: pages.ts imports this file)
      copy.ref = ref;
    }
    doc.sheets.push(copy);
  }
  for (const [id0, lib] of Object.entries(child.libSymbols)) doc.libSymbols[id0] ??= lib;
  if (child.kicad) {
    doc.kicad ??= { head: [], libSymbols: {}, items: {}, passthrough: [] };
    for (const [id0, t] of Object.entries(child.kicad.libSymbols)) doc.kicad.libSymbols[id0] ??= t;
  }
  child.wires.forEach((w, i) => doc.wires.push({ uuid: id(w.uuid, `w${i}`), a: mv(w.a), b: mv(w.b) }));
  child.buses.forEach((w, i) => doc.buses.push({ uuid: id(w.uuid, `b${i}`), a: mv(w.a), b: mv(w.b) }));
  child.busEntries.forEach((e, i) => doc.busEntries.push({ uuid: id(e.uuid, `e${i}`), at: mv(e.at), size: { ...e.size } }));
  for (const j of child.junctions) doc.junctions.push(mv(j));
  for (const n of child.noConnects) doc.noConnects.push(mv(n));
  for (const n of child.notes) doc.notes.push(n.kind === "text" ? { ...clone(n), at: mv(n.at) } : { ...clone(n), pts: n.pts.map(mv) });
  child.labels.forEach((l, i) => {
    const local: Label = { ...clone(l), uuid: id(l.uuid, `l${i}`), at: mv(l.at) };
    if (l.kind !== "global") {
      local.kind = "local";
      local.text = rename(l.text);
      delete local.shape;
    }
    doc.labels.push(local);
  });
  for (const [k, m] of Object.entries(child.busAliases)) doc.busAliases[k] ??= m;
  // The symbol's pins: a local label each, where the pin was, so its wires join the copy.
  for (const q of v.pins) doc.labels.push({ uuid: derivedUuid(`${v.symbol.uuid}/pin/${q.name}`), kind: "local", text: rename(q.name), at: { ...q.at }, angle: 0, size: 1.27 });
  doc.symbols = doc.symbols.filter((s) => s.uuid !== v.symbol.uuid);
  // Annotations further down follow their new instance paths.
  for (const d of Object.values(p.sheets))
    for (const s of d.symbols)
      for (const a of s.annotations) {
        const hit = remap.find(([from]) => a.path === from || a.path.startsWith(`${from}/`));
        if (hit) a.path = hit[1] + a.path.slice(hit[0].length);
      }
  // A bigger page when the copy runs off it.
  const need = { x: cb.max.x + dx + 4 * G, y: cb.max.y + dy + 4 * G };
  if (need.x > doc.paper.x || need.y > doc.paper.y) doc.paper = { x: Math.max(doc.paper.x, Math.ceil(need.x / 10) * 10), y: Math.max(doc.paper.y, Math.ceil(need.y / 10) * 10) };
  return { reference: v.name, sheet: doc.file, libId: v.symbol.libId, file: v.file, how: "flatten", message: `${v.name} (${v.symbol.libId}) was flattened: the contents of ${v.file} are copied onto ${doc.file}, its labels renamed ${prefix}…, and a label on each of its ${v.pins.length} pin${v.pins.length === 1 ? "" : "s"}; net names inside change from /${v.name}/… to /${prefix}….` };
}

/** Instance paths where a sheet file is shown (every copy), symbol views included. */
function sheetPathsOf(p: Project, file: string): string[] {
  const out: string[] = [];
  const root = p.sheets[p.rootFile];
  if (!root) return out;
  const walk = (d: SheetDoc, path: string, seen: string[]) => {
    if (d.file === file) out.push(path);
    for (const s of childSheets(d, p)) {
      const c = p.sheets[s.file];
      if (c && !seen.includes(s.file)) walk(c, `${path}/${s.uuid}`, [...seen, s.file]);
    }
  };
  walk(root, `/${root.uuid}`, [root.file]);
  return out;
}

/** Rough box of what a sheet draws (pins and wires, labels, sheet boxes, symbol anchors). */
function drawnBox(doc: SheetDoc): Box | undefined {
  let min = { x: Infinity, y: Infinity }, max = { x: -Infinity, y: -Infinity };
  const g = (q: Point) => ((min = { x: Math.min(min.x, q.x), y: Math.min(min.y, q.y) }), (max = { x: Math.max(max.x, q.x), y: Math.max(max.y, q.y) }));
  for (const s of doc.symbols) {
    const lib = doc.libSymbols[s.libId];
    if (lib) {
      const b = symbolBodyBox(lib, s);
      g(b.min), g(b.max);
      for (const q of placedLibPins(lib, s)) g(q.at);
    } else g(s.at);
  }
  for (const w of [...doc.wires, ...doc.buses]) (g(w.a), g(w.b));
  for (const l of doc.labels) g(l.at);
  for (const s of doc.sheets) (g(s.at), g({ x: s.at.x + s.size.x, y: s.at.y + s.size.y }));
  return Number.isFinite(min.x) ? { min, max } : undefined;
}
