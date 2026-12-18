/**
 * Replacing a placed part by a real part with other pins (dry run 2's G42, D0409): a generic 2-pin header that
 * should become a 7-pad USB-C receptacle can't be bound pin for pin, so `bind_part` offers a replace. This plans
 * it: which of the new part's pins take each of the old part's nets, matched by
 *   1. pin name (old "VBUS" → new "VBUS", every new pin of that name: A9 and B9),
 *   2. the net's name (old pin "Pin_1" on net /VBUS → new pins named VBUS),
 *   3. ground (a ground net → the new part's ground-named pins: GND, VSS, …),
 * and which nets can't be carried (listed for the agent to say). Plain code, portable (D0019).
 */
import { isGroundRail } from "./power-nets.ts";

export interface ReplaceOldPin {
  number: string;
  name: string;
  /** The net it is on (KiCad's name), if any. */
  net?: string;
}
export interface ReplaceNewPin {
  number: string;
  name: string;
}
export interface ReplaceLink {
  net: string;
  /** The new part's pin numbers that take the net. */
  pins: string[];
  how: "pin name" | "net name" | "ground";
  /** The old pins it came from. */
  from: string[];
}
export interface ReplacePlan {
  links: ReplaceLink[];
  /** Old pins on a net that no new pin takes. */
  lost: ReplaceOldPin[];
  /** New pins left on no net (they'll be unconnected: no-connect them or wire them). */
  spare: ReplaceNewPin[];
}

const norm = (s: string) => s.replace(/^~$/, "").replace(/^\/+/, "").replace(/[^A-Za-z0-9+]/g, "").toUpperCase();
/** A net's own name, without its sheet path ("/VBUS" → "VBUS", "/amp/OUT" → "OUT"). */
const netLeaf = (net: string) => net.split("/").filter(Boolean).pop() ?? net;
/** Auto-named nets ("Net-(D1-A)", "unconnected-(…)") carry no name to match. */
export const autoNet = (net: string) => /^(Net-\(|unconnected-\()/.test(net);

export function replacePlan(old: readonly ReplaceOldPin[], next: readonly ReplaceNewPin[]): ReplacePlan {
  const taken = new Set<string>();
  const byNet = new Map<string, ReplaceLink>();
  const lost: ReplaceOldPin[] = [];
  const claim = (p: ReplaceOldPin, pins: ReplaceNewPin[], how: ReplaceLink["how"]) => {
    const free = pins.filter((x) => !taken.has(x.number));
    if (!free.length) return false;
    for (const x of free) taken.add(x.number);
    const l = byNet.get(p.net!) ?? byNet.set(p.net!, { net: p.net!, pins: [], how, from: [] }).get(p.net!)!;
    l.pins.push(...free.map((x) => x.number));
    l.from.push(p.number);
    return true;
  };
  const wired = old.filter((p) => p.net);
  // Pass by pass, so a pin-name match is never taken first by a weaker one.
  const passes: [ReplaceLink["how"], (p: ReplaceOldPin) => ReplaceNewPin[]][] = [
    ["pin name", (p) => (norm(p.name) ? next.filter((x) => norm(x.name) === norm(p.name)) : [])],
    ["net name", (p) => (autoNet(p.net!) ? [] : next.filter((x) => norm(x.name) === norm(netLeaf(p.net!))))],
    ["ground", (p) => (isGroundRail(netLeaf(p.net!)) ? next.filter((x) => isGroundRail(x.name.replace(/^~$/, ""))) : [])],
  ];
  const done = new Set<string>();
  for (const [how, find] of passes) for (const p of wired) if (!done.has(p.number) && claim(p, find(p), how)) done.add(p.number);
  for (const p of wired) if (!done.has(p.number)) lost.push(p);
  return { links: [...byNet.values()], lost, spare: next.filter((x) => !taken.has(x.number)) };
}
