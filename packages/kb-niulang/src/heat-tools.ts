/** The agent tools of a part's steady heat (Niulang 0261), part of NIULANG_TOOLS (tools.ts). */
import { z } from "zod";
import { BODY, FACES, PART, waitForRun } from "./strength-tools.ts";
import type { NiulangTool } from "./tools.ts";

export const HEAT_TOOLS: NiulangTool[] = [
  {
    name: "niulang_heat",
    method: "heat.get",
    description: "A part's steady temperatures (finite elements, one exact body, after everything has settled): what heats it, what keeps it cool, how well the material conducts and where that is from, what stands in the way, and the last answer: hottest and coldest and where, the thermal resistance, heat in beside heat out. OUT OF DATE means the part or the setup changed since. Report its warnings with its numbers.",
    input: { item: PART, body: BODY },
    run: async (a, call) => (await call("heat.get", { item: String(a.item), ...(a.body ? { body: String(a.body) } : {}) })).text,
  },
  {
    name: "niulang_heat_setup",
    method: "heat.set",
    description: "Set up a part's steady heat; several changes in one call. Get face numbers from niulang_faces first. Never invent the watts, a temperature, a cooling coefficient or a conductivity: ask the person, or take it from a cited source and say so in from. For air the coefficient is usually 2 to 25 W/(m²·K) without a fan and 25 to 250 with one (Incropera and DeWitt, Table 1.1): tell the person the range, let them choose. The mesh size is the strength simulation's (niulang_strength_setup).",
    input: {
      item: PART, body: BODY,
      source: z.object({ ...FACES, watts: z.number().positive() }).optional().describe("Heat going in, W, spread evenly over these faces together; without faces: all through the body"),
      temperature: z.object({ ...FACES, celsius: z.number() }).optional().describe("Faces kept at a temperature, °C, such as one on a large cold plate"),
      air: z.object({ ...FACES, h: z.number().positive().describe("W/(m²·K)"), celsius: z.number().describe("The air's temperature, °C"), from: z.string().optional().describe("Where the coefficient comes from") }).optional().describe("Faces cooled by air; without faces: every face that has no heat, temperature or air of its own (name a heated face too if air reaches it)"),
      change: z.object({ id: z.string(), watts: z.number().positive().optional(), celsius: z.number().optional(), h: z.number().positive().optional(), from: z.string().optional() }).optional().describe("Another value for an entry (its id: heat-1, temperature-1, air-1)"),
      remove: z.array(z.string()).optional().describe("Entries to take away, by id"),
      conductivity: z.object({ value: z.number().positive().describe("W/(m·K)"), from: z.string().optional() }).nullable().optional().describe("Thermal conductivity in place of the part's material's (niulang_params sets that); null: the material's again"),
    },
    run: async (a, call) => (await call("heat.set", a as never)).text,
  },
  {
    name: "niulang_heat_run",
    method: "heat.run",
    description: "Work out a part's steady temperatures and wait for the answer: usually under a minute. If it is still running after four minutes this answers with how far it is; niulang_heat reads it later. stop: true stops the simulation running. Only one runs at a time, strength and vibration included.",
    input: { item: PART, body: BODY, stop: z.boolean().optional() },
    run: async (a, call) => {
      if (a.stop) return (await call("strength.stop", {})).text;
      const at = { item: String(a.item), ...(a.body ? { body: String(a.body) } : {}) };
      return waitForRun(await call("heat.run", at), () => call("heat.get", at));
    },
  },
];
