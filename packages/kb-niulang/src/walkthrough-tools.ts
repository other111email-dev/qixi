/** The agent tools of an assembly's walkthroughs (Niulang 0260), part of NIULANG_TOOLS (tools.ts). */
import { z } from "zod";
import type { NiulangTool } from "./tools.ts";

const ASM = z.string().describe("The assembly: its cell id or title. niulang_cells lists them.");
const V3 = z.tuple([z.number(), z.number(), z.number()]);
const STEP = {
  title: z.string().nullable().optional().describe("A few words: the part, or what is done"),
  text: z.string().optional().describe("What the person does or sees. Only what the design, the knowledge base or the person says; leave it out otherwise"),
  bullets: z.array(z.string()).nullable().optional(),
  parts: z.array(z.string()).optional().describe("The parts that go in at this step, by name or instance id. None: a step that only shows what there is by then"),
  placed: z.array(z.string()).nullable().optional().describe("Leave it out: what is in place follows from the steps before. In the first step only: parts that stand there from the start, when the walkthrough begins in the middle"),
  state: z.enum(["together", "apart", "exploded"]).optional().describe("build: leave it out (exploded only after the last part). explain: together, its parts lit where they belong; apart, they stand off from there; exploded, one of the assembly's exploded views"),
  direction: V3.nullable().optional().describe("The side its parts come in from, in the assembly's directions: [0, 0, 1] from above. Left out: a free side is looked for"),
  distance: z.number().nullable().optional().describe("mm, how far off they wait before going in; leave it out: clear of what is there"),
  exploded: z.string().nullable().optional().describe("Which exploded view (id or title)"),
  look: V3.nullable().optional().describe("The angle: a direction from the assembly to the eye, e.g. [1, -1, 1]. The whole assembly stays in view whatever it is"),
};
const WHICH = z.union([z.string(), z.number()]);

export const WALKTHROUGH_TOOLS: NiulangTool[] = [
  {
    name: "niulang_walkthrough",
    method: "walkthrough.set",
    description: `An assembly's walkthroughs in 3D: steps played like slides in its 3D view. With only \`item\`: read them (none yet: the names of its parts), with what changed under each step since it was written (tell the person). Otherwise make or change one: \`draft\` makes a new one from the mates and parts, whose words you then rewrite (they only name the mates); \`steps\` replaces all steps of \`walkthrough\`, or makes a new one when that is left out; \`add\`, \`edit\`, \`move\`, \`drop\` one step; \`title\`; \`remove\` (only your own). Yours are proposed until the person keeps them. **It builds up** (order "build", unless you say otherwise): Qixi lays every part out beside the assembly; at its step a part goes to just off its place and then in, by itself; Back takes it out again. So write the order somebody would build in: first the part everything else goes onto, then one part per step (equal parts that go in the same way together), each onto something already there and before whatever would shut it in; the finished thing only at the end. Good: an opening step without parts (they lie side by side), the base, one step per part, a last step without parts for the finished thing. Every part belongs in a step. A whole list of \`steps\` in an order that can't be built is refused, with the reason by step (a way in that others shut, a part in no step); a part that nothing there holds yet is only marked: read niulang_mates first, or start from \`draft\`. Order "explain" shows the finished assembly and lights a step's parts: only when the person wants to know what the parts are or do, not how it goes together. A step whose part can't go straight in from any side is kept and marked DOESN'T FIT: first try another order or \`direction\`; if the order is right (it is turned, bent or put together on its way in), leave the mark and say in the step's text what stops it and that how it goes in isn't known, unless something says how. The order you choose is shown as proposed, not checked; if nothing recorded gives it, tell the person it is your reading. Never state a torque, a tool or a fastener as fact unless the person or a cited source gave it: ask, or say in the step what the design doesn't say. Nothing here moves a part.`,
    input: {
      item: ASM,
      walkthrough: z.string().optional().describe("Which one (id or title); left out: the only one, or a new one for draft / steps / title"),
      title: z.string().optional(),
      order: z.enum(["build", "explain"]).optional().describe("build: how it goes together (new ones are); explain: what the finished assembly is"),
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
