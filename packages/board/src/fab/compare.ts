/**
 * Compare two boards' pads and nets (D0065): used by the fab-package oracle
 * against kicad-cli, and meant for checking the `.kicad_pcb` import (D0064)
 * and the fab import of the same board against each other.
 *
 * Pads are matched by `padKey` (refdes.pad); a key used by several pads is
 * matched nearest-first. Nets are compared by **pin sets**, not names (D0063),
 * so a net counts as equal when both boards connect exactly the same pads.
 */
import { type Board, netPins, padIndex, type Pad } from "../model.ts";

export interface BoardComparison {
  /** Pads present in both. */
  matched: number;
  /** In the reference only / in the candidate only (padKey). */
  missing: string[];
  extra: string[];
  /** Matched pads further apart than the tolerance. */
  moved: { key: string; reference: Pad["at"]; candidate: Pad["at"]; distance: number }[];
  /** Matched pads whose nets connect different pin sets (or one side has no net). */
  netDiffers: { key: string; reference: string | null; candidate: string | null }[];
  /** Per-net pin sets: equal count, and sets only on one side (sorted pins). */
  nets: { equal: number; missing: string[][]; extra: string[][] };
}

export interface CompareOptions {
  /** Position tolerance in mm (default 0.01). */
  tolerance?: number;
  /** Only compare pads whose key passes (e.g. skip footprints one source can't see). */
  filter?: (key: string) => boolean;
  /** Ignore nets with a single pin (tools differ on whether they name them). Default false. */
  ignoreSinglePinNets?: boolean;
}

export function compareBoards(reference: Board, candidate: Board, options: CompareOptions = {}): BoardComparison {
  const tol = options.tolerance ?? 0.01;
  const keep = options.filter ?? (() => true);
  const ref = padIndex(reference);
  const cand = padIndex(candidate);
  const refNets = netPins(reference);
  const candNets = netPins(candidate);
  const setKey = (pins: string[]) => [...pins].filter(keep).sort().join(" ");
  const cache = new Map<Map<string, string[]>, Map<string, string>>();
  const pinSetOf = (nets: Map<string, string[]>, net: string | null) => {
    if (net === null) return "";
    let byNet = cache.get(nets);
    if (!byNet) cache.set(nets, (byNet = new Map()));
    let k = byNet.get(net);
    if (k === undefined) byNet.set(net, (k = setKey(nets.get(net) ?? [])));
    return k;
  };

  const out: BoardComparison = { matched: 0, missing: [], extra: [], moved: [], netDiffers: [], nets: { equal: 0, missing: [], extra: [] } };
  for (const [key, refPads] of ref) {
    if (!keep(key)) continue;
    const candPads = [...(cand.get(key) ?? [])];
    for (const r of refPads) {
      if (candPads.length === 0) {
        out.missing.push(key);
        continue;
      }
      let best = 0;
      let bestD = Infinity;
      candPads.forEach((c, k) => {
        const d = Math.hypot(c.pad.at.x - r.pad.at.x, c.pad.at.y - r.pad.at.y);
        if (d < bestD) {
          bestD = d;
          best = k;
        }
      });
      const c = candPads.splice(best, 1)[0]!;
      out.matched++;
      if (bestD > tol) out.moved.push({ key, reference: r.pad.at, candidate: c.pad.at, distance: bestD });
      if (pinSetOf(refNets, r.pad.net) !== pinSetOf(candNets, c.pad.net)) out.netDiffers.push({ key, reference: r.pad.net, candidate: c.pad.net });
    }
    for (let k = 0; k < candPads.length; k++) out.extra.push(key);
  }
  for (const key of cand.keys()) if (keep(key) && !ref.has(key)) out.extra.push(...cand.get(key)!.map(() => key));

  const sets = (nets: Map<string, string[]>) => {
    const s = new Set<string>();
    for (const pins of nets.values()) {
      const k = setKey(pins);
      if (!k) continue;
      if (options.ignoreSinglePinNets && !k.includes(" ")) continue;
      s.add(k);
    }
    return s;
  };
  const a = sets(refNets);
  const b = sets(candNets);
  for (const k of a) if (b.has(k)) out.nets.equal++;
  else out.nets.missing.push(k.split(" "));
  for (const k of b) if (!a.has(k)) out.nets.extra.push(k.split(" "));
  return out;
}

/** True when nothing differs. */
export const boardsAgree = (c: BoardComparison) => !c.missing.length && !c.extra.length && !c.moved.length && !c.netDiffers.length && !c.nets.missing.length && !c.nets.extra.length;
