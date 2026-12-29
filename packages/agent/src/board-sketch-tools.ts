/**
 * Agent tools for board sketches (D0085): the rough board the person drew
 * (outline, connectors on edges, holes, keep-outs, where blocks go) as
 * placement intent, e.g. to order a connector's pins by the side it's on or
 * keep a block near its connector. Registered in tools.ts with one line.
 */
import { bbox, boardSketches, boardSketchMm, computeNetlist, type Project, sketchParts } from "@zhinu/core";
import { z } from "zod";
import type { ToolContext, ToolDef } from "./tools.ts";

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string>): ToolDef => ({
  name,
  description,
  input: z.object(shape) as unknown as z.ZodObject<z.ZodRawShape>,
  run: run as ToolDef["run"],
});

const f1 = (v: number) => (Math.round(v * 10) / 10).toString();

/** The board sketch as text: plain code, so it works with no model and any model (D0009). */
export function describeBoardSketch(project: Project, which?: string): string {
  const all = boardSketches(project);
  if (!all.length) return "The cell has no board sketch. The person draws one on the layout view: Draw in the top bar, with no board yet (outline, connectors on edges, holes, keep-outs).";
  const sketch = which ? all.find((s) => s.id === which || s.name.toLowerCase() === which.toLowerCase()) : all[0];
  if (!sketch) return `No board sketch "${which}". Board sketches: ${all.map((s) => `"${s.name}" (${s.id})`).join(", ")}`;
  const lines: string[] = [`Board sketch "${sketch.name}" (${sketch.id})${all.length > 1 ? `; others: ${all.filter((s) => s !== sketch).map((s) => `"${s.name}"`).join(", ")}` : ""}`];
  const mm = boardSketchMm(sketch);
  if (!mm) {
    const o = sketch.shapes.find((s) => s.kind === "outline");
    lines.push(o?.kind === "outline"
      ? `Not scaled yet (proportions only): outline ${f1(bbox(o.points).w)} × ${f1(bbox(o.points).h)} sketch units. Ask the person for one real dimension ("this edge is 50 mm").`
      : "No outline yet.");
    lines.push(...sketch.shapes.filter((s) => s.kind !== "outline").map((s) => `- ${s.kind}${"label" in s && s.label ? ` "${s.label}"` : ""}${"ref" in s && s.ref ? ` → ${s.ref}` : ""}${s.kind === "connector" && s.edge ? ` on the ${s.edge} edge` : ""}`));
    return lines.join("\n");
  }
  lines.push(`Outline ${f1(mm.size.w)} × ${f1(mm.size.h)} mm, ${mm.outline.length === 4 ? "rectangle" : `${mm.outline.length}-sided polygon`}. Coordinates: mm from the top-left corner, y down.`);
  const parts = new Map(sketchParts(project).map((p) => [p.ref.toUpperCase(), p]));
  const pinNets = new Map<string, string>();
  for (const n of computeNetlist(project).nets) for (const node of n.nodes) pinNets.set(`${node.ref}.${node.pin}`, n.name);
  if (mm.connectors.length) {
    lines.push("Connectors (where the person wants them; the starter board places them facing their edge):");
    for (const c of mm.connectors) {
      const part = c.ref ? parts.get(c.ref.toUpperCase()) : undefined;
      const pins = part ? [...pinNets].filter(([k]) => k.startsWith(`${part.ref}.`)).map(([k, net]) => [k.slice(part.ref.length + 1), net] as const).sort((a, b) => a[0].localeCompare(b[0], "en", { numeric: true })) : [];
      lines.push(`- "${c.label}"${c.ref ? ` = ${c.ref}${part ? "" : " (no such part in the schematic)"}` : " (not tied to a schematic part)"}${c.edge ? ` on the ${c.edge} edge, ${f1(c.along ?? 0)} mm from its ${c.edge === "top" || c.edge === "bottom" ? "left" : "top"} end` : ` at (${f1(c.at.x)}, ${f1(c.at.y)})`}${c.footprint ?? part?.footprint ? `, footprint ${c.footprint ?? part?.footprint}` : ""}`);
      if (pins.length) lines.push(`  pins → nets: ${pins.map(([p, net]) => `${p} ${net}`).join(", ")}`);
    }
  }
  if (mm.holes.length) lines.push(`Mounting holes: ${mm.holes.map((h) => `Ø${h.diameter} at (${f1(h.at.x)}, ${f1(h.at.y)})`).join("; ")}`);
  if (mm.keepouts.length) lines.push(`Keep-outs: ${mm.keepouts.map((k) => { const b = bbox(k.points); return `${k.label ? `"${k.label}" ` : ""}(${f1(b.x)}, ${f1(b.y)}) ${f1(b.w)} × ${f1(b.h)} mm`; }).join("; ")}`);
  if (mm.regions.length) {
    lines.push("Regions (where blocks or parts should roughly go):");
    for (const r of mm.regions) {
      const tagged = [...parts.values()].filter((p) => p.block && p.block.toLowerCase() === r.ref.toLowerCase()).map((p) => p.ref);
      lines.push(`- ${r.ref}: (${f1(r.box.x)}, ${f1(r.box.y)}) ${f1(r.box.w)} × ${f1(r.box.h)} mm${tagged.length ? `; parts in block ${r.ref}: ${tagged.join(", ")}` : parts.has(r.ref.toUpperCase()) ? " (a part)" : ""}`);
    }
  }
  if (mm.notes.length) lines.push(`Notes: ${mm.notes.map((n) => `"${n.text}" at (${f1(n.at.x)}, ${f1(n.at.y)})`).join("; ")}`);
  return lines.join("\n");
}

export const BOARD_SKETCH_TOOLS: ToolDef[] = [
  tool(
    "get_layout_sketch",
    "The rough board the person sketched: outline size in mm, connectors and the edge each faces (with their pins and nets, in pin order), mounting holes, keep-outs, and regions saying where blocks or parts go. Use it as placement intent, e.g. order a connector's pins to suit its side, keep a block near the connector it serves. The KiCad export turns it into a starter .kicad_pcb.",
    { sketch: z.string().optional().describe("Board sketch name or id (default: the scaled one, else the first)") },
    async ({ sketch }, ctx) => {
      const p = await ctx.project();
      if (!p) throw new Error("No cell is open. Use list_cells and open_cell first (or ask the user to open one in Zhinü).");
      return describeBoardSketch(p, sketch);
    },
  ),
];
