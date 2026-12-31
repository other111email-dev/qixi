/** The Code window's words, apart from React so tests read them. */
import { cameBuilt, type CodePin, type CodeProgram, type LiveState } from "@zhinu/core";

const USE: Record<CodePin["use"], string> = { input: "Reads on or off", output: "Set as an output", pwm: "Dims with PWM", "analog-in": "Reads a voltage", serial: "Serial", unknown: "Used, not clear how" };
export const useWords = (p: CodePin) => USE[p.use];
export const wiredWords = (p: CodePin) => (p.parts.length ? p.parts.join(", ") : p.net ? `Net ${p.net}, no other part` : p.use === "serial" && p.verdict === "match" ? "The board's USB" : "Not connected");

/** Who wrote the summary, and whether it still describes this source. */
export function summaryWords(p: CodeProgram): { by: string; old: boolean } | undefined {
  const s = p.code.summary;
  if (!s) return undefined;
  const day = s.at.slice(0, 10);
  return {
    by: s.by.kind === "human" ? `Written by ${s.by.id}, ${day}.` : `Written by an AI (${s.by.id}) from the source, ${day}. Not checked by a person.`,
    old: s.sourceHash !== p.sourceHash,
  };
}

export function buildWords(p: CodeProgram): { text: string; tone: "good" | "warn" | "bad" | "muted" } {
  const b = p.code.build;
  const errors = b?.problems.filter((x) => x.severity === "error").length ?? 0;
  switch (p.buildState) {
    case "none": return { text: "Not built yet", tone: "muted" };
    case "old": return { text: "Out of date: the source has changed since", tone: "warn" };
    case "failed": return { text: `Failed${errors ? ` with ${errors} error${errors === 1 ? "" : "s"}` : ""}`, tone: "bad" };
    case "current": return cameBuilt(p.code, p.files) ? { text: "Ready to play", tone: "good" } : { text: "Up to date with the source", tone: "good" };
  }
}

/** The file a run is in, as one of the program's files (the run may name it with its folder). */
export const fileOfRun = (files: readonly string[], at: string) => files.find((f) => f === at) ?? files.find((f) => f.split("/").pop() === at.split("/").pop());

/** Pins the program uses, as the run has them now; not the serial ones, whose text the Plot shows. */
export function pinValues(p: CodeProgram, s: LiveState): { name: string; value: string }[] {
  return p.pins.flatMap(({ pin, use }) => {
    const v = s.pins[pin];
    if (!v || use === "serial") return [];
    return [{ name: pin, value: v.duty !== undefined && v.duty > 0 && v.duty < 1 ? `${Math.round(v.duty * 100)} % on` : `${v.volts.toFixed(2)} V` }];
  });
}

/**
 * Values beside the lines that set them: in the function the run is stopped in, only above the line it is on, since
 * a line below hasn't set anything yet. `from`: the function's first line (1-based).
 */
export function valuesBeside(lines: readonly string[], from: number, at: number, vars: LiveState["vars"]): Map<number, string> {
  const out = new Map<number, string>();
  for (let n = from; n < at; n++) {
    const line = (lines[n - 1] ?? "").replace(/\/\/.*/, "").replace(/"(?:[^"\\]|\\.)*"/g, "");
    const set = vars.filter((v) => /^[A-Za-z_]\w*$/.test(v.name) && new RegExp(`(^|[^\\w.>])${v.name}\\s*([-+*/%&|^]|<<|>>)?=(?!=)|(\\+\\+|--)\\s*${v.name}\\b|\\b${v.name}\\s*(\\+\\+|--)`).test(line));
    if (set.length) out.set(n, set.map((v) => `${v.name} = ${v.value}`).join(", "));
  }
  return out;
}

/** Nothing can be built here (`why`): what that means for this program, before and after its sketch is changed. */
export const cantBuildWords = (p: Pick<CodeProgram, "buildState" | "code">, why: string, unsaved: boolean): string =>
  `${why}.${p.buildState === "current" && !unsaved ? " This program is built already, so it runs. A change to its sketch can't be built here: Run would go on playing it without the change."
    : p.code.build?.ok && p.buildState !== "none" ? " Run plays the program as it was last built, without the change." : ""}`;
