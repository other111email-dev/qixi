/**
 * What deleting a part leaves hanging (dry run 2's G43, D0409): the wires that reach only its pins (and each
 * other), the labels and power symbols on them, the no-connect flags on its pins and the junction dots on those
 * wires. A pin's wire network that also reaches another part's pin, a sheet pin or a bus entry is kept whole: it still
 * joins something. `delete_part` removes the leftovers with the part in one step (or lists them, keep_wires).
 *
 * Connectivity as the schematic's own: a point joins a wire where it lies on it (end or middle), as KiCad joins a
 * pin or a wire end on a wire (eeschema connection points). Plain code, portable (D0019).
 */
import { pointKey } from "./geometry.ts";
import type { Point, SheetDoc } from "./model.ts";
import { symbolPinEnds } from "./pin-stub.ts";

export interface PartLeftovers {
  /** Wire uuids (wires without a uuid can't be named and are left). */
  wires: string[];
  /** Label uuids, and their texts for the answer. */
  labels: { uuid: string; text: string }[];
  /** Power symbols (GND, +5V, …) on those wires: uuid and reference. */
  powers: { uuid: string; ref: string }[];
  noConnects: Point[];
  junctions: Point[];
  /** Some pin's wires reach something else too (another part's pin, a sheet pin, a bus entry): those are left in place. */
  shared: boolean;
}

const EPS = 1e-6;
const onSeg = (p: Point, a: Point, b: Point) => {
  const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
  if (Math.abs(cross) > EPS * Math.max(1, Math.hypot(b.x - a.x, b.y - a.y))) return false;
  return p.x >= Math.min(a.x, b.x) - EPS && p.x <= Math.max(a.x, b.x) + EPS && p.y >= Math.min(a.y, b.y) - EPS && p.y <= Math.max(a.y, b.y) + EPS;
};

export function partLeftovers(doc: SheetDoc, symbolUuid: string): PartLeftovers {
  const none: PartLeftovers = { wires: [], labels: [], powers: [], noConnects: [], junctions: [], shared: false };
  const sym = doc.symbols.find((s) => s.uuid === symbolUuid);
  const lib = sym && doc.libSymbols[sym.libId];
  if (!sym || !lib) return none;
  const pins = symbolPinEnds(lib, sym).map((p) => p.at);
  const isPower = (libId: string) => (doc.libSymbols[libId]?.power ?? "none") !== "none";

  // Each pin's wire network: wires touching the pin, then wires touching those (an end on a segment).
  const touches = (p: Point, i: number) => onSeg(p, doc.wires[i]!.a, doc.wires[i]!.b);
  const network = (pin: Point): Set<number> => {
    const net = new Set<number>();
    let frontier = doc.wires.map((_, i) => i).filter((i) => touches(pin, i));
    for (const i of frontier) net.add(i);
    while (frontier.length) {
      const next: number[] = [];
      for (const i of frontier) {
        const w = doc.wires[i]!;
        doc.wires.forEach((v, j) => {
          if (net.has(j)) return;
          if (onSeg(v.a, w.a, w.b) || onSeg(v.b, w.a, w.b) || onSeg(w.a, v.a, v.b) || onSeg(w.b, v.a, v.b)) (net.add(j), next.push(j));
        });
      }
      frontier = next;
    }
    return net;
  };

  // Anything else a network reaches keeps it: other (non-power) parts' pins, sheet pins, bus entries.
  const others = doc.symbols.filter((s) => s.uuid !== symbolUuid && !isPower(s.libId));
  const otherPins = others.flatMap((s) => (doc.libSymbols[s.libId] ? symbolPinEnds(doc.libSymbols[s.libId]!, s).map((p) => p.at) : []));
  const sheetPins = doc.sheets.flatMap((sh) => (sh.pins ?? []).map((p) => p.at));
  const entries = (doc.busEntries ?? []).flatMap((e) => [e.at, { x: e.at.x + e.size.x, y: e.at.y + e.size.y }]);
  const keepers = [...otherPins, ...sheetPins, ...entries];

  const dead = new Set<number>(), deadPins: Point[] = [];
  let shared = false;
  for (const pin of pins) {
    const net = network(pin);
    if (keepers.some((p) => pointKey(p) === pointKey(pin) || [...net].some((i) => touches(p, i)))) {
      shared = true;
      continue;
    }
    for (const i of net) dead.add(i);
    deadPins.push(pin);
  }
  const onDead = (p: Point) => deadPins.some((q) => pointKey(q) === pointKey(p)) || [...dead].some((i) => touches(p, i));

  const noConnects = doc.noConnects.filter((n) => pins.some((p) => pointKey(p) === pointKey(n)));
  const wires = [...dead].map((i) => doc.wires[i]!.uuid).filter((u): u is string => !!u);
  const labels = doc.labels.filter((l) => l.uuid && onDead(l.at)).map((l) => ({ uuid: l.uuid!, text: l.text }));
  const powers = doc.symbols
    .filter((s) => s.uuid !== symbolUuid && isPower(s.libId) && symbolPinEnds(doc.libSymbols[s.libId]!, s).some((p) => onDead(p.at)))
    .map((s) => ({ uuid: s.uuid, ref: s.fields["Value"] || s.fields["Reference"] || s.libId }));
  const junctions = doc.junctions.filter((j) => [...dead].some((i) => touches(j, i)));
  return { wires, labels, powers, noConnects, junctions, shared };
}

/** The leftovers in words: "3 wires, label VBUS, power symbol GND". */
export function leftoversText(l: PartLeftovers): string {
  const n = (k: number, w: string) => `${k} ${w}${k === 1 ? "" : "s"}`;
  return [
    l.wires.length ? n(l.wires.length, "wire") : "",
    l.labels.length ? `label${l.labels.length === 1 ? "" : "s"} ${l.labels.map((x) => x.text).join(", ")}` : "",
    l.powers.length ? `power symbol${l.powers.length === 1 ? "" : "s"} ${l.powers.map((x) => x.ref).join(", ")}` : "",
    l.noConnects.length ? n(l.noConnects.length, "no-connect flag") : "",
    l.junctions.length ? n(l.junctions.length, "junction dot") : "",
  ].filter(Boolean).join(", ");
}
