/**
 * Agent tools for part search (PLAN §5.12, D0092, D0101): search the
 * distributors the person set up with their own keys (Digi-Key, Mouser,
 * Octopart) and put a found part on a symbol. Use this part from an agent
 * follows the person's "Agent changes" mode like any edit (D0380): kept at
 * once, or a proposal they review in Manual mode (D0041). Before D0380 it was
 * always a proposal.
 * `search_parts` (symbol libraries, for placing) is a different tool.
 */
import { autoNet, bestOffer, computeNetlist, isGroundRail, JLC_LIBRARY_LABEL, LIFECYCLE_LABEL, partFit, partTarget, type PartResult, replacePlan, sourceLabel, totalStock, unitPriceAt, usePartCommand } from "@zhinu/core";
import { z } from "zod";
import type { ToolContext, ToolDef } from "./tools.ts";
import { asksToKeep } from "./agent-changes.ts";

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string>): ToolDef => ({
  name,
  description,
  input: z.object(shape) as unknown as z.ZodObject<z.ZodRawShape>,
  run: run as ToolDef["run"],
});

const money = (n: number) => String(Number(n.toPrecision(3)));

function resultText(r: PartResult, i: number, qty: number, offers: number): string {
  const head = [
    `${i + 1}. ${r.mpn}${r.manufacturer ? ` · ${r.manufacturer}` : ""}`,
    r.description, r.package, r.lifecycle !== "unknown" ? LIFECYCLE_LABEL[r.lifecycle] : r.lifecycleText,
    r.offers.some((o) => o.stock !== undefined) ? `${totalStock(r)} in stock` : "",
    r.sources.includes("cache") ? `from the cache, fetched ${r.fetchedAt.slice(0, 10)}` : r.sources.includes("design") ? `already used: ${r.usedBy?.join(", ")}` : r.sources.includes("library") ? `library symbol ${r.libId} (not a buyable part)` : "",
  ].filter(Boolean).join(" · ");
  const best = bestOffer(r, qty);
  const lines = r.offers
    .slice()
    .sort((a, b) => (unitPriceAt(a, qty) ?? Infinity) - (unitPriceAt(b, qty) ?? Infinity))
    .slice(0, offers)
    .map((o) => {
      const p = unitPriceAt(o, qty);
      const jlc = o.jlc ? ` · JLC ${JLC_LIBRARY_LABEL[o.jlc.library]}${o.jlc.stock !== undefined ? `, ${o.jlc.stock} at JLC` : ""} (list of ${o.jlc.asOf.slice(0, 10)})` : "";
      return `   ${o.distributor}${o.sku ? ` ${o.sku}` : ""}: ${o.stock !== undefined ? `${o.stock} in stock` : "stock unknown"}${p !== undefined ? `, ${money(p)} ${o.currency ?? ""} @ ${qty}`.trimEnd() : ""}${o.moq && o.moq > 1 ? ` (MOQ ${o.moq})` : ""}${o === best?.offer ? " ← cheapest" : ""}${jlc}`;
    });
  return [head, `   key: ${r.key}${r.datasheet ? ` · datasheet ${r.datasheet}` : ""}`, ...lines].join("\n");
}

export const PART_TOOLS: ToolDef[] = [
  tool(
    "search_distributors",
    "Search distributors for buyable parts (an LCSC number like C25804 looks that part up): stock, price at a quantity, package, lifecycle and datasheet, merged per manufacturer part number across Digi-Key, Mouser, Octopart and LCSC (whichever the person has set up with their own keys). Without keys or offline it searches only parts cached earlier, already in the cell, or in the libraries, and says so. Only the query text is sent. Each result has a key for use_part. Set show to open the results as a table in the person's view. (For library symbols to place, use search_parts.)",
    {
      query: z.string().min(1).describe('Part number or description, e.g. "LM358DR" or "op amp SOIC-8 rail-to-rail"'),
      qty: z.number().int().min(1).default(1).describe("Quantity to price at"),
      limit: z.number().int().min(1).max(25).default(8),
      offline: z.boolean().default(false).describe("Search only this computer (cache, the open cell, libraries)"),
      show: z.boolean().default(false).describe("Also open the results table in the person's view"),
      part: z.string().optional().describe("The designator it's for (e.g. U3): only parts of its kind and pin count are returned; with show, Use this part targets it"),
    },
    async ({ query, qty, limit, offline, show, part }, ctx) => {
      const r = await ctx.call("parts.search", { query, qty, limit, offline, ...(part ? { part } : {}) });
      if (show) await ctx.call("view.openTab", { tab: "table", table: "search", query, ...(part ? { part } : {}), title: `Parts: ${query}` });
      const where = r.providers.filter((p) => p.ok && p.count && !["cache", "design", "library"].includes(p.id)).map((p) => sourceLabel(p.id));
      const head = `${r.results.length} result(s) for "${r.query}"${r.for?.label ? ` that fit ${r.for.ref} (${r.for.label})` : ""}${where.length ? ` from ${where.join(", ")}` : ""}, priced at ${r.qty}.${r.message ? ` ${r.message}` : ""}`;
      const left = r.hidden?.length ? [`Left out, not the same kind of part: ${r.hidden.slice(0, 5).map((h) => h.why).join("; ")}${r.hidden.length > 5 ? ` (+${r.hidden.length - 5} more)` : ""}.`] : [];
      return [head, ...r.results.slice(0, limit).map((x, i) => resultText(x, i, r.qty, 4)), ...left].join("\n");
    },
  ),

  tool(
    "use_part",
    "Put a part found with search_distributors on a symbol: sets its MPN, Manufacturer, Datasheet and Digi-Key / Mouser / LCSC part numbers (into the symbol's own field names if it has them), recording which distributors the data came from and when. Never changes Value or Footprint. It always arrives as a proposal the person reviews; say what you proposed and why this part. A part of another kind or pin count than the symbol (a transistor for a resistor) is refused unless different_kind is set, and then the proposal says so.",
    {
      ref: z.string().describe("Designator, e.g. U3"),
      key: z.string().describe("The result's key from search_distributors"),
      why: z.string().optional(),
      different_kind: z.boolean().default(false).describe("Use it even though it's another kind of part or has another number of pins (only when you mean it; tell the person)"),
    },
    async ({ ref, key, why, different_kind }, ctx) => {
      const part = await ctx.call("parts.get", { key });
      if (!part) throw new Error(`No part with key ${key} in a recent search. Run search_distributors again.`);
      if (part.sources.every((s) => s === "library")) throw new Error(`${part.mpn} is a library symbol, not a part you can buy. Search with a distributor key, or pick a part already used in the cell.`);
      const a = (await ctx.call("query.resolve", { target: ref })).anchors[0];
      if (a?.type !== "symbol") throw new Error(`${ref} isn't a part`);
      const project = await ctx.project();
      if (!project) throw new Error("No cell is open.");
      // D0209: never a transistor's MPN on a resistor without saying so.
      const target = partTarget(project, a.id);
      const fit = target ? partFit(target, part) : { ok: true, problems: [] };
      if (!fit.ok && !different_kind) throw new Error(`${fit.problems.join("; ")}. Search with part: "${ref}" for parts that fit, or set different_kind if you really mean this one.`);
      const cmd = usePartCommand(project, a.id, part);
      if (!cmd) return `${ref} already has ${part.mpn}'s fields; nothing to change.`;
      const warn = fit.ok ? "" : `Not the same kind of part: ${fit.problems.join("; ")}. `;
      await ctx.call("dispatch", { commands: [cmd as never], why: `${warn}${why ?? `Use ${part.mpn} for ${ref}`}` });
      await ctx.call("parts.remember", { key, used: true });
      const fields = (cmd.args as { fields: Record<string, string> }).fields;
      return `${warn}${(await asksToKeep(ctx)) ? `Proposed for ${ref} (the person reviews it)` : `Used for ${ref} (kept; the person can undo it)`}: ${Object.entries(fields).map(([k, v]) => `${k} = ${v}`).join(", ")}. Data from ${part.sources.map(sourceLabel).join(", ")}, fetched ${part.fetchedAt.slice(0, 16).replace("T", " ")} UTC.`;
    },
  ),

  tool(
    "bind_part",
    "Bind a placed part (usually a generic one, e.g. R1 from the generic library, or an n-port block) to a real part in one of the cell's libraries (D0214): its symbol, footprint, MPN, LCSC / JLC numbers and model come from that library cell; its place and wires stay. Find the cell first (libraries.find / the stack's libraries). Pins are matched by number: give pin_map (this part's pin → the real part's pin) when the real part numbers them differently. When the real part has other pins altogether (a 2-pin header that becomes a 7-pad USB-C receptacle), it says how it would replace the part instead: the new part in its place, each net carried to the new pins by pin name, net name or ground (labels, power symbols or a wire), what can't be carried listed; replace: true does it (G42). It refuses a part of another kind (a resistor for a capacitor). check: true only says what would change. It follows the person's Agent changes setting (kept at once, or a proposal); say why this part.",
    {
      ref: z.string().describe("Designator, e.g. R1"),
      library: z.string().describe("Library name, e.g. jlc"),
      cell: z.string().describe("The cell (part) name in that library, e.g. its MPN"),
      package: z.string().optional().describe("Package, when the cell has several"),
      parameters: z.record(z.string(), z.string()).optional().describe('The cell\'s other inputs, e.g. {"voltage":"10V"}. The value the part has on the sheet is kept without saying it'),
      pin_map: z.record(z.string(), z.string()).optional().describe('This part\'s pin number → the real part\'s pin number, e.g. {"1":"3","2":"1"}'),
      check: z.boolean().optional().describe("Only say what would change"),
      pads: z.enum(["maker", "kicad"]).optional().describe("Whose footprint: the maker's pads from its datasheet where the part has them (default), or KiCad's"),
      replace: z.boolean().optional().describe("When the pins differ: replace the part by the real one, carrying each net over (it says the plan first without this)"),
      why: z.string().optional(),
    },
    async ({ ref, library, cell, package: pkg, parameters, pin_map, check, pads, replace, why }, ctx) => {
      let r;
      try {
        r = await ctx.call("part.bind", { part: ref, library, cell, ...(pkg ? { package: pkg } : {}), ...(parameters ? { parameters } : {}), ...(pin_map ? { pinMap: pin_map } : {}), ...(check ? { check } : {}), ...(pads ? { footprint: pads } : {}), ...(why ? { why } : {}) });
      } catch (e) {
        const msg = (e as Error).message;
        if (pin_map || !/ has \d+ pins, .* has \d+/.test(msg)) throw e;
        return replacePart(ctx, { ref, library, cell, ...(pkg ? { pkg } : {}), ...(parameters ? { parameters } : {}), ...(why ? { why } : {}), run: !!replace && !check, refusal: msg });
      }
      const fields = Object.entries(r.fields).filter(([k]) => !k.startsWith("Sim.")).map(([k, v]) => `${k} = ${v}`).join(", ");
      const pins = Object.entries(r.pinMap).filter(([a, b]) => a !== b).map(([a, b]) => `${a}→${b}`).join(", ");
      return [
        `${r.applied ? (r.proposal ? "Proposed (the person reviews it)" : "Bound") : "Would bind"}: ${r.reference} → ${r.library}:${r.cell}${r.package ? ` (${r.package})` : ""}.`,
        `Fields: ${fields}.`,
        pins ? `Pins: ${pins}.` : "Pins: same numbers.",
        r.drop.length ? `Removed: ${r.drop.join(", ")}.` : "",
        ...r.warnings.map((w) => `Check: ${w}`),
      ].filter(Boolean).join("\n");
    },
  ),
];

/**
 * G42 (dry run 2, D0409): replace a part by a real part with other pins, carrying its nets by pin name, net name or
 * ground (replacePlan). Without `run`: the plan in words. With it: delete_part (taking what hung only on the old
 * part), place the new cell where it was with the same reference, then each net onto its new pins (a power symbol
 * for a rail, a label for a named net, a wire to another pin of an auto-named net), and check the nets after.
 */
async function replacePart(ctx: ToolContext, a: { ref: string; library: string; cell: string; pkg?: string; parameters?: Record<string, string>; why?: string; run: boolean; refusal: string }): Promise<string> {
  const { runTool } = await import("./tools.ts");
  const project = await ctx.project();
  if (!project) throw new Error("No cell is open");
  const found = Object.entries(project.sheets).flatMap(([file, d]) => d.symbols.filter((x) => x.fields["Reference"] === a.ref || x.annotations.some((n) => n.reference === a.ref)).map((sym) => ({ file, sym, lib: d.libSymbols[sym.libId] })))[0];
  if (!found?.lib) throw new Error(`No part ${a.ref}`);
  const nets = computeNetlist(project).nets;
  const netOf = (ref: string, pin: string) => nets.find((n) => n.nodes.some((x) => x.ref === ref && x.pin === pin));
  const oldPins = [...new Map(found.lib.pins.filter((p) => p.unit === 0 || p.unit === found.sym.unit).map((p) => [p.number, p])).values()].map((p) => ({ number: p.number, name: p.name, ...(netOf(a.ref, p.number) ? { net: netOf(a.ref, p.number)!.name } : {}) }));
  const cellPins = (await ctx.call("libraries.cell", { library: a.library, cell: a.cell })).cell.symbol.pins;
  const newPins = [...new Map(cellPins.map((p) => [p.number, { number: p.number, name: p.name }])).values()];
  const plan = replacePlan(oldPins, newPins);
  const leaf = (net: string) => net.split("/").filter(Boolean).pop() ?? net;
  const rail = (net: string) => isGroundRail(leaf(net)) || /^[+-]\d/.test(leaf(net));
  const how = (net: string) => (rail(net) ? `power symbol ${leaf(net)}` : autoNet(net) ? "a wire to another pin of the net" : `label ${leaf(net)}`);
  const lines = [
    ...plan.links.map((l) => `- ${l.net}: ${a.ref} pin${l.from.length === 1 ? "" : "s"} ${l.from.join(", ")} → new pin${l.pins.length === 1 ? "" : "s"} ${l.pins.join(", ")} (by ${l.how}; ${how(l.net)})`),
    ...plan.lost.map((p) => `- can't carry ${p.net} (pin ${p.number}${p.name && p.name !== "~" ? ` ${p.name}` : ""}): no pin of ${a.cell} matches it`),
    plan.spare.length ? `- left unconnected on the new part: ${plan.spare.map((p) => `${p.number}${p.name && p.name !== "~" ? ` ${p.name}` : ""}`).join(", ")} (no_connect them or wire them)` : "",
  ].filter(Boolean);
  if (!a.run) return `Not bound: ${a.refusal}.\nreplace: true replaces ${a.ref} by ${a.library}:${a.cell} in its place instead:\n${lines.join("\n")}`;

  // Another pin of each auto-named net, to wire the new pins to (before the old part goes).
  const far = new Map(plan.links.filter((l) => autoNet(l.net)).map((l) => [l.net, nets.find((n) => n.name === l.net)?.nodes.find((x) => x.ref !== a.ref)]));
  const why = a.why ?? `replace ${a.ref} by ${a.library}:${a.cell} (its pins differ)`;
  const step = async (tool: string, args: Record<string, unknown>) => {
    const r = await runTool(tool, args, ctx);
    if (r.isError) throw new Error(`${tool}: ${r.text.replace(/^Error: /, "")}`);
    return r.text;
  };
  const done: string[] = [];
  done.push(await step("delete_part", { ref: a.ref, why }));
  done.push(await step("place_library_part", { library: a.library, cell: a.cell, ...(a.pkg ? { package: a.pkg } : {}), ...(a.parameters ? { parameters: a.parameters } : {}), at: found.sym.at, rotation: found.sym.rotation, reference: a.ref, sheet: found.file, why }));
  for (const l of plan.links) {
    for (const n of l.pins) {
      const pin = `${a.ref}.${n}`;
      if (rail(l.net)) done.push(await step("add_power", { pin, symbol: leaf(l.net), why }));
      else if (!autoNet(l.net)) done.push(await step("add_label", { pin, name: leaf(l.net), why }));
      else {
        const f = far.get(l.net);
        if (f) done.push(await step("connect", { from: pin, to: `${f.ref}.${f.pin}`, why }));
      }
    }
  }
  // Check: each carried net's other members are on the new pins' nets now.
  const after = computeNetlist((await ctx.project())!).nets;
  const problems = plan.links.flatMap((l) => {
    const others = (nets.find((n) => n.name === l.net)?.nodes ?? []).filter((x) => x.ref !== a.ref);
    return l.pins.filter((n) => {
      const net = after.find((x) => x.nodes.some((y) => y.ref === a.ref && y.pin === n));
      return !net || others.some((o) => !net.nodes.some((y) => y.ref === o.ref && y.pin === o.pin));
    }).map((n) => `${a.ref}.${n} isn't on ${l.net} with ${others.map((o) => `${o.ref}.${o.pin}`).join(", ")}`);
  });
  return [`Replaced ${a.ref} by ${a.library}:${a.cell} (its pins differ from the old part's):`, ...lines, problems.length ? `Check the nets: ${problems.join("; ")}.` : "Nets checked: every carried net has its other pins on the new part's pins.", `Steps: ${done.map((t) => t.split("\n")[0]).join(" | ")}`].join("\n");
}
