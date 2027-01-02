/**
 * Copy / paste / duplicate (Ctrl+C / Ctrl+V / Ctrl+D; D0043, buses D0089).
 *
 * KiCad copies buses and bus entries like any other item: SCH_EDITOR_CONTROL::doCopy
 * (eeschema/tools/sch_editor_control.cpp, 9.0.8) writes the whole selection out as
 * schematic text, and SCH_EDITOR_CONTROL::Paste reads it back, gives every item a new
 * KIID ("Everything gets a new KIID") and moves the lot together, so a bus line
 * (SCH_LINE on LAYER_BUS) keeps both ends, an SCH_BUS_WIRE_ENTRY its size, and a bus
 * label its text. Duplicate is doCopy into a local clipboard, then Paste. Here the
 * clip is plain data and pasting is ordinary commands, so the UI and agents use the
 * same path (one command API, D0004).
 */
import type { DesignLibraries, NumberFor, PartBinding } from "./library-stack.ts";
import type { LibSymbol, Point, Rotation, SheetDoc } from "./model.ts";
import type { PartFootprint } from "./part-footprint.ts";

/** What Ctrl+C keeps, relative to `anchor`: parts (with their library definitions), wires, buses, bus entries and labels (bus labels too). */
export interface Clip {
  anchor: Point;
  symbols: {
    lib: LibSymbol; kicad?: string; at: Point; rotation: Rotation; mirror: "x" | "y" | null; unit: number; fields: Record<string, string>;
    /** The library part it is: a copy is the same one, and its order number follows its value too (D0557). */
    binding?: Omit<PartBinding, "by" | "at">;
    /** Its maker's pads, which the design keeps itself (D0556): another cell doesn't have them. */
    footprint?: PartFootprint;
    /** Order numbers it has from another value, still to be checked. */
    orderFor?: Record<string, NumberFor>;
    /** Its texts, when somebody put them where they are (D0584): offsets from the part. Without, the copy's are placed automatically. */
    texts?: Record<string, { by: Point; h: "left" | "center" | "right"; v: "top" | "center" | "bottom"; angle: number }>;
  }[];
  wires: { a: Point; b: Point }[];
  buses: { a: Point; b: Point }[];
  busEntries: { at: Point; size: Point }[];
  labels: { kind: "local" | "global" | "hierarchical"; text: string; at: Point }[];
}

/** The maker's pads that go with a part: those it uses, else those it could (KiCad's were chosen over them). */
function footprintOf(libraries: DesignLibraries | undefined, used: string | undefined, b: PartBinding | undefined): PartFootprint | undefined {
  const kept = libraries?.footprints ?? {};
  if (used && Object.hasOwn(kept, used)) return kept[used];
  return b && Object.values(kept).find(({ from: f }) => f.library === b.library && f.cell === b.cell && f.package === b.package && f.revision === (b.revision ?? 1));
}

/** The selected objects of one sheet (by uuid) as a clip; unknown uuids and kinds that don't copy are skipped. `libraries`: the design's own (`project.libraries`), for what its parts are. */
export function copyObjects(doc: SheetDoc, uuids: readonly string[], anchor: Point, libraries: DesignLibraries | undefined): Clip {
  const ids = new Set(uuids);
  const clip: Clip = { anchor, symbols: [], wires: [], buses: [], busEntries: [], labels: [] };
  for (const s of doc.symbols) {
    const lib = ids.has(s.uuid) ? doc.libSymbols[s.libId] : undefined;
    const kicad = doc.kicad?.libSymbols[s.libId];
    if (!lib) continue;
    const orderFor = libraries?.orderFor?.[s.uuid], bound = libraries?.bindings[s.uuid], footprint = footprintOf(libraries, s.fields["Footprint"], bound), { by: _by, at: _at, ...binding } = bound ?? ({} as PartBinding);
    const texts = s.fieldsAutoplaced ? undefined : Object.fromEntries(Object.entries(s.fieldStyles).filter(([, f]) => !f.style.hidden).map(([n, f]) => [n, { by: { x: f.at.x - s.at.x, y: f.at.y - s.at.y }, h: f.style.h, v: f.style.v, angle: f.style.angle }]));
    clip.symbols.push({
      lib, ...(kicad ? { kicad } : {}), at: s.at, rotation: s.rotation, mirror: s.mirror, unit: s.unit, fields: s.fields,
      ...(bound ? { binding } : {}), ...(footprint ? { footprint } : {}), ...(orderFor ? { orderFor } : {}), ...(texts ? { texts } : {}),
    });
  }
  for (const w of doc.wires) if (w.uuid && ids.has(w.uuid)) clip.wires.push({ a: w.a, b: w.b });
  for (const b of doc.buses) if (b.uuid && ids.has(b.uuid)) clip.buses.push({ a: b.a, b: b.b });
  for (const b of doc.busEntries) if (b.uuid && ids.has(b.uuid)) clip.busEntries.push({ at: b.at, size: b.size });
  for (const l of doc.labels) if (l.uuid && ids.has(l.uuid)) clip.labels.push({ kind: l.kind, text: l.text, at: l.at });
  return clip;
}

/** How many things a clip holds. */
export const clipSize = (c: Clip) => c.symbols.length + c.wires.length + c.buses.length + c.busEntries.length + c.labels.length;

/**
 * The commands that paste `clip` with its anchor at `at` on `sheet`. Every pasted
 * thing is new (new uuids from the engine); parts get the next free designators
 * (no Reference copied). Parts first, so wire.add / bus.add see their pins when
 * deciding on junctions.
 */
export function pasteCommands(clip: Clip, sheet: string, at: Point): { type: string; args: Record<string, unknown> }[] {
  const off = { x: at.x - clip.anchor.x, y: at.y - clip.anchor.y };
  const mv = (p: Point) => ({ x: Math.round((p.x + off.x) * 1e4) / 1e4, y: Math.round((p.y + off.y) * 1e4) / 1e4 });
  return [
    ...clip.symbols.map((s) => {
      const { Reference: _r, ...fields } = s.fields;
      const own = { ...(s.binding ? { binding: s.binding } : {}), ...(s.footprint ? { footprint: s.footprint } : {}), ...(s.orderFor ? { orderFor: s.orderFor } : {}), ...(s.texts ? { texts: s.texts } : {}) };
      return { type: s.binding ? "libraries.place" : "symbol.place", args: { ...own, sheet, libSymbol: s.lib, ...(s.kicad ? { kicad: s.kicad } : {}), at: mv(s.at), rotation: s.rotation, mirror: s.mirror, unit: s.unit, fields } };
    }),
    ...clip.wires.map((w) => ({ type: "wire.add", args: { sheet, a: mv(w.a), b: mv(w.b) } })),
    ...clip.buses.map((b) => ({ type: "bus.add", args: { sheet, a: mv(b.a), b: mv(b.b) } })),
    ...clip.busEntries.map((b) => ({ type: "busEntry.add", args: { sheet, at: mv(b.at), size: b.size } })),
    ...clip.labels.map((l) => ({ type: "label.add", args: { sheet, kind: l.kind, text: l.text, at: mv(l.at) } })),
  ];
}

