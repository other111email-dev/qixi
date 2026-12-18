/**
 * A datasheet becomes a part family (batch 18 item 9, Zhinü D0386). The agent reads the datasheet itself (the
 * page text from `datasheet.text`, page images if it can see them, its own judgement; Ben, 2026-11-28: "just
 * leave it to the ai agent to do it, don't use any baked in tools") and gives the family cell: inputs from the
 * ordering code's fields, constraints and per-point data from the characteristic tables, footprints per package
 * from the dimension table through the IPC generator with KiCad's as the stored cross-check, the MPN template.
 * This file checks it and saves it as a **proposal** in a workspace library, tied to the reading and the
 * workspace's copy of the PDF (D0387). Nothing here needs a model: a person can give the same cell (hard rule 1).
 */
import {
  type Actor, actorLabel, cellInputs, cellMpn, cellPoint, type DatasheetDoc, footprintLandInput, GENERIC_LIBRARY, genericLibrary, IPC_FOOTPRINT_GENERATOR, LibraryCell, PACKAGE_PARAM,
  cellPackages, evalConstraint, runGenerator,
} from "@zhinu/core";
import { crossCheck } from "./datasheet-footprint.ts";
import { generatorCache } from "./generator-cache.ts";
import type { PartLibraries } from "./part-libraries.ts";

export interface FamilyCheck { ok: boolean; message: string }

/** Pads to compare: the generated footprint's (pads and paste), as datasheet-footprint.ts compares. */
const padsOfGenerated = (fp: { pads: { number: string; x: number; y: number; w: number; h: number }[]; paste: { number: string; x: number; y: number; w: number; h: number }[] }) =>
  [...fp.pads, ...fp.paste].map((p) => ({ number: p.number, x: p.x, y: p.y, w: p.w, h: p.h }));

/**
 * Check a family cell built from a reading and save it as a proposal. Throws (saving nothing) when the cell doesn't
 * read, or when one of the agent's own examples doesn't come out as it says (the template's MPNs, the points it
 * says are in or out): the agent fixes the cell and proposes again. Footprint cross-checks are reported, not fatal.
 */
export function proposeFamily(
  libs: PartLibraries,
  reading: { doc: DatasheetDoc; path: string },
  p: { library: string; cell: unknown; points?: { inputs: Record<string, string>; ok: boolean; why?: string }[]; why?: string },
  actor: Actor,
  now: string,
): { cell: LibraryCell; checks: FamilyCheck[] } {
  if (!p.cell || typeof p.cell !== "object" || Array.isArray(p.cell)) throw new Error("cell must be a library cell (an object: name, kind, parameters, constraints, mpn, data, views, …)");
  const raw = { ...(p.cell as Record<string, unknown>) };
  const doc = reading.doc;
  // The symbol: the cell's own, else the spec it implements in the generic library (a resistor family draws R).
  const impl = (raw["implements"] as { library: string; cell: string }[] | undefined) ?? [];
  if (!raw["symbol"]) {
    const spec = impl.find((x) => x.library === GENERIC_LIBRARY);
    const g = spec ? genericLibrary().cells[spec.cell] : undefined;
    if (!g) throw new Error(`Give the family a symbol, or say which generic part it implements (implements: [{"library":"${GENERIC_LIBRARY}","cell":"R"}])`);
    raw["symbol"] = g.symbol;
    if (g.styles && !raw["styles"]) raw["styles"] = g.styles;
    if (g.model && !raw["model"]) raw["model"] = g.model;
  }
  const kept = doc.source.kept;
  const source = [doc.part.manufacturer, doc.title || doc.part.mpn, doc.source.revision ? `revision ${doc.source.revision}` : undefined, doc.source.date, `(${doc.source.name})`].filter(Boolean).join(", ");
  const cellIn = {
    ...raw,
    role: "family",
    source: raw["source"] ?? { kind: "datasheet", ref: source },
    ...(kept ? { datasheet: kept, datasheetFile: { path: kept, sha256: doc.source.sha256 ?? doc.source.hash, name: doc.source.name, reading: doc.part.mpn, ...(doc.source.url ? { url: doc.source.url } : {}) } } : doc.source.url ? { datasheet: doc.source.url } : {}),
    provenance: { origin: actor.kind === "human" ? "human" : "ai", createdBy: actor, createdAt: now, verification: { level: "unverified", stale: false, history: [] } },
  };
  const parsed = LibraryCell.safeParse({ ...cellIn, proposal: { status: "proposed", by: actorLabel(actor), at: now, via: "datasheet.family.propose" } });
  if (!parsed.success) throw new Error(`Not a library cell: ${parsed.error.message}`);
  const cell = parsed.data;

  const checks: FamilyCheck[] = [];
  const fails: string[] = [];
  // The template's own examples (the datasheet's "e.g. RC0402JR-07100KL").
  for (const ex of cell.mpn?.examples ?? []) {
    const got = cellMpn(cell, cellInputs(cell, ex.inputs));
    const ok = got.mpn === ex.mpn;
    checks.push({ ok, message: ok ? `MPN ${ex.mpn} from ${Object.values(ex.inputs).join(" / ")}` : `MPN for ${JSON.stringify(ex.inputs)} came out ${got.mpn ?? `as none (${got.why})`}, not ${ex.mpn}` });
    if (!ok) fails.push(checks.at(-1)!.message);
  }
  if (cell.mpn && !cell.mpn.examples.length) checks.push({ ok: true, message: "The MPN template has no example to check against (give the datasheet's own in mpn.examples)" });
  // The points the agent says are in or out of the domain.
  for (const pt of p.points ?? []) {
    const r = cellPoint(cell, pt.inputs);
    const ok = r.check.ok === pt.ok;
    const what = Object.entries(pt.inputs).map(([k, v]) => `${k} ${v}`).join(", ");
    checks.push({ ok, message: ok ? `${what}: ${pt.ok ? "a point" : `refused (${r.check.problems[0] ?? "?"})`}` : `${what}: expected ${pt.ok ? "a point" : "refused"}, got ${r.check.ok ? "a point" : `refused (${r.check.problems.join("; ")})`}` });
    if (!ok) fails.push(checks.at(-1)!.message);
  }
  // Constraints that can't be read at the default point are mistakes (a name that isn't an input, a typo).
  const at = cellInputs(cell);
  for (const c of cell.constraints) {
    const r = evalConstraint(c.expr, at);
    if (r.ok === undefined && !/has no value/.test(r.why ?? "")) {
      checks.push({ ok: false, message: `Constraint can't be read: ${r.why}` });
      fails.push(checks.at(-1)!.message);
    }
  }
  if (fails.length) throw new Error(`The family doesn't do what its examples say; nothing was saved:\n- ${fails.join("\n- ")}`);

  // Footprints per package: generated from the datasheet's dimensions, compared with the stored (KiCad's) one (D0238 §2).
  const pkgs = cell.parameters[PACKAGE_PARAM]?.choices ?? Object.keys(cellPackages(cell));
  for (const pkg of pkgs) {
    const input = footprintLandInput(cell, pkg);
    const stored = cellPackages(cell)[pkg]?.footprint;
    if (!input) {
      checks.push({ ok: !!stored, message: stored ? `${pkg}: stored ${stored} (no dimensions given to generate one)` : `${pkg}: no footprint (neither dimensions nor a stored one)` });
      continue;
    }
    try {
      const g = runGenerator(IPC_FOOTPRINT_GENERATOR, input, { cache: generatorCache() });
      const bad = g.output.checks.filter((x) => !x.ok && x.level === "error");
      if (bad.length) checks.push({ ok: false, message: `${pkg}: generated ${g.output.name} has errors: ${bad.map((x) => x.message).join("; ")}` });
      if (stored) {
        const cc = crossCheck(padsOfGenerated(g.output), [stored], [], []);
        const side = cc.sides[0];
        checks.push(side?.available
          ? { ok: true, message: `${pkg}: generated vs ${stored}: ${side.summary}${side.differences.length ? ` (${side.differences.slice(0, 2).map((d) => d.message).join("; ")})` : ""}` }
          : { ok: true, message: `${pkg}: generated ${g.output.name}; not compared with ${stored} (${side?.why ?? "KiCad's library isn't here"})` });
      } else checks.push({ ok: true, message: `${pkg}: generated ${g.output.name} (no KiCad footprint to compare with)` });
    } catch (e) {
      checks.push({ ok: false, message: `${pkg}: the generator refused it: ${(e as Error).message}` });
    }
  }
  if (!kept) checks.push({ ok: false, message: `The reading of ${doc.part.mpn} has no copy of its PDF in the workspace: the family's datasheet won't open` });
  const why = p.why ?? `Family proposed from the datasheet reading ${reading.path}`;
  const saved = libs.putCell(p.library, { ...cell, proposal: { ...cell.proposal!, checks, ...(p.why ? { why: p.why } : {}) }, why }, actor, now);
  return { cell: saved, checks };
}
