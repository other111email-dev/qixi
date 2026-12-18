/**
 * The Drive row's sweep in words (Niulang D0119; batch 17 item 2: "a sweep's first contact (\"clash at 14.5°\")
 * shown in the Drive row"). Apart from drive-panel.tsx so it is tested without the app.
 */
import type { SweepReport } from "@niulang/core";

/** What a sweep found, for the Drive row: where the parts first touch, or that they stay clear (D0119). */
export interface SweepFound {
  key: string;
  from: number;
  to: number;
  unit: string;
  /** Where it changes (halved to the resolution): first contact, or where a clash from the start comes clear. */
  contact?: number;
  text: string;
}

export function sweepFound(key: string, r: SweepReport, from: number, to: number): SweepFound {
  const u = r.unit.trim() === "mm" ? " mm" : r.unit;
  const n = (v: number) => `${+v.toFixed(2)}${u}`;
  const first = r.steps[0]?.value;
  // Going from `from` to `to`: the first place a pair starts to touch ("Clash at"); a pair that clashes from the
  // start says where it comes clear ("Clash until"); one that never does, "Clash all the way".
  const along = (v: number) => Math.abs(v - from);
  let best: { at?: number; text: string; d: number } | undefined;
  for (const p of r.pairs) {
    const pair = `${p.aAlias} and ${p.bAlias}`;
    const fromStart = p.ranges[0]?.[0] === first;
    const c = fromStart
      ? p.clearsAt !== undefined ? { at: p.clearsAt, text: `Clash until ${n(p.clearsAt)} (${pair})`, d: 0 } : { text: `Clash all the way (${pair})`, d: 0 }
      : p.firstContact !== undefined ? { at: p.firstContact, text: `Clash at ${n(p.firstContact)} (${pair})`, d: along(p.firstContact) } : undefined;
    if (c && (!best || c.d < best.d)) best = c;
  }
  if (!best) return { key, from, to, unit: u, text: `No clash from ${n(from)} to ${n(to)}` };
  return { key, from, to, unit: u, ...(best.at !== undefined ? { contact: best.at } : {}), text: best.text };
}
