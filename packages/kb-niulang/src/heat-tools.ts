/** The agent tools of a part's heat (Niulang 0261, over time batch 49 item 5), part of NIULANG_TOOLS (tools.ts). */
import { z } from "zod";
import { celsiusWords, type HeatPlaceTime, networkAt, REST, sig, timeWords } from "@niulang/core";
import { BODY, FACES, PART, waitForRun } from "./strength-tools.ts";
import type { NiulangTool } from "./tools.ts";

/** A place's warming in lines: each source for itself, at a few times that say something. */
export function placeWords(p: HeatPlaceTime): string {
  const out = [`At (${p.on.map((x) => sig(x)).join(", ")}) mm: from ${celsiusWords(p.start)} to ${celsiusWords(p.settled)} with everything on.`];
  for (const d of p.drives) {
    const end = d.curve.at(-1)!, last = p.times.at(-1)!;
    const row = [1e-3, 1e-2, 0.03, 0.1, 0.3, 1].map((f) => `${sig(networkAt(d, f * last))} after ${timeWords(f * last)}`).join(", ");
    out.push(`  ${d.id} (${d.words}): ${d.id === REST ? "K by itself" : "K for each watt"}: ${row}, ${sig(end)} settled.`);
  }
  if (p.drives.length) out.push(`  These curves are an estimated ${sig(100 * Math.max(...p.drives.map((d) => d.off)), 1)} % off at their worst moment; it may be somewhat more, and the mesh's own error comes on top.`);
  return out.join("\n");
}

export const HEAT_TOOLS: NiulangTool[] = [
  {
    name: "niulang_heat",
    method: "heat.get",
    description: "A part's steady temperatures (finite elements, one exact body, after everything has settled): what heats it, what keeps it cool, how well the material conducts and where that is from, what stands in the way, and the last answer: hottest and coldest and where, the thermal resistance, heat in beside heat out, and, when asked for in the setup, how fast it warms up. at: also how the place of its surface nearest to that point warms up, each source for itself. OUT OF DATE means the part or the setup changed since. Report its warnings with its numbers.",
    input: { item: PART, body: BODY, at: z.array(z.number()).length(3).optional().describe("A place on the part, mm: how it warms up there") },
    run: async (a, call) => {
      const of = { item: String(a.item), ...(a.body ? { body: String(a.body) } : {}) }, { text } = await call("heat.get", of);
      return a.at ? `${text}\n${placeWords(await call("heat.time", { ...of, at: a.at as number[] }))}` : text;
    },
  },
  {
    name: "niulang_heat_setup",
    method: "heat.set",
    description: "Set up a part's heat; several changes in one call. Get face numbers from niulang_faces first. Never invent the watts, a temperature, a cooling coefficient, a conductivity or a specific heat: ask the person, or take it from a cited source and say so in from. For air the coefficient is usually 2 to 25 W/(m²·K) without a fan and 25 to 250 with one (Incropera and DeWitt, Table 1.1): tell the person the range, let them choose. The mesh size is the strength simulation's (niulang_strength_setup).",
    input: {
      item: PART, body: BODY,
      source: z.object({ ...FACES, watts: z.number().positive() }).optional().describe("Heat going in, W, spread evenly over these faces together; without faces: all through the body"),
      temperature: z.object({ ...FACES, celsius: z.number() }).optional().describe("Faces kept at a temperature, °C, such as one on a large cold plate"),
      air: z.object({ ...FACES, h: z.number().positive().describe("W/(m²·K)"), celsius: z.number().describe("The air's temperature, °C"), from: z.string().optional().describe("Where the coefficient comes from") }).optional().describe("Faces cooled by air; without faces: every face that has no heat, temperature or air of its own (name a heated face too if air reaches it)"),
      change: z.object({ id: z.string(), watts: z.number().positive().optional(), celsius: z.number().optional(), h: z.number().positive().optional(), from: z.string().optional() }).optional().describe("Another value for an entry (its id: heat-1, temperature-1, air-1)"),
      remove: z.array(z.string()).optional().describe("Entries to take away, by id"),
      conductivity: z.object({ value: z.number().positive().describe("W/(m·K)"), from: z.string().optional() }).nullable().optional().describe("Thermal conductivity in place of the part's material's (niulang_params sets that); null: the material's again"),
      time: z.object({ start: z.number().optional().describe("°C all of the part has when the heat goes on; without: the temperature of what cools it") }).nullable().optional().describe("Work out how it warms up as well as where it settles (a circuit's heat in a live run needs it); null: only where it settles"),
      capacity: z.object({ value: z.number().positive().describe("J/(kg·K)"), from: z.string().optional() }).nullable().optional().describe("Specific heat in place of the part's material's; null: the material's again"),
    },
    run: async (a, call) => (await call("heat.set", a as never)).text,
  },
  {
    name: "niulang_heat_run",
    method: "heat.run",
    description: "Work out a part's temperatures and wait for the answer: usually under a minute, a few with how it warms up. If it is still running after four minutes this answers with how far it is; niulang_heat reads it later. stop: true stops the simulation running. Only one runs at a time, strength and vibration included.",
    input: { item: PART, body: BODY, stop: z.boolean().optional() },
    run: async (a, call) => {
      if (a.stop) return (await call("strength.stop", {})).text;
      const at = { item: String(a.item), ...(a.body ? { body: String(a.body) } : {}) };
      return waitForRun(await call("heat.run", at), () => call("heat.get", at));
    },
  },
];
