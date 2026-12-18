/**
 * Agents follow the parts policy (D0238, D0243): when a part has no cell in
 * the library stack, its symbol, footprint and model are made in the
 * workspace's order (`partsPolicy.get`), falling back down the list with the
 * reason recorded. Default: datasheet symbol (D0135) → footprint generated
 * from the package drawing (D0242) → fitted model (D0136).
 *
 * What an agent can't do: keep a proposal (people only, D0016). So with the
 * datasheet first, the agent proposes the symbol and footprint and places a
 * stand-in block with the datasheet's pins, numbered and named as the pin
 * table says, so the schematic goes on; the person keeps the proposals and
 * binds the stand-in. Model fitting runs ngspice and is left as a step to
 * run (sim_model_fit), not run here.
 *
 * All through the session's command API (D0004).
 */
import { type AspectPlan, footprintFor, type FootprintProposal, planAspect, type PartsPolicy, type SourceAvailability, type SymbolProposal } from "@zhinu/core";
import type { ToolContext } from "./tools.ts";

export interface PolicyResult {
  policy: PartsPolicy;
  mpn: string;
  package?: string;
  symbol: AspectPlan & { proposal?: SymbolProposal; libId?: string };
  footprint: AspectPlan & { proposal?: FootprintProposal; libId?: string };
  model: AspectPlan & { next?: string };
  notes: string[];
}

const sideOf = (s: string | undefined): "left" | "right" | "top" | "bottom" => (s === "right" || s === "top" || s === "bottom" ? s : "left");

/** The symbol proposal's pins as an n-port stand-in's ports, by pin number (as numbered on the package). */
export function standInPorts(p: SymbolProposal): { name: string; type?: string; side: "left" | "right" | "top" | "bottom" }[] {
  const num = (n: string) => (/^\d+$/.test(n) ? Number(n) : 1e6);
  const pins = [...p.pins].sort((a, b) => num(a.number) - num(b.number) || a.number.localeCompare(b.number));
  // An n-port block needs unique names: a name on several pins (VDD33 on 4, 9, 22) gets its number.
  const count = new Map<string, number>();
  for (const x of pins) count.set(x.name || x.number, (count.get(x.name || x.number) ?? 0) + 1);
  return pins.map((x) => {
    const n = x.name || x.number;
    return { name: count.get(n)! > 1 ? `${n}_${x.number}` : n, ...(x.type ? { type: x.type } : {}), side: sideOf(x.side) };
  });
}

/** Make a new part's pieces in the policy's order. `datasheet` (a URL or a PDF tab file id) reads the datasheet first when there's no reading yet. */
export async function partFromPolicy(ctx: ToolContext, req: { mpn: string; package?: string; datasheet?: string }): Promise<PolicyResult> {
  const { policy } = await ctx.call("partsPolicy.get", {});
  const notes: string[] = [];
  let reading = (await ctx.call("datasheet.get", { mpn: req.mpn })).datasheet;
  const wantDs = policy.symbol.order.includes("datasheet") || policy.footprint.order.includes("generated");
  if (!reading && req.datasheet && wantDs) {
    try {
      const r = await ctx.call("datasheet.read", { ...(/^https?:/i.test(req.datasheet) ? { url: req.datasheet } : { fileId: req.datasheet }), mpn: req.mpn });
      reading = r.datasheet;
      notes.push(r.message);
    } catch (e) {
      notes.push(`Couldn't read the datasheet ${req.datasheet}: ${(e as Error).message}`);
    }
  }
  const pkg = req.package ?? reading?.packages.find((p) => reading!.drawings.some((d) => d.package.toUpperCase() === p.toUpperCase())) ?? reading?.packages[0];
  const noReading = `no datasheet reading of ${req.mpn} (give \`datasheet\`: its URL or a PDF in the cell's folder)`;

  // Symbol.
  const sAvail: SourceAvailability = {
    datasheet: !reading ? { ok: false, why: noReading } : !reading.pins.length ? { ok: false, why: `the reading of ${req.mpn} has no pin rows` } : { ok: true },
    generic: { ok: true },
  };
  let kicadSym: string | undefined;
  if (policy.symbol.order.includes("kicad")) {
    const hit = (await ctx.call("library.search", { query: req.mpn })).hits.find((h) => !h.libId.startsWith("Zhinu_Datasheet:"));
    sAvail["kicad"] = hit ? { ok: true } : { ok: false, why: `KiCad's symbol library has no ${req.mpn}` };
    if (hit) notes.push(`KiCad's library has ${hit.libId}.`);
    kicadSym = hit?.libId;
  }
  const sPlan: PolicyResult["symbol"] = planAspect(policy, "symbol", sAvail);
  if (sPlan.source === "datasheet") {
    try {
      sPlan.proposal = (await ctx.call("datasheet.symbol.propose", { mpn: req.mpn, ...(pkg ? { package: pkg } : {}) })).proposal;
    } catch (e) {
      sPlan.skipped.push({ source: "datasheet", why: (e as Error).message });
      const rest = planAspect({ ...policy, symbol: { ...policy.symbol, order: policy.symbol.order.filter((s) => s !== "datasheet") as PartsPolicy["symbol"]["order"] } }, "symbol", sAvail);
      Object.assign(sPlan, { source: rest.source, skipped: [...sPlan.skipped, ...rest.skipped] });
    }
  }
  if (sPlan.source === "kicad" && kicadSym) sPlan.libId = kicadSym;

  // Footprint.
  const drawing = reading?.drawings.find((d) => !pkg || d.package.toUpperCase() === pkg.toUpperCase());
  const kicadFp = pkg ? footprintFor(pkg) : undefined;
  const fAvail: SourceAvailability = {
    generated: !reading ? { ok: false, why: noReading } : !drawing ? { ok: false, why: `the reading of ${req.mpn} has no package drawing${pkg ? ` for ${pkg}` : ""} (enter its dimensions: datasheet_edit addDrawing / setDim)` } : { ok: true },
    kicad: kicadFp ? { ok: true } : { ok: false, why: pkg ? `no KiCad library footprint known for ${pkg}` : "no package known" },
  };
  const fPlan: PolicyResult["footprint"] = planAspect(policy, "footprint", fAvail);
  if (fPlan.source === "generated") {
    try {
      fPlan.proposal = (await ctx.call("datasheet.footprint.propose", { mpn: req.mpn, drawing: drawing!.id })).proposal;
      fPlan.libId = fPlan.proposal.libId;
    } catch (e) {
      fPlan.skipped.push({ source: "generated", why: (e as Error).message });
      if (fAvail["kicad"]?.ok && policy.footprint.order.includes("kicad")) fPlan.source = "kicad";
      else delete fPlan.source;
    }
  }
  if (fPlan.source === "kicad") fPlan.libId = kicadFp!;

  // Model: planned, not run (fitting runs ngspice).
  const mAvail: SourceAvailability = {
    fitted: !reading ? { ok: false, why: noReading } : !reading.characteristics.length ? { ok: false, why: `the reading of ${req.mpn} has no characteristics to fit to` } : { ok: true },
    agent: reading ? { ok: true } : { ok: false, why: noReading },
    generic: { ok: true },
  };
  const mPlan: PolicyResult["model"] = planAspect(policy, "model", mAvail);
  if (mPlan.source === "fitted") mPlan.next = `sim_model_fit ${req.mpn} (add-on sim-models; runs ngspice)`;
  else if (mPlan.source === "agent") mPlan.next = `write a model from the reading with sim_model_write (D0122)`;

  return { policy, mpn: req.mpn, ...(pkg ? { package: pkg } : {}), symbol: sPlan, footprint: fPlan, model: mPlan, notes };
}

/** In words, for the tool's answer and the part's provenance ("why"). */
export function policyText(r: PolicyResult): string {
  const skipped = (p: AspectPlan) => (p.skipped.length ? ` (skipped ${p.skipped.map((s) => `${s.source}: ${s.why}`).join("; ")})` : "");
  const sym = r.symbol.proposal ? `symbol from the datasheet: proposal ${r.symbol.proposal.name}${r.symbol.proposal.checks.some((c) => !c.ok && c.level === "error") ? " (has errors to fix)" : ""}, waiting for the person to keep` : r.symbol.libId ? `symbol ${r.symbol.libId} (${r.symbol.source})` : r.symbol.source ? `symbol: ${r.symbol.source}` : "no symbol source worked";
  const fp = r.footprint.proposal ? `footprint generated from the package drawing: proposal ${r.footprint.proposal.name} (${r.footprint.proposal.footprint.ipcClass}; ${r.footprint.proposal.crossCheck?.sides.filter((s) => s.available).map((s) => `${s.source} ${s.name}: ${s.summary}`).join("; ") || "no cross-check"}), waiting for the person to keep` : r.footprint.libId ? `footprint ${r.footprint.libId} (${r.footprint.source})` : "no footprint yet";
  const model = r.model.next ? `model: ${r.model.source}, next: ${r.model.next}` : r.model.source ? `model: ${r.model.source}` : "no model";
  return `Parts policy (D0238): ${sym}${skipped(r.symbol)}; ${fp}${skipped(r.footprint)}; ${model}${skipped(r.model)}.`;
}
