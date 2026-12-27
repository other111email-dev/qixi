/**
 * Make it real (D0540): the way from a breadboard to a board in a case, as steps that say what is done and what is next.
 * Nothing is kept: each step is judged from the cell's own files whenever it is asked (`real.get`), and opens the window
 * that does it. No step does any work itself, and no model is asked.
 */
import type { Anchor, Walkthrough } from "./overlays.ts";

/** What the host found; a part of it absent: there is none yet. */
export interface RealFacts {
  breadboard?: { danger: string[]; differs: string[]; left: string[] };
  /** Parts that go on the board; `none`: without a footprint; `lost`: with one that isn't in KiCad's libraries here. */
  parts: { count: number; none: string[]; lost: string[] };
  /** `foreign`: a board from another tool's file, which this can't look into. `missing`: not on it, or there without the pads of a footprint. */
  layout?: { foreign?: true; missing: string[]; /** On it, but still beside its outline. */ beside: string[]; /** The schematic's nets whose pads the copper doesn't join; `shorts`: copper that joins several. */ unrouted: string[]; shorts?: string[] };
  /** `old`: the layout or the schematic changed after it ran; `partial`: not every check, or not against the schematic. */
  check?: { errors: number; warnings: number; old: boolean; partial?: boolean };
  /** Gerbers (or their zip); `old`: the layout changed after they were written. */
  fab?: { old: boolean };
  /** Assemblies that hold this cell beside at least one other part. */
  inCase: { id: string; name: string; others: number }[];
}

export type RealKey = "breadboard" | "footprints" | "board" | "tracks" | "check" | "files" | "case";
export type RealOpen = "breadboard" | "part" | "startBoard" | "board" | "check" | "export" | "niulang";

export interface RealStep {
  key: RealKey;
  title: string;
  /** What the step is for. */
  text: string;
  /** `next`: the first that isn't done. Any step can be opened, whatever its state. */
  state: "done" | "next" | "later";
  /** What was found, in words. */
  says: string;
  open: RealOpen;
  /** A part to look at (its designator), for `part`. */
  ref?: string;
  /** Niulang's cell to open: the assembly it is in. */
  item?: string;
}

/** The id it has where walkthroughs are named by theirs. */
export const REAL_ID = "make-it-real";
export const REAL_TITLE = "Make it real";

const some = (xs: string[]) => (xs.length > 6 ? `${xs.slice(0, 6).join(", ")} and ${xs.length - 6} more` : xs.join(", "));
const n = (k: number, one: string) => `${k} ${one}${k === 1 ? "" : "s"}`;

export function makeReal(f: RealFacts): RealStep[] {
  const { breadboard: b, parts, layout: l, check: c, fab } = f, bad = [...parts.none, ...parts.lost];
  /** Every part is on the board; until then no later look at it means much. */
  const placed = !!l && !l.missing.length && !l.beside.length;
  const steps: (Omit<RealStep, "state"> & { done: boolean })[] = [
    {
      key: "breadboard", title: "Breadboard", text: "Try the circuit where a mistake costs nothing.", open: "breadboard",
      done: !!b && !b.danger.length && !b.differs.length,
      says: !b ? "Not laid out yet" : b.danger.length ? b.danger.join(". ") : b.differs.length ? `Not the schematic's circuit any more: ${b.differs.join(". ")}` : `Agrees with the schematic${b.left.length ? `. Not drawn there: ${some(b.left)}` : ""}`,
    },
    {
      key: "footprints", title: "Footprints", text: "Each part needs the copper pads it is soldered to. Pick them for the parts you have: the same resistor comes in many sizes.", open: "part",
      ...(bad[0] ? { ref: bad[0] } : {}),
      done: parts.count > 0 && !bad.length,
      says: !parts.count ? "No parts go on a board yet" : [parts.none.length ? `No footprint: ${some(parts.none)}` : "", parts.lost.length ? `Footprint not found on this computer: ${some(parts.lost)}` : ""].filter(Boolean).join(". ") || (parts.count === 1 ? "The part has one" : `All ${parts.count} parts have one`),
    },
    {
      key: "board", title: "Board", text: "Place the parts on a board. Connectors and knobs come first: they have to meet the case.", open: l ? "board" : "startBoard",
      done: placed,
      says: !l ? "No board yet" : l.foreign ? "The board is a file from another tool" : [l.missing.length ? `Not on the board: ${some(l.missing)}` : "", l.beside.length ? `Still beside the board: ${some(l.beside)}` : ""].filter(Boolean).join(". ") || "All parts are on the board",
    },
    {
      key: "tracks", title: "Tracks", text: "Join the pads the way the schematic says.", open: l ? "board" : "startBoard",
      done: placed && !l?.foreign && !l?.unrouted.length && !l?.shorts?.length,
      says: !l ? "Needs the board first" : l.foreign ? "The check says whether they are complete" : l.unrouted.length ? `${n(l.unrouted.length, "net")} still open: ${some(l.unrouted)}`  : l.shorts?.length ? `Joined, but not in the schematic: ${l.shorts.join("; ")}` : l.missing.length ? "Needs all the parts on the board first" : "Every net is joined",
    },
    {
      key: "check", title: "Check", text: "Looks for copper too close together, and for anything that differs from the schematic.", open: l ? "check" : "startBoard",
      done: placed && !!c && !c.old && !c.partial && c.errors === 0,
      says: !l ? "Needs the board first" : !c ? "Not run since Qixi started" : c.old ? "The board or the schematic changed since it ran" : c.errors ? `${n(c.errors, "error")} to look at`  : c.partial ? "Only a part of it was run: run all of it" : c.warnings ? `No errors, ${n(c.warnings, "warning")}` : "No errors",
    },
    {
      key: "files", title: "Files for the maker", text: "What a board maker asks for: Gerbers and drill files, and the parts list.", open: "export",
      done: !!l && !!fab && !fab.old,
      says: !l ? "Needs the board first" : !fab ? "Not written yet" : fab.old ? "Older than the board: write them again" : "Written, and as new as the board",
    },
    {
      key: "case", title: "Case", text: "In the 3D window, put the board into an assembly with the parts around it, and look whether they clash.", open: "niulang",
      ...(f.inCase[0] ? { item: f.inCase[0].id } : {}),
      done: !!l && f.inCase.length > 0,
      says: f.inCase.length ? `${l ? "In" : "No board yet, but this cell is in"} ${f.inCase.map((a) => `${a.name} with ${n(a.others, "other part")}`).join(", ")}` : "Not in an assembly with other parts yet",
    },
  ];
  const next = steps.findIndex((s) => !s.done);
  return steps.map(({ done, ...s }, i) => ({ ...s, state: done ? "done" : i === next ? "next" : "later" }));
}

/** For the chat, in words. */
export function realText(steps: readonly RealStep[]): string {
  return steps.map((s, i) => `${i + 1}. ${s.title}: ${s.state === "done" ? "done" : s.state === "next" ? "next" : "not done"}. ${s.says}.`).join("\n");
}

/** The steps as a walkthrough of the cell; the footprint step points at the first part without one, the others at nothing. */
export function realWalkthrough(steps: readonly RealStep[], symbolOf: (ref: string) => string | undefined): Walkthrough {
  return {
    uuid: REAL_ID, title: REAL_TITLE,
    steps: steps.map((s) => ({ title: s.title, text: s.text, anchor: { type: "symbol", id: (s.ref && symbolOf(s.ref)) || "none" } satisfies Anchor, highlight: [] })),
  };
}
