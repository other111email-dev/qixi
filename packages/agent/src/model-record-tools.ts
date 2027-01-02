/**
 * Agent tools for 3D model records (D0425–D0428, batch 22 H1): every model a footprint may use carries its
 * source, URL, fetch date, hash and licence; code checks it against the footprint's pads and the datasheet's
 * dimensions; the agent picks the model per footprint or part and says why, against the parts policy's
 * `model3d` order. Only people verify (D0016).
 */
import { LED_COLOURS, MODEL3D_SOURCE_KINDS, MODEL_GENERATORS } from "@zhinu/core";
import { z } from "zod";
import type { ToolContext, ToolDef } from "./tools.ts";

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string>): ToolDef => ({
  name,
  description,
  input: z.object(shape) as unknown as z.ZodObject<z.ZodRawShape>,
  run: run as ToolDef["run"],
});

const footprint = z.string().describe('Footprint as Library:Name, e.g. "Resistor_SMD:R_0603_1608Metric"');
const dimension = z.object({
  along: z.enum(["x", "y", "z"]).describe("x / y along the footprint (as its pads), z: height above the board"),
  what: z.string().describe('The datasheet\'s name, e.g. "L, body length" or "A, seated height"'),
  min: z.number(),
  max: z.number(),
  page: z.number().int().positive().optional(),
  figure: z.string().optional(),
});

export const MODEL_RECORD_TOOLS: ToolDef[] = [
  tool(
    "model_records",
    "3D model records (D0425): with a footprint, its models (source kind, URL, fetch date, sha256, licence, checks, rejected or not, verification) and which one is chosen and why; without, every footprint that has records. Also says the parts policy's 3D model order (default manufacturer → kicad → zhinu-generator → easyeda).",
    { footprint: footprint.optional() },
    async (a, ctx) => {
      if (a.footprint) return (await ctx.call("models3d.get", { footprint: a.footprint })).text;
      const { footprints } = await ctx.call("models3d.list", {});
      if (!footprints.length) return "No 3D model records in this knowledge base yet.";
      return footprints.map((f) => `${f.footprint}${f.chosen ? ` → ${f.chosen.model} (${f.chosen.reason})` : " (none chosen)"}\n${f.models.map((m) => `  ${m.id}  ${m.line}`).join("\n")}`).join("\n");
    },
  ),
  tool(
    "fetch_kicad_model",
    "Get KiCad's 3D model for a footprint and record it (D0426): from KiCad's installed models when they're on this computer (no network), else fetched from KiCad's library (kicad-packages3D, tag 9.0.8 by default; CC-BY-SA 4.0 with KiCad's design exception) into the knowledge base, so it works offline afterwards. Give the footprint (Library:Name, the model has the same name) or the model path the footprint names. Then check_model it.",
    { footprint: footprint.optional(), path: z.string().optional().describe("The footprint's model path, e.g. ${KICAD9_3DMODEL_DIR}/LED_SMD.3dshapes/LED_0603_1608Metric.wrl"), tag: z.string().optional().describe("KiCad library tag (default 9.0.8); setting it always fetches"), from: z.enum(["auto", "installed", "fetch"]).optional() },
    async (a, ctx) => (await ctx.call("models3d.fetchKicad", { ...(a.footprint ? { footprint: a.footprint } : {}), ...(a.path ? { path: a.path } : {}), ...(a.tag ? { tag: a.tag } : {}), ...(a.from ? { from: a.from } : {}) })).text,
  ),
  tool(
    "add_model_file",
    `Bring a STEP model in for a footprint, or as a library cell's 3D model, with its source (D0425): a manufacturer's download, EasyEDA's, or another file. kind: ${MODEL3D_SOURCE_KINDS.join(", ")}. Give the URL it came from and, for a model built from a datasheet, the pages, figures and dimensions it was built from. Placement: offset / rotate / scale as a KiCad (model …) line, when the footprint's own doesn't fit this file. A library cell's 3D model shows on every board its part is on, its placement worked out from its pads; to correct that, give cell and placement alone (no name, path or kind: nothing is brought in), or placement "fit" to have it worked out again; what comes back says how many pads it meets. Then check_model it (footprints). For a whole bought part (a solenoid, a solar panel, a fan: Niulang 0229) give cell (its library cell id) instead of footprint: the STEP becomes that cell's 3D model, what the Library view's 3D model shows; a model you built in Niulang (niulang_export) is kind niulang-from-datasheet and goes only on a cell. Better still, model it in the library cell itself (niulang_feature_add with the cell's id) and save it with niulang_library_add.`,
    {
      footprint: footprint.optional(),
      cell: z.string().optional().describe("A library cell's id (e.g. parts-zho-0420s-05a4-5) instead of a footprint: the model is the cell's whole 3D model"),
      name: z.string().optional().describe("File name, e.g. LTST-C191KGKT.step"),
      path: z.string().optional().describe("A STEP on this computer (absolute, or in the knowledge base)"),
      base64: z.string().optional(),
      kind: z.enum(MODEL3D_SOURCE_KINDS).optional(),
      url: z.string().optional(),
      revision: z.string().optional(),
      licence: z.string().optional(),
      note: z.string().optional(),
      datasheet: z.object({ mpn: z.string().optional(), url: z.string().optional(), pages: z.array(z.number().int().positive()).default([]), figures: z.array(z.string()).default([]), dimensions: z.array(dimension).default([]) }).optional(),
      placement: z.union([z.literal("fit"), z.object({ offset: z.object({ x: z.number(), y: z.number(), z: z.number() }), rotate: z.object({ x: z.number(), y: z.number(), z: z.number() }), scale: z.object({ x: z.number(), y: z.number(), z: z.number() }) })]).optional(),
    },
    async (a, ctx) => {
      if (!a.footprint === !a.cell) return "Give a footprint or a library cell (cell), one of them.";
      const fit = a.placement === "fit" ? undefined : a.placement;
      if (a.cell && a.placement && !a.path && !a.base64) {
        for (const l of (await ctx.call("libraries.list", {})).libraries) {
          const at = await ctx.call("models3d.cell", { library: l.name, cell: a.cell }).catch(() => undefined);
          if (at) return (await ctx.call("models3d.place", { library: l.name, cell: a.cell, placement: fit ?? null, ...(a.note ? { note: a.note } : {}) })).text;
        }
        return `No library cell ${a.cell} here.`;
      }
      if (!a.name || !a.kind) return "Give the file's name and its kind (where it comes from); only a cell's placement goes without them.";
      const r = await ctx.call("models3d.add", {
        ...(a.footprint ? { footprint: a.footprint } : {}),
        ...(a.cell ? { cell: a.cell } : {}),
        name: a.name,
        ...(a.path ? { path: a.path } : {}),
        ...(a.base64 ? { base64: a.base64 } : {}),
        source: { kind: a.kind, ...(a.url ? { url: a.url } : {}), ...(a.revision ? { ref: a.revision } : {}), ...(a.licence ? { licence: a.licence } : {}), ...(a.note ? { note: a.note } : {}) },
        ...(a.datasheet ? { datasheet: a.datasheet } : {}),
        ...(fit ? { placement: fit } : {}),
      });
      if (a.cell) return `${r.reused ? "Already" : "Now"} ${a.cell}'s 3D model: ${r.record.file} (${r.record.source.kind}, sha256 ${r.record.sha256.slice(0, 12)}…), unverified; its source is kept in the cell's views/3d/model3d-source.json.${r.trashed?.length ? ` The STEP Niulang had saved for the cell is in the trash (${r.trashed.join(", ")}), restorable: one STEP per cell.` : ""}`;
      return `${r.reused ? "Already recorded" : "Recorded"} ${r.record.id}: ${r.record.name} (${r.record.source.kind}, sha256 ${r.record.sha256.slice(0, 12)}…), unverified. Next: check_model.`;
    },
  ),
  tool(
    "generate_model",
    `Generate a footprint's 3D model with Zhinü's generators (D0430; plain code, no AI): ${MODEL_GENERATORS.map((g) => `${g.family} (${g.names})`).join("; ")}. Body and terminal materials, pin-1 dot, polarity mark (LED cathode, diode band, electrolytic minus) and the printed value (a resistor's code from its value, an IC's part number, a capacitor's µF and V). Dimensions from the footprint's name and pads and the JEDEC / typical tables (FITTED where marked); give height from the datasheet when you have it. Recorded as zhinu-generator with its inputs' hash, then checked; same footprint and options, same model. With reason it is chosen too: a marked model only for one part (mpn, e.g. the part's LCSC or maker number). Use it for a standard part with no maker's or KiCad model, or say why you differ from the parts policy (differsBecause).`,
    {
      footprint,
      value: z.string().optional().describe('What to print: a resistor\'s value ("1k" → 102), an IC\'s part number, "10µF 16V"; omit for unmarked'),
      colour: z.enum(Object.keys(LED_COLOURS) as [keyof typeof LED_COLOURS, ...(keyof typeof LED_COLOURS)[]]).optional().describe("LED lens colour"),
      height: z.number().positive().optional().describe("Seated height in mm, from the datasheet"),
      mpn: z.string().optional().describe("The part this model is for (needed to choose a marked model)"),
      reason: z.string().optional().describe("Choose it too, with this reason"),
      differsBecause: z.string().optional(),
    },
    async (a, ctx) =>
      (await ctx.call("models3d.generate", { footprint: a.footprint, ...(a.value !== undefined ? { value: a.value } : {}), ...(a.colour ? { colour: a.colour } : {}), ...(a.height !== undefined ? { height: a.height } : {}), ...(a.mpn ? { mpn: a.mpn } : {}), ...(a.reason ? { choose: { reason: a.reason, ...(a.differsBecause ? { differsBecause: a.differsBecause } : {}) } } : {}) })).text,
  ),
  tool(
    "check_model",
    "Check a recorded 3D model against its footprint (D0428), computed by code: the model's box against the courtyard, model geometry near the board over every copper pad (a model turned the wrong way or for another package fails), pin 1, and each datasheet dimension you give (or the record's). A model that fails is rejected with the reasons written as its note.",
    { footprint, model: z.string().describe("The model's record id (model_records)"), dimensions: z.array(dimension).optional() },
    async (a, ctx) => (await ctx.call("models3d.check", { footprint: a.footprint, model: a.model, ...(a.dimensions ? { dimensions: a.dimensions } : {}) })).text,
  ),
  tool(
    "choose_model",
    "Pick the 3D model a footprint (or one part on it, mpn) uses, with your reason (D0427). The parts policy's model3d order is the default; choosing a later source while an earlier one passes its checks needs differsBecause. The model must pass its checks. Recorded as AI, unverified.",
    { footprint, model: z.string(), reason: z.string(), differsBecause: z.string().optional(), mpn: z.string().optional() },
    async (a, ctx) => (await ctx.call("models3d.choose", { footprint: a.footprint, model: a.model, reason: a.reason, ...(a.differsBecause ? { differsBecause: a.differsBecause } : {}), ...(a.mpn ? { mpn: a.mpn } : {}) })).text,
  ),
  tool(
    "dispute_model",
    "Dispute a 3D model with a reason (wrong colour, wrong height, doesn't match the photo). Only a person verifies a model; you can dispute one.",
    { footprint, model: z.string(), note: z.string() },
    async (a, ctx) => {
      const r = await ctx.call("models3d.verify", { footprint: a.footprint, model: a.model, level: "disputed", note: a.note });
      return `${r.record.name} disputed: ${a.note}`;
    },
  ),
];
