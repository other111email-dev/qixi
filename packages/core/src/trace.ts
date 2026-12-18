/**
 * Signal path tracing (PLAN §5.3): the shortest route between two points,
 * hopping net → part → net. Power nets (GND, +5V, …) are not crossed unless
 * they are an end point, since nearly everything connects through them.
 * This is Zhinü's own heuristic, not a KiCad feature.
 */
import type { Net } from "./connectivity.ts";

export type TraceStep =
  | { kind: "pin"; ref: string; pin: string }
  | { kind: "net"; name: string }
  /** Signal passes through a part, entering on one pin and leaving on another. */
  | { kind: "part"; ref: string; in: string; out: string };

export interface TraceResult {
  steps: TraceStep[];
  /** Parts crossed. */
  parts: number;
}

export interface TraceOptions {
  /** Net names never to cross (in addition to power nets). */
  avoid?: string[];
  /** Allow crossing power nets. */
  throughPower?: boolean;
  /** Give up after this many parts. */
  maxParts?: number;
}

/** End point: "R1.2" (a pin), "U1" (a part: any of its pins) or a net name. */
export function tracePath(nets: Net[], from: string, to: string, opts: TraceOptions = {}): TraceResult | undefined {
  const netOf = new Map<string, Net>();
  const pinsOf = new Map<string, string[]>(); // ref → pins
  const split = new Map<string, [string, string]>(); // "ref.pin" → [ref, pin] (pin names may contain dots: block pins "J2.1")
  for (const n of nets) {
    for (const x of n.nodes) {
      netOf.set(`${x.ref}.${x.pin}`, n);
      split.set(`${x.ref}.${x.pin}`, [x.ref, x.pin]);
      const l = pinsOf.get(x.ref) ?? [];
      if (!l.includes(x.pin)) l.push(x.pin);
      pinsOf.set(x.ref, l);
    }
  }
  const byName = new Map(nets.map((n) => [n.name, n]));
  const avoid = new Set(opts.avoid ?? []);
  const maxParts = opts.maxParts ?? 40;

  type End = { pins: string[]; net?: Net };
  const end = (s: string): End | undefined => {
    if (netOf.has(s)) return { pins: [s] };
    if (pinsOf.has(s)) return { pins: pinsOf.get(s)!.map((p) => `${s}.${p}`) };
    const n = byName.get(s) ?? byName.get(`/${s}`);
    return n ? { pins: [], net: n } : undefined;
  };
  const a = end(from), b = end(to);
  if (!a || !b) return undefined;

  // A whole part as an end point: use its signal pins, not its power pins
  // (unless it only has power pins), or every trace would run through GND.
  const signal = (pins: string[]) => {
    const s = pins.filter((p) => !netOf.get(p)!.power);
    return s.length ? s : pins;
  };
  const bPins = b.pins.length > 1 ? signal(b.pins) : b.pins;
  const aPins = a.pins.length > 1 ? signal(a.pins) : a.pins;
  const targetNets = new Set<Net>(b.net ? [b.net] : bPins.map((p) => netOf.get(p)!));
  const targetPins = new Set(bPins);
  const startNets = a.net ? [{ net: a.net, pin: undefined as string | undefined }] : aPins.map((p) => ({ net: netOf.get(p)!, pin: p }));
  const blocked = (n: Net) => avoid.has(n.name) || (!opts.throughPower && n.power && !targetNets.has(n));

  // Breadth-first search over nets; `prev` remembers how each net was reached.
  const prev = new Map<Net, { from: Net; ref: string; in: string; out: string } | { start: string | undefined }>();
  const depth = new Map<Net, number>();
  const queue: Net[] = [];
  for (const s of startNets) {
    if (prev.has(s.net)) continue;
    prev.set(s.net, { start: s.pin });
    depth.set(s.net, 0);
    queue.push(s.net);
  }
  let found: Net | undefined;
  while (queue.length) {
    const net = queue.shift()!;
    if (targetNets.has(net)) {
      found = net;
      break;
    }
    if (depth.get(net)! >= maxParts) continue;
    if (blocked(net) && depth.get(net)! > 0) continue;
    for (const node of net.nodes) {
      const pins = pinsOf.get(node.ref) ?? [];
      for (const p of pins) {
        if (p === node.pin) continue;
        const next = netOf.get(`${node.ref}.${p}`)!;
        if (prev.has(next) || (blocked(next) && !targetNets.has(next))) continue;
        prev.set(next, { from: net, ref: node.ref, in: node.pin, out: p });
        depth.set(next, depth.get(net)! + 1);
        queue.push(next);
      }
    }
  }
  if (!found) return undefined;

  // Walk back from the target to build the steps.
  const hops: { net: Net; via?: { ref: string; in: string; out: string } }[] = [];
  let cur: Net = found;
  let startPin: string | undefined;
  for (;;) {
    const p = prev.get(cur)!;
    if ("start" in p) {
      hops.unshift({ net: cur });
      startPin = p.start;
      break;
    }
    hops.unshift({ net: cur, via: { ref: p.ref, in: p.in, out: p.out } });
    cur = p.from;
  }
  const steps: TraceStep[] = [];
  if (startPin) {
    const [ref, pin] = split.get(startPin) ?? splitPin(startPin);
    steps.push({ kind: "pin", ref, pin });
  }
  for (const h of hops) {
    if (h.via) steps.push({ kind: "part", ref: h.via.ref, in: h.via.in, out: h.via.out });
    steps.push({ kind: "net", name: h.net.name });
  }
  const endPin = bPins.length ? found.nodes.map((x) => `${x.ref}.${x.pin}`).find((p) => targetPins.has(p)) : undefined;
  if (endPin) {
    const [ref, pin] = split.get(endPin) ?? splitPin(endPin);
    steps.push({ kind: "pin", ref, pin });
  }
  return { steps, parts: hops.filter((h) => h.via).length };
}

function splitPin(s: string): [string, string] {
  const i = s.lastIndexOf(".");
  return [s.slice(0, i), s.slice(i + 1)];
}
