/**
 * Step cards (e9, D0493): the agent writes the steps as data and the chat draws the card (Where to probe / Show,
 * Previous · n of N · Next). One shape for every step-by-step answer: debug steps (one probe pair a step), the one
 * step of show_probe, and explaining (arrows, circles, highlights). Kept with the cell as a walkthrough (D0193) with
 * `kind`, step `bullets` and `marks`; checked before it's shown: every pin is resolved by the server and a wrong one
 * comes back as an error for the agent to fix. The card comes from the tool's result, never from the answer's text
 * (e12, D0494): `[step card <cell>#<id>]` at the end of the result is what the chat draws it from.
 */
import { type Anchor, expectedText, stepCardTag, OverlayColor, ProbeExpected, ProbeInstrument, type StepEnd, type StepMark, type WalkthroughStep } from "@zhinu/core";
import { z } from "zod";
import type { ToolContext, ToolDef } from "./tools.ts";

export { STEP_CARD_RE, stepCardTag } from "@zhinu/core";

const Target = z.string().describe('A pin (J1.A9), a test point (TP3), a net (GND), or a part for circles and highlights; in another open cell of the system as "<cell>/J3.1"');
const PadKey = z.string().regex(/^.+\.[^.]+$/, "a board pad as refdes.pad, e.g. U3.7");

export const MarkInput = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("probe"),
    red: Target,
    black: Target.optional().describe("Usually the reference (GND); omit for a single probe"),
    instrument: ProbeInstrument.describe("What the meter is set to"),
    expected: ProbeExpected.optional().describe("Reading on a good unit: value with tolerance (fraction) or min/max, and unit"),
    conditions: z.array(z.string()).default([]).describe('When it holds, e.g. "USB plugged in"'),
    label: z.string().optional(),
    red_pad: PadKey.optional(),
    black_pad: PadKey.optional(),
    together: z.boolean().optional().describe("Only when this step really measures several pairs at the same time"),
  }),
  z.object({ type: z.literal("arrow"), from: Target, to: Target, label: z.string().optional(), color: OverlayColor.optional() }),
  z.object({ type: z.literal("circle"), at: Target, label: z.string().optional(), color: OverlayColor.optional() }),
  z.object({ type: z.literal("highlight"), at: Target, label: z.string().optional(), color: OverlayColor.optional() }),
]);
export type MarkInput = z.infer<typeof MarkInput>;

export const StepInput = z.object({
  title: z.string(),
  text: z.string().describe("A sentence or two: what to do in this step"),
  bullets: z.array(z.string()).default([]).describe('What each reading means and where to go next ("about 5 V: go to step 2", "0 V: check the cable")'),
  marks: z.array(MarkInput).default([]),
});
export type StepInput = z.infer<typeof StepInput>;

const targetsOf = (m: MarkInput): string[] => (m.type === "probe" ? [m.red, ...(m.black ? [m.black] : [])] : m.type === "arrow" ? [m.from, m.to] : [m.at]);

/**
 * Resolve, check and keep a plan; show its step `show` (1 = the first; 0: don't). Throws with every problem at once
 * (wrong pins, a probe on a many-pin part, several probe pairs in one step) so the agent fixes them in one go.
 */
export async function makeSteps(ctx: ToolContext, plan: { title: string; kind: "debug" | "probe" | "explain"; steps: StepInput[]; show: number; why?: string }): Promise<{ id: string; cell: string; shown?: { step: number; of: number; places: { cell: string; page?: string; side?: string; what: string }[]; closed: string[] } }> {
  if (!(await ctx.project())) throw new Error("No cell is open. Use list_cells and open_cell first (or ask the user to open one in Zhinü).");
  const targets = [...new Set(plan.steps.flatMap((s) => s.marks.flatMap(targetsOf)))];
  const { ends } = await ctx.call("steps.resolve", { targets });
  const got = new Map(ends.map((e) => [e.target, e]));
  const problems: string[] = [];
  const end = (t: string, pad?: string): StepEnd | undefined => {
    const r = got.get(t);
    if (!r || !r.ok) return void problems.push(`${t}: ${r && !r.ok ? r.error : "not resolved"}`);
    return { ...r.end, ...(pad ? { board: { type: "pad" as const, key: pad } } : {}) };
  };
  const probeEnd = (t: string, pad?: string): StepEnd | undefined => {
    const e = end(t, pad);
    if (e && e.anchor.type !== "pin" && e.anchor.type !== "net") return void problems.push(`${t}: a probe goes on a pin (U3.7), a test point (TP3) or a net (GND), not a whole ${e.anchor.type === "symbol" ? "part with several pins" : e.anchor.type}`);
    return e;
  };
  const steps: WalkthroughStep[] = [];
  for (const [i, s] of plan.steps.entries()) {
    const marks: StepMark[] = [];
    for (const m of s.marks) {
      if (m.type === "probe") {
        const red = probeEnd(m.red, m.red_pad), black = m.black ? probeEnd(m.black, m.black_pad) : undefined;
        if (red && (black || !m.black)) marks.push({ type: "probe", red, ...(black ? { black } : {}), instrument: m.instrument, conditions: m.conditions, ...(m.expected ? { expected: m.expected } : {}), ...(m.label ? { label: m.label } : {}), ...(m.together ? { together: true } : {}) });
      } else if (m.type === "arrow") {
        const from = end(m.from), to = end(m.to);
        if (from && to) marks.push({ type: "arrow", from, to, ...(m.label ? { label: m.label } : {}), ...(m.color ? { color: m.color } : {}) });
      } else {
        const at = end(m.at);
        if (at) marks.push({ type: m.type, at, ...(m.label ? { label: m.label } : {}), ...(m.color ? { color: m.color } : {}) });
      }
    }
    // Ben: "reduce to bare minimum number of probes … only for more niche debug where you need multiple probe pairs simultaneously".
    const pairs = s.marks.filter((m) => m.type === "probe");
    if (pairs.length > 1 && !pairs.every((m) => m.type === "probe" && m.together)) problems.push(`step ${i + 1} ("${s.title}") has ${pairs.length} probe pairs: show one pair a step (split it), or set together: true on each when they really are measured at the same time`);
    if (plan.kind !== "explain" && !pairs.length) problems.push(`step ${i + 1} ("${s.title}") has no probe pair: debug steps say where to measure (or use kind "explain" with arrows, circles, highlights)`);
    const home = marks.flatMap((m) => (m.type === "probe" ? [m.red, ...(m.black ? [m.black] : [])] : m.type === "arrow" ? [m.from, m.to] : [m.at]));
    const anchor: Anchor | undefined = (home.find((e) => !e.cell) ?? home[0])?.anchor;
    if (!anchor && !problems.length) problems.push(`step ${i + 1} ("${s.title}") has no marks: give it at least one (a probe pair, an arrow, a circle or a highlight)`);
    steps.push({ anchor: anchor ?? { type: "net", name: "?" }, title: s.title, text: s.text, highlight: [], ...(s.bullets.length ? { bullets: s.bullets } : {}), marks });
  }
  if (problems.length) throw new Error(`Nothing was shown or kept; fix these and call again:\n- ${problems.join("\n- ")}`);
  const r = await ctx.call("dispatch", { commands: [{ type: "walkthrough.create", args: { title: plan.title, kind: plan.kind, steps } }] as never, why: plan.why ?? `steps "${plan.title}"` });
  const id = r.created[0]!;
  if (plan.show <= 0) return { id, cell: (await ctx.call("steps.get", { walkthrough: id })).cell };
  const shown = await ctx.call("steps.show", { walkthrough: id, step: plan.show });
  return { id, cell: shown.cell, shown };
}

const where = (shown: Awaited<ReturnType<typeof makeSteps>>["shown"]) => {
  if (!shown) return "";
  const places = shown.places.map((p) => `${p.what} on ${p.cell}${p.page ? ` page ${p.page}` : ""}${p.side ? ` (${p.side} side)` : ""}`);
  return ` Showing step ${shown.step} of ${shown.of} (${places.join("; ")}): only its marks are up, earlier probes are gone.${shown.closed.length ? ` ${shown.closed.join(", ")} isn't open yet: the person's window opens it.` : ""}`;
};

const CARD_LINE = "The step card (each step with Where to probe, and Previous · n of N · Next) is drawn in the chat where you called this, from this result: don't repeat the steps or the probe places in your text; a sentence of explanation before the call is enough.";

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string>): ToolDef => ({ name, description, input: z.object(shape) as unknown as z.ZodObject<z.ZodRawShape>, run: run as ToolDef["run"] });

export const STEP_TOOLS: ToolDef[] = [
  tool(
    "make_steps",
    `Answer step by step with a step card in the chat: USE THIS whenever the person says something doesn't work ("help, the LED doesn't light", "no output", "it gets hot") or asks where or how to measure something: kind "debug", one probe pair a step (red and black on real pins), what each reading means in the bullets and which step to go to next. Also for explaining how a circuit works step by step: kind "explain", with arrows, circles and highlights instead of probes. The person clicks Where to probe (or Show) per step, or Previous / Next; only that step's marks are shown, on the schematic and the layout, in the windows they have open (others open and close per step). Every target is checked before anything is shown: a wrong pin comes back as an error to fix. Kept with the cell. Write your explanation first, then call this. Starting new steps takes the old probes away. ${CARD_LINE}`,
    {
      title: z.string(),
      kind: z.enum(["debug", "explain"]).default("debug"),
      steps: z.array(StepInput).min(1),
      show: z.number().int().min(0).default(1).describe("The step to show now (1 = the first; 0: only make the card)"),
      why: z.string().optional(),
    },
    async ({ title, kind, steps, show, why }, ctx) => {
      const r = await makeSteps(ctx, { title, kind, steps, show, ...(why ? { why } : {}) });
      return `Steps "${title}" made: ${steps.length} step${steps.length === 1 ? "" : "s"} (id ${r.id}), kept with ${r.cell}.${where(r.shown)} ${CARD_LINE} ${stepCardTag(r.cell, r.id)}`;
    },
  ),
];

/** show_probe as a one-step card (e12 layer 1): the same card, one step, so a quick "where do I probe R1?" gets its button. */
export async function showProbeStep(ctx: ToolContext, a: { red: string; black?: string | undefined; instrument: z.infer<typeof ProbeInstrument>; expected?: z.infer<typeof ProbeExpected> | undefined; conditions: string[]; note?: string | undefined; red_pad?: string | undefined; black_pad?: string | undefined; why?: string | undefined }): Promise<string> {
  const title = `Probe ${a.red}${a.black ? ` / ${a.black}` : ""}`;
  const step: StepInput = {
    title,
    text: a.note ?? `Meter on ${a.instrument.replace(/_/g, " ")}${a.conditions.length ? `, ${a.conditions.join(", ")}` : ""}.`,
    bullets: [],
    marks: [{ type: "probe", red: a.red, ...(a.black ? { black: a.black } : {}), instrument: a.instrument, conditions: a.conditions, ...(a.expected ? { expected: a.expected } : {}), ...(a.red_pad ? { red_pad: a.red_pad } : {}), ...(a.black_pad ? { black_pad: a.black_pad } : {}), ...(a.note ? { label: a.note } : {}) }],
  };
  const r = await makeSteps(ctx, { title, kind: "probe", steps: [step], show: 1, ...(a.why ? { why: a.why } : {}) });
  const exp = expectedText(a.expected);
  return `Showing the red probe on ${a.red}${a.black ? ` and the black on ${a.black}` : ""} (${a.instrument}${exp ? `, expect ${exp}` : ""}${a.conditions.length ? `, ${a.conditions.join(", ")}` : ""}).${where(r.shown)} ${CARD_LINE} ${stepCardTag(r.cell, r.id)}`;
}
