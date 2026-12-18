/**
 * Where a rail symbol goes (batch 14 items 19 and 20, D0331, D0333): upright, on a free stub of wire,
 * never on top of another symbol's body. And the lints that check it: a power symbol upside down, a
 * power symbol overlapping a part (Zhinü's own check; KiCad's ERC has no such rule).
 *
 * Upright means rotation 0 for the symbols as drawn (generic and KiCad's power.kicad_sym alike):
 * positive rails point up, ground and negative rails down (railPointsDown).
 *
 * Portable (D0019).
 */
import { type Box, libSymbolBox } from "./bounds.ts";
import type { LibSymbol, Point, Project, SheetDoc } from "./model.ts";
import { isPowerFlag, railPointsDown } from "./power-nets.ts";
import { sheetInstances } from "./connectivity.ts";
import { stubClear } from "./pin-stub.ts";

const G = 2.54;
const overlaps = (a: Box, b: Box, slack = 0.05) => a.min.x < b.max.x - slack && a.max.x > b.min.x + slack && a.min.y < b.max.y - slack && a.max.y > b.min.y + slack;

/** Bodies of the sheet's symbols (power flags left out: they aren't drawn). */
function bodies(doc: SheetDoc, except?: string): { uuid: string; box: Box; power: boolean }[] {
  const out: { uuid: string; box: Box; power: boolean }[] = [];
  for (const s of doc.symbols) {
    const lib = doc.libSymbols[s.libId];
    if (!lib || s.uuid === except || isPowerFlag(lib)) continue;
    out.push({ uuid: s.uuid, box: libSymbolBox(lib, s.at, s.rotation, s.mirror, s.unit), power: lib.power !== "none" });
  }
  return out;
}

const DIR: Record<0 | 90 | 180 | 270, Point> = { 0: { x: 1, y: 0 }, 180: { x: -1, y: 0 }, 90: { x: 0, y: -1 }, 270: { x: 0, y: 1 } };

export interface PowerSpot {
  /** Where the symbol's origin (its pin) goes. */
  at: Point;
  /** Wire segments from the part's pin to the symbol. */
  wires: [Point, Point][];
}

/**
 * Where to put a rail symbol for the pin at `pin`, whose wire leaves the part towards `outward`:
 * always on a stub of wire, so the net has a wire to click (D0359; never straight on the pin, even
 * when the pin already points the symbol's way); a stub and a jog to the side when the pin points the
 * other way (e.g. +5V on a resistor's bottom pin), so the arrow never sits inside the part. The first
 * spot whose drawing touches no other symbol's body, and whose wire touches no other connection
 * point, wins; longer stubs are tried next.
 */
export function powerSpot(doc: SheetDoc, pin: Point, outward: 0 | 90 | 180 | 270, symbol: LibSymbol, net: string): PowerSpot {
  const down = railPointsDown(net);
  const want: 90 | 270 = down ? 270 : 90;
  const o = DIR[outward];
  const others = bodies(doc);
  const free = (t: PowerSpot) => {
    const b = libSymbolBox(symbol, t.at, 0, null);
    return !others.some((x) => overlaps(b, x.box)) && t.wires.every(([a, z]) => stubClear(doc, a, z));
  };
  const add = (p: Point, d: Point, k: number): Point => ({ x: Math.round((p.x + d.x * k) * 1e4) / 1e4, y: Math.round((p.y + d.y * k) * 1e4) / 1e4 });
  const tries: PowerSpot[] = [];
  if (outward === want || outward === 0 || outward === 180) {
    for (const k of [1, 2, 3]) tries.push({ at: add(pin, o, k * G), wires: [[pin, add(pin, o, k * G)]] });
  } else {
    // Pointing away from where the symbol must point: out, then sideways, the symbol beside the part.
    for (const k of [1, 2]) for (const side of [1, -1]) {
      const end = add(pin, o, k * G), at = add(end, { x: side, y: 0 }, 2 * G);
      tries.push({ at, wires: [[pin, end], [end, at]] });
    }
  }
  const first = tries.find(free);
  if (first) return first;
  // None clear (a crowded corner, a big connector: dry run 2's G45, D0409): further out, then out and to either side,
  // then the spot that overlaps other bodies least, never simply the last one tried.
  const more: PowerSpot[] = [];
  for (const k of [4, 5, 6, 8]) more.push({ at: add(pin, o, k * G), wires: [[pin, add(pin, o, k * G)]] });
  for (const k of [1, 2, 3]) for (const jog of [2, 4, 6]) for (const side of [1, -1]) {
    const end = add(pin, o, k * G), at = add(end, { x: side, y: 0 }, jog * G);
    more.push({ at, wires: [[pin, end], [end, at]] });
  }
  const again = more.find(free);
  if (again) return again;
  const overlap = (t: PowerSpot) => {
    const b = libSymbolBox(symbol, t.at, 0, null);
    return others.reduce((n, x) => n + Math.max(0, Math.min(b.max.x, x.box.max.x) - Math.max(b.min.x, x.box.min.x)) * Math.max(0, Math.min(b.max.y, x.box.max.y) - Math.max(b.min.y, x.box.min.y)), 0);
  };
  return [...tries, ...more].reduce((best, t) => (overlap(t) < overlap(best) ? t : best));
}

export interface PowerLint {
  rule: "power_upside_down" | "power_overlaps_part";
  message: string;
  sheetPath: string;
  at: Point;
  uuid: string;
  other?: string;
}

/**
 * Power symbols upside down (rotated 180° or mirrored top to bottom: a positive rail pointing down)
 * and power symbols whose drawing overlaps another symbol's body. Zhinü's own checks (D0331, D0333).
 */
export function powerLints(project: Project): PowerLint[] {
  const out: PowerLint[] = [];
  const seen = new Set<string>();
  for (const inst of sheetInstances(project)) {
    if (seen.has(inst.file)) continue;
    seen.add(inst.file);
    const doc = project.sheets[inst.file]!;
    const all = bodies(doc);
    const refOf = (u: string) => {
      const s = doc.symbols.find((x) => x.uuid === u);
      return s?.annotations.find((a) => a.path === inst.path)?.reference ?? s?.fields["Reference"] ?? "?";
    };
    for (const s of doc.symbols) {
      const lib = doc.libSymbols[s.libId];
      if (!lib || lib.power === "none" || isPowerFlag(lib)) continue;
      const net = s.fields["Value"] ?? "";
      if (s.rotation === 180 || s.mirror === "x") out.push({ rule: "power_upside_down", message: `Power symbol ${net} is upside down (${railPointsDown(net) ? "ground and negative rails point down" : "positive rails point up"})`, sheetPath: inst.path, at: s.at, uuid: s.uuid });
      const me = libSymbolBox(lib, s.at, s.rotation, s.mirror, s.unit);
      for (const x of all) {
        if (x.uuid === s.uuid || x.power) continue;
        if (overlaps(me, x.box, 0.2)) {
          out.push({ rule: "power_overlaps_part", message: `Power symbol ${net} is drawn on top of ${refOf(x.uuid)}`, sheetPath: inst.path, at: s.at, uuid: s.uuid, other: x.uuid });
          break;
        }
      }
    }
  }
  return out;
}
