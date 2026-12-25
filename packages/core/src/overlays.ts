/**
 * Overlays and walkthroughs (PLAN §3.3, §5.2, §5.3; D0005).
 *
 * Overlays are annotations drawn over the schematic by agents or people:
 * highlights, arrows, numbered steps, callouts, comments, regions. They attach
 * to design objects (a pin, a part, a net…), not to coordinates, so they move
 * with the design. They are not part of the circuit: changing them never
 * changes connectivity, and they don't go on the design's undo stack.
 * Who drew each one is in Project.provenance (D0016).
 */
import { z } from "zod";
import { InkInfo } from "./sketch.ts";
import type { Project } from "./model.ts";

const Point = z.object({ x: z.number(), y: z.number() });

/** What an overlay points at. `path` picks one copy of a reused sheet; omitted = every copy. */
export const Anchor = z.discriminatedUnion("type", [
  z.object({ type: z.literal("symbol"), id: z.string(), path: z.string().optional() }),
  z.object({ type: z.literal("pin"), id: z.string(), pin: z.string(), path: z.string().optional() }),
  /** A whole net, by its (KiCad-identical) name: highlights its wires and pins on every sheet. */
  z.object({ type: z.literal("net"), name: z.string() }),
  z.object({ type: z.literal("wire"), id: z.string(), path: z.string().optional() }),
  z.object({ type: z.literal("label"), id: z.string(), path: z.string().optional() }),
  z.object({ type: z.literal("point"), at: Point, path: z.string() }),
  z.object({ type: z.literal("region"), a: Point, b: Point, path: z.string() }),
  /** A board pad by `padKey` ("U3.7"): the same refdes.pad key a netlist uses (D0063, D0067). */
  z.object({ type: z.literal("pad"), key: z.string() }),
  /** A spot on the board (mm, board coordinates of packages/board), on one side. */
  z.object({ type: z.literal("boardPoint"), at: Point, side: z.enum(["top", "bottom"]) }),
  /** A spot on a page of a PDF (D0107): `doc` is its file id or address; CSS px of the page at 100 % zoom. */
  z.object({ type: z.literal("page"), doc: z.string(), page: z.number().int().positive(), at: Point }),
  /** A spot in a window without coordinates of its own (D0107), CSS px from its corner; no `panel`: the app window. */
  z.object({ type: z.literal("screen"), panel: z.string().optional(), at: Point }),
  /** A spot on a whiteboard (D0128's scratch page, D0142): `page` is its id; mm. */
  z.object({ type: z.literal("scratch"), page: z.string(), at: Point }),
  /** A spot in a text file (D0142): `path` is its file id; px of the file viewer (FILE_LINE_PX a line), `line` the 1-based line it's on. */
  z.object({ type: z.literal("file"), path: z.string(), line: z.number().int().positive(), at: Point }),
  /** A spot on a web page (D0146): `url` without its fragment; CSS px from the document's top-left at 100 % zoom. */
  z.object({ type: z.literal("webPage"), url: z.string(), at: Point }),
]);
export type Anchor = z.infer<typeof Anchor>;

/** Colour tokens; the UI maps them to theme colours. "auto" = the author's colour. */
export const OverlayColor = z.enum(["auto", "attention", "info", "good", "warn", "muted"]);

/** "value" (v9, D0099): a small reading on a net or pin, e.g. a simulated operating-point voltage (`label`). */
export const OverlayKind = z.enum(["highlight", "arrow", "step", "callout", "comment", "region", "probe", "ink", "value"]);
export type OverlayKind = z.infer<typeof OverlayKind>;

export const Lifetime = z.enum([
  /** Gone when the session ends; never saved. Typical for an agent pointing at things. */
  "ephemeral",
  /** Kept while the project is open; not saved. */
  "session",
  /** Saved with the project (overlays.json). */
  "persisted",
]);

/** What a meter or scope is set to for a probe pair (D0067). */
export const ProbeInstrument = z.enum(["dc_volts", "ac_volts", "ohms", "continuity", "diode", "scope", "current"]);
export type ProbeInstrument = z.infer<typeof ProbeInstrument>;

/** The reading a good unit gives: a value with a tolerance (fraction, 0.05 = ±5 %), or a min/max range. */
export const ProbeExpected = z.object({
  value: z.number().optional(),
  tolerance: z.number().nonnegative().optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  /** "V", "Ω", "A", "Hz", … */
  unit: z.string(),
});
export type ProbeExpected = z.infer<typeof ProbeExpected>;

/**
 * Probe overlays (D0067): a red or black meter probe. One overlay object is
 * drawn by both the schematic and the board viewer (D0063 §4). `anchor` is
 * where it goes: a schematic pin/net/point or a board pad/point. `board` is
 * the board-side spot when it differs from what `anchor` implies (a pin
 * anchor implies pad `ref.pin`; a net anchor leaves the choice to the board
 * viewer's ranking, probes.ts, unless set here).
 */
export const ProbeInfo = z.object({
  polarity: z.enum(["red", "black"]),
  /** Ties a red and a black probe together; both overlays share it. */
  pairId: z.string().optional(),
  instrument: ProbeInstrument,
  expected: ProbeExpected.optional(),
  /** When the reading holds, e.g. "powered", "J1 unplugged". */
  conditions: z.array(z.string()).default([]),
  note: z.string().optional(),
  board: z.union([z.object({ type: z.literal("pad"), key: z.string() }), z.object({ type: z.literal("boardPoint"), at: Point, side: z.enum(["top", "bottom"]) })]).optional(),
});
export type ProbeInfo = z.infer<typeof ProbeInfo>;

export const Overlay = z.object({
  uuid: z.string(),
  kind: OverlayKind,
  anchor: Anchor,
  /** Second anchor, for arrows. */
  to: Anchor.optional(),
  /** Short label, e.g. a step number "2". */
  label: z.string().optional(),
  /** Longer text, e.g. a comment or explanation. */
  text: z.string().optional(),
  color: OverlayColor.default("auto"),
  lifetime: Lifetime.default("session"),
  /** Groups overlays, e.g. "trace:J1.3→U5.12" or "walkthrough:<uuid>", so they can be cleared together. */
  group: z.string().optional(),
  /** Probe overlays only (kind "probe"). */
  probe: ProbeInfo.optional(),
  /** Ink overlays only (kind "ink", D0073): hand-drawn strokes over the view. */
  ink: InkInfo.optional(),
});
export type Overlay = z.infer<typeof Overlay>;

/**
 * One end of a step's mark (e9, D0493): what it points at, as resolved when the steps were made. `cell` is the cell
 * it is in when that isn't the walkthrough's own (a probe on another board of the system, D0114); `page` is the
 * schematic page it is drawn on (its instance path, as a schematic window names it) and `side` the board side its pad is on, so the windows can follow the
 * step; `text` is how the agent wrote it ("J1.A9") and `name` the pin's or net's name ("VBUS"), for the card.
 */
export const StepEnd = z.object({
  anchor: Anchor,
  cell: z.string().optional(),
  page: z.string().optional(),
  side: z.enum(["top", "bottom"]).optional(),
  text: z.string(),
  name: z.string().optional(),
  /** The board spot when it isn't the pin's own pad (ProbeInfo.board). */
  board: ProbeInfo.shape.board,
});
export type StepEnd = z.infer<typeof StepEnd>;

/**
 * A step's mark (e9, D0493), drawn with find pills' markers (D0458): a probe pair for measuring, an arrow, a circle
 * or a highlight for explaining. Shown as overlays in the step's group (`stepGroup`), so they are pills too (D0491).
 */
export const StepMark = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("probe"),
    red: StepEnd,
    black: StepEnd.optional(),
    instrument: ProbeInstrument,
    expected: ProbeExpected.optional(),
    conditions: z.array(z.string()).default([]),
    label: z.string().optional(),
    /** Measured at the same time as the step's other pairs (several pairs in one step only then). */
    together: z.boolean().optional(),
  }),
  z.object({ type: z.literal("arrow"), from: StepEnd, to: StepEnd, label: z.string().optional(), color: OverlayColor.optional() }),
  z.object({ type: z.literal("circle"), at: StepEnd, label: z.string().optional(), color: OverlayColor.optional() }),
  z.object({ type: z.literal("highlight"), at: StepEnd, label: z.string().optional(), color: OverlayColor.optional() }),
]);
export type StepMark = z.infer<typeof StepMark>;

/** What a step says, the same in a schematic's walkthrough and in an assembly's (Niulang 0260). */
export const StepWords = z.object({
  title: z.string().optional(),
  text: z.string(),
  /** What each reading means and where to go next ("about 5 V: go to step 2"), e9 (v26). */
  bullets: z.array(z.string()).optional(),
});
export type StepWords = z.infer<typeof StepWords>;

/** A step of a walkthrough kept in a list, by number: never before the first or after the last. */
export const clampStep = (steps: number, at: number | undefined): number => Math.max(0, Math.min(steps - 1, Math.floor(at ?? 0)));

/** The walkthrough a person or an agent means: the start of its id, its title, or a part of its title. */
export function findWalkthroughs<T extends { title: string }>(all: readonly T[], idOf: (w: T) => string, query: string, exact = false): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const ways: ((x: T) => boolean)[] = [(x) => idOf(x).toLowerCase() === q, (x) => x.title.trim().toLowerCase() === q];
  if (!exact) ways.push((x) => x.title.toLowerCase().includes(q), (x) => idOf(x).toLowerCase().startsWith(q));
  for (const fits of ways) { const found = all.filter(fits); if (found.length) return found; }
  return [];
}

export const WalkthroughStep = StepWords.extend({
  /** What the step's badge points at (the view stays where the person left it, Qixi Q0044; Go to moves it). */
  anchor: Anchor,
  /** Extra things to highlight during this step. */
  highlight: z.array(Anchor).default([]),
  /** The step's marks (v26, D0493): probe pairs, arrows, circles, highlights. */
  marks: z.array(StepMark).optional(),
});
export type WalkthroughStep = z.infer<typeof WalkthroughStep>;

/**
 * An ordered tour through the design, played like slides (PLAN §5.3). Always saved. `kind` (v26, D0493): "debug" (one
 * probe pair a step, from make_steps), "probe" (show_probe's one step), "explain"; none: a walkthrough made before.
 * Every kind is drawn as a step card in the chat (Where to probe / Show, Previous · n of N · Next).
 */
export const Walkthrough = z.object({
  uuid: z.string(),
  title: z.string(),
  kind: z.enum(["debug", "probe", "explain"]).optional(),
  /** A walkthrough that plays a signal chain forward (Qixi Q0038): its steps are the chain's stages, rewritten when it is. */
  chain: z.string().optional(),
  steps: z.array(WalkthroughStep).min(1),
});
export type Walkthrough = z.infer<typeof Walkthrough>;

/**
 * Does the object an anchor points at still exist (D0083)? Parts, pins,
 * wires and labels are looked up by uuid on every sheet (a symbol anchor may
 * also name a sub-sheet box). Nets, points, regions and board spots have no
 * object to lose, so they always count as present. An overlay whose anchor is
 * gone is "orphaned": the viewer can't place it, and `overlay.clear` with
 * `orphaned: true` removes such overlays.
 */
export function anchorExists(project: Pick<Project, "sheets">, a: Anchor): boolean {
  const sheets = Object.values(project.sheets);
  switch (a.type) {
    case "symbol":
      return sheets.some((s) => s.symbols.some((x) => x.uuid === a.id) || s.sheets.some((x) => x.uuid === a.id));
    case "pin":
      return sheets.some((s) => s.symbols.some((x) => x.uuid === a.id) || s.sheets.some((x) => x.uuid === a.id));
    case "wire":
      return sheets.some((s) => s.wires.some((x) => x.uuid === a.id) || s.buses.some((x) => x.uuid === a.id));
    case "label":
      return sheets.some((s) => s.labels.some((x) => x.uuid === a.id));
    default:
      return true;
  }
}

/** True when the overlay (or the far end of an arrow) points at something that was deleted (D0083). */
export const isOrphaned = (project: Pick<Project, "sheets">, o: Pick<Overlay, "anchor" | "to">): boolean => !anchorExists(project, o.anchor) || (!!o.to && !anchorExists(project, o.to));

/**
 * A step's marks share one group (D0491, e9/e10): `step:<plan>:<n>`, n from 1. The find bar shows them as one group
 * ("Step 2 ×" closes them all); showing another step replaces them.
 */
export const stepGroup = (plan: string, n: number): string => `step:${plan}:${n}`;
/** The plan and step number of a step group, or undefined for any other group. */
export function stepOfGroup(group: string | undefined): { plan: string; n: number } | undefined {
  const m = group ? /^step:(.+):(\d+)$/.exec(group) : null;
  return m ? { plan: m[1]!, n: Number(m[2]) } : undefined;
}

