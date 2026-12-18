/**
 * Turning human/agent references into design objects:
 *   "R1"      → the part (every unit and every sheet copy)
 *   "R1.2"    → pin 2 of R1
 *   "GND", "/IN", "net:/stage_a/OUT" → a net by name
 * Designators are per sheet copy (a reused sheet gives R101 and R201), so a
 * reference always lands in exactly the copy it names.
 */
import { sheetInstances } from "./connectivity.ts";
import { applyTransform, symbolTransform } from "./geometry.ts";
import type { Point, Project } from "./model.ts";
import type { Anchor } from "./overlays.ts";
import { buildFindIndex, findPin, netsNamed, pinsNamed } from "./find-query.ts";

export interface SymbolHit {
  /** Symbol uuid (one per placed unit). */
  id: string;
  file: string;
  /** Sheet copy the designator belongs to. */
  path: string;
  unit: number;
  libId: string;
}

export function findSymbols(project: Project, ref: string): SymbolHit[] {
  const files = new Set(sheetInstances(project).map((i) => i.file));
  const out: SymbolHit[] = [];
  for (const file of files) {
    for (const s of project.sheets[file]!.symbols) {
      for (const a of s.annotations) if (a.reference === ref) out.push({ id: s.uuid, file, path: a.path, unit: a.unit, libId: s.libId });
    }
  }
  return out;
}

/** The placed unit of `ref` that carries `pin`, as a pin anchor. */
export function pinAnchor(project: Project, ref: string, pin: string): Extract<Anchor, { type: "pin" }> | undefined {
  for (const h of findSymbols(project, ref)) {
    const lib = project.sheets[h.file]!.libSymbols[h.libId];
    if (lib?.pins.some((p) => p.number === pin && (p.unit === 0 || p.unit === h.unit))) return { type: "pin", id: h.id, pin, path: h.path };
  }
  return undefined;
}

export class ResolveError extends Error {}

export interface Resolved {
  anchors: Anchor[];
  /** What was found, in words (for agents and logs). */
  description: string;
}

/**
 * "R1.2" → R1 pin 2, and "A1.J2.1" → block A1 pin "J2.1": block pin names
 * contain a dot (connector.pin, D0114), so the part is the shortest prefix
 * that is a real designator and the rest is the pin name.
 */
export function splitPinRef(project: Project, t: string): { ref: string; pin: string } | undefined {
  for (let i = t.indexOf("."); i > 0; i = t.indexOf(".", i + 1)) {
    if (findSymbols(project, t.slice(0, i)).length) return { ref: t.slice(0, i), pin: t.slice(i + 1) };
  }
  return undefined;
}

/**
 * Resolve "R1", "R1.2" or a net name (optionally prefixed "net:"). The exact forms are tried first,
 * as before; then the forms people type (D0339, find-query.ts): "r1", "R1 pin 2", "R1-2", "R1pin2",
 * "U1.OUT" (a pin's name), "OUT" for "/stage/OUT" when that is the only such net.
 */
export function resolveTarget(project: Project, target: string, netNames: Iterable<string>): Resolved {
  const t = target.trim();
  const nets = new Set(netNames);
  const netOf = (name: string): Resolved | undefined => {
    const n = netsNamed(nets, name);
    return n.length === 1 ? { anchors: [{ type: "net", name: n[0]! }], description: `net ${n[0]}` } : undefined;
  };
  if (t.startsWith("net:")) {
    const name = t.slice(4);
    if (nets.has(name)) return { anchors: [{ type: "net", name }], description: `net ${name}` };
    const r = netOf(name);
    if (r) return r;
    throw new ResolveError(`No net named "${name}"${suggest(name, nets)}`);
  }
  const hits = findSymbols(project, t);
  const sp = hits.length ? undefined : splitPinRef(project, t);
  if (sp) {
    const { ref, pin } = sp;
    const a = pinAnchor(project, ref, pin) ?? pinByName(project, ref, pin);
    if (!a) throw new ResolveError(`${ref} has no pin "${pin}"`);
    return { anchors: [a], description: `pin ${a.pin} of ${ref}` };
  }
  if (hits.length) return { anchors: hits.map((h) => ({ type: "symbol", id: h.id, path: h.path })), description: `part ${t}` };
  if (nets.has(t)) return { anchors: [{ type: "net", name: t }], description: `net ${t}` };
  if (nets.has(`/${t}`)) return { anchors: [{ type: "net", name: `/${t}` }], description: `net /${t}` };
  // The forms people type (D0339).
  const idx = buildFindIndex(project);
  const part = idx.byRef.get(t.toLowerCase());
  if (part) return { anchors: findSymbols(project, part.ref).map((h) => ({ type: "symbol", id: h.id, path: h.path })), description: `part ${part.ref}` };
  const fp = findPin(idx, t);
  if (fp) {
    const a = pinAnchor(project, fp.part.ref, fp.pins[0]!.number);
    if (a) return { anchors: [a], description: `pin ${a.pin} of ${fp.part.ref}` };
  }
  const net = netOf(t);
  if (net) return net;
  const refs = new Set<string>();
  for (const doc of Object.values(project.sheets)) for (const s of doc.symbols) for (const a of s.annotations) refs.add(a.reference);
  throw new ResolveError(`Nothing called "${t}": not a part, pin or net${suggest(t, new Set([...refs, ...nets]))}`);
}

/** "U1.OUT": the pin of `ref` called `name` (case-insensitive number or name), when exactly one is. */
function pinByName(project: Project, ref: string, name: string): Extract<Anchor, { type: "pin" }> | undefined {
  const part = buildFindIndex(project).byRef.get(ref.toLowerCase());
  const pins = part ? pinsNamed(part.pins, name) : [];
  return pins.length ? pinAnchor(project, ref, pins[0]!.number) : undefined;
}

function suggest(name: string, options: Set<string>): string {
  const n = name.toLowerCase();
  const close = [...options].filter((o) => o.toLowerCase().includes(n) || n.includes(o.toLowerCase())).slice(0, 5);
  return close.length ? `. Did you mean: ${close.join(", ")}?` : "";
}

/**
 * Where a pin connects on its sheet (e.g. "R1", "2"), for drawing wires to it.
 * `outward`: the label angle (0 right, 90 up, 180 left, 270 down on the sheet)
 * that points away from the part, so a label there doesn't cover the body.
 * The pin runs from its connection point towards the body at its library
 * angle (library y up, as in render/scene.ts pinPrims).
 */
export function pinLocation(project: Project, ref: string, pin: string): { file: string; path: string; id: string; at: Point; outward: 0 | 90 | 180 | 270 } | undefined {
  for (const hit of findSymbols(project, ref)) {
    const doc = project.sheets[hit.file]!;
    const s = doc.symbols.find((x) => x.uuid === hit.id)!;
    const lp = doc.libSymbols[s.libId]?.pins.find((p) => p.number === pin && (p.unit === 0 || p.unit === hit.unit) && (p.bodyStyle === 0 || p.bodyStyle === s.bodyStyle));
    if (!lp) continue;
    const t = symbolTransform(s.rotation, s.mirror);
    const rad = (lp.angle * Math.PI) / 180;
    // Towards the body, on the sheet (y down).
    const dx = Math.round(Math.cos(rad) * t.x1 + Math.sin(rad) * t.y1), dy = Math.round(Math.cos(rad) * t.x2 + Math.sin(rad) * t.y2);
    const outward = dx > 0 ? 180 : dx < 0 ? 0 : dy > 0 ? 90 : 270;
    return { file: hit.file, path: hit.path, id: hit.id, at: applyTransform(s.at, t, lp.at), outward };
  }
  return undefined;
}
