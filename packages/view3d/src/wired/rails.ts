/** What the breadboard's rails carry, for the label at each one's end: read from the wires, so a kept arrangement has it too. */
import { plainNet, type WiringView } from "@zhinu/core";

export interface Rail { /** The rail's last hole. */ at: { ref: string; point: string }; text: string; colour: string }

export function railsOf(view: WiringView): Rail[] {
  const bb = view.parts.find((p) => p.kind === "breadboard");
  if (!bb) return [];
  const rails = new Map<string, { net: string; colour: string }>();
  for (const w of view.wiring.wires) for (const e of [w.from, w.to]) {
    const rail = e.ref === bb.ref ? /^(j?[+-])\d+$/.exec(e.point)?.[1] : undefined;
    if (rail && !rails.has(rail)) rails.set(rail, { net: w.net, colour: w.colour });
  }
  return [...rails].map(([rail, { net, colour }]) => {
    const v = view.volts?.[net], end = Math.max(...Object.keys(bb.connect.points).filter((n) => n.startsWith(rail)).map((n) => Number(n.slice(rail.length))));
    return { at: { ref: bb.ref, point: `${rail}${end}` }, text: v === undefined ? plainNet(net) : v === 0 ? "GND" : `${+v.toFixed(2)} V`, colour };
  });
}
