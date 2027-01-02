/**
 * Agent tools for routing (D0281–D0285): everything the Path tool and Autoroute do in the board view, in mm
 * and words an agent can check (AI first: the GUI is for guiding and reviewing). Through the session's
 * `layout.route.*` and `layout.edit` methods (D0004); an agent's tracks are proposals the person keeps or
 * drops (D0041), and the autorouter's result is always a proposal. Registered under the "layout" add-on.
 */
import { collectDrcItems, poly, type Layout, type NmPoint, type PlaceOp, routeItems, tentingWords, unroutedNets, unrouteOps } from "@zhinu/board";
import { z } from "zod";
import { TENTED, tentedSides } from "./layout-edit-tools.ts";
import type { ToolContext, ToolDef } from "./tools.ts";

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string>): ToolDef => ({
  name,
  description,
  input: z.object(shape) as unknown as z.ZodObject<z.ZodRawShape>,
  run: run as ToolDef["run"],
});

const nm = (mm: number) => Math.round(mm * 1e6);
const mm = (v: number) => `${+(v / 1e6).toFixed(4)}`;
const at = (p: NmPoint) => `(${mm(p.x)}, ${mm(p.y)}) mm`;
const point = z.union([z.string().describe('A pad: "R1.2"'), z.object({ x: z.number(), y: z.number() }).describe("A point in mm")]);

async function board(ctx: ToolContext): Promise<Layout> {
  const s = await ctx.call("layout.get", {});
  if (!s.layout) throw new Error("The cell has no layout of its own yet: layout_start first (from its board file, or place by schematic)");
  return s.layout;
}

/** A pad "R1.2" or a point: where, its net, and the pad's copper layers. */
function where(db: Layout, p: string | { x: number; y: number }): { at: NmPoint; net?: string | null; layers?: string[]; label: string } {
  if (typeof p !== "string") return { at: { x: nm(p.x), y: nm(p.y) }, label: at({ x: nm(p.x), y: nm(p.y) }) };
  const m = /^(.+)\.([^.]+)$/.exec(p.trim());
  if (!m) throw new Error(`"${p}" isn't a pad: write it as R1.2 (part, dot, pad number)`);
  const pads = collectDrcItems(db).filter((i) => i.kind === "pad" && i.owner === m[1] && i.pad?.number === m[2]);
  if (!pads.length) throw new Error(`No pad ${p} on the board`);
  const b = poly.featureBox(pads[0]!.feature);
  return { at: { x: Math.round((b.x0 + b.x1) / 2), y: Math.round((b.y0 + b.y1) / 2) }, net: pads[0]!.net, layers: pads.map((x) => x.layer), label: `${p}${pads[0]!.net ? ` (${pads[0]!.net})` : ""}` };
}

export const ROUTE_TOOLS: ToolDef[] = [
  tool(
    "route_rules",
    "The track width, clearance and via size a route of a net uses on the open cell's layout, and where each number comes from (net class in the KiCad project, the technology's limits, knowledge facts). The same rules the DRC checks.",
    { net: z.string().nullable().optional().describe("Net name; omit for the default"), layer: z.string().optional() },
    async ({ net, layer }, ctx) => (await ctx.call("layout.route.rules", { ...(net !== undefined ? { net } : {}), ...(layer ? { layer } : {}) })).text,
  ),
  tool(
    "unrouted_nets",
    "Which nets on the open cell's layout still have pads that aren't joined by copper (the ratsnest), with how many separate pieces each is in.",
    {},
    async (_a, ctx) => {
      const db = await board(ctx);
      const left = unroutedNets(routeItems(db));
      if (!left.size) return "Every net is connected by copper.";
      return `${left.size} net${left.size === 1 ? "" : "s"} not fully routed: ${[...left].map(([n, s]) => `${n} (${s.size} pieces)`).join(", ")}.`;
    },
  ),
  tool(
    "route_track",
    "Draw one track on the open cell's layout, the way the Path tool (W) does: from a pad or point to another, on one copper layer, going round other nets' copper at the net's width and clearance (walkaround, no shove). Says the path it took and whether it reached its end. Your track is a proposal the person keeps or drops, unless they let you edit directly. For a layer change, route to a point, add_route_via there, and route on from it on the other layer.",
    {
      from: point,
      to: point,
      layer: z.string().default("F.Cu").describe("Copper layer, e.g. F.Cu, B.Cu, In1.Cu, Metal1"),
      net: z.string().nullable().optional().describe("Default: the from pad's net"),
      width_mm: z.number().positive().optional().describe("Wider than the rule's width, if wanted"),
      why: z.string().describe("Why this route (shown with the proposal)"),
    },
    async ({ from, to, layer, net, width_mm, why }, ctx) => {
      const db = await board(ctx);
      const a = where(db, from), b = where(db, to);
      const n = net !== undefined ? net : (a.net ?? b.net ?? null);
      const plan = await ctx.call("layout.route.plan", { net: n, layer, from: a.at, to: b.at, ...(width_mm ? { width: nm(width_mm) } : {}) });
      if (plan.points.length < 2) return `Can't route from ${a.label} on ${layer}: ${plan.text}`;
      const ops: PlaceOp[] = [{ op: "add_shape", shape: { layer, ...(n ? { net: n } : {}), purpose: "track", geom: { type: "path", points: plan.points, width: plan.width, ends: "round" } } }];
      const r = await ctx.call("layout.edit", { ops, why });
      return `${plan.text}\nFrom ${a.label} to ${b.label}${plan.reached ? "" : ` (stopped at ${at(plan.points.at(-1)!)})`}: ${plan.points.map(at).join(" → ")}.\n${r.proposal ? `Proposed (${r.proposal}).` : "Drawn."}`;
    },
  ),
  tool(
    "add_route_via",
    "Put a through via on the open cell's layout at a point (mm), on a net, at the net's via size from the rules. A proposal unless the person lets you edit directly.",
    { at: z.object({ x: z.number(), y: z.number() }), net: z.string().nullable(), tented: TENTED, why: z.string() },
    async ({ at: p, net, tented: want, why }, ctx) => {
      const db = await board(ctx);
      const rules = await ctx.call("layout.route.rules", { net });
      if (!rules.via) throw new Error("Vias are for boards and package substrates; on an IC cell draw the cut shape on its via layer");
      const cu = db.technology.layers.filter((l) => l.role === "conductor").sort((x, y) => x.order - y.order).map((l) => l.id);
      const tented = tentedSides(want, db);
      const r = await ctx.call("layout.edit", { ops: [{ op: "add_via", via: { at: { x: nm(p.x), y: nm(p.y) }, net, diameter: rules.via.diameter, drill: rules.via.drill, from: cu[0]!, to: cu[cu.length - 1]!, tented } }], why });
      return `${r.text}\nIt is ${tentingWords(tented)}.${r.proposal ? `\nProposed (${r.proposal}).` : ""}`;
    },
  ),
  tool(
    "autoroute",
    "Route the open cell's layout automatically with Zhinü's own router (a grid maze router on the copper layers, with vias and rip-up-and-retry, then a clean-up pass to straight 0°/45°/90° runs; plain code, no AI, no network): every net with unjoined pads, or the ones named. It runs as a job on the server (list_jobs shows it; stop_job stops it). The result is one change (all its tracks and vias) with our DRC run on it: say the numbers. It follows the person's Agent changes setting (D0380, D0407): in Auto it is kept as made (yours, AI-made and unverified; layout_undo takes it back), so go on to run_drc; in Manual it is a proposal the person keeps or drops. One route per connection: a new autoroute replaces your pending route proposals for the same nets (say so; stack: true keeps both), and never route a net twice for more current: give it one wider track (widths_mm, or a current fact / net class so the rules give it). unroute: take those nets' old tracks and vias off first (in the same proposal).",
    {
      nets: z.array(z.string()).optional(),
      unroute: z.boolean().default(false),
      rounds: z.number().int().min(1).max(10).optional().describe("Rip-up-and-retry rounds (default 4)"),
      layers: z.array(z.string()).optional().describe("Only these copper layers"),
      why: z.string().optional(),
      stack: z.boolean().default(false).describe("Keep pending route proposals for the same nets (default: this one replaces them)"),
      widths_mm: z.record(z.string(), z.number().positive()).optional().describe('Track width per net in mm, for more current: {"+12V": 0.6}. Never below the rules\' width.'),
    },
    async ({ nets, unroute, rounds, layers, why, stack, widths_mm }, ctx) => (await ctx.call("layout.route.autoroute", { ...(nets ? { nets } : {}), unroute, ...(rounds ? { rounds } : {}), ...(layers ? { layers } : {}), ...(why ? { why } : {}), ...(stack ? { stack } : {}), ...(widths_mm ? { widths: Object.fromEntries(Object.entries(widths_mm).map(([k, v]) => [k, nm(v)])) } : {}) })).text,
  ),
  tool(
    "unroute",
    "Take tracks and vias off nets on the open cell's layout (all nets, or the ones named), e.g. before routing again. A proposal unless the person lets you edit directly.",
    { nets: z.array(z.string()).optional(), why: z.string() },
    async ({ nets, why }, ctx) => {
      const db = await board(ctx);
      const ops = unrouteOps(db, nets);
      if (!ops.length) return "No tracks or vias on those nets.";
      const r = await ctx.call("layout.edit", { ops, why });
      return `${ops.length} tracks and vias to take off${nets ? ` (${nets.join(", ")})` : ""}.${r.proposal ? ` Proposed (${r.proposal}).` : " Done."}`;
    },
  ),
  tool(
    "export_specctra_dsn",
    "Write the open cell's layout as a Specctra DSN file (exports/layout/<name>.dsn) for an outside autorouter such as Freerouting, the way KiCad's File → Export → Specctra DSN does.",
    { wiring: z.boolean().default(true).describe("Include the existing tracks and vias") },
    async ({ wiring }, ctx) => (await ctx.call("layout.route.exportDsn", { wiring })).text,
  ),
  tool(
    "import_specctra_session",
    "Read a Specctra session file (.ses, what Freerouting writes) from the cell's folder as tracks and vias, with our DRC on it: kept at once or a proposal, per the person's Agent changes setting.",
    { path: z.string().describe("Path inside the cell's folder, e.g. exports/layout/board.ses"), unroute: z.boolean().default(false) },
    async ({ path, unroute }, ctx) => (await ctx.call("layout.route.importSes", { path, unroute })).text,
  ),
  tool(
    "run_freerouting",
    "Run Freerouting (an outside autorouter, GPL, run as a separate program) on the board's DSN and read its session back as a proposal. Only where ZHINU_FREEROUTING points at it; otherwise says so (use autoroute instead).",
    { passes: z.number().int().min(1).max(100).default(20), unroute: z.boolean().default(false) },
    async ({ passes, unroute }, ctx) => (await ctx.call("layout.route.freeroute", { passes, unroute })).text,
  ),
];
