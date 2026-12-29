/**
 * The agent tools for mates (Niulang D0039–D0042), part of NIULANG_TOOLS (tools.ts): the MCP server and
 * Zhinü's session register them like the others. AI first (Ben, 2026-11-26: "i want it ai first"): an agent
 * can do everything the draw-to-mate GUI does: hit-test points, propose with readings, keep its proposal
 * for the person, flip, change the gap, suggest what's left, and read the solve and the fit check in words.
 * An agent's mate is a proposal until a person keeps it (Zhinü D0041).
 */
import { formatSolve, type MateEndInput, MateType } from "@niulang/core";
import { z } from "zod";
import type { NiulangTool } from "./tools.ts";

const ASM = z.string().describe("The assembly: its cell id (e.g. ecc83-in-enclosure), assembly id or title. niulang_cells lists them.");
const END = z
  .union([
    z.object({ instance: z.string().describe("Instance id or alias in the assembly (e.g. board, enclosure); a part inside a sub-assembly: gearbox/gear-a, or its own name"), ref: z.string().describe("hole:<designator> (a board hole's axis), face:top / face:bottom (a board's faces), ref:<id> or a ref's name (its axis or plane), ref:<id>#end or '<name>#end' (the end face of an axis ref: a standoff's top)") }),
    z.object({ at: z.tuple([z.number(), z.number(), z.number()]).describe("A point in assembly mm (an arrow's end), hit-tested to a named end in code"), instance: z.string().optional() }),
  ])
  .describe("A mate end: by name ({instance, ref}) or by a point ({at, instance?})");
const TYPE = z.enum(MateType.options.filter((t) => t !== "ground") as [string, ...string[]]);
const RATIO = z.tuple([z.number().positive(), z.number().positive()]).optional().describe("gear, belt: the teeth (or pitch diameters) of the first end's wheel and the second's, e.g. [20, 40]. Never guess them: read them off the part, or ask");
const LEAD = z.number().positive().optional().describe("rack: mm the rack moves per turn of the pinion (π × its pitch diameter); screw: mm per turn (the pitch, for a single-start thread)");
const DRAFT = z.record(z.string(), z.unknown()).describe("A mate as niulang_mate_propose or niulang_mate_suggest returns it: { mate: 'coincident'|'distance'|'concentric'|'insert'|'angle'|'tangent'|'width'|'slot'|'gear'|'belt'|'rack'|'screw', title, a: {instance, ref}, b: {instance, ref}, flip?, offset?, angle?, a2?, b2?, ratio?, lead?, interface? }");

export const MATE_TOOLS: NiulangTool[] = [
  {
    name: "niulang_mates",
    method: "mates.get",
    description: "An assembly's mates and how they solve: fully placed, under-constrained (what each part can still do, in words: 'slide along z', 'turn about P5's axis') or over-constrained (which mates miss, by how many mm); which parts turn or move together (gears, belts, racks, screws, also inside sub-assemblies); proposals waiting for the person; the fit check on the solved positions.",
    input: { assembly: ASM },
    run: async ({ assembly }, call) => (await call("mates.get", { assembly: String(assembly) })).text,
  },
  {
    name: "niulang_mate_hit",
    method: "mate.hit",
    description: "Which named ends are at a point (assembly mm), on one instance or any: board holes, a board's top/bottom, standoff sides and tops, named faces. Code, never a guess; use it to turn a place you see (or an arrow's end) into an end.",
    input: { assembly: ASM, at: z.tuple([z.number(), z.number(), z.number()]), instance: z.string().optional() },
    run: async ({ assembly, at, instance }, call) => (await call("mate.hit", { assembly: String(assembly), at: at as [number, number, number], ...(instance ? { instance: String(instance) } : {}) })).text,
  },
  {
    name: "niulang_mate_propose",
    method: "mate.propose",
    description: "A dry run of a mate from one end (the part that moves) to another: its type from the geometry (hole/axis → axis concentric, pin into hole insert, face → face coincident, or distance if there's a gap, or angle), the other readings, a question when it's ambiguous (flush or keep the gap? which way round?), where the part would move, what's still free, and the fit check after. Nothing is written. Override with mate / flip / offset / angle. Mechanisms: gear and belt (two axes, ratio: teeth; flip = a ring gear / a crossed belt), rack (the pinion's axis onto the rack's face, lead), screw (two axes on one line, lead; flip = left-hand), tangent (a cylinder on a face or a cylinder; flip = inside), width (centred between two faces: to and to2; from and from2 the part's own two faces, or one axis), slot (a pin's axis onto a slot's two rounded ends: to and to2). A coupling only passes movement on: each wheel still needs its own shaft (concentric or insert).",
    input: { assembly: ASM, from: END, to: END, mate: TYPE.optional(), flip: z.boolean().optional(), offset: z.number().optional(), angle: z.number().optional(), ratio: RATIO, lead: LEAD, from2: END.optional().describe("width: the centred part's other face"), to2: END.optional().describe("width: the other of the two faces; slot: its other rounded end") },
    run: async (a, call) => {
      const p = await call("mate.propose", { assembly: String(a.assembly), from: a.from as MateEndInput, to: a.to as MateEndInput, ...(a.mate ? { mate: a.mate as "coincident" } : {}), ...(a.flip !== undefined ? { flip: !!a.flip } : {}), ...(a.offset !== undefined ? { offset: Number(a.offset) } : {}), ...(a.angle !== undefined ? { angle: Number(a.angle) } : {}), ...(a.ratio ? { ratio: a.ratio as [number, number] } : {}), ...(a.lead !== undefined ? { lead: Number(a.lead) } : {}), ...(a.from2 ? { from2: a.from2 as MateEndInput } : {}), ...(a.to2 ? { to2: a.to2 as MateEndInput } : {}) });
      return `${p.text}\nReadings: ${p.readings.map((r, i) => `${i + 1}. ${r.mate.mate}${r.mate.flip ? " (flipped)" : ""}: ${r.why}`).join(" ")}\nMate (pass to niulang_mate_add): ${JSON.stringify(p.mate)}`;
    },
  },
  {
    name: "niulang_mate_add",
    method: "mate.add",
    description: "Add a mate, with your reason. In Auto mode (the person's Agent changes setting, the default) it is kept and the parts move now; in Manual mode it is stored as your proposal (dashed on its row in the 3D window's Items) and the parts move only once the person keeps it. Give the mate from niulang_mate_propose or niulang_mate_suggest and a `reason` in words.",
    input: { assembly: ASM, mate: DRAFT, reason: z.string().describe("Why this mate, in words the person reads") },
    run: async ({ assembly, mate, reason }, call) => {
      const r = await call("mate.add", { assembly: String(assembly), mate: { ...(mate as object), reason: String(reason) } as never });
      return `${r.mate.state === "proposed" ? "Proposed" : "Kept"} ${r.mate.title} (${r.mate.id}).\n${r.text}`;
    },
  },
  {
    name: "niulang_mate_edit",
    method: "mate.edit",
    description: "Change one of your proposed mates: flip it, set the gap (offset, mm) or angle, a gear's teeth (ratio) or a screw's or rack's travel per turn (lead), change its type, suppress it. A person's kept mates aren't yours to change: propose another instead.",
    input: { assembly: ASM, mate: z.string().describe("Mate id or title"), flip: z.boolean().optional(), offset: z.number().optional(), angle: z.number().optional(), ratio: RATIO, lead: LEAD, type: TYPE.optional(), suppressed: z.boolean().optional() },
    run: async ({ assembly, mate, ...rest }, call) => (await call("mate.edit", { assembly: String(assembly), mate: String(mate), ...(rest as object) })).text,
  },
  {
    name: "niulang_mate_remove",
    method: "mate.remove",
    description: "Take back one of your proposed mates.",
    input: { assembly: ASM, mate: z.string() },
    run: async ({ assembly, mate }, call) => {
      const r = await call("mate.remove", { assembly: String(assembly), mate: String(mate) });
      return formatSolve(r.solve, r.mates);
    },
  },
  {
    name: "niulang_mate_suggest",
    method: "mate.suggest",
    description: "Mates for what's still free, worked out in code with a reason each (holes onto the standoffs their interfaces name; the board's bottom on a standoff top to fix the height; which holes already line up and need none). A dry run: propose the ones you agree with by niulang_mate_add.",
    input: { assembly: ASM },
    run: async ({ assembly }, call) => {
      const r = await call("mate.suggest", { assembly: String(assembly) });
      return `${r.text}${r.suggestions.length ? `\nMates: ${r.suggestions.map((s) => JSON.stringify(s.mate)).join("\n")}` : ""}`;
    },
  },
];
