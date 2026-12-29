/**
 * What an open breadboard does with a newer answer of the server (batch 46 item 5): the picture under a person's hands is
 * never swapped for another, and never passes for the schematic's when it isn't.
 */
import type { CodeProgram, WiringView } from "@zhinu/core";

export interface Change {
  /** What to say, in a sentence. */
  say: string;
  /** What differs, for the list under it. */
  differs: string[];
  /** Another arrangement than the one drawn, to draw at once on a yes. */
  next?: WiringView;
  /** Laying it out again would put it right. */
  mends?: boolean;
}

/** The parts' places and the wires' ends: what someone builds. Net names and who kept it aren't part of it. */
const built = (v: WiringView) => JSON.stringify([v.wiring.parts.map((p) => [p.ref, p.at, p.turn, p.params]), v.wiring.wires.map((w) => [w.colour, w.from.ref, w.from.point, w.to.ref, w.to.point])]);
const drawing = (v: WiringView) => JSON.stringify([v.wiring.parts, v.wiring.wires, v.parts]);
/** Nothing that is drawn differs but, in an assembly, where it stands. */
export const sameDrawing = (a: WiringView, b: WiringView): boolean => drawing(a) === drawing(b);
export const sameBuild = (a: WiringView | undefined, b: WiringView): boolean => !!a && built(a) === built(b);

/** The server's words for a wire on a leg (wiring.ts `readBack`): the circuit is right, that end isn't. */
const ON_A_LEG = /'s leg .*, where nothing takes a wire$/;
/** What is wrong with an arrangement as it is drawn. */
export function wrongWith(v: WiringView): Change | undefined {
  const d = v.differs ?? [];
  if (!d.length) return undefined;
  const head = d.every((x) => ON_A_LEG.test(x)) ? "The circuit is right, but not where these wires end" : "This isn't the schematic's circuit, don't build it";
  return { say: `${head}: ${d.length === 1 ? d[0] : `${d.length} differences`}`, differs: d, ...(v.mends ? { mends: true } : {}) };
}

/** `view`: draw this instead, the same build with newer names and values. `change`: what to say; none: all is right. */
export function newer(shown: WiringView, now: WiringView): { view?: WiringView; change?: Change } {
  if (sameBuild(shown, now)) {
    const change = wrongWith(now);
    return { ...(JSON.stringify(shown) === JSON.stringify(now) ? {} : { view: now }), ...(change ? { change } : {}) };
  }
  const by = now.wiring.saved?.by, who = by && (by.kind === "agent" ? by.model : by.id);
  return { change: { say: now.kept ? `${who ?? "Someone"} kept another arrangement: this one is out of date` : "The schematic has changed since this was laid out: this one is out of date", differs: [], next: now } };
}

/** Why this program can't play for want of Arduino's tools: one that is built already needs none. */
export const cannotPlay = (programs: { list: readonly CodeProgram[]; noBuild?: string }, name: string | undefined): string | undefined =>
  ["current", "old"].includes(programs.list.find((p) => p.name === name)?.buildState ?? "") ? undefined : programs.noBuild;
