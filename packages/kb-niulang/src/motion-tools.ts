/** The agent tools of Motion (Niulang 0258), part of NIULANG_TOOLS (tools.ts). */
import { z } from "zod";
import type { NiulangTool } from "./tools.ts";

const ASM = z.string().describe("The assembly: its cell id or title. niulang_cells lists them.");
const V3 = z.tuple([z.number(), z.number(), z.number()]);
const COURSE = z.union([z.number(), z.array(z.tuple([z.number(), z.number()]))]);
const FROM = z.string().optional().describe("Where the value comes from: a data sheet, a measurement, the person");
const JOINT = z.string().describe("A joint's id or label from niulang_motion");

/** How long the run tool waits before it hands back; the run goes on. */
const WAIT_MS = 4 * 60_000;

export const MOTION_TOOLS: NiulangTool[] = [
  {
    name: "niulang_motion",
    method: "motion.get",
    description: "How an assembly moves by itself (physics, over time): its joints as the mates give them, what is set (gravity, motors, springs, dampers, what touches), what stands in the way, what is left out, and the last answer: each joint's angle and speed, each motor's torque, what each joint carries. OUT OF DATE means the assembly or the setup changed since. Report what is left out with the numbers. Where it says the most can't be told, don't give one. To move one joint by hand without physics: niulang_drive.",
    input: { item: ASM },
    run: async (a, call) => (await call("motion.get", { item: String(a.item) })).text,
  },
  {
    name: "niulang_motion_setup",
    method: "motion.set",
    description: "Set up an assembly's motion; several changes in one call. Read niulang_motion first for the joints. A joint's position is 0 where it stands in the design; plus is the way the mate's first part turns about its second's axis. An angle or distance mate that holds a joint must be let go (release) before a motor can move it. Never invent a mass, friction, damping, stiffness or motor limit: ask the person or cite a source in from; what isn't given stays left out, and says so.",
    input: {
      item: ASM,
      gravity: V3.nullable().optional().describe("Which way is down, such as [0, 0, -1] (the default); null: none"),
      seconds: z.number().optional().describe("How long, up to 60 s"),
      step: z.number().nullable().optional().describe("s; null: the default 0.0005"),
      motor: z.object({ joint: JOINT, drive: z.enum(["angle", "speed", "torque"]).describe("angle: ° (or mm on a sliding joint); speed: °/s (mm/s); torque: N·mm (N)"), value: COURSE.describe("One value, or [[second, value], …] with straight lines between"), limit: z.number().optional().describe("The most it gives, N·mm (N); absent: as strong as it needs to be, and then an angle must be a course from 0, or have top"), top: z.number().optional().describe("For an angle: the most it turns at, °/s (mm/s), from its data sheet; absent: as fast as its limit allows"), from: FROM }).optional(),
      spring: z.object({ joint: JOINT, stiffness: z.number().describe("N·mm per ° (N per mm)"), rest: z.number().optional().describe("Where it pushes to nothing, ° (mm); default 0"), from: FROM }).optional(),
      damper: z.object({ joint: JOINT, damping: z.number().optional().describe("N·mm per °/s (N per mm/s)"), friction: z.number().optional().describe("Dry friction, N·mm (N)"), from: FROM }).optional(),
      touch: z.object({ a: z.string(), b: z.string(), friction: z.number().optional().describe("Coefficient; absent: they slide freely"), from: FROM }).optional().describe("Two parts that may hit each other (ids or names); all others pass through"),
      limit: z.object({ joint: JOINT, min: z.number().nullable(), max: z.number().nullable() }).optional().describe("How far a joint may go, ° (mm) from the design; null for both: none"),
      mass: z.object({ part: z.string(), grams: z.number().nullable(), from: FROM }).optional().describe("A part's mass when it has no material; better: set the part's material (niulang_params)"),
      release: z.array(z.string()).optional().describe("Mates let go in the run (the design keeps them)"),
      keep: z.array(z.string()).optional().describe("Mates taken back"),
      hold: z.array(z.string()).optional().describe("Parts held still"),
      free: z.array(z.string()).optional().describe("Parts not held still any more"),
      change: z.object({ id: z.string(), drive: z.enum(["angle", "speed", "torque"]).optional(), value: COURSE.optional(), limit: z.number().nullable().optional(), top: z.number().nullable().optional(), stiffness: z.number().optional(), rest: z.number().optional(), damping: z.number().nullable().optional(), friction: z.number().nullable().optional(), from: z.string().nullable().optional() }).optional().describe("Other values for a motor, spring, damper or touching pair, by id"),
      remove: z.array(z.string()).optional().describe("Motors, springs, dampers, touching pairs to take away, by id"),
    },
    run: async (a, call) => (await call("motion.set", a as never)).text,
  },
  {
    name: "niulang_motion_run",
    method: "motion.run",
    description: "Run an assembly's motion and wait for the answer, usually a few seconds. The design doesn't change. If it is still running after four minutes this answers with how far it is; niulang_motion reads it later. stop: true stops the one running. Only one runs at a time.",
    input: { item: ASM, stop: z.boolean().optional() },
    run: async (a, call) => {
      if (a.stop) return (await call("motion.stop", {})).text;
      const at = { item: String(a.item) };
      let r = await call("motion.run", at);
      for (const t0 = Date.now(); r.job && (r.job.state === "running" || r.job.state === "stopping") && Date.now() - t0 < WAIT_MS; ) {
        await new Promise((ok) => setTimeout(ok, 300));
        r = await call("motion.get", at);
      }
      return r.text;
    },
  },
];
