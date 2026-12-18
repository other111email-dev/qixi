/**
 * Nodes with no DC path to ground (D0124): ngspice can't solve the operating
 * point of a node that only capacitors, current sources or nothing at all
 * connect to ground ("singular matrix: check node …"). Typical causes in a
 * design: a supply stand-in whose both ends go only to a heater, a floating
 * connector pin, a stand-in pin that isn't wired, two capacitors in series.
 *
 * This reads SPICE text (the top-level elements, and every `.subckt` found in
 * the deck or its libraries for what conducts inside) and groups nodes that
 * conduct DC to each other. Which terminals of an element conduct at DC is
 * standard SPICE (ngspice manual ch. 3–8): R, L, V, switches, the output pair
 * of E/H and of a B source written `V=`; diodes and BJTs/JFETs between all
 * their terminals; a MOSFET's drain, source and bulk (not its gate). C, I, G,
 * F and a B source written `I=` give no DC path. Anything not understood
 * (an unknown subcircuit, an OSDI device) counts as conducting between all its
 * terminals, so nothing is flagged that might be fine.
 *
 * XSPICE `A` devices (D0510) are read against ngspice's built-in code models
 * (xspice.ts): an analog output drives its node (a path to ground), an analog
 * input doesn't load it, a device like a switch or a Zener conducts between
 * its analog nodes, and **digital nodes aren't analog nodes at all**: they are
 * never reported or tied (a resistor on a digital node is an ngspice error).
 * A subcircuit's port that only digital ports use inside is digital outside too.
 *
 * Portable (D0019).
 */

import { aLineNodes, modelTypes, parseALine } from "./xspice.ts";

const GROUND = new Set(["0", "gnd"]);

interface Subckt {
  ports: string[];
  lines: string[];
}

/** Join "+" continuation lines, drop comments and blank lines. */
function logicalLines(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.replace(/\r/g, "").split("\n")) {
    const l = raw.replace(/\s;.*$/, "").trimEnd();
    if (!l.trim() || /^\s*\*/.test(l)) continue;
    if (/^\s*\+/.test(l) && out.length) out[out.length - 1] += ` ${l.replace(/^\s*\+/, "")}`;
    else out.push(l.trim());
  }
  return out;
}

/** `.subckt` definitions in some SPICE text, by lower-case name. */
export function subcktsIn(text: string, into = new Map<string, Subckt>()): Map<string, Subckt> {
  let cur: { name: string; sub: Subckt } | undefined;
  for (const l of logicalLines(text)) {
    const m = l.match(/^\.subckt\s+(\S+)\s*(.*)$/i);
    if (m) {
      const ports = m[2]!.replace(/\s(params:|\w+\s*=).*/i, "").trim().split(/\s+/).filter(Boolean).map((p) => p.toLowerCase());
      cur = { name: m[1]!.toLowerCase(), sub: { ports, lines: [] } };
      continue;
    }
    if (/^\.ends\b/i.test(l)) {
      if (cur && !into.has(cur.name)) into.set(cur.name, cur.sub);
      cur = undefined;
      continue;
    }
    if (cur) cur.sub.lines.push(l);
  }
  return into;
}

/** Nodes of an element line and which of them conduct together: groups of node names. */
function elementGroups(line: string, subs: Map<string, Subckt>, models: Set<string>, depth: number, types: Map<string, string> = new Map()): string[][] {
  const t = line.replace(/\(/g, " ( ").replace(/\)/g, " ) ").split(/\s+/).filter(Boolean);
  const letter = t[0]![0]!.toUpperCase();
  const n = (k: number) => t.slice(1, 1 + k).map((x) => x.toLowerCase());
  const nodesUntilModel = (max: number) => {
    const out: string[] = [];
    for (const x of t.slice(1, 1 + max)) {
      if (models.has(x.toLowerCase()) || x.includes("=")) break;
      out.push(x.toLowerCase());
    }
    return out;
  };
  switch (letter) {
    case "R":
    case "L":
    case "V":
    case "W":
      return [n(2)];
    case "S":
      return [n(2)];
    case "C":
    case "I":
    case "G":
    case "F":
    case "K":
      return n(letter === "K" ? 0 : 2).map((x) => [x]);
    case "E":
    case "H":
      return [n(2), ...(letter === "E" && !/value|vol\s*=|poly/i.test(line) ? n(4).slice(2).map((x) => [x]) : [])];
    case "B":
      return /\bi\s*=/i.test(line) ? n(2).map((x) => [x]) : [n(2)];
    case "D":
      return [n(2)];
    case "Q":
    case "J":
    case "Z":
      return [nodesUntilModel(letter === "Q" ? 4 : 3)];
    case "M": {
      const [d, g, s, b] = nodesUntilModel(4);
      return [[d, s, b].filter((x): x is string => !!x), ...(g ? [[g]] : [])];
    }
    case "X": {
      const rest = t.slice(1);
      const cut = rest.findIndex((x) => x.toLowerCase() === "params:" || x.includes("="));
      const toks = cut < 0 ? rest : rest.slice(0, cut);
      const name = toks[toks.length - 1]?.toLowerCase() ?? "";
      const nodes = toks.slice(0, -1).map((x) => x.toLowerCase());
      const sub = subs.get(name);
      if (!sub || depth > 8 || sub.ports.length !== nodes.length) return [nodes];
      // Port groups inside the subcircuit, mapped to the outside nodes.
      return portGroups(sub, subs, models, depth + 1, types).map((g) => g.map((i) => (i < 0 ? "0" : nodes[i]!)));
    }
    case "A": {
      // XSPICE (D0510): read against the built-in code model; digital nodes take no part.
      const a = parseALine(line, types);
      if (!a) return [t.slice(1, -1).filter((x) => !/[=()[\]%~]/.test(x) && !/^null$/i.test(x)).map((x) => x.toLowerCase())];
      const k = aLineNodes(a);
      if (k.conducts) return [[...k.driven, ...k.read]];
      return [...k.driven.map((x) => [x, "0"]), ...k.read.map((x) => [x])];
    }
    default:
      // N (OSDI), T, O, U, Y, P: assume everything conducts.
      return [t.slice(1, -1).filter((x) => !/[=()[\]]/.test(x)).map((x) => x.toLowerCase())];
  }
}

const portCache = new WeakMap<Subckt, number[][]>();

/** Which ports of a subcircuit conduct DC to each other (and to ground inside it): groups of port indexes; -1 = ground. */
function portGroups(sub: Subckt, subs: Map<string, Subckt>, models: Set<string>, depth: number, types: Map<string, string> = new Map()): number[][] {
  const hit = portCache.get(sub);
  if (hit) return hit;
  const uf = new UnionFind();
  for (const l of sub.lines) {
    if (l.startsWith(".")) continue;
    for (const g of elementGroups(l, subs, models, depth, types)) uf.join(g);
  }
  const byRoot = new Map<string, number[]>();
  sub.ports.forEach((p, i) => {
    const r = uf.find(p);
    byRoot.set(r, [...(byRoot.get(r) ?? []), i]);
  });
  const ground = uf.find("0");
  const groups = [...byRoot.entries()].map(([r, idx]) => (r === ground || r === uf.find("gnd") ? [...idx, -1] : idx));
  portCache.set(sub, groups);
  return groups;
}

class UnionFind {
  private parent = new Map<string, string>();
  find(x: string): string {
    if (GROUND.has(x)) x = "0";
    let p = this.parent.get(x) ?? x;
    if (p === x) return x;
    p = this.find(p);
    this.parent.set(x, p);
    return p;
  }
  join(nodes: (string | number)[]): void {
    const ns = nodes.map((x) => (x === -1 ? "0" : String(x))).filter(Boolean);
    for (const x of ns) if (!this.parent.has(x)) this.parent.set(x, x);
    for (let i = 1; i < ns.length; i++) {
      const a = this.find(ns[0]!);
      const b = this.find(ns[i]!);
      if (a !== b) this.parent.set(b, a);
    }
  }
  nodes(): string[] {
    return [...this.parent.keys()];
  }
}

/** Groups of nodes (lower-case, as in the deck) with no DC path to ground, largest first. */
export function floatingNodes(deck: string, libraries: string[] = []): string[][] {
  const subs = new Map<string, Subckt>();
  for (const t of [deck, ...libraries]) subcktsIn(t, subs);
  const models = new Set<string>();
  for (const t of [deck, ...libraries]) for (const l of logicalLines(t)) {
    const m = l.match(/^\.model\s+(\S+)/i);
    if (m) models.add(m[1]!.toLowerCase());
  }
  const types = new Map<string, string>();
  for (const t of [deck, ...libraries]) modelTypes(t, types);
  const digital = digitalNodes(deck, libraries);
  const uf = new UnionFind();
  uf.join(["0"]);
  let inSub = 0;
  let inControl = false;
  // The first line of a deck is its title, whatever it says.
  for (const l of logicalLines(deck.replace(/\r/g, "").split("\n").slice(1).join("\n"))) {
    if (/^\.control\b/i.test(l)) inControl = true;
    if (inControl) {
      if (/^\.endc\b/i.test(l)) inControl = false;
      continue;
    }
    if (/^\.subckt\b/i.test(l)) inSub++;
    else if (/^\.ends\b/i.test(l)) inSub--;
    if (inSub || l.startsWith(".")) continue;
    for (const g of elementGroups(l, subs, models, 0, types)) uf.join(g);
  }
  const ground = uf.find("0");
  const islands = new Map<string, string[]>();
  for (const node of uf.nodes()) {
    const r = uf.find(node);
    if (r === ground || digital.has(node)) continue;
    islands.set(r, [...(islands.get(r) ?? []), node]);
  }
  return [...islands.values()].map((g) => g.sort()).sort((a, b) => b.length - a.length || a[0]!.localeCompare(b[0]!));
}

/**
 * Loops of voltage sources (and inductors, which are shorts at DC): two
 * sources forcing the same pair of nodes, e.g. a supply stand-in on an input
 * connector in parallel with the signal source. ngspice can't solve those
 * ("singular matrix: check node v1#branch"). Top-level elements only; each
 * loop as the element names in it and its nodes (lower-case).
 */
export function voltageLoops(deck: string): { elements: string[]; nodes: string[] }[] {
  const adj = new Map<string, { to: string; el: string }[]>();
  const norm = (x: string) => (GROUND.has(x.toLowerCase()) ? "0" : x.toLowerCase());
  const path = (from: string, to: string): string[] | undefined => {
    const prev = new Map<string, { node: string; el: string }>();
    const seen = new Set([from]);
    const q = [from];
    while (q.length) {
      const n = q.shift()!;
      if (n === to) break;
      for (const e of adj.get(n) ?? []) if (!seen.has(e.to)) (seen.add(e.to), prev.set(e.to, { node: n, el: e.el }), q.push(e.to));
    }
    if (!seen.has(to)) return undefined;
    const els: string[] = [];
    for (let n = to; n !== from; n = prev.get(n)!.node) els.push(prev.get(n)!.el);
    return els;
  };
  const loops: { elements: string[]; nodes: string[] }[] = [];
  let inSub = 0;
  let inControl = false;
  for (const l of logicalLines(deck.replace(/\r/g, "").split("\n").slice(1).join("\n"))) {
    if (/^\.control\b/i.test(l)) inControl = true;
    if (inControl) {
      if (/^\.endc\b/i.test(l)) inControl = false;
      continue;
    }
    if (/^\.subckt\b/i.test(l)) inSub++;
    else if (/^\.ends\b/i.test(l)) inSub--;
    if (inSub || l.startsWith(".")) continue;
    const t = l.split(/\s+/);
    const letter = t[0]![0]!.toUpperCase();
    const forcing = letter === "V" || letter === "L" || letter === "H" || (letter === "E") || (letter === "B" && /\bv\s*=/i.test(l));
    if (!forcing || t.length < 3) continue;
    const a = norm(t[1]!);
    const b = norm(t[2]!);
    if (a === b) continue;
    const p = path(a, b);
    if (p) loops.push({ elements: [t[0]!, ...p], nodes: [a, b] });
    adj.set(a, [...(adj.get(a) ?? []), { to: b, el: t[0]! }]);
    adj.set(b, [...(adj.get(b) ?? []), { to: a, el: t[0]! }]);
  }
  return loops;
}

/** Digital nodes inside a subcircuit (by A lines and nested subcircuits) and its other nodes. */
function subNodeKinds(sub: Subckt, subs: Map<string, Subckt>, types: Map<string, string>, depth: number, seen: Map<Subckt, { digital: Set<string>; analog: Set<string> }>): { digital: Set<string>; analog: Set<string> } {
  const hit = seen.get(sub);
  if (hit) return hit;
  const out = { digital: new Set<string>(), analog: new Set<string>() };
  seen.set(sub, out);
  for (const l of sub.lines) {
    if (l.startsWith(".")) continue;
    for (const k of lineNodeKinds(l, subs, types, depth, seen)) (k.digital ? out.digital : out.analog).add(k.node);
  }
  return out;
}

/** A line's nodes, each digital or not. */
function lineNodeKinds(line: string, subs: Map<string, Subckt>, types: Map<string, string>, depth: number, seen: Map<Subckt, { digital: Set<string>; analog: Set<string> }>): { node: string; digital: boolean }[] {
  const t = line.replace(/\(/g, " ( ").replace(/\)/g, " ) ").split(/\s+/).filter(Boolean);
  const letter = t[0]?.[0]?.toUpperCase();
  if (letter === "A") {
    const a = parseALine(line, types);
    if (!a) return [];
    const k = aLineNodes(a);
    return [...k.digital.map((node) => ({ node, digital: true })), ...[...k.driven, ...k.read].map((node) => ({ node, digital: false }))];
  }
  if (letter === "X") {
    const rest = t.slice(1);
    const cut = rest.findIndex((x) => x.toLowerCase() === "params:" || x.includes("="));
    const toks = cut < 0 ? rest : rest.slice(0, cut);
    const sub = subs.get(toks[toks.length - 1]?.toLowerCase() ?? "");
    const nodes = toks.slice(0, -1).map((x) => x.toLowerCase());
    if (!sub || depth > 8 || sub.ports.length !== nodes.length) return nodes.map((node) => ({ node, digital: false }));
    const k = subNodeKinds(sub, subs, types, depth + 1, seen);
    return nodes.map((node, i) => ({ node, digital: k.digital.has(sub.ports[i]!) && !k.analog.has(sub.ports[i]!) }));
  }
  if (!letter || letter === "K") return [];
  return elementGroups(line, subs, new Set(types.keys()), depth, types).flat().map((node) => ({ node, digital: false }));
}

/**
 * The deck's top-level digital nodes (D0510, lower-case): every node an XSPICE `A` line uses as a digital (or real)
 * port, and every node on a subcircuit port that only digital ports use inside. These are what ngspice's `eprvcd`
 * writes, and they take no part in the DC-path check.
 */
export function digitalNodes(deck: string, libraries: string[] = []): Set<string> {
  const subs = new Map<string, Subckt>();
  for (const t of [deck, ...libraries]) subcktsIn(t, subs);
  const types = new Map<string, string>();
  for (const t of [deck, ...libraries]) modelTypes(t, types);
  const seen = new Map<Subckt, { digital: Set<string>; analog: Set<string> }>();
  const digital = new Set<string>();
  const analog = new Set<string>();
  let inSub = 0;
  let inControl = false;
  for (const l of logicalLines(deck.replace(/\r/g, "").split("\n").slice(1).join("\n"))) {
    if (/^\.control\b/i.test(l)) inControl = true;
    if (inControl) {
      if (/^\.endc\b/i.test(l)) inControl = false;
      continue;
    }
    if (/^\.subckt\b/i.test(l)) inSub++;
    else if (/^\.ends\b/i.test(l)) inSub--;
    if (inSub || l.startsWith(".")) continue;
    for (const k of lineNodeKinds(l, subs, types, 0, seen)) (k.digital ? digital : analog).add(k.node);
  }
  for (const n of analog) digital.delete(n);
  digital.delete("0");
  return digital;
}

/**
 * A subcircuit's digital ports (D0510; lower-case port → "in" or "out"): ports only digital ports use inside, "out"
 * when an A line drives it (an output port of its code model). Undefined when the text has no such subcircuit.
 */
export function subcktDigitalPorts(text: string, name: string): Map<string, "in" | "out"> | undefined {
  const subs = subcktsIn(text);
  const sub = subs.get(name.toLowerCase());
  if (!sub) return undefined;
  const types = modelTypes(text);
  const k = subNodeKinds(sub, subs, types, 0, new Map());
  const driven = new Set<string>();
  for (const l of sub.lines) {
    if (!/^a/i.test(l)) continue;
    const a = parseALine(l, types);
    if (a) for (const c of a.conns) if (c.port.kind === "d" && c.port.dir !== "in") for (const n of c.nodes.flat()) driven.add(n);
  }
  const out = new Map<string, "in" | "out">();
  for (const p of sub.ports) if (k.digital.has(p) && !k.analog.has(p)) out.set(p, driven.has(p) ? "out" : "in");
  return out;
}
