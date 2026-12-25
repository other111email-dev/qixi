/** The agent tools of an assembly's walkthroughs (Niulang 0260), part of NIULANG_TOOLS (tools.ts). */
import { z } from "zod";
import type { NiulangTool } from "./tools.ts";

const ASM = z.string().describe("The assembly: its cell id or title. niulang_cells lists them.");
const V3 = z.tuple([z.number(), z.number(), z.number()]);
const STEP = {
  title: z.string().nullable().optional(),
  text: z.string().optional().describe("What the person does or sees. Only what the design, the knowledge base or the person says; leave it out otherwise"),
  bullets: z.array(z.string()).nullable().optional(),
  parts: z.array(z.string()).optional().describe("The parts it is about, by name or instance id; none: the whole assembly"),
  placed: z.array(z.string()).nullable().optional().describe("The parts already in place; left out: those of the steps before"),
  state: z.enum(["together", "apart", "exploded"]).optional().describe("together: where they belong; apart: its parts stand off from there; exploded: one of the assembly's exploded views"),
  direction: V3.nullable().optional().describe("apart: which way, in the assembly's directions"),
  distance: z.number().nullable().optional().describe("apart: mm, only for showing it; left out: chosen from the assembly's size"),
  exploded: z.string().nullable().optional().describe("Which exploded view (id or title)"),
  look: V3.nullable().optional().describe("The angle: a direction from the assembly to the eye, e.g. [1, -1, 1]. The whole assembly stays in view whatever it is"),
};
const WHICH = z.union([z.string(), z.number()]);

export const WALKTHROUGH_TOOLS: NiulangTool[] = [
  {
    name: "niulang_walkthrough",
    method: "walkthrough.set",
    description: "An assembly's walkthroughs in 3D: steps played like slides in its 3D view. With only `item`: read them, with what changed under each step since it was written (tell the person). Otherwise make or change one: `draft` proposes first steps from the mates and parts; `steps` replaces all of them; `add`, `edit`, `move`, `drop` one step; `title`; `remove` (only your own). Yours are proposed until the person keeps them. Never state an order of work, a torque, a tool or a fastener as fact unless the person or a cited source gave it: ask, or leave the text blank and say what is missing. Nothing here moves a part.",
    input: {
      item: ASM,
      walkthrough: z.string().optional().describe("Which one (id or title); left out: the only one, or a new one for draft / steps / title"),
      title: z.string().optional(),
      draft: z.boolean().optional(),
      steps: z.array(z.object(STEP)).optional(),
      add: z.object({ ...STEP, at: z.number().int().optional().describe("Which number it gets (1 = the first); left out: the last") }).optional(),
      edit: z.object({ ...STEP, step: WHICH.describe("Its id or number") }).optional().describe("Only what is given changes; null takes a value away"),
      move: z.object({ step: WHICH, to: z.number().int() }).optional(),
      drop: WHICH.optional().describe("A step to take away"),
      remove: z.boolean().optional(),
    },
    run: async (a, call) => {
      const { item, ...rest } = a;
      if (Object.entries(rest).every(([k, x]) => x === undefined || k === "walkthrough")) return (await call("walkthrough.get", { item: String(item) })).text;
      return (await call("walkthrough.set", a as never)).text;
    },
  },
  {
    name: "niulang_walkthrough_play",
    method: "walkthrough.play",
    description: "Play one of an assembly's walkthroughs in the person's Niulang window that shows it, from `step`. They step through it with Back and Next or the arrow keys; Esc stops it.",
    input: { item: ASM, walkthrough: z.string().optional().describe("Id or title; left out: the only one"), step: z.number().int().min(1).optional().describe("1 = the first") },
    run: async (a, call) => (await call("walkthrough.play", { item: String(a.item), ...(a.walkthrough ? { walkthrough: String(a.walkthrough) } : {}), ...(a.step ? { step: Number(a.step) - 1 } : {}) } as never)).text,
  },
];
