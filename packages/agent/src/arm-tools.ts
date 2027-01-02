/** An agent's tool for what a cell's servos turn in a live run (Q0066): the same methods Motion's rows and the Code view use. */
import { type LiveState, type ServoArmView } from "@zhinu/core";
import { z } from "zod";
import type { ToolContext, ToolDef } from "./tools.ts";

const text = (servos: ServoArmView[]): string =>
  servos.length ? servos.map((s) => `${s.text}${s.arm ? ` (assembly ${s.arm.assembly}, joint ${s.arm.joint}${s.motor ? "" : `, zero ${s.arm.zero}`}, way ${s.arm.way}; set by ${s.arm.by.kind === "agent" ? s.arm.by.model : s.arm.by.id}, ${s.arm.at.slice(0, 10)})` : ""}${s.data.source ? ` Its figures are from: ${s.data.source}.` : ""}${s.missing.length && !s.arm ? ` To turn one it needs: ${s.missing.map((f) => `${f.key} (${f.words}, like ${f.form})`).join(", ")}.` : ""}`).join("\n") : "This schematic has no servo and no DC motor.";

const shape = {
  ref: z.string().optional().describe("The servo or DC motor, e.g. M1; left out: what each turns now"),
  assembly: z.string().optional().describe("The assembly's cell id in Niulang (niulang_cells lists them)"),
  joint: z.string().optional().describe("Its joint, by id or name (niulang_motion lists them)"),
  zero: z.number().optional().describe("The servo's angle (deg) at which the joint stands as designed; default: as it is now, else 0. Not for a DC motor"),
  way: z.union([z.literal(1), z.literal(-1)]).optional().describe("1: a rising servo angle, or a DC motor turning forward, turns the joint its plus way; -1: the other way"),
  remove: z.boolean().optional().describe("It turns nothing any more"),
  figures: z.record(z.string(), z.string()).optional().describe('For a servo only: figures its part lacks, as its field writes them: {"torque": "4.8:0.127,6:0.147" (V : N·m at which it stalls), "stall": "4.8:0.7,6:0.8" (V : A), "speed": "4.8:0.12,6:0.10" (V : s for 60 deg), "rest": "6m", "moving": "120m", "dead": "10u" (dead band, s), "pulse": "900u:2100u", "angle": "0:120"}. Only what a data sheet or a person says, never a guess'),
  source: z.string().optional().describe("Where those figures are from: the data sheet and its page, or who gave them"),
};
type Args = z.infer<z.ZodObject<typeof shape>>;

export const ARM_TOOLS: ToolDef[] = [{
  name: "servo_arm",
  description: "Let a servo or a DC motor of the open schematic turn a joint of a Niulang assembly in the live run: Say it once; it is kept with the cell. Then live_run start moves both. A servo: the program sets its angle, the arm's weight slows or stalls it, and the current that takes goes back into the circuit; the answer says in words what happened (reached, slowed, stalled, by how much); live_waveforms has angle(M1), command(M1), torque(M1) and I(M1). A figure it lacks is asked for (`figures`, `source`). A DC motor: the joint turns at the motor's speed without end and only follows, so what it weighs or touches doesn't slow the motor (give that in the part's fields Load torque and Load inertia); live_waveforms has speed(M1) and I(M1). It has no `zero` and takes no `figures`: its numbers are the part's own fields (Rated voltage, No-load speed, No-load current, Stall current, Stall torque, and Figures from for the source), set with set_field. For both: look figures up in a data sheet or ask the person.",
  input: z.object(shape) as unknown as ToolDef["input"],
  run: (async (a: Args, ctx: ToolContext) => {
    const now = (await ctx.call("arms.get", {})).servos;
    if (a.ref === undefined) return text(now);
    const was = now.find((s) => s.ref === a.ref)?.arm, assembly = a.assembly ?? was?.assembly, joint = a.joint ?? (a.assembly === undefined || a.assembly === was?.assembly ? was?.joint : undefined);
    const about = a.assembly !== undefined || a.joint !== undefined || a.zero !== undefined || a.way !== undefined;
    if (about && !a.remove && (!assembly || !joint)) throw new Error("Give the assembly and its joint");
    const arm = a.remove ? null : about ? { assembly: assembly!, joint: joint!, zero: a.zero ?? was?.zero ?? 0, way: a.way ?? was?.way ?? (1 as const) } : undefined;
    return text((await ctx.call("arms.set", { ref: a.ref, ...(arm === undefined ? {} : { arm }), ...(a.figures ? { figures: a.figures } : {}), ...(a.source ? { source: a.source } : {}) })).servos);
  }) as ToolDef["run"],
}];

/** What the arms do in a run, for `liveText`. */
export const armsText = (s: LiveState): string[] => {
  const arms = Object.entries(s.parts).filter(([, p]) => p.servo?.arm), n = (x: number) => `${Math.round(x) || 0}`;
  const at = (s.assemblies ?? []).flatMap((a) => (a.where ? [`${a.title} is at (${a.where.at.map(n).join(", ")}) mm in its world, its front ${n(Math.abs(a.where.heading)) === "0" ? "along x" : `turned ${n(Math.abs(a.where.heading))}° to the ${a.where.heading > 0 ? "left" : "right"} of x`}, going ${n(a.where.speed)} mm/s.`] : []));
  return arms.length ? [...at, `Arms: ${arms.map(([ref, p]) => `${ref} turns ${s.assemblies?.find((x) => x.assembly === p.servo!.arm!.assembly)?.title ?? p.servo!.arm!.assembly} (${p.servo!.arm!.joint}), ${p.servo!.arm!.words}`).join("; ")}`, ...(s.events?.length ? ["What happened to them:", ...s.events.map((e) => `  ${e.t.toFixed(2)} s  ${e.ref} ${e.text}`)] : [])] : at;
};
