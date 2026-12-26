/**
 * Guided first projects (D0540): the steps that go with an example that came with Qixi. A guide is played as a walkthrough
 * on the example's schematic, with the same card; what it adds is that a step can tell when it is done, from the program
 * and the live run, and that it opens the window it speaks of. Nothing of it is written into the cell. No model is asked.
 */
import type { CodeProgram, LiveState } from "./live-run.ts";
import type { Project } from "./model.ts";
import type { Anchor, Walkthrough } from "./overlays.ts";

/** When a step is done; none: the person says so with Next. */
export type GuideDone =
  | { when: "built" }
  /** A run plays. `changed`: of a program that isn't the example's any more. */
  | { when: "playing"; changed?: true }
  /** Current went through this part (over 1 mA). */
  | { when: "lit"; part: string }
  /** Somebody turned it, by a tenth of its range since the step came up. */
  | { when: "turned"; part: string }
  /** The servo's arm is where its pulses ask it to be. */
  | { when: "arrived"; part: string }
  | { when: "stopped" };

export interface GuideStep {
  title: string;
  text: string;
  /** The same for who can't build a program here (`GuidePlace.noBuild`), where the text speaks of what a build gave. */
  noBuild?: string;
  /** What to do, one thing a line. */
  bullets?: string[];
  /** The part it is about, by its reference designator, and others to light up. */
  at: string;
  also?: string[];
  open?: "code" | "breadboard" | "niulang";
  done?: GuideDone;
  /** Shown while it isn't done: what it waits for. */
  waits?: string;
}
export interface Guide { title: string; steps: GuideStep[] }

/** The id a guide has where walkthroughs are named by theirs. */
export const GUIDE_ID = "guide";

const TOOLS = "This step builds the program, so it needs the Arduino IDE's tools on your computer. Without them, press Next.";
const STOP: GuideStep = { title: "Stop", text: "Press Stop in the Code window. The run ends; the circuit and the program stay as you left them.", at: "A1", open: "code", done: { when: "stopped" }, waits: "Waiting for the run to stop" };
/** What runs for everybody: it comes built. */
const NEXT_BUILT = "Next: add the example Knob dimmer. It comes built, and its knob dims a light while it runs.";
/** What a person does to build: left out where they can't. */
const BUILDS = ["Open the Code window and press Build", "If a library is missing, Status names it, and Look up finds it", "Press Run: it saves, builds and starts again"] as const;
const BUILD: GuideStep = {
  title: "Build the program", text: "This program uses Arduino's Servo library, so it is built first.",
  bullets: [...BUILDS.slice(0, 2), TOOLS], at: "A1", open: "code", done: { when: "built" }, waits: "Waiting for a build without errors",
};

/** By the example's id (its README's `example`). */
export const GUIDES: Readonly<Record<string, Guide>> = {
  "blink": {
    title: "First project: Blink",
    steps: [
      { title: "What is here", text: "An Arduino Uno (A1) switches a light (D1) on and off. The resistor (R1) keeps the current small enough for both.", at: "D1", also: ["R1", "A1"] },
      { title: "Run it", text: "The program comes built, so it runs at once.", bullets: ["Open the Code window", "Press Run"], at: "A1", open: "code", done: { when: "playing" }, waits: "Waiting for the program to run" },
      { title: "See it blink", text: "The same circuit on a breadboard, as you would wire it. The light follows the run.", at: "D1", open: "breadboard", done: { when: "lit", part: "D1" }, waits: "Waiting for the assembly to be open and D1 to light up" },
      { title: "Make it faster", text: "delay(500) waits half a second. Shorter waits, faster blinks.", bullets: ["In the Code window, press Source", "Change both delay(500) to delay(100)", BUILDS[2], TOOLS], at: "A1", open: "code", done: { when: "playing", changed: true }, waits: "Waiting for your changed program to run" },
      STOP,
      { title: "Done", text: "You changed a program and saw what it does, without a wire in your hand. Next: add the example Knob servo, where a knob turns something.", noBuild: `You ran a program and watched the light follow it, without a wire in your hand. ${NEXT_BUILT}`, at: "D1" },
    ],
  },
  "knob-servo": {
    title: "First project: Knob and servo",
    steps: [
      { title: "What is here", text: "A knob (RV1) tells the Uno (A1) how far to turn a servo (M1). A buzzer (BZ1) plays a note that goes up with the angle.", at: "RV1", also: ["A1", "M1", "BZ1"] },
      BUILD,
      { title: "Run it", text: "Press Run in the Code window.", at: "A1", open: "code", done: { when: "playing" }, waits: "Waiting for the program to run" },
      { title: "Turn the knob", text: "In Niulang the breadboard's parts can be worked while the program runs.", bullets: ["Open the assembly in Niulang", "Drag the knob round"], at: "RV1", open: "niulang", done: { when: "turned", part: "RV1" }, waits: "Waiting for RV1 to be turned" },
      { title: "The arm follows", text: "The Uno reads the knob on A0 and sends pulses from D9. Their width says the angle, and the servo goes there no faster than its data sheet says.", at: "M1", also: ["A1"], done: { when: "arrived", part: "M1" }, waits: "Waiting for the arm to get there" },
      STOP,
      { title: "Done", text: "The knob, the program and the servo work together. Before you build it for real, read the cell's README: a bigger servo needs a supply of its own. Next: the example Knob arm, where the servo lifts a weight.", noBuild: `This example runs once its program is built. ${NEXT_BUILT}`, at: "M1" },
    ],
  },
  "knob-arm": {
    title: "First project: Knob arm",
    steps: [
      { title: "What is here", text: "The knob (RV1) turns a small servo (M1) as before. This time the servo lifts an arm with a weight, an assembly made in Niulang.", at: "M1", also: ["RV1", "A1"] },
      BUILD,
      { title: "Run it", text: "Press Run in the Code window. The program, the circuit and the arm run as one.", at: "A1", open: "code", done: { when: "playing" }, waits: "Waiting for the program to run" },
      { title: "Lift the weight", text: "The breadboard stands beside the arm in Niulang.", bullets: ["Open the assembly in Niulang", "Drag the knob on its breadboard"], at: "RV1", open: "niulang", done: { when: "turned", part: "RV1" }, waits: "Waiting for RV1 to be turned" },
      { title: "It gets there", text: "The heavier the weight, the harder the servo works and the more current it takes.", at: "M1", done: { when: "arrived", part: "M1" }, waits: "Waiting for the arm to get there" },
      STOP,
      { title: "Make it stall", text: "Give the arm more than the servo can lift, and see what it does.", bullets: ["In Niulang, choose Simulate… under Motion on the assembly's card", "Change the weight's 50 g to 250 and press Enter", "Run it again, and turn the knob until the arm is level"], at: "M1", open: "niulang" },
      { title: "Done", text: "A real servo mustn't be left stalled: it gets hot. The cell's README says where every figure is from.", at: "M1" },
    ],
  },
};

/** What a step is judged by. `shipped`: the hash of the example's own source. `from`: the knobs' places when the step came up. */
export interface GuideNow { program: Pick<CodeProgram, "sourceHash" | "buildState"> | undefined; live: LiveState | null; shipped: string | undefined; from: Readonly<Record<string, number>> }

const ARRIVED_DEG = 3;
const TURNED = 0.1;
const LIT_A = 0.001;

export function guideDone(d: GuideDone, n: GuideNow): boolean {
  const on = n.live?.status === "playing" || n.live?.status === "paused" ? n.live : null;
  switch (d.when) {
    case "built": return n.program?.buildState === "current";
    case "playing": return on?.status === "playing" && (!d.changed || (n.shipped !== undefined && on.sourceHash !== undefined && on.sourceHash !== n.shipped));
    case "lit": return (on?.parts[d.part]?.amps ?? 0) > LIT_A;
    case "turned": {
      const at = on?.parts[d.part]?.position, was = n.from[d.part];
      return at !== undefined && was !== undefined && Math.abs(at - was) >= TURNED;
    }
    case "arrived": {
      const s = on?.parts[d.part]?.servo;
      return !!s?.held && s.angle !== undefined && s.command !== undefined && Math.abs(s.angle - s.command) <= ARRIVED_DEG;
    }
    case "stopped": return !on;
  }
}

/** `own`: at one's own computer, as its owner. Elsewhere `noBuild` says why a step's program can't be built (`code.list`), if so. */
export interface GuidePlace { own: boolean; noBuild?: string | undefined }

/** The line on Arduino's tools as it is true here; none where there is nothing to do about them. */
const toolsLine = (at: GuidePlace | undefined, step: GuideStep): string[] =>
  !at || at.own ? [TOOLS] : at.noBuild ? [`${at.noBuild}.`, step.done?.when === "built" ? "Until it is built, this example can't run." : "Until then, press Next."] : [];

/** A guide as a walkthrough of this cell; a step whose part is gone points at the first part there is. */
export function guideWalkthrough(guide: Guide, project: Project, at?: GuidePlace): Walkthrough | undefined {
  const of = (ref: string): Anchor | undefined => {
    for (const s of Object.values(project.sheets)) for (const x of s.symbols) if (x.annotations.some((a) => a.reference === ref)) return { type: "symbol", id: x.uuid };
    return undefined;
  };
  const any = Object.values(project.sheets).flatMap((s) => s.symbols)[0];
  if (!any) return undefined;
  return {
    uuid: GUIDE_ID, title: guide.title,
    steps: guide.steps.map((s) => ({ title: s.title, text: (at && !at.own && at.noBuild && s.noBuild) || s.text, ...(s.bullets ? { bullets: s.bullets.flatMap((b) => (b === TOOLS ? toolsLine(at, s) : at && !at.own && at.noBuild && (BUILDS as readonly string[]).includes(b) ? [] : [b])) } : {}), anchor: of(s.at) ?? { type: "symbol" as const, id: any.uuid }, highlight: (s.also ?? []).flatMap((r) => of(r) ?? []) })),
  };
}
