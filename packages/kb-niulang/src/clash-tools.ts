/**
 * The agent tools for the clash check (Niulang D0090–D0092), part of NIULANG_TOOLS (tools.ts). Words with the
 * numbers: what overlaps, by how many mm³ and how deep; what only touches (within the tolerance) is said
 * apart and is not a clash; over a motion, where contact begins and ends.
 */
import { formatClash } from "@niulang/core";
import { z } from "zod";
import type { NiulangTool } from "./tools.ts";

const ASM = z.string().describe("The assembly: its cell id, assembly id or title. niulang_cells lists them.");
const TRANSFORM = z.object({ translate: z.tuple([z.number(), z.number(), z.number()]), rotate: z.tuple([z.number(), z.number(), z.number(), z.number()]).describe("unit quaternion [x, y, z, w]") });

export const CLASH_TOOLS: NiulangTool[] = [
  {
    name: "niulang_clash",
    method: "clash.check",
    description: "Where the bodies of an assembly overlap (exact, OCCT common volume): each clash with its volume in mm³ and how deep it is; bodies touching face to face (within the assembly's tolerance, default 0.01 mm) are listed apart and are NOT clashes. Optional `transforms` (instance → placement) checks other positions than the stored ones, e.g. a frame of a drive.",
    input: { assembly: ASM, transforms: z.record(z.string(), TRANSFORM).optional().describe("Parts put somewhere else for this check, by name or instance id; one it doesn't know is refused"), tolerance: z.number().optional().describe("mm; default the assembly's") },
    run: async (a, call) => {
      const r = await call("clash.check", { assembly: String(a.assembly), mesh: false, ...(a.transforms ? { transforms: a.transforms as never } : {}), ...(typeof a.tolerance === "number" ? { tolerance: a.tolerance } : {}) });
      return r.text || formatClash(r);
    },
  },
  {
    name: "niulang_clash_sweep",
    method: "clash.sweep",
    description: "Clashes over a motion: drive an angle or distance mate (mate), or a part's free movement (instance, and motion: its index in niulang_mates' free list for that part, as in niulang_drive), from `from` to `to` in `count` steps (without from/to: the joint's stored limits, else the drive's defaults); or give `steps`, positions per step, as a drive reports them. Says per pair where it overlaps, the most overlap, first contact and where it comes clear (found by halving), and the time per step.",
    input: {
      assembly: ASM,
      mate: z.string().optional().describe("The angle / distance mate to drive (id or title)"),
      instance: z.string().optional().describe("Or an instance, to sweep its free movement (a turn about a pin with no angle mate)"),
      motion: z.number().int().nonnegative().optional(),
      from: z.number().optional(),
      to: z.number().optional(),
      count: z.number().int().optional().describe("Steps (default 31)"),
      steps: z.array(z.object({ value: z.number(), transforms: z.record(z.string(), TRANSFORM) })).optional(),
      label: z.string().optional(),
      unit: z.string().optional(),
    },
    run: async (a, call) => (await call("clash.sweep", a as never)).text,
  },
  {
    name: "niulang_clash_tolerance",
    method: "clash.settings",
    description: "Read or set the assembly's clash tolerance in mm (faces closer than this, or overlapping less, count as touching, not clashing). Setting it is recorded as yours.",
    input: { assembly: ASM, tolerance: z.number().optional() },
    run: async (a, call) => (await call("clash.settings", { assembly: String(a.assembly), ...(typeof a.tolerance === "number" ? { tolerance: a.tolerance } : {}) })).text,
  },
  {
    // The review lens (Niulang D0192–D0194, batch 22 item B): what the person sees when they press I.
    name: "niulang_review",
    method: "review.last",
    description: "What you (an agent) just did to a cell, as the person's review lens shows it (they press I in the 3D view: your new and changed faces tinted, Shift+I flips to Before): your run of changes since the person last changed it (count: only the newest few), the features added / changed / deleted, the bodies whose shape changed, parts added or moved in an assembly, and for an assembly your last clash check or sweep while the parts are still as they were (its clashing parts are lit when the person opens it). Use it after a run of changes to sum up for review, in your own words, what the person should look at. Reads only; the server forgets it on restart.",
    input: { item: z.string().describe("The cell (part or assembly): id or title"), count: z.number().int().positive().optional().describe("Only your newest N changes") },
    run: async (a, call) => (await call("review.last", { item: String(a.item), ...(typeof a.count === "number" ? { count: a.count } : {}) })).text,
  },
  {
    // Exploded views (batch 20 item D, Niulang D0172); here with the other assembly views' tools.
    name: "niulang_explode",
    method: "explode",
    description: "An assembly's exploded views (for seeing how it goes together, and for drawings): read them (only `assembly`), or set one: `auto` (mm) makes one from the parts' places (each part straight out from the middle, one step per part), `steps` replace its steps, `addStep` adds one, `title` renames, `remove` deletes it. A step: {instances: [ids or aliases], direction: [x,y,z], distance: mm, title?}; steps apply in order. Only how it's shown: the parts' places and mates don't change. The person shows / hides it with Shift+E in the 3D view, [ and ] step through it.",
    input: {
      assembly: ASM,
      view: z.string().optional().describe("Which exploded view (id or title); default the first, made if there's none"),
      title: z.string().optional(),
      auto: z.number().optional().describe("mm: make the steps from the parts' places"),
      steps: z.array(z.object({ instances: z.array(z.string()), direction: z.tuple([z.number(), z.number(), z.number()]), distance: z.number(), title: z.string().optional() })).optional(),
      addStep: z.object({ instances: z.array(z.string()), direction: z.tuple([z.number(), z.number(), z.number()]), distance: z.number(), title: z.string().optional() }).optional(),
      remove: z.boolean().optional(),
    },
    run: async (a, call) => (await call("explode", { ...(a as object), assembly: String(a.assembly) } as never)).text,
  },
];
