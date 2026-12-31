/** The agent tools of the strength simulation (Niulang 0251), part of NIULANG_TOOLS (tools.ts). */
import { z } from "zod";
import type { StrengthJob } from "@niulang/core";
import type { NiulangTool } from "./tools.ts";

export const PART = z.string().describe("The part: its cell id or title. niulang_cells lists them.");
export const BODY = z.string().optional().describe("Which body, when the part has several");
const V3 = z.tuple([z.number(), z.number(), z.number()]);
export const FACES = { faces: z.array(z.number().int().nonnegative()).optional().describe("Face numbers from niulang_faces; they are named, so they are found again after an edit"), refs: z.array(z.string()).optional().describe("Or named faces") };

/** How long the run tool waits before it hands back; the run goes on. */
const WAIT_MS = 4 * 60_000;
/** Waits for a run just started, at most that long; its text then. */
export async function waitForRun(r: { job?: StrengthJob; text: string }, get: () => Promise<{ job?: StrengthJob; text: string }>): Promise<string> {
  for (const t0 = Date.now(); r.job && (r.job.state === "running" || r.job.state === "stopping") && Date.now() - t0 < WAIT_MS; ) {
    await new Promise((ok) => setTimeout(ok, 500));
    r = await get();
  }
  return r.text;
}

export const STRENGTH_TOOLS: NiulangTool[] = [
  {
    name: "niulang_strength",
    method: "strength.get",
    description: "A part's strength simulation (finite elements: one exact body, small bends, straight-line material): what holds it, what loads it, the material's values and where they come from, what stands in the way, and the last answer: largest stress and movement and where, how far a finer mesh moved it, the safety factor when the yield strength is known, sharp inside corners whose stress has no end. OUT OF DATE means the part or the setup changed since. Report its warnings with its numbers, and that it is an estimate, not a proof the part is safe.",
    input: { item: PART, body: BODY },
    run: async (a, call) => (await call("strength.get", { item: String(a.item), ...(a.body ? { body: String(a.body) } : {}) })).text,
  },
  {
    name: "niulang_strength_setup",
    method: "strength.set",
    description: "Set up a part's strength simulation; several changes in one call. Get face numbers and their normals from niulang_faces first. Never invent a load or a material value: ask the person, or take it from a cited source and say so in material.from.",
    input: {
      item: PART, body: BODY,
      hold: z.object({ ...FACES, how: z.enum(["fixed", "slide"]).optional().describe("fixed (default): can't move at all, as if glued to something rigid; slide: a flat face that can't leave its plane, for a plane of symmetry or a face lying on something") }).optional(),
      load: z.object({ ...FACES, force: V3.optional().describe("N, [x, y, z] in the part's directions, over all these faces together"), pressure: z.number().optional().describe("Or MPa (N/mm²), square to the faces and into the part; negative pulls. 1 bar = 0.1 MPa") }).optional(),
      change: z.object({ id: z.string(), how: z.enum(["fixed", "slide"]).optional(), force: V3.optional(), pressure: z.number().optional() }).optional().describe("Another value for a hold or load (its id: hold-1, load-1)"),
      remove: z.array(z.string()).optional().describe("Holds and loads to take away, by id"),
      gravity: V3.nullable().optional().describe("Count its own weight: which way is down, such as [0, 0, -1]; null: don't"),
      material: z.object({ youngs: z.number().nullable().optional().describe("Young's modulus, MPa (1 GPa = 1000 MPa)"), poisson: z.number().nullable().optional(), yield: z.number().nullable().optional().describe("Yield strength, MPa"), from: z.string().nullable().optional().describe("Where these come from") }).nullable().optional().describe("Values in place of the part's material's (niulang_params sets that)"),
      size: z.number().nullable().optional().describe("mm: the first mesh's size; null (default): chosen from the part"),
    },
    run: async (a, call) => (await call("strength.set", a as never)).text,
  },
  {
    name: "niulang_strength_run",
    method: "strength.run",
    description: "Run a part's strength simulation and wait for the answer: usually under a minute or two, minutes for a large part. If it is still running after four minutes this answers with how far it is; niulang_strength reads it later. stop: true stops the one running. Only one runs at a time.",
    input: { item: PART, body: BODY, stop: z.boolean().optional() },
    run: async (a, call) => {
      if (a.stop) return (await call("strength.stop", {})).text;
      const at = { item: String(a.item), ...(a.body ? { body: String(a.body) } : {}) };
      return waitForRun(await call("strength.run", at), () => call("strength.get", at));
    },
  },
];
