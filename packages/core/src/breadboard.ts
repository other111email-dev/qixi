/**
 * What a breadboard's holes are joined to, for the drawing, hover and cross-probing (batch 47 item 1): the net of each
 * hole, which leg stands in it, and the schematic's pin at each leg, socket and plug. The same rules as the server's check
 * of an arrangement (packages/server/src/code/wiring.ts). Portable: no 3D here.
 */
import { boardFacts } from "./boards.ts";
import { DISPLAY_BOARDS } from "./quick-lcd.ts";
import type { WiringPart, WiringView } from "./live-run.ts";
import type { Anchor } from "./overlays.ts";

type V3 = [number, number, number];

/** The breadboard's joined holes: a column's front five ("L12"), its back five ("U12"), a whole rail ("+", "j-"). */
export const holeStrip = (hole: string): string => {
  const m = /^(j?[+-]|[a-j])(\d+)$/.exec(hole);
  if (!m) return hole;
  if (/[+-]$/.test(m[1]!)) return m[1]!;
  return `${m[1]! <= "e" ? "L" : "U"}${m[2]}`;
};

/** Where a point of a placed part is on the table (the part's turn about z, then its place). */
export function placePoint(at: readonly number[], turn: number, p: readonly number[]): V3 {
  const a = (turn * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return [at[0]! + p[0]! * c - p[1]! * s, at[1]! + p[0]! * s + p[1]! * c, at[2]! + p[2]!];
}

/** Its legs stand in holes: not a servo's plug or an Uno's sockets, which wires go to. */
/** It stands beside the breadboard, a jumper to each of its pins: a servo, a display whose pins point sideways. */
export const besideIt = (p: WiringPart): boolean => p.kind === "servo" || (p.kind === "display" && p.model !== undefined && DISPLAY_BOARDS[p.model]?.leads !== undefined);
export const standsInHoles = (p: WiringPart): boolean => p.kind !== "breadboard" && !besideIt(p) && !(p.kind === "board" && (p.board === undefined || p.board === "uno"));

/** A place on a part (`ref`, a connection point) and what the schematic has there. */
export interface WiredPin { ref: string; point: string; pin?: WiringPart["pins"][number] }
export interface WiredHole { net: string[]; /** The leg in it. */ leg?: WiredPin }

export class WiredNets {
  private parts: Map<string, WiringPart>;
  private strips = new Map<string, Set<string>>();
  private legs = new Map<string, WiredPin>();
  private holesOf = new Map<string, { ref: string; point: string }>();

  constructor(view: Pick<WiringView, "wiring" | "parts">) {
    this.parts = new Map(view.parts.map((p) => [p.ref, p]));
    const holes = view.wiring.parts.flatMap((w) => { const p = this.parts.get(w.ref); return p?.kind === "breadboard" ? Object.entries(p.connect.points).map(([point, q]) => ({ ref: w.ref, point, at: placePoint(w.at, w.turn, q.at) })) : []; });
    const on = (ref: string, point: string, net: string | undefined) => {
      if (net === undefined || this.parts.get(ref)?.kind !== "breadboard") return;
      const k = `${ref}|${holeStrip(point)}`, of = this.strips.get(k) ?? new Set();
      this.strips.set(k, of.add(net));
    };
    for (const w of view.wiring.wires) for (const e of [w.from, w.to]) on(e.ref, e.point, w.net);
    for (const w of view.wiring.parts) {
      const p = this.parts.get(w.ref);
      if (!p || !standsInHoles(p)) continue;
      for (const [point, q] of Object.entries(p.connect.points)) {
        const at = placePoint(w.at, w.turn, q.at), h = holes.find((x) => Math.hypot(x.at[0] - at[0], x.at[1] - at[1]) < 1);
        if (!h) continue;
        const here = this.pinAt(w.ref, point), key = `${h.ref} ${h.point}`;
        // Two names of one leg (a buzzer's "1" and "+"): the one the schematic's pin is at.
        if (!this.legs.get(key)?.pin) this.legs.set(key, here);
        this.holesOf.set(`${w.ref} ${point}`, { ref: h.ref, point: h.point });
        on(h.ref, h.point, here.pin?.net);
      }
    }
  }

  /** The schematic's pin at a part's point; a button's second leg is the pin it is joined to, and of a board's joined copper (its grounds) a socket whose own pin is on no net is the one that is wired. */
  pinAt(ref: string, point: string): WiredPin {
    const p = this.parts.get(ref), at = p?.connect.points[point]?.at;
    if (!p || !at) return { ref, point };
    const joined = p.kind === "board" ? boardFacts(p.board ?? "uno").joined.find((s) => s.includes(point)) : undefined;
    const own = this.ownPin(p, point);
    const pin = own?.net !== undefined ? own : ((joined && p.pins.find((q) => q.net !== undefined && joined.includes(q.point))) ?? own);
    return { ref, point, ...(pin ? { pin } : {}) };
  }
  /** The pin whose own place this is, by any of the place's names. */
  private ownPin(p: WiringPart, point: string): WiringPart["pins"][number] | undefined {
    const at = p.connect.points[point]?.at, same = (n: string) => { const q = p.connect.points[n]?.at; return n === point || (!!q && !!at && q.every((v, i) => v === at[i])); };
    return p.pins.find((q) => same(q.point)) ?? (p.kind === "button" ? p.pins.find((q) => `${q.point}b` === point) : undefined);
  }
  /** Is this point the schematic's pin of that number: its own place, or copper joined to it? */
  isPin(ref: string, point: string, number: string): boolean {
    const p = this.parts.get(ref);
    return !!p && (this.pinAt(ref, point).pin?.number === number || this.ownPin(p, point)?.number === number);
  }
  /** A hole's nets: one, unless the arrangement isn't the schematic's circuit; none: nothing is in its row. */
  hole(ref: string, point: string): WiredHole {
    const leg = this.legs.get(`${ref} ${point}`);
    return { net: [...(this.strips.get(`${ref}|${holeStrip(point)}`) ?? [])], ...(leg ? { leg } : {}) };
  }
  /** The hole a part's leg stands in. */
  holeOf(ref: string, point: string): { ref: string; point: string } | undefined {
    return this.holesOf.get(`${ref} ${point}`);
  }
  /** Every hole whose row or rail is on this net. */
  holesOn(net: string): { ref: string; point: string }[] {
    return [...this.parts.values()].flatMap((p) => (p.kind !== "breadboard" ? [] : Object.keys(p.connect.points).filter((n) => this.strips.get(`${p.ref}|${holeStrip(n)}`)?.has(net)).map((point) => ({ ref: p.ref, point }))));
  }
  /** Every leg, socket and plug point on this net, one name a place. */
  pointsOn(net: string): { ref: string; point: string }[] {
    return [...this.parts.values()].flatMap((p) => (p.kind === "breadboard" ? [] : this.pointsOf(p.ref).filter((x) => this.pinAt(p.ref, x.point).pin?.net === net)));
  }
  /** A part's connection points, one name a place. */
  pointsOf(ref: string): { ref: string; point: string }[] {
    const seen = new Set<string>();
    return Object.entries(this.parts.get(ref)?.connect.points ?? {}).filter(([, q]) => !seen.has(q.at.join()) && !!seen.add(q.at.join())).map(([point]) => ({ ref, point }));
  }
}

/** What the person points at on a breadboard. */
export type WiredThing = { kind: "part"; ref: string } | { kind: "wire"; index: number } | { kind: "hole"; ref: string; point: string } | { kind: "pin"; ref: string; point: string };

/** The symbol a part, or this pin of it, is drawn as: a chip can be several on the sheets. */
const symbolOf = (p: WiringPart, pin?: string) => (pin === undefined ? undefined : p.units?.find((u) => u.pins.includes(pin))) ?? p.symbol;

/** What a click on it selects in the schematic: a hole its net, a leg or socket its pin. Nothing: an empty hole, a pin the symbol hasn't. */
export function wiredAnchors(view: Pick<WiringView, "wiring" | "parts">, nets: WiredNets, t: WiredThing | undefined): Anchor[] {
  if (!t) return [];
  if (t.kind === "wire") { const w = view.wiring.wires[t.index]; return w ? [{ type: "net", name: w.net }] : []; }
  if (t.kind === "hole") return nets.hole(t.ref, t.point).net.map((name) => ({ type: "net", name }));
  const p = view.parts.find((x) => x.ref === t.ref), pin = t.kind === "pin" ? nets.pinAt(t.ref, t.point).pin : undefined;
  if (!p || (t.kind === "pin" && !pin)) return [];
  if (pin) { const s = symbolOf(p, pin.number); return s ? [{ type: "pin", id: s.uuid, pin: pin.number, path: s.path }] : []; }
  return (p.units ?? (p.symbol ? [p.symbol] : [])).map((s) => ({ type: "symbol", id: s.uuid, path: s.path }));
}

/** What a selection marks on the breadboard: parts, single points of them, nets. */
export interface WiredPicked { parts: Set<string>; points: { ref: string; point: string }[]; nets: Set<string> }
export function wiredPicked(view: Pick<WiringView, "parts">, nets: WiredNets, anchors: readonly Anchor[]): WiredPicked {
  const out: WiredPicked = { parts: new Set(), points: [], nets: new Set() };
  const here = (id: string, path?: string) => view.parts.find((p) => [...(p.units ?? []), ...(p.symbol ? [p.symbol] : [])].some((s) => s.uuid === id && (path === undefined || s.path === path)));
  for (const a of anchors) {
    if (a.type === "net") out.nets.add(a.name);
    else if (a.type === "symbol") { const p = here(a.id, a.path); if (p) out.parts.add(p.ref); }
    else if (a.type === "pin") { const p = here(a.id, a.path); if (p) out.points.push(...nets.pointsOf(p.ref).filter((x) => nets.isPin(p.ref, x.point, a.pin))); }
  }
  return out;
}

/** What is under the pointer, in words: the name, and what it is on. `net`: whose voltage may be said after it. */
export function wiredWords(view: Pick<WiringView, "wiring" | "parts">, nets: WiredNets, t: WiredThing): { name: string; about: string; net?: string } | undefined {
  if (t.kind === "wire") { const net = view.wiring.wires[t.index]?.net; return net === undefined ? undefined : { name: net, about: "", net }; }
  const p = view.parts.find((x) => x.ref === t.ref);
  if (!p) return undefined;
  if (t.kind === "part") return { name: t.ref, about: p.value ?? "" };
  const pinName = (x: WiredPin) => {
    const board = view.parts.find((q) => q.ref === x.ref)?.kind === "board";
    if (!x.pin) return `${x.ref} ${x.point}`;
    const n = board ? x.point : x.pin.name;
    return `${x.ref}.${x.pin.number}${n && n !== "~" && n !== x.pin.number ? ` (${n})` : ""}`;
  };
  if (t.kind === "pin") {
    const x = nets.pinAt(t.ref, t.point), net = x.pin?.net;
    return { name: pinName(x), about: net ?? "not connected", ...(net !== undefined ? { net } : {}) };
  }
  const h = nets.hole(t.ref, t.point), strip = holeStrip(t.point), m = /^([LU])(\d+)$/.exec(strip);
  const row = m ? `row ${m[2]}, ${m[1] === "L" ? "a to e" : "f to j"}` : `the ${strip.startsWith("j") ? "back" : "front"} ${strip.at(-1)} rail`;
  return { name: `Hole ${t.point}`, about: h.net.length ? `${h.net.join(" and ")}${h.leg ? `, with ${pinName(h.leg)}` : ""}` : `${row}: ${h.leg ? `only ${pinName(h.leg)}` : "nothing in it"}`, ...(h.net.length === 1 ? { net: h.net[0]! } : {}) };
}
