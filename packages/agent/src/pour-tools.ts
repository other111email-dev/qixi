/**
 * Agent tools for copper pours (D0286, D0287): everything the board view's Pour tool and its info pane do,
 * in words and numbers (AI first). A zone's outline and settings are layout edits (proposals when the agent
 * may not edit directly, D0041); a refill is applied directly (it follows from the zones and rules) and its
 * result says how much copper each zone got, how many pads joined by spokes, which islands went.
 * Plain code (D0009); registered in tools.ts under the "layout" add-on.
 */
import { boardOutline, collectDrcItems, type Layout, type PlaceOp } from "@zhinu/board";
import { z } from "zod";
import type { ToolContext, ToolDef } from "./tools.ts";

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string>): ToolDef => ({
  name,
  description,
  input: z.object(shape) as unknown as z.ZodObject<z.ZodRawShape>,
  run: run as ToolDef["run"],
});

const settingsShape = {
  name: z.string().optional(),
  priority: z.number().int().min(0).optional().describe("Higher fills first; lower zones of other nets clear it"),
  clearance: z.number().nonnegative().optional().describe("Zone clearance (mm on boards, µm on IC cells); KiCad's default 0.5 mm"),
  minWidth: z.number().nonnegative().optional().describe("Narrowest copper kept (default 0.25 mm)"),
  connect: z.enum(["thermal", "full", "none", "tht-thermal"]).optional().describe("How pads of the zone's net join: thermal relief (spokes, default), solid, not at all, or thermal for through-hole only"),
  thermalGap: z.number().nonnegative().optional().describe("Gap round a thermal pad (default 0.5 mm)"),
  spokeWidth: z.number().nonnegative().optional().describe("Thermal spoke width (default 0.5 mm)"),
  islands: z.enum(["always", "never", "area"]).optional().describe("Remove unconnected pieces: always (default), never, or below islandMinArea"),
  islandMinArea: z.number().nonnegative().optional().describe("mm² (µm² on IC), for islands: area"),
  smoothing: z.enum(["chamfer", "fillet"]).optional(),
  cornerRadius: z.number().nonnegative().optional(),
};
type Settings = { [K in keyof typeof settingsShape]?: z.infer<(typeof settingsShape)[K]> };

async function ownLayout(ctx: ToolContext): Promise<Layout> {
  const st = await ctx.call("layout.get", {});
  if (!st.layout) throw new Error("The cell has no layout of its own yet: start one first (start_layout / place by schematic).");
  return st.layout as Layout;
}

/** Settings in the person's units → nm fields of a zone. */
function toNm(s: Settings, unitNm: number): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(s)) {
    if (v === undefined) continue;
    if (k === "clearance" || k === "minWidth" || k === "thermalGap" || k === "spokeWidth" || k === "cornerRadius") out[k] = Math.round((v as number) * unitNm);
    else if (k === "islandMinArea") out[k] = (v as number) * unitNm * unitNm;
    else out[k] = v;
  }
  return out;
}

async function fillText(ctx: ToolContext, zones?: number[]): Promise<string> {
  const r = await ctx.call("layout.pour.fill", zones?.length ? { zones } : {});
  return `${r.text}\n${r.zones.length ? `Refilled in ${r.ms} ms (one undo step).` : "Nothing was refilled."}`;
}

export const POUR_TOOLS: ToolDef[] = [
  tool(
    "list_pours",
    "The open cell's copper pours (zones) and keep-outs on its own layout: net, layers, copper area per layer, priority, clearance, min width, pad connection, and whether the fill is out of date. Indexes are 1-based as shown.",
    {},
    async (_a, ctx) => (await ctx.call("layout.pour.list", {})).text,
  ),
  tool(
    "add_pour",
    "Draw a copper pour (a polygon with fill rules) on one conductor layer of the open cell's own layout, and fill it (Refill, as KiCad's B). outline: corners in mm on a board (µm on an IC cell), or \"board\" for the whole board outline. A keep-out (no pour, optionally no tracks/vias) is keepout: true. Works on IC cells too (metal fill by the technology's spacing rule); thermal reliefs and the board edge are PCB-only. Your outline is a proposal for the person unless you may edit directly; the fill follows once it's kept.",
    {
      net: z.string().nullable().describe("Net name (e.g. GND); null for an unconnected fill or a keep-out"),
      layer: z.string().describe("Layer id, e.g. F.Cu, B.Cu, In1.Cu, Metal1"),
      outline: z.union([z.literal("board"), z.array(z.object({ x: z.number(), y: z.number() })).min(3)]),
      keepout: z.object({ pour: z.boolean().default(true), tracks: z.boolean().default(false), vias: z.boolean().default(false), pads: z.boolean().default(false), footprints: z.boolean().default(false) }).optional().describe("true = not allowed there"),
      fill: z.boolean().default(true).describe("Refill right after"),
      plane: z.boolean().optional().describe("A plane (D0323): the router joins the net's pads to it by a short stub and a via, and keeps other nets' tracks off the layer. Default: yes for a whole-board pour (outline \"board\") on an inner layer"),
      why: z.string().optional(),
      ...settingsShape,
    },
    async ({ net, layer, outline, keepout, fill, plane, why, ...settings }, ctx) => {
      const db = await ownLayout(ctx);
      const unitNm = db.technology.kind === "ic" ? 1e3 : 1e6;
      const tl = db.technology.layers.find((l) => l.id === layer);
      if (!tl) throw new Error(`No layer "${layer}" in ${db.technology.id}: ${db.technology.layers.filter((l) => l.role === "conductor").map((l) => l.id).join(", ")}${/^In\d+\.Cu$/.test(layer) ? ". Add inner layers first with set_layout_technology (layers: 4)" : ""}`);
      const isPlane = !keepout && !!net && (plane ?? (outline === "board" && tl.role === "conductor" && !tl.side && db.technology.kind !== "ic"));
      let pts: { x: number; y: number }[];
      if (outline === "board") {
        const o = boardOutline(collectDrcItems(db));
        const outer = o?.slice().sort((a, b) => Math.abs(area(b)) - Math.abs(area(a)))[0];
        if (!outer) throw new Error("The board has no closed outline (Edge.Cuts) to pour into: give the corners instead.");
        pts = outer;
      } else pts = outline.map((p) => ({ x: Math.round(p.x * unitNm), y: Math.round(p.y * unitNm) }));
      const zone = {
        net: keepout ? null : net, layers: [layer], fills: [], outline: pts,
        ...(db.technology.kind !== "ic" && settings.clearance === undefined && !keepout ? { clearance: 500_000 } : {}),
        ...toNm(settings, unitNm),
        ...(keepout ? { keepout } : {}),
        ...(isPlane ? { plane: true } : {}),
      };
      const r = await ctx.call("layout.edit", { ops: [{ op: "add_zone", zone } as unknown as PlaceOp], ...(why ? { why } : {}) });
      if (r.proposal) return `${r.text}\nProposed (${r.proposal}): the person keeps it with Ctrl+Enter in the layout view (or you, decide_placement once they say so); refill_pours fills it then.`;
      if (!fill || keepout) return r.text;
      return `${r.text}\n${await fillText(ctx)}`;
    },
  ),
  tool(
    "set_pour",
    "Change a pour's settings (index as list_pours shows, 1-based): net, layers, priority, clearance, min width, pad connection, thermal gap and spoke width, island removal, smoothing. Lengths in mm (µm on IC cells). Refills it after unless fill: false.",
    {
      index: z.number().int().min(1),
      net: z.string().nullable().optional(),
      layers: z.array(z.string()).min(1).optional(),
      fill: z.boolean().default(true),
      why: z.string().optional(),
      ...settingsShape,
    },
    async ({ index, net, layers, fill, why, ...settings }, ctx) => {
      const db = await ownLayout(ctx);
      const unitNm = db.technology.kind === "ic" ? 1e3 : 1e6;
      const s = { ...toNm(settings, unitNm), ...(net !== undefined ? { net } : {}), ...(layers ? { layers } : {}) };
      if (!Object.keys(s).length) return "Nothing to change: give a setting.";
      const r = await ctx.call("layout.edit", { ops: [{ op: "set_zone", index: index - 1, settings: s } as unknown as PlaceOp], ...(why ? { why } : {}) });
      if (r.proposal || !fill) return r.text;
      return `${r.text}\n${await fillText(ctx, [index - 1])}`;
    },
  ),
  tool(
    "remove_pour",
    "Remove a pour or keep-out (index as list_pours shows, 1-based).",
    { index: z.number().int().min(1), why: z.string().optional() },
    async ({ index, why }, ctx) => (await ctx.call("layout.edit", { ops: [{ op: "remove_zone", index: index - 1 } as unknown as PlaceOp], ...(why ? { why } : {}) })).text,
  ),
  tool(
    "refill_pours",
    "Refill the open cell's pours (all, or the 1-based indexes given) from their outlines and settings and the board's rules (KiCad's B, Refill): clearances to other nets, thermal reliefs on pads of the net, min width, islands removed. Applied at once as one undo step. Says copper area, pieces, spokes and islands per zone and layer; run_drc after to check. A pour whose fill comes out wrong keeps the one it had, and the answer says which: tell the person.",
    { zones: z.array(z.number().int().min(1)).optional() },
    async ({ zones }, ctx) => fillText(ctx, zones?.map((z) => z - 1)),
  ),
];

function area(r: { x: number; y: number }[]): number {
  let a = 0;
  for (let i = 0; i < r.length; i++) {
    const p = r[i]!, q = r[(i + 1) % r.length]!;
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}
