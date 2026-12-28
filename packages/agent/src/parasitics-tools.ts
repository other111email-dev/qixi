/**
 * The agent's tool for the resistance, inductance and capacitance of the layout's copper (D0535): the same
 * `parasitics.*` methods a net's card calls (D0004). Registered in tools.ts under the "parasitics" add-on.
 */
import { z } from "zod";
import { engineering, ERROR_UNKNOWN, PLATING_NM } from "@zhinu/board/parasitics";
import type { Methods } from "@zhinu/core";
import type { ToolContext, ToolDef } from "./tools.ts";

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string>): ToolDef => ({
  name, description, input: z.object(shape) as unknown as z.ZodObject<z.ZodRawShape>, run: run as ToolDef["run"],
});

function matrix(pins: string[], v: (number | null)[][], unit: string, none: string): string {
  const out: string[] = [];
  for (let i = 0; i < pins.length; i++) for (let j = i + 1; j < pins.length; j++) out.push(`${pins[i]} to ${pins[j]}: ${v[i]![j] === null ? none : engineering(v[i]![j]!, unit)}`);
  return out.length > 45 ? `${out.slice(0, 45).join("; ")}; and ${out.length - 45} more pairs` : out.join("; ");
}

function describe(s: Methods["parasitics.net"]["result"]): string {
  if (!s.result) return `${s.net}: ${s.cannot ?? "not worked out yet (run: true does it)"}${s.noCapacitance ? ` It will have no capacitance: ${s.noCapacitance}.` : ""}${s.now ? ` ${s.now}.` : ""}${s.missing ? ` ${s.missing}` : ""}${s.pours ? ` ${s.pours}` : ""}${s.damaged ? ` ${s.damaged}` : ""}`;
  const r = s.result, { resistance: R, inductance: L, capacitance: C } = r;
  return [
    `${s.net}${s.outOfDate ? " (OUT OF DATE: the copper has changed since; run: true works it out again)" : ""}, worked out ${r.prov.at.slice(0, 16)} by ${r.prov.by} with ${r.programs.join(", ")}:`,
    ...(s.pours ? [s.pours] : []),
    `Resistance (direct current${R.why === undefined ? `, within ${Math.max(0.1, Math.ceil(R.within * 10) / 10)} % for the copper as drawn, at 20 °C, with ${PLATING_NM / 1000} µm in the holes` : ""}): ${R.why !== undefined ? `none, ${R.why}` : matrix(R.pins, R.ohms, "Ω", "not joined by copper")}`,
    `Inductance (loop with the plane${L.why === undefined ? ", within 2 % for the copper as drawn" : ""}): ${L.why !== undefined ? `none, ${L.why}` : matrix(L.pins, L.henries, "H", "")}`,
    `Capacitance: ${C.why !== undefined ? `none, ${C.why}` : `${engineering(C.total, "F")} in all, ${C.error ? `up to ${C.error.plane} % off to a plane and ${C.error.between} % between tracks` : `${ERROR_UNKNOWN}: say so, and give no per cent of your own`}; ${C.to.slice(0, 12).map((t) => `${t.net} ${engineering(t.farads, "F")}${t.off ? ` (up to ${t.off} % off)` : ""}${t.apart ? ` (the solver's own two answers are ${t.apart} % apart)` : ""}`).join(", ")}${C.rest ? `, the rest ${engineering(C.rest, "F")}` : ""}`}`,
    `Assumed: ${r.assumptions.join(" ")}`,
    `Say this with any number: ${s.limits.join(" ")}`,
  ].join("\n");
}

export const PARASITICS_TOOLS: ToolDef[] = [
  tool(
    "board_parasitics",
    "The resistance (pin to pin) and capacitance (to ground and to each neighbouring net) of one net's copper on the open cell's layout, as its card on the schematic shows them; inductance gives a reason instead of a number for now. Reads what is kept; run: true works it out again (seconds to about ten minutes, a job the person can stop). beside: another net gives where the two run side by side. Never fill in a value it says it doesn't have, and always give the limits with the numbers.",
    { net: z.string(), run: z.boolean().default(false), beside: z.string().optional().describe("Another net: where the two run nearest each other"), er: z.number().optional().describe("The board's dielectric constant, only when the technology says none and the person or the fab gave it") },
    async ({ net, run, beside, er }, ctx) => {
      const lines: string[] = [];
      if (run) {
        const r = await ctx.call("parasitics.run", { nets: [net], ...(er ? { er } : {}) });
        if (r.failed.length) return `Error: ${net} couldn't be worked out: ${r.failed[0]!.why}`;
      }
      lines.push(describe(await ctx.call("parasitics.net", { net })));
      if (beside) {
        const b = await ctx.call("parasitics.beside", { net, other: beside });
        const mm = (v: number) => (v / 1e6).toFixed(2);
        lines.push(`${net} and ${beside} come within ${mm(b.gap)} mm of each other, side by side over ${mm(b.length)} mm: ${b.runs.slice(0, 10).map((p) => `${p.layer} (${mm(p.from.x)}, ${mm(p.from.y)}) to (${mm(p.to.x)}, ${mm(p.to.y)})${p.other === p.layer ? "" : `, ${beside} on ${p.other}`}`).join("; ")}`);
      }
      return lines.join("\n");
    },
  ),
];
