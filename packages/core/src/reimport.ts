/**
 * Re-import from KiCad (D0052): bring edits made in KiCad into Zhinü's copy
 * of a design without losing what was done in Zhinü since.
 *
 * Three-way merge per object, by uuid. The base is the KiCad text each object
 * had when it was imported (SheetDoc.kicad.items), so Zhinü can tell who
 * changed what:
 * - KiCad's text unchanged since the import → Zhinü's version stays (its edits survive);
 * - changed in KiCad → KiCad's version (KiCad wins if both changed it);
 * - new in KiCad → added; gone from KiCad but imported before → removed;
 * - made in Zhinü (no base) and not in the file → kept.
 * Junctions: KiCad's, plus Zhinü's that are still needed. No-connect flags have
 * no uuid in the model: the union of both (one removed in KiCad but present
 * in Zhinü stays). Drawings and page settings come from KiCad; buses and bus entries merge like wires (D0089).
 */
import { junctionNeeded, pinPoints } from "./junctions.ts";
import { numberSheetBoxes } from "./page-list.ts";
import type { Project, SheetDoc, SheetRef } from "./model.ts";
import { diffObjects, summarizeChange } from "./proposals.ts";

type Keyed = "symbols" | "wires" | "labels" | "sheets" | "buses" | "busEntries";
const KEYED: Keyed[] = ["symbols", "wires", "labels", "sheets", "buses", "busEntries"];

export interface ReimportReport {
  /** "added R5 (Device:R 1k)", "changed C1", "removed 2 wires" … */
  summary: string[];
  /** Objects made in Zhinü that the KiCad file doesn't have, kept. */
  keptFromZhinu: number;
}

/** A sheet box with this designator (none: left for `numberSheetBoxes`). The import's own A-numbers are its proposal only. */
function withRef(b: SheetRef, ref: string | undefined): SheetRef {
  const { ref: _drop, ...rest } = b;
  return ref ? { ...rest, ref } : rest;
}

function mergeSheet(cur: SheetDoc | undefined, inc: SheetDoc, counts: { kept: number }): SheetDoc {
  if (!cur) return { ...inc, sheets: inc.sheets.map((b) => withRef(b, undefined)) };
  const base = cur.kicad?.items ?? {};
  const now = inc.kicad?.items ?? {};
  const items: Record<string, string> = {};
  const out: SheetDoc = { ...inc, libSymbols: { ...cur.libSymbols, ...inc.libSymbols } };
  for (const key of KEYED) {
    const mine = new Map<string, unknown>((cur[key] as { uuid?: string }[]).filter((o) => o.uuid).map((o) => [o.uuid!, o]));
    const theirs = inc[key] as { uuid?: string }[];
    const result: unknown[] = [];
    const seen = new Set<string>();
    for (const o of theirs) {
      const id = o.uuid;
      if (!id) {
        result.push(o);
        continue;
      }
      seen.add(id);
      const unchangedInKicad = base[id] !== undefined && base[id] === now[id];
      if (mine.has(id)) {
        if (unchangedInKicad) {
          result.push(mine.get(id));
          items[id] = base[id]!;
        } else {
          // Changed in KiCad (or never imported before): KiCad's version, even if Zhinü changed it too. A sheet box
          // keeps Zhinü's designator (A1…, D0469): KiCad has none; the fresh import's own numbering never wins over it.
          const own = key === "sheets" ? (mine.get(id) as SheetRef).ref : undefined;
          result.push(key === "sheets" ? withRef(o as SheetRef, own) : o);
          if (now[id] !== undefined) items[id] = now[id]!;
        }
      } else if (base[id] !== undefined && unchangedInKicad) {
        // Deleted in Zhinü, untouched in KiCad: stays deleted.
      } else {
        // New in KiCad: a sheet box gets its designator after the merge, from the numbers the cell doesn't use yet.
        result.push(key === "sheets" ? withRef(o as SheetRef, undefined) : o);
        if (now[id] !== undefined) items[id] = now[id]!;
      }
    }
    for (const [id, o] of mine) {
      if (seen.has(id)) continue;
      if (base[id] !== undefined) continue; // imported before, gone from KiCad: deleted there
      result.push(o); // made in Zhinü
      counts.kept++;
    }
    (out as Record<Keyed, unknown[]>)[key] = result;
  }
  // Unkeyed points.
  const k = (p: { x: number; y: number }) => `${p.x},${p.y}`;
  const nc = new Map([...cur.noConnects, ...inc.noConnects].map((p) => [k(p), p]));
  out.noConnects = [...nc.values()];
  out.junctions = [...inc.junctions];
  const have = new Set(out.junctions.map(k));
  const pins = pinPoints(out);
  for (const j of cur.junctions) if (!have.has(k(j)) && junctionNeeded({ ...out, junctions: out.junctions }, j, pins)) out.junctions.push(j);
  if (inc.kicad) out.kicad = { ...inc.kicad, libSymbols: { ...(cur.kicad?.libSymbols ?? {}), ...inc.kicad.libSymbols }, items };
  return out;
}

/** The merged sheets and what changed. Sheet files that only Zhinü has are kept if a sheet box still uses them. */
export function mergeKicad(current: Project, incoming: Project): { sheets: Record<string, SheetDoc>; report: ReimportReport } {
  const counts = { kept: 0 };
  const sheets: Record<string, SheetDoc> = {};
  for (const [file, inc] of Object.entries(incoming.sheets)) sheets[file] = mergeSheet(current.sheets[file], inc, counts);
  const used = new Set(Object.values(sheets).flatMap((d) => d.sheets.map((s) => s.file)));
  for (const [file, doc] of Object.entries(current.sheets)) if (!sheets[file] && used.has(file)) sheets[file] = doc;
  // Re-import keeps the designators the cell has (batch 27 e22); boxes new in KiCad get the next free ones.
  // (Copies of the boxes without one first: `current` may be the session's frozen state.)
  for (const [file, doc] of Object.entries(sheets)) if (doc.sheets.some((b) => !b.ref)) sheets[file] = { ...doc, sheets: doc.sheets.map((b) => (b.ref ? b : { ...b })) };
  numberSheetBoxes({ sheets, rootFile: incoming.rootFile ?? current.rootFile, name: current.name });
  const summary = summarizeChange(diffObjects(current, { sheets }).objects);
  return { sheets, report: { summary, keptFromZhinu: counts.kept } };
}
