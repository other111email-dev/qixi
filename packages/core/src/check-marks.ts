/**
 * Marks that Qixi's own checks put on a sheet (Ben, 2027-01-01: "make sure error messages like those … are cleared by ai
 * when resolved"). They are what plain code found, whichever agent ran the check, so they are nobody's notes: the next run
 * replaces them, and one whose problem is gone goes by itself.
 */
import { ercAnchor, type ErcViolation, runErc } from "./erc.ts";
import type { Project } from "./model.ts";
import type { Anchor, Overlay } from "./overlays.ts";
import { checkReadability, type ReadabilityFinding } from "./readability.ts";

/** The `group` of each check's marks. */
export const CHECK_MARKS: ReadonlySet<string> = new Set(["erc", "readability", "layout-review"]);

export const ercMarkText = (x: Pick<ErcViolation, "message" | "items">) => `${x.message} (${x.items.map((i) => i.text).join(" ↔ ")})`;
export const readabilityMarkText = (x: Pick<ReadabilityFinding, "message" | "fix">) => `${x.message}: ${x.fix}`;

const made = (p: Project, group: string) => Object.values(p.overlays).filter((o) => o.group === group && p.provenance[o.uuid]?.createdBy.kind === "agent");

/** A group name for somebody's own notes: a check's would be taken away with its marks. */
export const noteGroup = (group: string) => (CHECK_MARKS.has(group) ? `${group}-notes` : group);

/** Cells up to this many symbols are looked at after each pause: about 0.2 s (KiCad's "video", 395 symbols, takes 0.6 to 0.75 s). */
const LOOK_SYMBOLS = 120;
export const looksAtMarks = (p: Project) =>
  (made(p, "erc").length > 0 || made(p, "readability").length > 0) && Object.values(p.sheets).reduce((n, d) => n + d.symbols.length, 0) <= LOOK_SYMBOLS;

/** The same problem at the same thing. Numbers in the words change (a distance, a count, a designator) while the problem stays. */
const keyOf = (anchor: Anchor, text: string) => {
  const a = anchor as { type: string; id?: string; pin?: string; name?: string; path?: string; at?: { x: number; y: number } };
  return JSON.stringify([a.type, a.id ?? a.name ?? a.at, a.pin, a.path, text.replace(/\d+(\.\d+)?/g, "#")]);
};

/** The marks whose problem a check run now no longer finds. (The layout review reads the board, which isn't here.) */
export function resolvedMarks(p: Project): string[] {
  const gone = (group: string, now: (marks: Overlay[]) => string[]) => {
    const marks = made(p, group);
    if (!marks.length) return [];
    const still = new Set(now(marks));
    return marks.filter((o) => !still.has(keyOf(o.anchor, o.text ?? ""))).map((o) => o.uuid);
  };
  return [
    ...gone("erc", () => runErc(p).map((x) => keyOf(ercAnchor(p, x), ercMarkText(x)))),
    // Each page the marks are on: a page used several times is otherwise read only as its first.
    ...gone("readability", (marks) => [...new Set(marks.map((o) => (o.anchor as { path?: string }).path ?? ""))].filter(Boolean).flatMap((sheet) =>
      checkReadability(p, { sheet, maxFindings: Number.MAX_SAFE_INTEGER }).findings.map((x) => keyOf(readabilityAnchor(p, x), readabilityMarkText(x))))),
  ];
}

export const readabilityAnchor = (p: Project, x: ReadabilityFinding) => ercAnchor(p, { ...x, rule: "endpoint_off_grid" });
