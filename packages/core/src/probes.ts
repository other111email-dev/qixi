/**
 * Where to put the probes (D0067). Pure functions over the board model
 * (packages/board), so the chat, cached debug trees (D0068) and the board
 * viewer all choose the same spots, with or without a model (D0009).
 *
 * Ranking of probe points on one net, most convenient first:
 *   test point > via (untented, on the probing side) > large passive pad >
 *   connector pin > IC pin (fine pitch last),
 * and the side the technician is looking at beats the far side by more than
 * one step of that list (flipping the board costs more than a slightly worse
 * spot). The black probe goes on the reference net, at the candidate that
 * best trades rank for distance to the red one.
 *
 * The weights are a heuristic of ours, not taken from any tool or tuned on
 * data yet; they are written as named constants so they can be adjusted.
 *
 * Also here: turning schematic anchors into the names the board link uses,
 * and back, for selection sync.
 */
import { type Board, type BoardLink, type Footprint, type Pad, padIndex, type Point, type SchematicRef, type Side, padKey } from "@zhinu/board";
import { sheetInstances } from "./connectivity.ts";
import type { Project } from "./model.ts";
import type { Anchor, Overlay, ProbeInfo } from "./overlays.ts";
import { findSymbols, pinAnchor, splitPinRef } from "./resolve.ts";

export type ProbePointKind = "testPoint" | "via" | "passivePad" | "connectorPin" | "partPin" | "icPin";

export interface ProbePoint {
  kind: ProbePointKind;
  /** Board net. */
  net: string;
  at: Point;
  /** Side to probe from. */
  side: Side;
  /** Pads: "U3.7". */
  padKey?: string;
  refdes?: string;
  /** Higher is better. */
  score: number;
  /** Why it ranks where it does, in words (for the chat and tooltips). */
  why: string;
  /** Where the overlay's board anchor should point. */
  anchor: { type: "pad"; key: string } | { type: "boardPoint"; at: Point; side: Side };
}

export interface RankOptions {
  /** The side the technician is looking at (default top). */
  side?: Side;
}

/** Score of each kind of spot (steps of 100), and the bonus for being on the side being looked at. */
export const PROBE_WEIGHTS = {
  testPoint: 500,
  via: 400,
  passivePad: 300,
  connectorPin: 200,
  partPin: 150,
  icPin: 100,
  viewedSide: 150,
  /** Pads below this pitch (mm, centre to nearest neighbour) are fine pitch. */
  finePitch: 0.65,
  /** Passive pads at least this small side (mm) count as large. */
  largePad: 0.8,
  /** Black probe: points lost per mm away from the red probe. */
  perMm: 5,
} as const;

const PASSIVE = /^(R|C|L|FB|RN|CN?R)\d/i;
const CONNECTOR = /^(J|P|CN|X|CON)\d/i;
const IC = /^(U|IC|Q|D|LED|VR|Y|X)\d/i;

/** Copper layer ids of the two outer faces (from the stackup; KiCad names when it is missing). */
function outerLayers(board: Board): Record<Side, string> {
  const top = board.layers.find((l) => l.kind === "copper" && l.side === "top")?.id ?? "F.Cu";
  const bottom = board.layers.find((l) => l.kind === "copper" && l.side === "bottom")?.id ?? "B.Cu";
  return { top, bottom };
}

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** Centre distance to the nearest other pad of the same footprint. */
function pitch(fp: Footprint, pad: Pad): number {
  let best = Infinity;
  for (const p of fp.pads) if (p !== pad) best = Math.min(best, dist(p.at, pad.at));
  return best;
}

/** Sides a pad can be touched from: SMD on its footprint's side (or the side of its copper), through-hole on both. */
function padSides(board: Board, fp: Footprint, pad: Pad): Side[] {
  if (pad.kind === "tht" || pad.drill) return ["top", "bottom"];
  const outer = outerLayers(board);
  const sides = (["top", "bottom"] as const).filter((s) => pad.layers.includes(outer[s]));
  return sides.length ? sides : [fp.side];
}

function classify(fp: Footprint, pad: Pad): { kind: ProbePointKind; base: number; why: string } {
  const w = PROBE_WEIGHTS;
  if (fp.testPoint) return { kind: "testPoint", base: w.testPoint, why: `test point ${fp.refdes}` };
  if (pad.kind === "connector" || CONNECTOR.test(fp.refdes)) return { kind: "connectorPin", base: w.connectorPin, why: `connector pin ${padKey(fp.refdes, pad.number)}` };
  const small = Math.min(pad.size.w, pad.size.h);
  if (PASSIVE.test(fp.refdes)) {
    return small >= w.largePad
      ? { kind: "passivePad", base: w.passivePad + Math.min(50, (small - w.largePad) * 50), why: `pad of ${fp.refdes}` }
      : { kind: "passivePad", base: w.passivePad - 80, why: `small pad of ${fp.refdes}` };
  }
  const p = pitch(fp, pad);
  if (IC.test(fp.refdes) || fp.pads.length > 3) {
    const fine = p < w.finePitch;
    return { kind: "icPin", base: w.icPin - (fine ? 60 : 0) + Math.min(30, Number.isFinite(p) ? p * 20 : 30), why: `pin ${padKey(fp.refdes, pad.number)}${fine ? " (fine pitch: careful of shorts)" : ""}` };
  }
  return { kind: "partPin", base: w.partPin, why: `pin ${padKey(fp.refdes, pad.number)}` };
}

/** Every place a probe can touch `net` on the board, best first. */
export function rankProbePoints(board: Board, net: string, opts: RankOptions = {}): ProbePoint[] {
  const viewed = opts.side ?? "top";
  const w = PROBE_WEIGHTS;
  const out: ProbePoint[] = [];
  const sideBonus = (s: Side) => (s === viewed ? w.viewedSide : 0);
  for (const fp of board.footprints) {
    for (const pad of fp.pads) {
      if (pad.net !== net || !pad.number) continue;
      const c = classify(fp, pad);
      const key = padKey(fp.refdes, pad.number);
      for (const side of padSides(board, fp, pad)) {
        const where = side === viewed ? "" : `, on the ${side}`;
        out.push({ kind: c.kind, net, at: pad.at, side, padKey: key, refdes: fp.refdes, score: c.base + sideBonus(side), why: `${c.why}${fp.dnp ? " (not fitted: bare pad)" : ""}${where}`, anchor: { type: "pad", key } });
      }
    }
  }
  const outer = outerLayers(board);
  for (const via of board.vias) {
    if (via.net !== net) continue;
    for (const side of ["top", "bottom"] as const) {
      if (via.tented.includes(side) || (via.from !== outer[side] && via.to !== outer[side])) continue;
      const where = side === viewed ? "" : `, on the ${side}`;
      out.push({ kind: "via", net, at: via.at, side, score: w.via + Math.min(30, via.diameter * 20) + sideBonus(side), why: `untented via (${via.diameter} mm)${where}`, anchor: { type: "boardPoint", at: via.at, side } });
    }
  }
  return out.sort((a, b) => b.score - a.score || a.at.x - b.at.x || a.at.y - b.at.y);
}

/** Board nets that are a ground reference by name (GND, AGND, VSS, 0V, …). */
export function referenceNets(board: Board): string[] {
  const nets = new Set<string>();
  for (const fp of board.footprints) for (const p of fp.pads) if (p.net) nets.add(p.net);
  for (const v of board.vias) if (v.net) nets.add(v.net);
  return [...nets].filter((n) => /(^|[/_-])(A|D|P|S)?GND[A-Z0-9]*$|^\/?(VSS|0V)$/i.test(n)).sort();
}

export interface ProbePair {
  red: ProbePoint;
  /** Absent when the board has no reference net to use. */
  black?: ProbePoint;
}

/**
 * Best red probe on `net`, and a black probe on the reference net close to
 * it (`reference`, or else the ground-named net with the best candidate).
 */
export function pickProbePair(board: Board, net: string, opts: RankOptions & { reference?: string } = {}): ProbePair | undefined {
  const red = rankProbePoints(board, net, opts)[0];
  if (!red) return undefined;
  const refs = opts.reference ? [opts.reference] : referenceNets(board).filter((n) => n !== net);
  let black: ProbePoint | undefined;
  let best = -Infinity;
  for (const r of refs) {
    for (const c of rankProbePoints(board, r, opts)) {
      // Both probes on the side the red one is on: the technician holds them together.
      const v = c.score - dist(c.at, red.at) * PROBE_WEIGHTS.perMm - (c.side === red.side ? 0 : 1000);
      if (v > best) (best = v), (black = c);
    }
  }
  return black ? { red, black } : { red };
}

/** Board nets of a schematic net, through the link (several when the board splits it). */
export const boardNetsOf = (link: BoardLink, schematicNet: string): string[] => link.toBoardNets.get(schematicNet) ?? [];

// ---------- Selection sync: schematic anchors ↔ board keys ----------

/** Refdes of a placed symbol in one sheet copy (or the first copy when `path` is omitted). */
function refdesOf(project: Project, id: string, path?: string): string | undefined {
  for (const doc of Object.values(project.sheets)) {
    const s = doc.symbols.find((x) => x.uuid === id);
    if (!s) continue;
    const a = path ? s.annotations.find((x) => x.path === path) : s.annotations[0];
    return a?.reference;
  }
  return undefined;
}

/** Schematic anchors → names for the board link. Anchors that aren't parts, pins or nets are skipped. */
export function anchorsToRefs(project: Project, anchors: Anchor[]): SchematicRef[] {
  const out: SchematicRef[] = [];
  const paths = sheetInstances(project).map((i) => i.path);
  for (const a of anchors) {
    if (a.type === "net") out.push({ type: "net", name: a.name });
    if (a.type !== "symbol" && a.type !== "pin") continue;
    // No path: every copy of a reused sheet.
    for (const path of a.path ? [a.path] : paths) {
      const ref = refdesOf(project, a.id, path);
      if (!ref) continue;
      out.push(a.type === "pin" ? { type: "pin", ref, pin: a.pin } : { type: "part", ref });
      if (!a.path) break;
    }
  }
  return out;
}

/** Names from the board link → schematic anchors (parts give every unit). */
export function refsToAnchors(project: Project, refs: SchematicRef[]): Anchor[] {
  const out: Anchor[] = [];
  for (const r of refs) {
    if (r.type === "net") out.push({ type: "net", name: r.name });
    if (r.type === "part") for (const h of findSymbols(project, r.ref)) out.push({ type: "symbol", id: h.id, path: h.path });
    if (r.type === "pin") {
      const a = pinAnchor(project, r.ref, r.pin);
      if (a) out.push(a);
    }
  }
  return out;
}

/** The board side of a probe's anchor: explicit `board`, else a pad anchor, else pad `ref.pin` of a pin anchor. */
export function probeBoardAnchor(project: Project, anchor: Anchor, board?: ProbePoint["anchor"]): ProbePoint["anchor"] | undefined {
  if (board) return board;
  if (anchor.type === "pad" || anchor.type === "boardPoint") return anchor;
  if (anchor.type === "pin") {
    const ref = refdesOf(project, anchor.id, anchor.path);
    return ref ? { type: "pad", key: padKey(ref, anchor.pin) } : undefined;
  }
  return undefined;
}

/** The schematic side of a probe on a pad: the pin anchor of `ref.pin`. */
export function padToPinAnchor(project: Project, key: string): Anchor | undefined {
  const sp = splitPinRef(project, key);
  return sp ? pinAnchor(project, sp.ref, sp.pin) : undefined;
}

// ---------- Labels ----------

const INSTRUMENT_TEXT: Record<ProbeInfo["instrument"], string> = {
  dc_volts: "DC V",
  ac_volts: "AC V",
  ohms: "Ω",
  continuity: "continuity",
  diode: "diode",
  scope: "scope",
  current: "current",
};

const num = (v: number) => String(Number(v.toPrecision(4)));

/** "3.3 V ±5 %", "1.1–1.3 V", "≥ 10 kΩ"; empty when nothing is expected. */
export function expectedText(e: ProbeInfo["expected"]): string {
  if (!e) return "";
  const u = e.unit ? ` ${e.unit}` : "";
  if (e.value !== undefined) return `${num(e.value)}${u}${e.tolerance ? ` ±${num(e.tolerance * 100)} %` : ""}`;
  if (e.min !== undefined && e.max !== undefined) return `${num(e.min)}–${num(e.max)}${u}`;
  if (e.min !== undefined) return `≥ ${num(e.min)}${u}`;
  if (e.max !== undefined) return `≤ ${num(e.max)}${u}`;
  return "";
}

/** Short label drawn next to a red probe (the black one shows "COM"), e.g. "DC V 3.3 V ±5 %". */
export function probeLabel(p: ProbeInfo): string {
  if (p.polarity === "black") return "COM";
  const e = expectedText(p.expected);
  return e ? `${INSTRUMENT_TEXT[p.instrument]} ${e}` : INSTRUMENT_TEXT[p.instrument];
}

// ---------- Board markers ----------

/** A probe as the board viewer's marker layer draws it (D0067). */
export interface ProbeMarker {
  /** Overlay uuid. */
  id: string;
  polarity: ProbeInfo["polarity"];
  pairId?: string;
  at: Point;
  side: Side;
  /** "DC V 3.3 V ±5 %" / "COM". */
  label: string;
  padKey?: string;
  /** Why this spot, when the board viewer chose it for a net probe. */
  why?: string;
  /** The overlay's colour when someone set one (from its find pill, D0491); else red / black by polarity. */
  color?: Exclude<Overlay["color"], "auto">;
}

/**
 * Where each probe overlay goes on the board. A pad or board point is used
 * as given; a pin anchor means its pad; a net anchor gets the best spot by
 * `rankProbePoints` on the linked board net (black: also near its red).
 * Probes that can't be placed on this board (part missing, net not linked)
 * are left out.
 */
export function probeMarkers(project: Project, board: Board, link: BoardLink, opts: RankOptions = {}): ProbeMarker[] {
  const pads = padIndex(board);
  const probes = (Object.values(project.overlays) as Overlay[]).filter((o) => o.kind === "probe" && o.probe);
  probes.sort((a, b) => (a.probe!.polarity === b.probe!.polarity ? 0 : a.probe!.polarity === "red" ? -1 : 1));
  const reds = new Map<string, Point>();
  const out: ProbeMarker[] = [];
  for (const o of probes) {
    const p = o.probe!;
    // A label or colour set from the probe's find pill (D0491) shows on the board too.
    const base = { id: o.uuid, polarity: p.polarity, ...(p.pairId ? { pairId: p.pairId } : {}), label: o.label || probeLabel(p), ...(o.color && o.color !== "auto" ? { color: o.color } : {}) };
    let m: ProbeMarker | undefined;
    const spot = probeBoardAnchor(project, o.anchor, p.board);
    if (spot?.type === "pad") {
      const hit = pads.get(spot.key)?.[0];
      if (hit) {
        const sides = padSides(board, hit.footprint, hit.pad);
        m = { ...base, at: hit.pad.at, side: sides.includes(opts.side ?? "top") ? (opts.side ?? "top") : sides[0]!, padKey: spot.key };
      }
    } else if (spot?.type === "boardPoint") {
      m = { ...base, at: spot.at, side: spot.side };
    } else if (o.anchor.type === "net") {
      const red = p.pairId ? reds.get(p.pairId) : undefined;
      let best: ProbePoint | undefined;
      let bestV = -Infinity;
      for (const net of boardNetsOf(link, o.anchor.name)) {
        for (const c of rankProbePoints(board, net, opts)) {
          const v = c.score - (red ? dist(c.at, red) * PROBE_WEIGHTS.perMm : 0);
          if (v > bestV) (bestV = v), (best = c);
        }
      }
      if (best) m = { ...base, at: best.at, side: best.side, ...(best.padKey ? { padKey: best.padKey } : {}), why: best.why };
    }
    if (!m) continue;
    if (p.polarity === "red" && p.pairId) reds.set(p.pairId, m.at);
    out.push(m);
  }
  return out;
}
