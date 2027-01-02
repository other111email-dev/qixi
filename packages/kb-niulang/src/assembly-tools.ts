/**
 * The agent tools for making assemblies and driving joints (Niulang D0086–D0089; batch 16 items 1 and 2), part
 * of NIULANG_TOOLS (tools.ts): the MCP server and Zhinü's session register them like the others. AI first: from
 * the chat, "make two plates and put them in an assembly" is niulang_feature_add (or niulang_pad) twice, then
 * niulang_assembly_create; "open it to 60°" is niulang_drive.
 */
import type { DriveAnswer } from "@niulang/core";
import { z } from "zod";
import { alsoText } from "@zhinu/core";
import type { NiulangTool } from "./tools.ts";

const ASM = z.string().describe("The assembly: its cell id, assembly id or title. niulang_cells lists them.");
const PART = z.string().describe("A part's cell id (or title): a mechanical part, a board or another assembly. niulang_cells lists them.");

const r = (v: number) => +v.toFixed(3);

/** A drive answer in words, with the per-step table an agent can check (value, holds, what moved). */
export function formatDrive(a: DriveAnswer): string {
  const d = a.drive;
  const lines = [a.text, `Driven: ${d.label} (${d.kind}), now ${r(d.value)}${d.unit}, limits ${r(d.min)}–${r(d.max)}${d.unit} (${d.limits}).`];
  if (a.steps.length) {
    lines.push("Steps:");
    for (const s of a.steps) lines.push(`  ${r(s.value)}${d.unit}: ${s.holds ? "holds" : `doesn't hold (${s.misses.join("; ") || "value missed"})`}${s.moved.length ? `; ${s.moved.map((m) => `${m.alias} ${r(m.mm)} mm, ${r(m.deg)}°`).join("; ")}` : ""}`);
  }
  return lines.join("\n");
}

const V3 = z.tuple([z.number(), z.number(), z.number()]);
export const ASSEMBLY_TOOLS: NiulangTool[] = [
  {
    name: "niulang_assembly_create",
    method: "assembly.create",
    description: "Make an assembly from parts (they must exist: make them first with niulang_pad or niulang_feature_add on a new cell id). Each part is placed beside the ones before it, never on top; then mate them where they go (niulang_mate_propose, niulang_mate_add). Shows in Niulang's Items at once. A bought part with several bodies that move, or that comes with other parts (Niulang 0229: the solenoid with its plunger and its PHR-2 plug): give id = its existing cell (a library cell id works), list its own bodies as {body} (each where it was modelled) and the parts it comes with as {item, supplied: true} (no line of the parts list). What is a cell of its own (Q0067): what one would buy, make or count on its own; so parts made separately are each a cell and the assembly's cell holds only the assembly, while a bought part that moves inside (a potentiometer, a servo) is one cell with several bodies. A quick sketch may keep everything in one cell.",
    input: { title: z.string().describe("The assembly's name, e.g. 'Hinge'"), id: z.string().optional().describe("Cell id (lowercase, dashes); default from the title. An existing cell with no assembly view yet (e.g. a library cell) gets one in its own folder"), parts: z.array(z.object({ item: PART.optional(), qty: z.number().int().positive().optional(), body: z.string().optional().describe("One of the cell's own bodies (id or title), when id names an existing cell"), supplied: z.boolean().optional().describe("Supplied with the cell (comes inside the bought part): no line of the parts list") })).describe("The parts, each with how many (default 1)"), project: z.string().optional().describe("The project folder it goes in; default the project its parts share, else its own") },
    run: async ({ title, id, parts, project }, call) => {
      const r = await call("assembly.create", { title: String(title), ...(id ? { id: String(id) } : {}), ...(project ? { project: String(project) } : {}), parts: (parts as { item?: string; qty?: number; body?: string; supplied?: boolean }[]).map((p) => ({ ...(p.item ? { item: String(p.item) } : {}), ...(p.qty ? { qty: Number(p.qty) } : {}), ...(p.body ? { body: String(p.body) } : {}), ...(p.supplied ? { supplied: true } : {}) })) });
      return r.text + alsoText(r);
    },
  },
  {
    name: "niulang_assembly_add",
    method: "assembly.add",
    description: "Add a part to an assembly (qty instances, default 1), placed beside what's there. body: place one of the assembly cell's own bodies instead (where it was modelled; Niulang 0229). supplied: the part comes with the cell (no line of the parts list).",
    input: { assembly: ASM, item: PART.optional(), qty: z.number().int().positive().optional(), body: z.string().optional().describe("One of the assembly cell's own bodies (id or title)"), supplied: z.boolean().optional() },
    run: async ({ assembly, item, qty, body, supplied }, call) => (await call("assembly.add", { assembly: String(assembly), ...(item ? { item: String(item) } : {}), ...(qty ? { qty: Number(qty) } : {}), ...(body ? { body: String(body) } : {}), ...(supplied ? { supplied: true } : {}) })).text,
  },
  {
    name: "niulang_assembly_supplied",
    method: "assembly.supplied",
    description: "Mark a part in an assembly as supplied with the cell (it comes inside the bought part, like the plug on a solenoid's leads: no line of the parts list), or not (supplied false: bought on its own). By instance id or alias, or a cell id (all its instances). Niulang 0229.",
    input: { assembly: ASM, instance: z.string(), supplied: z.boolean() },
    run: async ({ assembly, instance, supplied }, call) => (await call("assembly.supplied", { assembly: String(assembly), instance: String(instance), supplied: !!supplied })).text,
  },
  {
    name: "niulang_assembly_place",
    method: "assembly.place",
    description: "Put a placed part where you say (Niulang 0270): its zero at `at` (assembly mm), turned about the fixed x, y, z axes (°). Use mates for parts that belong together; this is for things that just stand somewhere, such as the ramps and boxes of a world.",
    input: { assembly: ASM, instance: z.string().describe("Instance id or alias"), at: V3.optional(), turn: V3.optional().describe("°, about fixed x, then y, then z") },
    run: async (a, call) => (await call("assembly.place", a as never)).text,
  },
  {
    name: "niulang_assembly_shape",
    method: "assembly.shape",
    description: "Put a simple shape into an assembly in one call (Niulang 0270): a box, ramp, wall or cylinder, made as an ordinary part, placed, and set in the assembly's Motion as held still, or loose when it has grams. For a world a car drives in: create: true makes the assembly, then add ramps and boxes, then its floor with niulang_motion_setup. A shape's zero is the middle of its underside; a ramp rises along +x. Never invent a mass or friction: ask or give the source in from; without friction things slide freely.",
    input: {
      assembly: ASM, create: z.boolean().optional().describe("Make the assembly, with this title, if it isn't there"), project: z.string().optional(),
      shape: z.discriminatedUnion("type", [z.object({ type: z.enum(["box", "ramp"]), size: V3.describe("mm along x, along y, up") }), z.object({ type: z.literal("wall"), length: z.number(), height: z.number(), thick: z.number() }), z.object({ type: z.literal("cylinder"), radius: z.number(), height: z.number() })]),
      title: z.string().optional(), at: V3.optional().describe("Assembly mm; absent: beside the others"), turn: V3.optional().describe("°, about fixed x, then y, then z"),
      grams: z.number().optional().describe("Loose, with this mass; absent: it stands still"), friction: z.number().optional(), from: z.string().optional().describe("Where mass and friction come from"),
    },
    run: async (a, call) => (await call("assembly.shape", a as never)).text,
  },
  {
    name: "niulang_assembly_mirror",
    method: "assembly.mirror",
    description: "Mirror parts of an assembly across a plane (Niulang 0240): each named instance gets a second one at its mirrored place; the first stays. plane: {normal, origin?} in assembly mm, or {instance, ref}: a flat face of an instance, by name. copy 'opposite' (default for a part) places the part's opposite hand: a new cell whose bodies are mirrored copies and follow the part when it changes (made once, used again). copy 'same' (default for library cells, boards and assemblies) places the same part turned to the mirrored place: right for a part that looks the same mirrored, and one line of the parts list. If the part is symmetric (a screw, a plain plate), choose 'same'. The new ones have no mates.",
    input: { assembly: ASM, instances: z.array(z.string()).describe("Instances by id or alias"), plane: z.union([z.object({ normal: z.tuple([z.number(), z.number(), z.number()]), origin: z.tuple([z.number(), z.number(), z.number()]).optional() }), z.object({ instance: z.string(), ref: z.string() })]), copy: z.enum(["opposite", "same"]).optional() },
    run: async ({ assembly, instances, plane, copy }, call) => (await call("assembly.mirror", { assembly: String(assembly), instances: (instances as string[]).map(String), plane: plane as never, ...(copy ? { copy: copy as "same" } : {}) })).text,
  },
  {
    name: "niulang_assembly_remove",
    method: "assembly.remove",
    description: "Take one instance out of an assembly (by instance id or alias, or a part's cell id), with the mates that used it. A part held by mates a person kept is theirs to take out.",
    input: { assembly: ASM, instance: z.string() },
    run: async ({ assembly, instance }, call) => (await call("assembly.remove", { assembly: String(assembly), instance: String(instance) })).text,
  },
  {
    name: "niulang_drive",
    method: "drive",
    description: "Drive a joint of an assembly and say what happens: an angle or distance mate (mate), or a part's free movement (instance, and motion: its index in niulang_mates' free list for that part). Give value for one position, or from/to/steps for a sweep (each step solved from the last, so it never jumps): per step whether every mate holds and how far each part moved. min/max set the limits (e.g. 0–60° for scissors) and are stored on the joint (the slider's From/To, and niulang_clash_sweep's default range), as yours. Nothing else is written: a person keeps a position (\"Keep this angle\" in Niulang).",
    input: { assembly: ASM, mate: z.string().optional().describe("An angle or distance mate's id or title"), instance: z.string().optional().describe("Or an instance, to drive its free movement (a gear turns every gear meshed with it; a part inside a sub-assembly: gearbox/gear-a)"), motion: z.number().int().nonnegative().optional(), value: z.number().optional(), from: z.number().optional(), to: z.number().optional(), steps: z.number().int().positive().optional(), min: z.number().optional(), max: z.number().optional() },
    run: async (a, call) => {
      const num = (k: string) => (a[k] !== undefined ? { [k]: Number(a[k]) } : {});
      return formatDrive(await call("drive", { assembly: String(a.assembly), ...(a.mate ? { mate: String(a.mate) } : {}), ...(a.instance ? { instance: String(a.instance) } : {}), ...num("motion"), ...num("value"), ...num("from"), ...num("to"), ...num("steps"), ...num("min"), ...num("max") }));
    },
  },
];
