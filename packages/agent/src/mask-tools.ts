/**
 * Agents and masks (Zhinü D0389, D0347 point 13): list the masks and which are on, turn one on or off for the
 * project (the open cell; the workspace with `workspace`), edit the drawer's counts, ask which points of a
 * family no mask that is on masks, and bind a generic part to the best unmasked point. Policy masks themselves
 * are the person's (D0243): agents read them and turn them on or off, never rewrite them. Masks are core (part
 * of "BOM and parts", D0127), so these tools need no add-on. All through the session (D0004).
 */
import { z } from "zod";
import type { ToolContext, ToolDef } from "./tools.ts";

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string>): ToolDef => ({
  name,
  description,
  input: z.object(shape) as unknown as z.ZodObject<z.ZodRawShape>,
  run: run as ToolDef["run"],
});

const inputsText = (x: Record<string, string>) => Object.entries(x).map(([k, v]) => `${k} ${v}`).join(", ");

export const MASK_TOOLS: ToolDef[] = [
  tool(
    "masks_list",
    "The masks (layers over the libraries saying what can be used now, D0389): policy (\"JLC assembly · basic only\": extended parts masked with \"extended: setup fee\"; approved makers), inventory (\"In my drawer\", with counts) and availability (stock from the person's JLC parts list and the distributor cache on this computer, with their dates). Says which are on for the open cell and what data they read. Masked points can still be placed; the release check warns about them.",
    {},
    async (_a, ctx) => {
      const r = await ctx.call("masks.list", {});
      const L = r.masks.map((m) => `- ${m.on ? "ON " : "off"} ${m.id}: ${m.name} (${m.kind}${m.choice !== "default" ? `, set by the ${m.choice}` : ""})${m.kind === "inventory" ? ` · ${m.items.length} line${m.items.length === 1 ? "" : "s"}` : ""}${m.description ? ` · ${m.description}` : ""}`);
      return [`Masks${r.design ? ` for ${r.design}` : ""}:`, ...L, "Data on this computer:", ...r.data.map((d) => `- ${d}`)].join("\n");
    },
  ),
  tool(
    "masks_set",
    "Turn a mask on or off for the open cell (the project's choice wins over the knowledge base's), or for the whole knowledge base (`workspace: true`). `id` \"none\" with on=false turns every mask off. Say to the person what you turned on or off: it changes what the library view greys and what the release check warns about.",
    { id: z.string().describe('Mask id from masks_list, e.g. "jlc-basic", "drawer", "lcsc-stock"; "none" for all'), on: z.boolean(), workspace: z.boolean().optional().describe("For the whole knowledge base instead of the open cell") },
    async ({ id, on, workspace }, ctx) => {
      const scope = workspace ? "kb" : "design";
      const r = id === "none" ? await ctx.call("masks.none", { scope }) : await ctx.call("masks.set", { id, on, scope });
      const now = r.masks.filter((m) => m.on).map((m) => m.name);
      return `${id === "none" ? "Every mask is off" : `${id} is ${on ? "on" : "off"}`} for the ${scope}. On now: ${now.length ? now.join(", ") : "none"}.`;
    },
  ),
  tool(
    "masks_drawer",
    "Edit an inventory mask's list (the drawer by default): set how many of a part are on hand (0 = used up; remove = forget it). Name the part by its library cell and inputs (standard hardware: cell \"ISO4762\", inputs {size: \"M3\", length: \"10\"}), or by MPN / LCSC number. Only what the person told you they have.",
    {
      count: z.number().int().min(0).optional().describe("How many are on hand"),
      remove: z.boolean().optional().describe("Forget this line"),
      cell: z.string().optional(), library: z.string().optional(),
      inputs: z.record(z.string(), z.string()).optional().describe('Input values, e.g. {"size": "M3", "length": "10"}'),
      mpn: z.string().optional(), lcsc: z.string().optional(), maker: z.string().optional(),
      mask: z.string().optional().describe('Inventory mask id (default "drawer")'),
      note: z.string().optional(),
    },
    async ({ count, remove, cell, library, inputs, mpn, lcsc, maker, mask, note }, ctx) => {
      if (count === undefined && !remove) throw new Error("Give a count (or remove: true)");
      const match = { ...(cell ? { cell } : {}), ...(library ? { library } : {}), ...(inputs ? { inputs } : {}), ...(mpn ? { mpn } : {}), ...(lcsc ? { lcsc } : {}), ...(maker ? { maker } : {}) };
      if (!Object.keys(match).length) throw new Error("Name the part: cell and inputs, an MPN or an LCSC number");
      const r = await ctx.call("masks.inventory.set", { ...(mask ? { mask } : {}), match, count: remove ? null : count!, ...(note ? { note } : {}) });
      const what = [cell, inputs ? inputsText(inputs) : "", mpn, lcsc].filter(Boolean).join(" ");
      return remove ? `${what} removed from ${r.mask.name}.` : `${r.mask.name}: ${what} = ${count}${count === 0 ? " (used up)" : ""}. ${r.mask.items.length} line${r.mask.items.length === 1 ? "" : "s"} in it now.`;
    },
  ),
  tool(
    "masks_unmasked",
    "Which points of a library cell no mask that is on masks (D0389), best first (in the drawer, in stock, JLC basic before extended, cheapest): a family's table rows or choices, a generic part's values that the JLC parts list has. Use it before placing when masks are on, and to answer \"what can I use?\".",
    { library: z.string(), cell: z.string(), limit: z.number().int().min(1).max(100).optional() },
    async ({ library, cell, limit }, ctx) => {
      const r = await ctx.call("masks.unmasked", { library, cell, ...(limit ? { limit } : {}) });
      if (!r.on.length) return `No masks are on, so every point of ${library}:${cell} is usable (${r.total} looked at). masks_list shows what could be turned on.`;
      if (!r.points.length) return `Every point of ${library}:${cell} is masked by ${r.on.join(", ")} (${r.total} looked at). Tell the person; a mask can be turned off for this cell.`;
      return [`${r.points.length} of ${r.total} points of ${library}:${cell} are unmasked (${r.masked} masked; masks on: ${r.on.join(", ")}):`, ...r.points.map((p) => `- ${inputsText(p.inputs)}${p.text !== "clear" ? ` · ${p.text}` : ""}`)].join("\n");
    },
  ),
  tool(
    "masks_bind_best",
    "Bind a placed generic part (R4, C2…) to the best unmasked real part for its value and package (D0347 point 13): a family in the libraries that implements its spec, else a row of the person's JLC parts list (its MPN, maker and LCSC are set on the part). Says which mask decided. `check: true` only says what it would pick. Your bind follows your edit setting (a proposal the person keeps or drops).",
    { part: z.string().describe("Designator, e.g. R4"), check: z.boolean().optional(), why: z.string().optional() },
    async ({ part, check, why }, ctx) => {
      const r = await ctx.call("masks.bindBest", { part, ...(check ? { check } : {}), ...(why ? { why } : {}) });
      return `${r.text}${r.applied ? (r.proposal ? " (a proposal: the person keeps or drops it)" : "") : check ? " (not applied: check only)" : ""}`;
    },
  ),
];
