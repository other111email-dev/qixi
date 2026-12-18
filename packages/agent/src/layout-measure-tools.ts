/**
 * Agent tools for measuring the layout (batch 28 e11, D0495), as Niulang's `niulang_measure` / `niulang_measurements`:
 * the same session methods the Measure tool calls (`layout.measure`, `.keep`, `.get`, `.remove`, D0004). Plain code
 * (D0009); registered in tools.ts under the "layout" add-on.
 */
import { z } from "zod";
import type { LayoutMeasurement, MeasureNumbers } from "@zhinu/board";
import type { ToolContext, ToolDef } from "./tools.ts";

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string>): ToolDef => ({
  name,
  description,
  input: z.object(shape) as unknown as z.ZodObject<z.ZodRawShape>,
  run: run as ToolDef["run"],
});

const k = (unit: string) => (unit === "mm" ? 1e6 : 1e3);
const num = (v: number, unit: string) => `${(v / k(unit)).toFixed(3)} ${unit}`;
const pt = (p: { x: number; y: number }, unit: string) => `(${(p.x / k(unit)).toFixed(3)}, ${(p.y / k(unit)).toFixed(3)})`;
const numbers = (n: MeasureNumbers, unit: string) => `${num(n.distance, unit)} (Δx ${num(n.dx, unit)}, Δy ${num(n.dy, unit)}, at ${n.angle.toFixed(1)}°)`;

function describe(m: LayoutMeasurement, unit: string): string {
  const who = m.origin === "ai" ? `${m.by ?? "an agent"} (AI)` : (m.by ?? "a person");
  const value = m.angle !== undefined ? `${m.angle.toFixed(2)}° at ${m.between[1]}` : numbers(m.numbers, unit);
  return `${m.name}: ${value}, from ${m.between[0]} ${pt(m.from, unit)} to ${m.between[1]} ${pt(m.to, unit)}${m.third ? ` and ${m.between[2]} ${pt(m.third, unit)}` : ""}; kept by ${who}${m.state === "lost" ? `; LOST: ${m.why}` : ""}. id=${m.id}`;
}

const POINT = z.string().describe('A pad "R1.2" (its centre), a part "U1" (its origin), "via:<id>", or "x,y" in mm on a board (µm on a chip)');

export const LAYOUT_MEASURE_TOOLS: ToolDef[] = [
  tool(
    "measure_layout",
    "Measure on the open cell's layout (the layout view), as the person's Measure tool does: the distance between two points with Δx, Δy and the angle of the line; with a third point, the angle at the second. keep: true keeps it as a measurement the person sees on the layout (marked as yours, AI), listed under the cell in the Workspace tree (Measurements) and kept against the pads, parts or vias it names, so it follows when they move and is re-measured each time it's read. Without keep, nothing is shown or stored: use it to check a spacing before answering. Not an edit: allowed in view only.",
    { a: POINT, b: POINT, c: POINT.optional().describe("A third point: the angle at b"), keep: z.boolean().default(false), label: z.string().optional().describe("A name for a kept one (default: Measurement N)") },
    async ({ a, b, c, keep, label }, ctx) => {
      if (keep) {
        const r = await ctx.call("layout.measure.keep", { a, b, ...(c ? { c } : {}), ...(label ? { label } : {}) });
        return `Kept on the person's layout. ${describe(r.measurement, r.unit)}`;
      }
      const r = await ctx.call("layout.measure", { a, b, ...(c ? { c } : {}) });
      return r.angle !== undefined
        ? `${r.angle.toFixed(2)}° at ${r.between[1]} ${pt(r.to, r.unit)}, between ${r.between[0]} and ${r.between[2]}.`
        : `${numbers(r.numbers, r.unit)} from ${r.between[0]} ${pt(r.from, r.unit)} to ${r.between[1]} ${pt(r.to, r.unit)}. Not kept (keep: true shows it to the person).`;
    },
  ),
  tool(
    "layout_measurements",
    "The open cell's kept layout measurements, each measured again now (a part moved: new numbers; something it was kept against is gone: LOST, with why). remove takes ids off (yours only; a person's stays unless they remove it), all: true removes all of yours.",
    { remove: z.array(z.string()).optional(), all: z.boolean().default(false) },
    async ({ remove, all }, ctx) => {
      if (remove?.length || all) {
        const r = await ctx.call("layout.measure.remove", all ? { all: true } : { ids: remove! });
        const g = await ctx.call("layout.measure.get", {});
        return [`Removed ${r.removed}.`, ...g.measurements.map((m) => describe(m, g.unit))].join("\n");
      }
      const g = await ctx.call("layout.measure.get", {});
      if (!g.measurements.length) return "No kept measurements on this layout.";
      return [`${g.measurements.length} kept:`, ...g.measurements.map((m) => describe(m, g.unit))].join("\n");
    },
  ),
];
