/**
 * Agent tools for datasheets (D0135) and models fitted to them (D0136). The
 * reading itself is plain code (no model needed); an agent that can see the
 * page (a vision model) fills in what plain code couldn't read through
 * datasheet_edit, labelled as its own (origin ai), and a person checks it.
 * Proposed symbols are kept or dropped only by a person.
 */
import { datasheetViewSummary, type DatasheetDoc, type FootprintProposal, type LibGraphic, type LibSymbol, type SymbolProposal, CHAPTERS, TOPICS } from "@zhinu/core";
import { z } from "zod";
import type { ToolContext, ToolDef } from "./tools.ts";

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string>): ToolDef => ({
  name,
  description,
  input: z.object(shape) as unknown as z.ZodObject<z.ZodRawShape>,
  run: run as ToolDef["run"],
});

/** A reading as compact text: row ids (for datasheet_edit), page, values. */
export function readingText(d: DatasheetDoc, path?: string): string {
  const L = [`${d.part.mpn}${d.part.manufacturer ? ` (${d.part.manufacturer})` : ""}: class ${d.partClass}, packages ${d.packages.join(", ") || "none named"}; from ${d.source.name} (${d.source.pages} pages)${path ? `, kept at ${path}` : ""}.`];
  if (d.pins.length) {
    L.push(`Pins (id | name | ${d.packages.join(" | ") || "number"} | type | description | page):`);
    for (const p of d.pins) L.push(`  ${p.id} | ${p.name} | ${(d.packages.length ? d.packages : Object.keys(p.numbers)).map((k) => p.numbers[k] ?? "").join(" | ")} | ${p.type} | ${p.description.slice(0, 70)} | p${p.ref?.page ?? "?"}${p.by.kind !== "extracted" ? ` [${p.by.kind}: ${p.by.id}]` : ""}${p.checked ? " ✓" : ""}`);
  }
  if (d.characteristics.length) {
    L.push("Characteristics (id | parameter | symbol | conditions | min | typ | max | unit | page):");
    for (const c of d.characteristics) L.push(`  ${c.id} | ${c.parameter} | ${c.symbol} | ${c.conditions} | ${c.min} | ${c.typ} | ${c.max} | ${c.unit} | p${c.ref?.page ?? "?"}${c.by.kind !== "extracted" ? ` [${c.by.kind}: ${c.by.id}]` : ""}${c.checked ? " ✓" : ""}`);
  }
  for (const dr of d.drawings) {
    L.push(`Package drawing ${dr.id} ${dr.package}${dr.page ? ` (page ${dr.page})` : ""}${dr.layout ? ` layout ${JSON.stringify(dr.layout)}` : ""}: dimensions (symbol min/nom/max, ${dr.unit}) ${dr.dims.map((x) => `${x.symbol} ${x.min || "-"}/${x.nom || "-"}/${x.max || "-"}${x.by.kind !== "extracted" ? ` [${x.by.kind}]` : ""}${x.checked ? " ✓" : ""}`).join(", ") || "none"}${dr.land.length ? `; land pattern ${dr.land.map((x) => `${x.symbol} ${x.value}`).join(", ")}` : ""}`);
  }
  if (d.source.revision || d.revisions.length) L.push(`Revision ${d.source.revision ?? "?"}${d.source.date ? ` (${d.source.date})` : ""}${d.revisions.length ? `; older: ${d.revisions.map((r) => `${r.revision ?? r.name} (${r.changed.length} cells changed after it)`).join(", ")}` : ""}.`);
  for (const x of d.disputes) L.push(`Dispute ${x.id} on ${x.target} [${x.status}]: ${x.claim} (evidence: ${x.evidence.kind}: ${x.evidence.text})${x.correction !== undefined ? `; printed ${x.printed || "?"}, should be ${x.correction}` : ""}`);
  for (const f of d.figures) L.push(`Figure ${f.id} "${f.title}" (${f.quantity ?? "no quantity"}, page ${f.page}): ${f.points.length} points ${f.points.slice(0, 6).map((p) => `(${p.x} ${f.x.unit}, ${p.y} ${f.y.unit})`).join(" ")}`);
  if (d.extraction.notes.length) L.push(`Notes: ${d.extraction.notes.join(" ")}`);
  return L.join("\n");
}

export function footprintText(p: FootprintProposal): string {
  const f = p.footprint;
  const bad = p.checks.filter((c) => !c.ok);
  return [
    `Footprint ${p.libId} for ${p.mpn} ${p.package} (${f.ipcClass}, ${f.density}) proposed by ${p.proposedBy}: ${f.pads.length} pads${f.paste.length ? ` + ${f.paste.length} paste openings` : ""}, courtyard ${(f.courtyard.x1 - f.courtyard.x0).toFixed(2)} × ${(f.courtyard.y1 - f.courtyard.y0).toFixed(2)} mm. Status: ${p.status}, ${p.verification}.`,
    ...f.trace.map((t) => `  ${t.what}: ${t.value} mm (${t.how}) ← ${t.from.map((x) => `${x.symbol}${x.ref ? ` p${x.ref.page}` : ""}`).join(", ")}`),
    `Checks: ${p.checks.map((c) => `${c.ok ? "ok" : c.level.toUpperCase()}: ${c.message}`).join("; ")}.`,
    ...(p.crossCheck?.sides ?? []).map((s) => `Cross-check ${s.source} ${s.name}: ${s.available ? `${s.summary}${s.differences.length ? ` (${s.differences.slice(0, 4).map((d) => d.message).join("; ")})` : ""}` : `not available: ${s.why}`}`),
    bad.length ? "Fix the package drawing (datasheet_edit setDim / setLand / setDrawing) and propose again before it can be kept." : "The person keeps or drops it (only a person can; keeping writes it to the cell's Zhinu_Datasheet.pretty).",
  ].join("\n");
}

export function proposalText(p: SymbolProposal): string {
  const bad = p.checks.filter((c) => !c.ok);
  return [
    `Symbol ${p.libId} for ${p.mpn} (${p.package === "box" ? "a box from a pin list" : p.package === "drawn" ? "drawn freely" : p.package}) proposed by ${p.proposedBy}: ${p.units} unit(s)${p.units > 1 ? ` (${p.unitNames.join(", ")})` : ""}, ${p.pins.length} pins${p.footprint ? `, footprint ${p.footprint}` : ""}. Status: ${p.status}, ${p.verification}.`,
    ...p.pins.map((x) => `  ${x.number} ${x.name}: ${x.type}, ${x.side}${p.units > 1 ? `, unit ${p.unitNames[x.unit - 1]}` : ""}${x.hidden ? ", hidden (stacked)" : ""}${x.note ? ` (${x.note})` : ""} ← row ${x.row}${x.ref ? ` page ${x.ref.page}` : ""}`),
    `Checks: ${p.checks.map((c) => `${c.ok ? "ok" : c.level.toUpperCase()}: ${c.message}`).join("; ")}.`,
    bad.length ? "Fix the pin table (datasheet_edit) and propose again before it can be kept." : p.package === "box" || p.package === "drawn" ? "The person keeps or drops it (Add a part → Make symbol, or the chat; only a person can; keeping writes it to the cell's project library)." : "The person keeps or drops it in the PDF tab (only a person can; keeping writes it to the cell's project library).",
  ].join("\n");
}

const Op = z.record(z.string(), z.unknown()).describe('One edit, e.g. {"op":"setPin","id":"p3","set":{"type":"I"}}, {"op":"addPin","row":{"name":"EN","numbers":{"SOT-23-5":"3"},"type":"I"}}, {"op":"setChar","id":"c5","set":{"typ":"75","unit":"mV"}}, {"op":"addChar","row":{"parameter":"Dropout voltage","symbol":"VDO","conditions":"IOUT = 100 mA","typ":"75","max":"120","unit":"mV"}}, {"op":"setClass","partClass":"ldo"}, {"op":"figure","figure":{"title":"Dropout vs IOUT","quantity":"dropout-iout","page":3,"x":{"name":"IOUT","unit":"mA"},"y":{"name":"VDO","unit":"mV"},"points":[{"x":100,"y":75}]}}, {"op":"removePin","id":"p6"}, {"op":"addDrawing","package":"SOT-23-5","page":4}, {"op":"setDim","drawing":"d1","symbol":"E1","set":{"min":"1.50","nom":"1.60","max":"1.70"},"ref":{"page":4,"x":50,"y":200,"w":120,"h":10}}, {"op":"setLand","drawing":"d1","symbol":"C","value":"2.60"}, {"op":"setDrawing","drawing":"d1","set":{"layout":{"family":"gullwing","rows":3,"cols":0,"omit":[5]}}}, {"op":"dispute","target":"dims/d1.E1.max","claim":"E1 max is 1.70 per errata","evidence":{"kind":"errata","text":"errata sheet ER-12, item 3"},"correction":"1.70"}');

const AXIS = z.object({ quantity: z.string(), unit: z.string().optional(), log: z.boolean().optional(), printed: z.object({ symbol: z.string().optional(), name: z.string().optional(), unit: z.string().optional() }).optional().describe("The axis as it stands on the page") });
export const DATASHEET_TOOLS: ToolDef[] = [
  tool(
    "datasheet_read",
    "Read a datasheet PDF's pin table and electrical characteristics with plain code (pdf.js text positions; no model needed) and keep the reading per part number; the knowledge base keeps a copy of the PDF beside it. Give path (any PDF on this computer the person names, e.g. ~/Downloads/x.pdf), file (a path in the cell's folder), url, or base64. Returns every row with its id and page. Rows plain code couldn't read (passives' tables mostly): read the page text with datasheet_text (and the page as an image if you can), add rows with datasheet_edit (labelled as yours). For a family of parts (an ordering code), then datasheet_propose_family. Read again with replace to start over.",
    {
      path: z.string().optional().describe("Full path of a PDF anywhere on this computer, as the person named it (~/Downloads/x.pdf)"),
      maker_url: z.string().optional().describe("The maker's address for this PDF, if known: kept with the copy"),
      file: z.string().optional().describe("Path of the PDF in the open cell's folder"),
      url: z.string().optional().describe("http(s) address of the PDF (downloaded by the local server)"),
      base64: z.string().optional().describe("The PDF's bytes"),
      name: z.string().optional(),
      mpn: z.string().optional().describe("Part number (default: guessed from page 1)"),
      manufacturer: z.string().optional(),
      replace: z.boolean().optional(),
    },
    async (a, ctx) => {
      const r = await ctx.call("datasheet.read", { ...(a.path ? { path: a.path } : {}), ...(a.maker_url ? { makerUrl: a.maker_url } : {}), ...(a.file ? { fileId: `disk:design:${a.file.replace(/^\/+/, "")}` } : {}), ...(a.url ? { url: a.url } : {}), ...(a.base64 ? { base64: a.base64 } : {}), ...(a.name ? { name: a.name } : {}), ...(a.mpn ? { mpn: a.mpn } : {}), ...(a.manufacturer ? { manufacturer: a.manufacturer } : {}), ...(a.replace ? { replace: true } : {}) });
      return `${r.message}\n${readingText(r.datasheet, r.path)}`;
    },
  ),
  tool(
    "datasheet_text",
    "The text of a read datasheet's pages, line by line with its cells split by | (from the knowledge base's copy of the PDF): for reading what plain code didn't, e.g. a passive's ordering code, dimension and characteristics tables. Read the numbers yourself; say the page when you use them.",
    { mpn: z.string(), pages: z.array(z.number().int().min(1)).optional().describe("Pages to read (default all)") },
    async (a, ctx) => {
      const r = await ctx.call("datasheet.text", { mpn: a.mpn, ...(a.pages ? { pages: a.pages } : {}) });
      return [`${r.mpn}: ${r.total} pages (copy at ${r.kept}).`, ...r.pages.flatMap((p) => [`--- page ${p.page}`, ...p.lines])].join("\n");
    },
  ),
  tool(
    "datasheet_propose_family",
    "Propose a part family (a library cell over a domain) from a datasheet you read (datasheet_read, datasheet_text): it is checked and saved in a knowledge base library as a proposal the person keeps or drops in the library view (only a person can). Give `family` as a library cell (format v3): name, kind, implements [{library:\"generic\",cell:\"R\"}] (the symbol comes from it), description (ONE line), keywords, parameters (the ordering code's fields in its order: {type:\"choice\",choices:[…],labels:{value:label},unit,default} or {type:\"range\",min,max,unit,series:\"E96\",field:\"Value\"}; package picks the footprint), constraints [{expr, message (short: \"0402 at 1 %: 1 Ω – 10 MΩ\"), ref:{page}}] (expressions: numbers with prefixes, names, comparisons, and/or/not, text: tolerance == \"5\", package in (\"0402\", \"0603\"), series: value in E24), mpn {template:\"RC{package}{tol}{packing}-{reel}{value}L\", fields:{tol:{from:[\"tolerance\"],codes:{\"5\":\"J\",\"1\":\"F\"}}, packing:{from:[\"package\"],codes:{\"*\":\"R\"}}, reel:{from:[\"power\",\"reel\"],codes:{\"1,7\":\"07\"}}, value:{from:[\"value\"],format:\"rkm\"}}, examples:[{inputs:{…},mpn:\"…\"}] (the datasheet's own)}, data {columns:[{name,label,unit}], rows:[{when:{package:\"0402\"}, values:{power:\"1/16 W\"}, ref:{page}}]}, views.footprint {byPackage:{\"0402\":{footprint:\"Resistor_SMD:R_0402_1005Metric\"}} (KiCad's, the cross-check), generator:{id:\"zhinu.ipc7351b\",version:1,settings:{packages:{\"0402\":{dims:[{symbol:\"L\",min,nom,max},{symbol:\"W\",…},{symbol:\"T\",min,max}],layout:{family:\"chip\"}}}}}}, sourcing {manufacturer}. `points`: inputs you expect in or out (from the tables), checked before saving.",
    {
      mpn: z.string().describe("The reading's part number (the family's name as read)"),
      library: z.string().describe("A knowledge base library (create_library first if needed)"),
      family: z.record(z.string(), z.unknown()).describe("The family cell (see the description)"),
      points: z.array(z.object({ inputs: z.record(z.string(), z.string()), ok: z.boolean(), why: z.string().optional() })).optional().describe("Points the datasheet says are in (ok) or out, checked before saving"),
      why: z.string().optional(),
    },
    async (a, ctx) => {
      const r = await ctx.call("datasheet.family.propose", { mpn: a.mpn, library: a.library, cell: a.family, ...(a.points ? { points: a.points } : {}), ...(a.why ? { why: a.why } : {}) });
      const c = r.cell;
      return [
        `Proposed ${a.library} › ${c.name} (revision ${c.revision}, unverified): ${Object.keys(c.parameters).join(", ")}; ${c.constraints.length} constraints; ${c.data?.rows.length ?? 0} data rows${c.mpn ? `; MPN ${c.mpn.template}` : ""}. The person keeps or drops it in the library view (Library › ${a.library} › ${c.name}); until then it isn't offered or placed.`,
        ...r.checks.map((x) => `  ${x.ok ? "ok" : "CHECK"}: ${x.message}`),
      ].join("\n");
    },
  ),
  tool("datasheet_get", "A datasheet reading kept earlier, with row ids (for datasheet_edit) and pages; without mpn, the list of readings.", { mpn: z.string().optional() }, async (a, ctx) => {
    if (!a.mpn) {
      const l = (await ctx.call("datasheet.list", {})).datasheets;
      return l.length ? l.map((d) => `${d.mpn}: ${d.partClass}, ${d.pins} pins, ${d.characteristics} characteristics, ${d.figures} figures (${d.path})`).join("\n") : "No datasheets read yet.";
    }
    const r = await ctx.call("datasheet.get", { mpn: a.mpn });
    return r.datasheet ? readingText(r.datasheet, r.path) : `No reading of ${a.mpn}.`;
  }),
  tool(
    "datasheet_edit",
    "Fix or add rows of a datasheet reading: pins (setPin, addPin, removePin), characteristics (setChar, addChar, removeChar), the part's class (setClass: ldo, opamp, diode, other; decides the model template), a package (addPackage), the part number (setPart), and points read off a figure (figure: title, quantity, page, x/y axes with units, points with values; quantities: ldo dropout-iout, opamp gain-frequency, diode vf-if or if-vf). Every edit is logged as yours; only a person can mark rows checked.",
    { mpn: z.string(), ops: z.array(Op).min(1), why: z.string().optional() },
    async (a, ctx) => {
      const r = await ctx.call("datasheet.edit", { mpn: a.mpn, ops: a.ops as never, ...(a.why ? { why: a.why } : {}) });
      return `Edited (${a.ops.length} change${a.ops.length > 1 ? "s" : ""}, logged as yours).\n${readingText(r.datasheet)}`;
    },
  ),
  tool(
    "datasheet_propose_symbol",
    "Draw a KiCad symbol from a reading's pin table for one package (power top/bottom, inputs left, outputs right, multi-unit for identical channels) with checks (pin count of the package, duplicate numbers, power pins typed, unused pins marked, KiCad's own reader). It is a proposal in the cell's folder that the person keeps (into the cell's project library) or drops.",
    { mpn: z.string(), package: z.string().optional(), name: z.string().optional(), units: z.enum(["auto", "single"]).optional() },
    async (a, ctx) => {
      const r = await ctx.call("datasheet.symbol.propose", { mpn: a.mpn, ...(a.package ? { package: a.package } : {}), ...(a.name ? { name: a.name } : {}), ...(a.units ? { units: a.units } : {}) });
      return proposalText(r.proposal);
    },
  ),
  tool(
    "make_symbol",
    "Make a symbol from a list of pins (item 23), when no library symbol fits: a plain box, or drawn freely (D0166: `shapes` for the body and `at` for each pin, anywhere, even inside the body or away from it). For example e.g. a key switch with terminals B, BR, C, R1, or a module from an old drawing. Pin numbers are any text as printed (\"1\", \"BR\", \"R1\"); give names, types (input, output, passive, power_in…) and sides (left, right, top, bottom) when you know them, else inputs and passives go left and right, power top, ground bottom. Checked like a datasheet symbol (duplicates, names, KiCad's own reader) and kept as a proposal in the cell's folder: the person keeps it (into the cell's project library, then place_part with its libId) or drops it.",
    {
      name: z.string().describe("Symbol name, e.g. Main_Switch"),
      pins: z.array(z.object({
        number: z.string(), name: z.string().optional(), type: z.enum(["input", "output", "bidirectional", "tri_state", "passive", "free", "unspecified", "power_in", "power_out", "open_collector", "open_emitter", "no_connect"]).optional(), side: z.enum(["left", "right", "top", "bottom"]).optional(),
        at: z.object({ x: z.number(), y: z.number() }).optional().describe("Drawn symbol: the pin's connection point in library mm (y up), anywhere: on the body's edge, inside it, outside it"),
        angle: z.number().optional().describe("Drawn symbol: direction the pin points from `at` (0 right, 90 up, 180 left, 270 down)"),
        length: z.number().optional().describe("Drawn symbol: pin line length in mm (0 = a dot; default 2.54)"),
      })).min(1).max(400),
      shapes: z.array(z.union([
        z.object({ kind: z.literal("rect"), a: z.object({ x: z.number(), y: z.number() }), b: z.object({ x: z.number(), y: z.number() }), fill: z.boolean().optional() }),
        z.object({ kind: z.literal("line"), pts: z.array(z.object({ x: z.number(), y: z.number() })).min(2) }),
        z.object({ kind: z.literal("circle"), center: z.object({ x: z.number(), y: z.number() }), radius: z.number().positive(), fill: z.boolean().optional() }),
        z.object({ kind: z.literal("text"), at: z.object({ x: z.number(), y: z.number() }), text: z.string(), size: z.number().optional() }),
        z.object({ kind: z.literal("arc"), start: z.object({ x: z.number(), y: z.number() }), mid: z.object({ x: z.number(), y: z.number() }), end: z.object({ x: z.number(), y: z.number() }) }),
      ])).max(200).optional().describe("Drawn symbol (D0166): the body's drawing in library mm, y up; then give each pin `at`. Without it, a plain box."),
      reference: z.string().optional().describe('Designator prefix, e.g. "S" (default "U")'),
      value: z.string().optional(),
      description: z.string().optional(),
      library: z.string().optional().describe("Porting (D0509): save the drawn symbol straight into this knowledge base library (create_library makes one, e.g. the project's \"ported\"), unverified, so place_library_part can place it now; every pin needs `at` and `angle`, `length` 0 for a square (no stick drawn)"),
    },
    async (a, ctx) => {
      if (a.library) {
        // Porting (D0509): a drawn symbol into a library at once (unverified, like edit_library_symbol), not a proposal.
        const missing = a.pins.filter((p) => !p.at || p.angle === undefined).map((p) => p.number);
        if (missing.length) throw new Error(`Give every pin \`at\` and \`angle\` for a drawn symbol (missing: ${missing.join(", ")})`);
        const base = { unit: 0, bodyStyle: 0, width: 0.254 };
        const graphics: LibGraphic[] = (a.shapes ?? []).map((g): LibGraphic => {
          switch (g.kind) {
            case "rect": return { kind: "rect", a: g.a, b: g.b, ...base, fill: g.fill ? "background" : "none" };
            case "line": return { kind: "polyline", pts: g.pts, ...base, fill: "none" };
            case "circle": return { kind: "circle", center: g.center, radius: g.radius, ...base, fill: g.fill ? "outline" : "none" };
            case "arc": return { kind: "arc", start: g.start, mid: g.mid, end: g.end, ...base, fill: "none" };
            case "text": return { kind: "text", at: g.at, text: g.text, style: { size: g.size ?? 1.27, angle: 0, h: "center", v: "center", hidden: false, bold: false, italic: false }, ...base, fill: "none" };
          }
        });
        const symbol: LibSymbol = {
          libId: `${a.library}:${a.name}`, fields: { Reference: a.reference ?? "U", Value: a.value ?? a.name, ...(a.description ? { Description: a.description } : {}) }, power: "none", unitCount: 1,
          pins: a.pins.map((p) => ({ number: p.number, name: p.name ?? "~", type: p.type ?? "passive", at: p.at!, angle: p.angle!, length: p.length ?? 0, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 })),
          graphics, pinNames: { offset: 0.508, hidden: a.pins.every((p) => !p.name || p.name === p.number) }, pinNumbersHidden: false,
        };
        const r = await ctx.call("libraries.saveSymbol", { library: a.library, cell: a.name, symbol, ...(a.description ? { description: a.description } : {}), why: "a symbol traced from the original for a port (D0509)" });
        const bad = r.checks.filter((c) => !c.ok);
        if (!r.saved) return `Not saved: ${bad.map((c) => c.message).join("; ") || "the checks failed"}.`;
        return [`${r.isNew ? "Made" : "Changed"} ${a.library}:${a.name} (${symbol.pins.length} pins, drawn); unverified. Place it with place_library_part (library "${a.library}", cell "${a.name}").`, ...bad.map((c) => `Check: ${c.message}`)].join("\n");
      }
      const r = await ctx.call("datasheet.symbol.make", { name: a.name, pins: a.pins as never, ...(a.shapes ? { shapes: a.shapes.filter((g) => g.kind !== "arc") as never } : {}), ...(a.reference ? { reference: a.reference } : {}), ...(a.value ? { value: a.value } : {}), ...(a.description ? { description: a.description } : {}) });
      return proposalText(r.proposal).replace(/ ← row pin \d+/g, "").replace("Fix the pin table (datasheet_edit) and propose again", "Fix the pin list and call make_symbol again");
    },
  ),
  tool(
    "sim_model_fit",
    "Fit a simulation model to a datasheet reading: the class's template (LDO: behavioural or verilog-a; op-amp: behavioural; diode: subckt) with its parameters fitted by Levenberg–Marquardt in ngspice to checks made from the characteristics rows and figure points, then written as the `fitted` model entry of the part's cell (Qixi Q0020; `cell` / `entry` to choose) and validated (the cell's default only when every check passes and no other entry is; unverified until a person verifies it). Use datasheet_get first to see which rows become checks.",
    { mpn: z.string(), form: z.enum(["subckt", "behavioural", "verilog-a"]).optional(), write: z.boolean().optional(), cell: z.string().optional().describe("The cell it goes into (id or folder); default: the cell of its part number"), entry: z.string().optional().describe('Entry id (default "fitted")') },
    async (a, ctx) => {
      const r = await ctx.call("sim.model.fit", { mpn: a.mpn, ...(a.form ? { form: a.form } : {}), ...(a.write === false ? { write: false } : {}), ...(a.cell ? { cell: a.cell } : {}), ...(a.entry ? { entry: a.entry } : {}) });
      const L = [r.message, `Parameters: ${Object.entries(r.fit.values).map(([k, v]) => `${k}=${v}${r.fit.start[k] !== v ? ` (from ${r.fit.start[k]})` : ""}`).join(", ")}.`];
      for (const c of r.fit.results) L.push(`  ${c.pass ? "PASS" : "FAIL"} ${c.id} (${c.quantity}): ${c.points.map((p) => `${p.bound ?? "typ"} ${p.expect} → ${p.got === null ? "—" : Number(p.got.toPrecision(5))}`).join(", ")}${c.error ? ` [${c.error}]` : ""}`);
      if (r.fit.skipped.length) L.push(`Rows with no check: ${r.fit.skipped.map((s) => s.why).join("; ")}.`);
      return L.join("\n");
    },
  ),
  tool(
    "datasheet_propose_footprint",
    "Generate a footprint from a reading's package drawing (D0242): IPC-7351B pads (or the datasheet's own recommended land pattern where it has one), courtyard, silkscreen and fab outline, every number traced to the dimension and page it came from; checked by KiCad's own reader and cross-checked against KiCad's library footprint of the package (pads, pitch, pin 1, origin, rotation). A proposal the person keeps or drops. The density comes from the parts policy unless given.",
    { mpn: z.string(), drawing: z.string().optional().describe("Drawing id (d1) or package name; default the first"), density: z.enum(["least", "nominal", "most"]).optional(), name: z.string().optional() },
    async (a, ctx) => footprintText((await ctx.call("datasheet.footprint.propose", { mpn: a.mpn, ...(a.drawing ? { drawing: a.drawing } : {}), ...(a.density ? { density: a.density } : {}), ...(a.name ? { name: a.name } : {}) })).proposal),
  ),
  tool(
    "datasheet_cross_check",
    "Compare a proposed footprint with others of the package (D0244): KiCad's library, plus footprints the person exported and gave you (JLC's or EasyEDA's .kicad_mod, a distributor's): pass their text. Never fetch them from those sites yourself (their terms don't clearly allow it, D0246). Differences are listed for the person to decide.",
    { name: z.string().describe("Footprint proposal name"), others: z.array(z.object({ source: z.string().describe("jlc, easyeda, digikey, file…"), name: z.string(), text: z.string().describe(".kicad_mod text") })).optional(), tolerance: z.number().positive().optional() },
    async (a, ctx) => footprintText((await ctx.call("datasheet.footprint.crossCheck", { name: a.name, ...(a.others ? { others: a.others } : {}), ...(a.tolerance ? { tolerance: a.tolerance } : {}) })).proposal),
  ),
  tool(
    "datasheet_out_of_date",
    "Symbols and footprints made from datasheet readings, and which are out of date: a newer revision of the datasheet was read since (with the cells that changed), or a dispute on a row they used was accepted, or is open (D0245).",
    { mpn: z.string().optional() },
    async (a, ctx) => {
      const { items } = await ctx.call("datasheet.derived", { ...(a.mpn ? { mpn: a.mpn } : {}) });
      if (!items.length) return "Nothing in this cell was made from a datasheet reading.";
      return items.map((i) => `${i.kind} ${i.name} (${i.mpn}, ${i.status}): ${i.state.state}${i.state.why.length ? `: ${i.state.why.join("; ")}` : ""}`).join("\n");
    },
  ),
  tool(
    "get_parts_policy",
    "The knowledge base's parts policy (D0238, D0243): in which order a new part's symbol, footprint, model and 3D model are made (default: datasheet → generated footprint → fitted model; 3D: manufacturer → kicad → zhinu-generator → easyeda) and which sources are cross-checks only. place_library_part and add_library_cell follow it when given an mpn. Only the person changes it.",
    {},
    async (_a, ctx) => {
      const r = await ctx.call("partsPolicy.get", {});
      return `${r.source === "default" ? "Default (D0238; no _kb/parts-policy.json yet)" : `From ${r.file}`}${r.problem ? ` (${r.problem})` : ""}:\n${r.agentsNote}`;
    },
  ),
  // The datasheet as records (Qixi Q0036, batch 37 X1): what you read goes into the reading, with page (and box), never
  // only into knowledge or a check's text. No invented numbers (Ben, 2026-12-14): a value, range or uncertainty only from
  // the page or from a computation; where nothing firm exists leave it blank and raise a `missing` issue.
  tool(
    "datasheet_records",
    "The datasheet view as records (Q0036): sources, claims (pins too), variants (a family's rows and groups), the ordering record, figures (points in data/*.csv), issues, and findings (unknown words, the symbol against the pin claims). By part number (mpn) or the view's path. Use it before adding claims (their ids).",
    { mpn: z.string().optional(), path: z.string().optional(), quantity: z.string().optional().describe("Only claims of this quantity"), variant: z.string().optional(), condition: z.string().optional() },
    async (a, ctx) => {
      const v = await ctx.call("datasheet.view", { ...(a.mpn ? { mpn: a.mpn } : {}), ...(a.path ? { path: a.path } : {}) });
      const claims = a.quantity || a.variant || a.condition ? (await ctx.call("datasheet.claims", { ...(a.mpn ? { mpn: a.mpn } : {}), ...(a.path ? { path: a.path } : {}), ...(a.quantity ? { quantity: a.quantity } : {}), ...(a.variant ? { variant: a.variant } : {}), ...(a.condition ? { condition: a.condition } : {}) })).claims : undefined;
      return datasheetViewSummary(v, claims);
    },
  ),
  tool(
    "datasheet_claim",
    "Add a claim to a datasheet view, or edit one (give id and set). A claim: printed {symbol, name, unit} letter for letter as the page has them (\"RθJA\", \"Junction-to-ambient thermal resistance\", \"°C/W\"; leave out what you can't see there, never write our word as if it were printed); quantity, Qixi's shared word for it (thermal_resistance_junction_ambient, forward_voltage, pin, …; when the list has none, leave it out, give a label, and add datasheet_doesnt_fit about it: never make up a name); value or min/typ/max as printed (or column \"data/family.csv#r10\" for a family table's column); unit in Qixi's spelling with the printed prefix (uA, Ohm, Cel, K/W; left out, it is taken from printed.unit); conditions, the page's own sentence; at, the same in shared words as far as it says them plainly ({\"ambient_temperature\":\"25 Cel\",\"rating\":\"absolute maximum\"}; TA, TJ and TC are ambient_, junction_ and case_temperature); label, a short name in your words where it helps. You are recorded as who matched the printed words with the quantity. A limit that depends on another value is a formula, one way: 0.7*VCC, VCC - 0.2, (VCC-) + 1.5, with its unit; only a typ may be a range. about: the ids of the rows a footnote qualifies. of: what it belongs to in the cell's registers.jsonl, when there is one ([\"cmd:sector-erase\"] for an erase time, [\"reg:RCC.CFGR.HPRE\"]). Also variants (names or a group id), from {source, page, box?, table?, figure?}. A pin is a claim with quantity \"pin\" and pin {name, numbers {package: number}, type, description}. Only a person may mark a value estimated; you never estimate: leave it blank and raise a missing issue.",
    {
      mpn: z.string().optional(), path: z.string().optional(), id: z.string().optional().describe("To edit: the claim's id"),
      claim: z.record(z.string(), z.unknown()).describe("The claim (to add) or the fields to change (to edit; \"\" clears one)"),
      how: z.string().optional().describe('How you read it: "read off page 3, table 1" (recorded with your model id)'),
    },
    async (a, ctx) => {
      const where = { ...(a.mpn ? { mpn: a.mpn } : {}), ...(a.path ? { path: a.path } : {}) };
      const r = a.id ? await ctx.call("datasheet.claim.edit", { ...where, id: a.id, set: a.claim as never }) : await ctx.call("datasheet.claim.add", { ...where, claim: a.claim as never, ...(a.how ? { how: a.how } : {}) });
      return `${a.id ? "Changed" : "Added"} claim ${r.claim.id} in ${r.path}: ${JSON.stringify(r.claim)}`;
    },
  ),
  tool(
    "datasheet_figure",
    "Add a figure (a curve) to a datasheet view from traced points: x and y {quantity, unit, log}, the points as CSV text (x, y) or pairs, at (conditions), variants, from {page}. One record per curve; every curve of a figure is worth having, with the conditions printed in it. Kept as data/<id>.csv (traced points are sources). A reading error per axis only when code computed it (error {x?, y?, method}); reading by eye, give none.",
    {
      mpn: z.string().optional(), path: z.string().optional(), id: z.string().optional(), title: z.string(),
      x: AXIS, y: AXIS,
      csv: z.string().optional(), points: z.array(z.tuple([z.number(), z.number()])).optional(),
      at: z.record(z.string(), z.string()).optional(), variants: z.array(z.string()).optional(), page: z.number().int().min(1).optional(),
      read: z.enum(["vectors", "pixels", "eye"]).optional().describe("How the points were read: by code from the PDF's drawn lines, by code from pixels, or by eye"),
      error: z.object({ x: z.number().optional(), y: z.number().optional(), method: z.string() }).optional(), note: z.string().optional().describe("What a reader has to know: how rough it is when read by eye, what the page leaves unsaid"), bound: z.enum(["max", "min"]).optional().describe("The curve is a limit: nothing may be above it (derating, safe operating area), or below it"), how: z.string().optional(),
    },
    async (a, ctx) => {
      const r = await ctx.call("datasheet.figure.add", { ...(a.mpn ? { mpn: a.mpn } : {}), ...(a.path ? { path: a.path } : {}), figure: { ...(a.id ? { id: a.id } : {}), title: a.title, x: a.x, y: a.y, ...(a.csv ? { csv: a.csv } : {}), ...(a.points ? { points: a.points } : {}), ...(a.at ? { at: a.at } : {}), ...(a.variants ? { variants: a.variants } : {}), ...(a.page ? { from: { page: a.page } } : {}), ...(a.read ? { read: a.read } : {}), ...(a.bound ? { bound: a.bound } : {}), ...(a.error ? { error: a.error } : {}), ...(a.note ? { note: a.note } : {}), ...(a.how ? { how: a.how } : {}) } });
      return `Added figure ${r.figure.id} (${r.file}) in ${r.path}.`;
    },
  ),
  tool(
    "datasheet_table",
    "Add a table of a datasheet page that isn't rows of one quantity (a function table, a command list, a register's bits, tape sizes): title in your words, the cells as CSV with a header line (codes and names as the page has them, explanations short and in your own words, never copied prose), columns {column: what it is} where the header doesn't say, from {page, table}. Numbers with min, typ and max go in claims (datasheet_claim), one table of a family's variants in the family.",
    {
      mpn: z.string().optional(), path: z.string().optional(), id: z.string().optional(), title: z.string(), csv: z.string(), topic: z.enum(Object.keys(TOPICS) as [string, ...string[]]).optional().describe(`What it is about, when it has no layout: ${Object.entries(TOPICS).map(([k, [, says]]) => `${k}: ${says}`).join("; ")}`), layout: z.enum(["timing", "dimensions"]).optional().describe("dimensions: an outline, a tape, a reel or pads, one dimension a row: columns for,letter,what,min,nominal,max,tolerance,unit,note (numbers as printed; for: the size or package when there are several; tolerance ±0.1 or +0.1/-0). timing: a timing diagram, one time a row: columns time,from,from edge,from level,to,to edge,to level,records (edge: rise, fall or change; level as printed; records: claim ids, separated by ;)"), columns: z.record(z.string(), z.string()).optional(), at: z.record(z.string(), z.string()).optional(),
      page: z.number().int().min(1).optional(), table: z.string().optional().describe('Its name on the page ("Table 3")'), note: z.string().optional(), how: z.string().optional(),
    },
    async (a, ctx) => {
      const from = { ...(a.page ? { page: a.page } : {}), ...(a.table ? { table: a.table } : {}) };
      const r = await ctx.call("datasheet.table.add", { ...(a.mpn ? { mpn: a.mpn } : {}), ...(a.path ? { path: a.path } : {}), table: { ...(a.id ? { id: a.id } : {}), title: a.title, csv: a.csv, ...(a.layout ? { layout: a.layout } : {}), ...(a.topic ? { topic: a.topic } : {}), ...(a.columns ? { columns: a.columns } : {}), ...(a.at ? { at: a.at } : {}), ...(Object.keys(from).length ? { from } : {}), ...(a.note ? { note: a.note } : {}), ...(a.how ? { how: a.how } : {}) } });
      return `Added table ${r.table.id} (${r.file}) in ${r.path}.`;
    },
  ),
  tool(
    "datasheet_doesnt_fit",
    "Keep a fact of a datasheet that the format has no place for yet (Qixi Q0583): whole, in your own plain words, with its page. Never leave it out, never bend another field to hold it, and never make up a name, unit or field. What fits in part is a record as far as it fits, and about names that record. lacks: what is missing (name: no quantity or condition for it; unit; category; value: a number written in a way the format can't hold; layout: rows that no table holds; drawing; relation: how facts belong together; other). proposal: what would hold it, if you have an idea.",
    { mpn: z.string().optional(), path: z.string().optional(), id: z.string().optional(), title: z.string(), text: z.string(), lacks: z.enum(["name", "unit", "category", "class", "topic", "value", "layout", "drawing", "relation", "other"]), page: z.number().int().min(1), place: z.string().optional().describe('Its name on the page ("Fig. 5")'), about: z.array(z.string()).optional(), proposal: z.string().optional().describe("What would hold it"),
      proposed: z.string().optional().describe("The new name, for a missing name, unit, category, class or topic, written like the existing ones"), isnt: z.record(z.string(), z.string()).optional().describe('For each of the nearest existing ones, why it isn\'t that: {"input_offset_voltage": "..."}. Use the existing one if it is') },
    async ({ mpn, path, ...misfit }, ctx) => {
      const r = await ctx.call("datasheet.misfit.add", { ...(mpn ? { mpn } : {}), ...(path ? { path } : {}), misfit: Object.fromEntries(Object.entries(misfit).filter(([, x]) => x !== undefined)) as never });
      return `Kept ${r.misfit.id} in ${r.path}: it doesn't fit yet.`;
    },
  ),
  tool(
    "datasheet_second_reading",
    "Say that you have read a whole datasheet view against its pages, after someone else took it (Qixi Q0583). Only when you didn't take it yourself and looked at every page; not_read: what you didn't look at. What you find wrong is corrected or raised first (datasheet_issue). It isn't a person's check.",
    { mpn: z.string().optional(), path: z.string().optional(), not_read: z.string().optional() },
    async (a, ctx) => {
      const r = await ctx.call("datasheet.reading.second", { ...(a.mpn ? { mpn: a.mpn } : {}), ...(a.path ? { path: a.path } : {}), ...(a.not_read ? { notRead: a.not_read } : {}) });
      return `Recorded in ${r.path} (${r.readings} second reading${r.readings === 1 ? "" : "s"}).`;
    },
  ),
  tool(
    "datasheet_inventory",
    "The inventory of a datasheet (Qixi Q0583): one line for each table, figure, drawing, note and section of every page, saying whether it was read (yes, part, facts, no, later, skipped), by which records, and if not all, why. An example circuit or block diagram is a cell of its own: its line links it (kept: cell:<id>). So a gap is seen and never silent: a figure you can't read is a line with why, and a page with nothing to take has a line too. Answers with what is still open: pages without a line, records no line names. With no lines it only says what is open.",
    {
      mpn: z.string().optional(), path: z.string().optional(),
      lines: z.array(z.object({
        id: z.string().optional(), what: z.enum(["table", "figure", "drawing", "circuit", "block diagram", "note", "section", "page"]), name: z.string().describe('Its name on the page ("Fig. 3", "Table 7", "Features")'), page: z.number().int().min(1),
        pages: z.array(z.number().int().min(1)).optional().describe("The other pages it is on"), source: z.string().optional(), taken: z.enum(["yes", "part", "facts", "no", "later", "skipped"]).describe("facts: advice or text, its facts taken in our words; no: nothing in it for this part; later: for this part and not read yet; skipped: not read on purpose (other packages, reels, the maker's list of changes, a circuit without a cell yet)"), chapter: z.enum(CHAPTERS.map(([id]) => id) as [string, ...string[]]).optional().describe("For skipped (and later): the chapter it would be in"), records: z.array(z.string()).optional(), kept: z.array(z.string()).optional().describe('Where it is kept when not in this datasheet\'s records: "registers.jsonl", "errata.jsonl", "cell:<id>" (a linked circuit). One home: don\'t copy it here too'), why: z.string().optional(),
        heads: z.array(z.object({ says: z.string().describe("As printed, short"), at: z.record(z.string(), z.string()).optional(), unless: z.boolean().optional().describe('"unless otherwise noted": a row may have its own'), records: z.array(z.string()).optional().describe("Left out: every row") })).optional().describe("A table's: each condition that stands over rows (under the title, a column's head, a line above a group). Each of those rows then has it in at, or in conditions. [] when nothing does"),
        count: z.object({ numbers: z.number().int().min(0).optional(), rows: z.number().int().min(0).optional(), why: z.string().optional() }).optional().describe("A table's or drawing's: how many filled number cells and pins (numbers) and rows of a datasheet_table (rows) the page has for this part, counted on the page before looking at the records; why, if not as many are recorded"),
      })).optional(),
    },
    async (a, ctx) => {
      const r = await ctx.call("datasheet.inventory.set", { ...(a.mpn ? { mpn: a.mpn } : {}), ...(a.path ? { path: a.path } : {}), lines: (a.lines ?? []) as never });
      return `${r.lines.length ? `Wrote ${r.lines.length} line${r.lines.length === 1 ? "" : "s"} in ${r.path}. ` : ""}${r.open.length ? `Still open: ${r.open.join("; ")}.` : "Every page and record is accounted for."}`;
    },
  ),
  tool(
    "datasheet_issue",
    "Raise an issue on a datasheet view: contradicts (two claims or a claim and a figure disagree: which variants, which side a model follows, by how much only when you computed it), unreadable, missing (e.g. one spectral curve for two groups), conflicting-sources. `about`: the record ids.",
    { mpn: z.string().optional(), path: z.string().optional(), type: z.enum(["contradicts", "unreadable", "missing", "conflicting-sources"]), about: z.array(z.string()).min(1), text: z.string(), variants: z.array(z.string()).optional(), follows: z.string().optional(), by_how_much: z.string().optional() },
    async (a, ctx) => {
      const r = await ctx.call("datasheet.issue.raise", { ...(a.mpn ? { mpn: a.mpn } : {}), ...(a.path ? { path: a.path } : {}), issue: { type: a.type, about: a.about, text: a.text, ...(a.variants ? { variants: a.variants } : {}), ...(a.follows ? { follows: a.follows } : {}), ...(a.by_how_much ? { by_how_much: a.by_how_much } : {}) } });
      return `Raised issue ${r.issue.id} (${a.type}) in ${r.path}.`;
    },
  ),
  tool(
    "datasheet_groups",
    "Group a family's variants (a variants record, e.g. \"family\"): give the groups, or byColumn (one group per distinct value of a table column, e.g. \"peak\" for spectral peak; computed by plain code).",
    { mpn: z.string().optional(), path: z.string().optional(), variants: z.string(), groups: z.array(z.object({ id: z.string(), name: z.string().optional(), variants: z.array(z.string()) })).optional(), byColumn: z.string().optional() },
    async (a, ctx) => {
      const r = await ctx.call("datasheet.groups.set", { ...(a.mpn ? { mpn: a.mpn } : {}), ...(a.path ? { path: a.path } : {}), variants: a.variants, ...(a.groups ? { groups: a.groups } : {}), ...(a.byColumn ? { byColumn: a.byColumn } : {}) });
      return `Groups of ${a.variants}: ${r.groups.map((g) => `${g.id} (${g.variants.join(", ")})`).join("; ")}.`;
    },
  ),
];

