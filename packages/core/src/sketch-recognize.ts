/**
 * Schematic sketch recognition by plain code (D0075): no model needed (D0009).
 *
 * - A **closed or nearly closed** stroke big enough to write in → a block box.
 *   A closed loop inside a block (an "O" or "0" in its label) is label ink,
 *   not a block.
 * - A stroke that runs **from one block to another** → a link, in the
 *   direction it was drawn. An arrowhead (a short separate stroke near one end,
 *   or a hook at the end of the same stroke) sets the direction instead.
 * - **Short scribbles inside a block** → that block's label ink. Plain code
 *   can't read handwriting: the person types the label (or a model reads it,
 *   read_sketch), and `guessRole` turns typed labels into roles.
 *
 * Recognition is incremental: strokes already in a shape are left alone, and
 * shapes the person or a model made are never changed except to add label
 * ink. Ids are derived from stroke ids, so running it twice gives the same
 * shapes.
 */
import type { Sketch, SketchShape, Stroke } from "./sketch.ts";
import { strokesBox } from "./sketch.ts";

type Pt = { x: number; y: number };
type Box = { x: number; y: number; w: number; h: number };
export type BlockShape = Extract<SketchShape, { kind: "block" }>;
export type LinkShape = Extract<SketchShape, { kind: "link" }>;

export interface RecognizeOptions {
  /** Smallest block side, in sketch units (default 6). */
  minBlock?: number;
  /** How far outside a block a link may start or end and still attach, in units (default 4). */
  reach?: number;
}

export interface Recognized {
  /** Shapes to put (new ones, and blocks that gained label ink): one `sketch.shapes.put`. */
  shapes: SketchShape[];
  /** Strokes that didn't mean anything to plain code (a model may still read them). */
  unassigned: string[];
}

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
const pathLength = (pts: Pt[]) => pts.reduce((s, p, i) => (i ? s + dist(pts[i - 1]!, p) : 0), 0);
const grow = (b: Box, r: number): Box => ({ x: b.x - r, y: b.y - r, w: b.w + 2 * r, h: b.h + 2 * r });
const inBox = (p: Pt, b: Box) => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h;
const boxInBox = (a: Box, b: Box) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
const center = (b: Box): Pt => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
/** Distance from a point to a box (0 inside). */
const toBox = (p: Pt, b: Box) => Math.hypot(Math.max(b.x - p.x, 0, p.x - b.x - b.w), Math.max(b.y - p.y, 0, p.y - b.y - b.h));
const round = (v: number) => Math.round(v * 100) / 100;

/**
 * Is this stroke a box outline? Closed (ends close together compared with its
 * size), roughly as long as the box's perimeter (not a scribble going back and
 * forth), and big enough to write in.
 */
export function isClosedStroke(s: Pick<Stroke, "points">, minBlock = 6): boolean {
  const pts = s.points;
  if (pts.length < 4) return false;
  const b = strokesBox([s as Stroke]);
  if (b.w < minBlock || b.h < minBlock) return false;
  const len = pathLength(pts);
  const perimeter = 2 * (b.w + b.h);
  if (len < 0.75 * perimeter || len > 1.6 * perimeter) return false;
  // Nearly closed: the gap is small compared with the box (people rarely close a box exactly).
  const gap = dist(pts[0]!, pts.at(-1)!);
  if (gap <= 0.25 * Math.min(b.w, b.h) + 1) return true;
  // Or it overshoots: the end comes back near the start somewhere after the first quarter.
  return pts.slice(Math.floor(pts.length * 0.75)).some((p) => dist(p, pts[0]!) <= 0.2 * Math.min(b.w, b.h) + 1);
}

/** Ramer–Douglas–Peucker: the few points that keep a stroke's shape (for link paths and compact geometry). */
export function simplify(pts: Pt[], tol: number): Pt[] {
  if (pts.length <= 2) return pts.map((p) => ({ x: p.x, y: p.y }));
  const a = pts[0]!, b = pts.at(-1)!;
  let best = -1, at = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i]!;
    const dx = b.x - a.x, dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
    const d = Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
    if (d > best) (best = d), (at = i);
  }
  if (best <= tol) return [{ x: a.x, y: a.y }, { x: b.x, y: b.y }];
  return [...simplify(pts.slice(0, at + 1), tol).slice(0, -1), ...simplify(pts.slice(at), tol)];
}

/**
 * A hook at the end of a stroke (an arrowhead drawn without lifting the pen):
 * the stroke runs out and then doubles back sharply. Returns the index where
 * the shaft ends (the arrow's tip), or undefined.
 */
function hookTip(pts: Pt[], shaft: number): number | undefined {
  const simple = simplify(pts, Math.max(0.5, shaft * 0.03));
  if (simple.length < 3) return undefined;
  // The farthest point from the start is the tip; what follows it is the head.
  let tip = 0;
  for (let i = 1; i < simple.length; i++) if (dist(simple[i]!, simple[0]!) > dist(simple[tip]!, simple[0]!)) tip = i;
  if (tip === simple.length - 1) return undefined;
  const after = pathLength(simple.slice(tip));
  if (after > 0.8 * dist(simple[0]!, simple[tip]!)) return undefined;
  // Index in the original points nearest the simplified tip.
  let best = 0;
  for (let i = 0; i < pts.length; i++) if (dist(pts[i]!, simple[tip]!) < dist(pts[best]!, simple[tip]!)) best = i;
  return best;
}

/** The block a point attaches to: inside it, or within `reach` of its edge (nearest wins). */
function blockAt(p: Pt, blocks: BlockShape[], reach: number): BlockShape | undefined {
  let best: BlockShape | undefined, bd = Infinity;
  for (const b of blocks) {
    const d = toBox(p, b.box);
    if (d <= reach && d < bd) (best = b), (bd = d);
  }
  return best;
}

export function recognizeSketch(sketch: Pick<Sketch, "strokes" | "shapes">, options: RecognizeOptions = {}): Recognized {
  const minBlock = options.minBlock ?? 6;
  const reach = options.reach ?? 4;
  const used = new Set(sketch.shapes.flatMap((s) => s.strokes));
  const free = sketch.strokes.filter((s) => !used.has(s.id));
  const blocks = sketch.shapes.filter((s): s is BlockShape => s.kind === "block").map((b) => ({ ...b, strokes: [...b.strokes] }));
  const links = sketch.shapes.filter((s): s is LinkShape => s.kind === "link");
  const changed = new Set<string>();
  const out: SketchShape[] = [];
  const left = new Set(free.map((s) => s.id));

  // 1. Boxes, biggest first, so a loop written inside a box is label ink rather than a block of its own.
  const closed = free.filter((s) => isClosedStroke(s, minBlock)).map((s) => ({ s, box: strokesBox([s]) }));
  closed.sort((a, b) => b.box.w * b.box.h - a.box.w * a.box.h);
  for (const { s, box } of closed) {
    if (blocks.some((b) => boxInBox(box, grow(b.box, reach / 2)))) continue;
    const block: BlockShape = { id: `b-${s.id}`, kind: "block", box: { x: round(box.x), y: round(box.y), w: round(box.w), h: round(box.h) }, label: "", strokes: [s.id], source: "recognized" };
    blocks.push(block);
    out.push(block);
    left.delete(s.id);
  }

  // 2. Label ink: small strokes mostly inside one block.
  for (const s of free) {
    if (!left.has(s.id)) continue;
    const box = strokesBox([s]);
    const host = blocks.find((b) => {
      const inside = s.points.filter((p) => inBox(p, b.box)).length / s.points.length;
      return inside >= 0.8 && box.w <= b.box.w * 0.9 && box.h <= b.box.h * 0.9;
    });
    if (!host) continue;
    host.strokes.push(s.id);
    if (!out.includes(host)) changed.add(host.id);
    left.delete(s.id);
  }

  // 3. Links: strokes whose ends attach to two different blocks.
  const newLinks: (LinkShape & { tipAt: Pt; tailAt: Pt })[] = [];
  for (const s of free) {
    if (!left.has(s.id)) continue;
    const pts = s.points;
    if (pts.length < 2) continue;
    const start = pts[0]!;
    let endI = pts.length - 1;
    const from = blockAt(start, blocks, reach);
    let to = blockAt(pts[endI]!, blocks, reach);
    // A hook at the end: the tip is where the shaft stops, not where the pen lifted.
    const tip = hookTip(pts, dist(start, pts[endI]!));
    if (tip !== undefined) {
      const atTip = blockAt(pts[tip]!, blocks, reach);
      if (atTip && atTip !== from) (to = atTip), (endI = tip);
    }
    if (!from || !to || from === to) continue;
    const path = simplify(pts.slice(0, endI + 1), 1);
    newLinks.push({ id: `l-${s.id}`, kind: "link", from: from.id, to: to.id, path, strokes: [s.id], source: "recognized", tipAt: pts[endI]!, tailAt: start });
    left.delete(s.id);
  }

  // 4. Arrowheads drawn as their own short stroke near one end of a link (new, or there from before): join it, and point the link that way.
  const earlier = links.filter((l) => l.path.length >= 2).map((l) => ({ ...l, strokes: [...l.strokes], path: [...l.path], tipAt: l.path.at(-1)!, tailAt: l.path[0]! }));
  const headed = new Set<string>();
  for (const s of free) {
    if (!left.has(s.id)) continue;
    const box = strokesBox([s]);
    const c = center(box);
    let best: { link: (typeof newLinks)[number]; atTail: boolean; d: number } | undefined;
    for (const link of [...newLinks, ...earlier]) {
      const shaft = dist(link.tailAt, link.tipAt);
      if (Math.max(box.w, box.h) > Math.max(0.5 * shaft, reach)) continue;
      for (const [end, atTail] of [[link.tipAt, false], [link.tailAt, true]] as const) {
        const d = dist(c, end);
        if (d <= Math.max(box.w, box.h) + reach / 2 && (!best || d < best.d)) best = { link, atTail, d };
      }
    }
    if (!best) continue;
    best.link.strokes.push(s.id);
    headed.add(best.link.id);
    if (best.atTail) {
      // The head is at the start: the arrow points the other way from how it was drawn.
      [best.link.from, best.link.to] = [best.link.to, best.link.from];
      best.link.path.reverse();
      [best.link.tailAt, best.link.tipAt] = [best.link.tipAt, best.link.tailAt];
    }
    left.delete(s.id);
  }

  for (const { tipAt: _t, tailAt: _s, ...l } of newLinks) {
    // One link per pair and direction: a second stroke between the same blocks is drawn over the first.
    const twin = [...links, ...out].find((x) => x.kind === "link" && x.from === l.from && x.to === l.to) as LinkShape | undefined;
    if (twin) {
      if (out.includes(twin)) twin.strokes.push(...l.strokes);
      else out.push({ ...twin, strokes: [...twin.strokes, ...l.strokes] });
      continue;
    }
    out.push({ ...l, path: l.path.map((p) => ({ x: round(p.x), y: round(p.y) })) });
  }
  for (const { tipAt: _t, tailAt: _s, ...l } of earlier) if (headed.has(l.id)) out.push(l);
  for (const id of changed) out.push(blocks.find((b) => b.id === id)!);
  return { shapes: out, unassigned: [...left] };
}

/** Roles a block can have, for the person's picker and the expansion playbook. Free text is fine too. */
export const SKETCH_ROLES: { role: string; label: string; match: RegExp }[] = [
  { role: "usb-c", label: "USB-C connector", match: /usb[\s-]?c|type[\s-]?c/i },
  { role: "usb", label: "USB connector", match: /\busb\b/i },
  { role: "barrel-jack", label: "DC barrel jack", match: /barrel|dc[\s-]?jack/i },
  { role: "battery", label: "Battery", match: /batt|li[\s-]?(ion|po)|cell\b/i },
  { role: "buck", label: "Buck converter", match: /buck|step[\s-]?down/i },
  { role: "boost", label: "Boost converter", match: /boost|step[\s-]?up/i },
  { role: "ldo", label: "LDO regulator", match: /\bldo\b|linear reg|regulator/i },
  { role: "mcu", label: "Microcontroller", match: /\bmcu\b|micro|stm32|rp2040|esp32|atmega|nrf5|samd/i },
  { role: "can-transceiver", label: "CAN transceiver", match: /\bcan\b|tja10|mcp25|sn65hvd/i },
  { role: "rs485-transceiver", label: "RS-485 transceiver", match: /rs[\s-]?485|max485/i },
  { role: "ethernet-phy", label: "Ethernet PHY", match: /ethernet|\bphy\b|rj45/i },
  { role: "sensor", label: "Sensor", match: /sensor|imu|temp|accel|gyro|bme|bmp/i },
  { role: "memory", label: "Memory (flash, EEPROM)", match: /flash|eeprom|\bram\b|memory/i },
  { role: "crystal", label: "Crystal / oscillator", match: /xtal|crystal|osc/i },
  { role: "led", label: "LED / indicator", match: /\bled\b/i },
  { role: "button", label: "Button / switch", match: /button|switch|\bsw\b/i },
  { role: "header", label: "Header / connector", match: /header|conn|jst|pin ?head|terminal/i },
  { role: "esd", label: "ESD / protection", match: /esd|tvs|protect|fuse/i },
  { role: "opamp", label: "Op-amp stage", match: /op[\s-]?amp|amplifier/i },
  { role: "motor-driver", label: "Motor driver", match: /motor|h[\s-]?bridge/i },
];

/** A role from a typed label ("buck 12→5 V" → "buck"), or undefined. */
export function guessRole(label: string): string | undefined {
  return SKETCH_ROLES.find((r) => r.match.test(label))?.role;
}

/** A schematic sketch's block graph: blocks in reading order (left to right, top to bottom) and the links between them. */
export function blockGraph(sketch: Pick<Sketch, "shapes">): { blocks: BlockShape[]; links: LinkShape[] } {
  const blocks = sketch.shapes.filter((s): s is BlockShape => s.kind === "block");
  blocks.sort((a, b) => a.box.x - b.box.x || a.box.y - b.box.y);
  const order = new Map(blocks.map((b, i) => [b.id, i]));
  const links = sketch.shapes.filter((s): s is LinkShape => s.kind === "link");
  links.sort((a, b) => (order.get(a.from) ?? 0) - (order.get(b.from) ?? 0) || (order.get(a.to) ?? 0) - (order.get(b.to) ?? 0));
  return { blocks, links };
}
