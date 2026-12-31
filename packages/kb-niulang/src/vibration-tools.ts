/** The agent tools of a part's natural frequencies (Niulang 0261), part of NIULANG_TOOLS (tools.ts). */
import { z } from "zod";
import type { NiulangTool } from "./tools.ts";
import { BODY, PART, waitForRun } from "./strength-tools.ts";

export const VIBRATION_TOOLS: NiulangTool[] = [
  {
    name: "niulang_vibration",
    method: "vibration.get",
    description: "A part's natural frequencies (finite elements, one exact body): what holds it, the material's values, what stands in the way, and the last answer: the first few frequencies in Hz, how each shape moves, how far a finer mesh moved them, and a motor's speed beside them when a person gave one. It gives frequencies and shapes, never how far the part moves. OUT OF DATE means the part or the setup changed since. Report its warnings with its numbers.",
    input: { item: PART, body: BODY },
    run: async (a, call) => (await call("vibration.get", { item: String(a.item), ...(a.body ? { body: String(a.body) } : {}) })).text,
  },
  {
    name: "niulang_vibration_setup",
    method: "vibration.set",
    description: "Set up a part's natural frequencies. The held faces, material values and mesh size are the strength simulation's: set those with niulang_strength_setup and niulang_params. With nothing held it is worked out floating free. Never invent a speed: only one the person gave or a cited data sheet has.",
    input: {
      item: PART, body: BODY,
      free: z.boolean().optional().describe("true: held by nothing, though faces are held for the strength simulation; false: held where they are"),
      speed: z.object({ rpm: z.number().positive().describe("Turns per minute"), what: z.string().optional().describe("Of what, such as the fan") }).nullable().optional().describe("A speed to compare with; null takes it away"),
    },
    run: async (a, call) => (await call("vibration.set", a as never)).text,
  },
  {
    name: "niulang_vibration_run",
    method: "vibration.run",
    description: "Work out a part's natural frequencies and wait for the answer: usually a minute or two. If it is still running after four minutes this answers with how far it is; niulang_vibration reads it later. stop: true stops the simulation running. Only one runs at a time, strength included.",
    input: { item: PART, body: BODY, stop: z.boolean().optional() },
    run: async (a, call) => {
      if (a.stop) return (await call("strength.stop", {})).text;
      const at = { item: String(a.item), ...(a.body ? { body: String(a.body) } : {}) };
      return waitForRun(await call("vibration.run", at), () => call("vibration.get", at));
    },
  },
];
