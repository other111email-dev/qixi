/**
 * What is made from a datasheet reading (D0238, D0242, D0245): footprints
 * generated from its package drawing, and whether a symbol, footprint or
 * model made from it is out of date because a newer revision was read or a
 * dispute on a row it used was accepted.
 *
 * Out-of-date marks follow D0086 / D0229: they say so in short words ("made
 * from revision A; B changed E1 max 1.75 → 1.70"), never delete anything; a
 * person regenerates or keeps.
 *
 * Portable (D0019).
 */
import type { DatasheetDoc, DsDrawing } from "./datasheet.ts";
import { dimNumber } from "./package-drawing.ts";
import { type GeneratedFootprint, generateLandPattern, type LandInput } from "./land-pattern.ts";

/** The library the kept datasheet footprints go into, beside the symbols' (D0135's Zhinu_Datasheet.kicad_sym). */
export const DATASHEET_FP_LIB = "Zhinu_Datasheet";

/** A package drawing of a reading → the generator's input, every number with its row id and box. */
export function landInputFrom(doc: DatasheetDoc, drawing: string | DsDrawing, opts: { density?: LandInput["density"]; name?: string } = {}): LandInput {
  const dr = typeof drawing === "string" ? doc.drawings.find((d) => d.id === drawing || d.package.toLowerCase() === drawing.toLowerCase()) : drawing;
  if (!dr) throw new Error(`${doc.part.mpn}'s reading has no package drawing ${drawing}${doc.drawings.length ? ` (it has ${doc.drawings.map((d) => `${d.id} ${d.package}`).join(", ")})` : ": read one (datasheet.read) or enter its dimensions (datasheet.edit addDrawing, setDim)"}`);
  const num = (t: string) => dimNumber(t, dr.unit);
  const density = opts.density ?? dr.density;
  return {
    package: dr.package,
    mpn: doc.part.mpn,
    ...(dr.layout ? { layout: dr.layout } : {}),
    dims: dr.dims.flatMap((x) => {
      const v = { min: num(x.min), nom: num(x.nom), max: num(x.max) };
      if (v.min === undefined && v.nom === undefined && v.max === undefined) return [];
      return [{ id: x.id, symbol: x.symbol, ...(v.min !== undefined ? { min: v.min } : {}), ...(v.nom !== undefined ? { nom: v.nom } : {}), ...(v.max !== undefined ? { max: v.max } : {}), ...(x.ref ? { ref: x.ref } : {}) }];
    }),
    land: dr.land.flatMap((x) => (num(x.value) !== undefined ? [{ id: x.id, symbol: x.symbol, value: num(x.value)!, ...(x.ref ? { ref: x.ref } : {}) }] : [])),
    ...(density ? { density } : {}),
    ...(opts.name ? { name: opts.name } : {}),
    datasheet: doc.source.url ?? doc.source.name,
  };
}

/** A footprint drawn from a datasheet, waiting for a person to keep or drop it (kept in the design's folder, like symbol proposals). */
export interface FootprintProposal {
  name: string;
  libId: string;
  mpn: string;
  package: string;
  drawing: string;
  status: "proposed" | "kept" | "dropped";
  footprint: GeneratedFootprint;
  /** The `.kicad_mod` text. */
  kicad: string;
  checks: GeneratedFootprint["checks"];
  /** The reading's rows it used ("dims/d1.E1", "land/d1.land.C"). */
  rows: string[];
  datasheet: { reading: string; path?: string; source: DatasheetDoc["source"] };
  proposedBy: string;
  at: string;
  decided?: { by: string; at: string; keep: boolean; note?: string };
  verification: "unverified" | "verified";
  path?: string;
  /** Which generator made it, its version and the inputs' hash (D0369); absent in proposals from before. */
  generator?: import("./generators.ts").GeneratedProvenance;
  /** The cross-check against other footprints of the package (D0244), when it was run. */
  crossCheck?: import("./footprint-compare.ts").CrossCheck;
}

/** The reading's rows a generated footprint used (its trace). */
export function rowsUsed(fp: GeneratedFootprint): string[] {
  const ids = new Set<string>();
  for (const t of fp.trace) for (const f of t.from) if (f.id) ids.add(f.id.includes(".land.") ? `land/${f.id}` : `dims/${f.id}`);
  return [...ids].sort();
}

// ---------- Out of date (D0245) ----------

/** Anything made from a reading: which PDF (hash), when, from which rows. */
export interface DerivedFrom {
  hash: string;
  revision?: string;
  at: string;
  /** Row paths without the field: "pins/p3", "dims/d1.E1". */
  rows: string[];
}

export interface DerivedState {
  state: "current" | "out-of-date" | "disputed";
  /** Short reasons (D0229's short form). */
  why: string[];
  /** The changed or disputed cells it used. */
  cells: string[];
}

export const rowOfTarget = (target: string) => target.replace(/\.(name|type|description|numbers|parameter|symbol|conditions|min|typ|max|unit|nom|value)$/, "");
const label = (target: string) => target.replace(/^(pins|characteristics|dims|land)\//, "").replace(/^d\d+\.(land\.)?/, "").replace(/\.(min|nom|max|typ|value)$/, " $1").replace(/ value$/, "");

/** Is something made from a reading still current? Out of date when a newer revision was read since, or an accepted dispute changed a row it used. */
export function derivedState(doc: DatasheetDoc, from: DerivedFrom): DerivedState {
  const used = new Set(from.rows);
  const why: string[] = [], cells: string[] = [];
  let state: DerivedState["state"] = "current";
  if (from.hash && from.hash !== doc.source.hash) {
    state = "out-of-date";
    const older = doc.revisions.find((r) => r.hash === from.hash);
    const newer = doc.source.revision ? `revision ${doc.source.revision}` : "a newer revision";
    const changed = (older?.changed ?? []).filter((t) => used.has(rowOfTarget(t)));
    cells.push(...changed);
    const was = older?.revision ? `revision ${older.revision}` : from.revision ? `revision ${from.revision}` : "an older revision";
    if (!older) why.push(`made from a datasheet that is no longer the reading's (${newer} now)`);
    else if (changed.length) why.push(`made from ${was}; ${newer} changed ${changed.slice(0, 3).map(label).join(", ")}${changed.length > 3 ? ` and ${changed.length - 3} more` : ""}`);
    else why.push(`made from ${was}; ${newer} changed nothing it used`);
  }
  for (const x of doc.disputes) {
    if (!used.has(rowOfTarget(x.target))) continue;
    if (x.status === "accepted" && x.decided && x.decided.at > from.at) {
      state = "out-of-date";
      cells.push(x.target);
      why.push(`dispute ${x.id} accepted: ${label(x.target)} ${x.printed || "?"} → ${x.correction ?? "?"}`);
    } else if (x.status === "open") {
      if (state === "current") state = "disputed";
      cells.push(x.target);
      why.push(`${label(x.target)} disputed (${x.evidence.kind}): ${x.claim}`);
    }
  }
  return { state, why, cells: [...new Set(cells)] };
}
