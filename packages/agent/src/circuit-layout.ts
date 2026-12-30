/**
 * Where the parts of a small circuit go (Q0210): plain code, so that an AI says what is in a circuit and doesn't have to
 * work out millimetres over many requests. By the drafting rules (drawing-guide.ts): supplies up, ground down, a signal
 * from left to right, parts of one path together.
 *
 * Parts between a supply and ground stand in a column. Every part with more pins starts a group, and the two-pin parts
 * on its nets go beside its pins: upright to a supply or ground, lying down along a signal. Groups stand side by side.
 * Not for a page of parts: `MOST` is where it stops being a small circuit.
 */
import { applyTransform, type Box, libSymbolBox, type LibSymbol, type Point, railName, railPointsDown, symbolTransform } from "@zhinu/core";

export const MOST = 24;
export type Turn = 0 | 90 | 180 | 270;
export interface CircuitPart { ref: string; symbol: LibSymbol }
/** `pins`: "R1.2", by the pin's number. */
export interface CircuitNet { name: string; pins: string[] }
export interface Spot { ref: string; at: Point; rotation: Turn }

const G = 1.27;
const snap = (v: number) => Math.round(v / G) * G;
/** Drawn with rail symbols, not wires. "VIN" is a supply's name, "vin" a signal's. */
export const isRail = (net: string) => railPointsDown(net) || /^\+?v?\d+v\d*|^\+(?!in)/i.test(net) || (net === net.toUpperCase() && !!railName(net));

interface PinAt { number: string; at: Point; out: Turn }
const pinsOf = (s: LibSymbol, r: Turn, at: Point = { x: 0, y: 0 }): PinAt[] => {
  const t = symbolTransform(r, null);
  return s.pins.filter((p) => p.unit <= 1 && p.bodyStyle <= 1).map((p) => {
    const a = (p.angle * Math.PI) / 180, dx = Math.round(Math.cos(a) * t.x1 + Math.sin(a) * t.y1), dy = Math.round(Math.cos(a) * t.x2 + Math.sin(a) * t.y2);
    return { number: p.number, at: applyTransform(at, t, p.at), out: dx > 0 ? 180 : dx < 0 ? 0 : dy > 0 ? 90 : 270 };
  });
};
const step = (o: Turn, d: number): Point => ({ x: o === 0 ? d : o === 180 ? -d : 0, y: o === 90 ? -d : o === 270 ? d : 0 });
const plus = (a: Point, b: Point): Point => ({ x: a.x + b.x, y: a.y + b.y });
const meet = (a: Box, b: Box) => a.min.x < b.max.x && a.max.x > b.min.x && a.min.y < b.max.y && a.max.y > b.min.y;

export function layCircuit(parts: readonly CircuitPart[], nets: readonly CircuitNet[], from: Point): Spot[] {
  const by = new Map(parts.map((p) => [p.ref, p.symbol])), netOf = new Map<string, CircuitNet>();
  for (const n of nets) for (const p of n.pins) netOf.set(p, n);
  const split = (p: string) => ({ ref: p.slice(0, p.lastIndexOf(".")), pin: p.slice(p.lastIndexOf(".") + 1) });
  const own = (ref: string) => [...new Set(pinsOf(by.get(ref)!, 0).map((p) => p.number))];
  const net = (ref: string, pin: string) => netOf.get(`${ref}.${pin}`);
  const two = (ref: string) => own(ref).length === 2;
  const up = (n: CircuitNet | undefined) => !!n && isRail(n.name) && !railPointsDown(n.name);
  const down = (n: CircuitNet | undefined) => !!n && railPointsDown(n.name);
  const done = new Map<string, Spot>();
  /** What is placed in the group being laid out, with room for its texts. */
  let boxes: Box[] = [], placed: { ref: string; pin: PinAt }[] = [];

  const room = (ref: string, r: Turn, at: Point): Box => {
    const b = libSymbolBox(by.get(ref)!, at, r, null), upright = b.max.y - b.min.y >= b.max.x - b.min.x;
    // Reference and value stand right of an upright part and above one lying down (engine, autoplace).
    return two(ref) ? { min: { x: b.min.x - 2, y: b.min.y - (upright ? 2 : 6) }, max: { x: b.max.x + (upright ? 9 : 2), y: b.max.y + 2 } } : { min: { x: b.min.x - 3, y: b.min.y - 6 }, max: { x: b.max.x + 5, y: b.max.y + 6 } };
  };
  const put = (ref: string, r: Turn, at: Point) => {
    done.set(ref, { ref, at, rotation: r });
    boxes.push(room(ref, r, at));
    for (const pin of pinsOf(by.get(ref)!, r, at)) placed.push({ ref, pin });
  };
  /** Turned so that this pin looks that way, with it at `at`; moved on by `on` until there is room. */
  const putPin = (ref: string, pin: string, out: Turn, at: Point, on: Point) => {
    const r = ([0, 90, 180, 270] as const).find((x) => pinsOf(by.get(ref)!, x).find((p) => p.number === pin)?.out === out) ?? 0;
    const off = pinsOf(by.get(ref)!, r).find((p) => p.number === pin)!.at;
    let here = { x: snap(at.x - off.x), y: snap(at.y - off.y) };
    for (let i = 0; i < 40 && boxes.some((b) => meet(b, room(ref, r, here))); i++) here = plus(here, on);
    put(ref, r, here);
  };

  /** From a supply to ground through parts on end, each once. */
  const column = (n: CircuitNet, path: { ref: string; in: string; out: string }[]): { ref: string; in: string; out: string }[] | undefined => {
    let best: ReturnType<typeof column>;
    for (const p of n.pins) {
      const { ref, pin } = split(p);
      if (done.has(ref) || path.some((x) => x.ref === ref)) continue;
      const pins = own(ref), at = pinsOf(by.get(ref)!, 0);
      // A transistor stands in it when it is entered at the top and left at the bottom, as it is drawn.
      const ends = pins.length === 2 ? pins.filter((x) => x !== pin) : pins.length === 3 && at.find((x) => x.number === pin)?.out === 90 ? at.filter((x) => x.out === 270).map((x) => x.number) : [];
      for (const out of ends) {
        const next = net(ref, out), way = [...path, { ref, in: pin, out }];
        if (!next) continue;
        const whole = down(next) ? way : isRail(next.name) ? undefined : column(next, way);
        if (whole && (!best || whole.length < best.length)) best = whole;
      }
    }
    return best;
  };

  /** The two-pin parts on nets that are there already. */
  const around = () => {
    for (let more = true; more; ) {
      more = false;
      const next = parts.filter((p) => !done.has(p.ref) && two(p.ref)).flatMap((p) => {
        const ends = own(p.ref).map((pin) => ({ pin, net: net(p.ref, pin) }));
        const hits = ends.map((e) => (e.net && !isRail(e.net.name) ? placed.find((q) => netOf.get(`${q.ref}.${q.pin.number}`) === e.net) : undefined));
        const i = hits.findIndex((h) => h);
        if (i < 0) return [];
        const other = ends[1 - i]!, rail = up(other.net) ? 1 : down(other.net) ? -1 : 0;
        // To ground from the lowest pin of the net, to a supply from the highest: its wire then doesn't come back over it.
        const hit = rail ? placed.filter((q) => netOf.get(`${q.ref}.${q.pin.number}`) === ends[i]!.net).reduce((a, b) => ((b.pin.at.y - a.pin.at.y) * rail < 0 ? b : a)) : hits[i]!;
        return [{ ref: p.ref, pin: ends[i]!.pin, hit, other: hits[1 - i], rail }];
      }).sort((a, b) => Number(!!b.other) - Number(!!a.other) || Math.abs(b.rail) - Math.abs(a.rail))[0];
      if (!next) return;
      more = true;
      const { ref, pin, hit, other, rail } = next, out = hit.pin.out, side = out === 0 || out === 180;
      if (other && other.ref === hit.ref) {
        // From one pin of a part to another of it (feedback): lying above it, or below when it comes from a lower pin.
        const [l, r] = hit.pin.at.x <= other.pin.at.x ? [hit, other] : [other, hit], b = libSymbolBox(by.get(hit.ref)!, done.get(hit.ref)!.at, done.get(hit.ref)!.rotation, null);
        const low = Math.max(l.pin.at.y, r.pin.at.y) > (b.min.y + b.max.y) / 2 + G;
        putPin(ref, l === hit ? pin : own(ref).find((x) => x !== pin)!, 180, { x: l.pin.at.x, y: snap(low ? b.max.y + 7.62 : b.min.y - 7.62) }, { x: 0, y: low ? 5.08 : -5.08 });
      } else if (rail) {
        // Upright, its other end to the supply above or the ground below.
        const turn = ([0, 90, 180, 270] as const).find((x) => pinsOf(by.get(ref)!, x).find((p) => p.number === pin)?.out === (rail > 0 ? 270 : 90)) ?? 0, off = pinsOf(by.get(ref)!, turn).find((p) => p.number === pin)!.at;
        const under = plus(hit.pin.at, step(out, 5.08));
        // In line with the pin when that way is free, else beside what is there.
        const straight = out === (rail > 0 ? 90 : 270) && !boxes.some((b) => meet(b, room(ref, turn, { x: under.x - off.x, y: under.y - off.y })));
        const at = plus(hit.pin.at, straight ? step(out, 5.08) : plus(side ? step(out, 7.62) : { x: 10.16, y: 0 }, { x: 0, y: rail > 0 ? -5.08 : 5.08 }));
        putPin(ref, pin, rail > 0 ? 270 : 90, at, straight ? step(out, 5.08) : { x: out === 180 ? -5.08 : 5.08, y: 0 });
      } else putPin(ref, pin, ((out + 180) % 360) as Turn, plus(hit.pin.at, step(out, 7.62)), step(out, 5.08));
    }
  };

  let x = from.x;
  /** One group: where it is so far is its own; then beside the last one, all tops level. */
  const group = (lay: () => void) => {
    boxes = [];
    placed = [];
    const before = new Set(done.keys());
    lay();
    around();
    const dx = snap(x - Math.min(...boxes.map((b) => b.min.x))) , dy = snap(from.y - Math.min(...boxes.map((b) => b.min.y)));
    for (const [ref, s] of done) if (!before.has(ref)) s.at = { x: snap(s.at.x + dx), y: snap(s.at.y + dy) };
    x = Math.max(...boxes.map((b) => b.max.x)) + dx + 7.62;
  };

  for (const n of nets.filter(up)) for (let way = column(n, []); way; way = column(n, [])) {
    const c = way;
    group(() => {
      let y = 0;
      for (const p of c) {
        putPin(p.ref, p.in, 90, { x: 0, y }, { x: 0, y: 2.54 });
        y = placed.findLast((q) => q.ref === p.ref && q.pin.number === p.out)!.pin.at.y + 7.62;
      }
    });
  }
  for (const p of parts) if (!done.has(p.ref) && !two(p.ref)) group(() => put(p.ref, 0, { x: 0, y: 0 }));
  for (const p of parts) if (!done.has(p.ref)) group(() => {
    const [a, b] = own(p.ref) as [string, string], na = net(p.ref, a), nb = net(p.ref, b);
    // Upright when an end goes to a supply or ground, else along the signal, the end that fewer others are on to the left.
    if (up(na) || down(nb)) putPin(p.ref, a, 90, { x: 0, y: 0 }, { x: 0, y: 0 });
    else if (up(nb) || down(na)) putPin(p.ref, b, 90, { x: 0, y: 0 }, { x: 0, y: 0 });
    else putPin(p.ref, (nb?.pins.length ?? 0) < (na?.pins.length ?? 0) ? b : a, 180, { x: 0, y: 0 }, { x: 0, y: 0 });
  });
  return parts.map((p) => done.get(p.ref)!);
}

/** Which pins of a net to join with wires: each to the nearest one that is joined already. */
export function wiresOf(pins: readonly { pin: string; at: Point }[]): [string, string][] {
  const [first, ...rest] = pins, out: [string, string][] = [];
  if (!first) return out;
  const inNet = [first];
  while (rest.length) {
    let best = { d: Infinity, i: 0, to: first };
    for (const [i, p] of rest.entries()) for (const q of inNet) {
      const d = Math.abs(p.at.x - q.at.x) + Math.abs(p.at.y - q.at.y);
      if (d < best.d) best = { d, i, to: q };
    }
    const [p] = rest.splice(best.i, 1);
    inNet.push(p!);
    out.push([best.to.pin, p!.pin]);
  }
  return out;
}
