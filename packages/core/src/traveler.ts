/**
 * The printable traveler sheet (PLAN §5.20, D0119): one page that goes with a
 * unit through the build. The QR code and the big text carry the serial, so a
 * scanner (D0070) or a person finds the unit's record. Self-contained HTML
 * (inline SVG, print stylesheet), no network, no model. Portable (D0019).
 */
import { qrSvg } from "./qr.ts";
import type { UnitRecord } from "./units.ts";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export interface TravelerSlot {
  slot: string;
  /** Design folder or name the slot takes. */
  item?: string;
  name?: string;
  /** Serial in it now. */
  occupant?: string;
}

export interface TravelerInput {
  record: UnitRecord;
  slots?: TravelerSlot[];
  /** Rework in effect, as one line each (describeEvent). */
  rework?: string[];
  /** Printed under the title, e.g. the workspace's name. */
  workspace?: string;
  /** When it was made (ISO). */
  at?: string;
}

/** The traveler as an HTML document. */
export function travelerHtml(t: TravelerInput): string {
  const r = t.record;
  const rows: [string, string | undefined][] = [
    ["Serial", r.serial], ["Type", r.type], ["Design", r.design ?? r.item], ["Revision", r.revision], ["Design hash", r.designHash?.slice(0, 12)], ["Title", r.title],
  ];
  const slots = t.slots?.length
    ? `<h2>Slots</h2><table class="grid"><tr><th>Slot</th><th>Takes</th><th>Serial installed</th><th>Checked</th></tr>${t.slots.map((s) => `<tr><td>${esc(s.slot)}</td><td>${esc(s.name ?? s.item ?? "")}</td><td class="fill">${esc(s.occupant ?? "")}</td><td class="box"></td></tr>`).join("")}</table>`
    : "";
  const rework = t.rework?.length ? `<h2>Rework in effect</h2><ul>${t.rework.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>` : "";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Traveler ${esc(r.serial)}</title>
<style>
  body { font: 14px/1.4 system-ui, sans-serif; margin: 24px; color: #000; }
  header { display: flex; gap: 24px; align-items: center; border-bottom: 2px solid #000; padding-bottom: 12px; }
  header .serial { font: 700 40px/1 ui-monospace, monospace; letter-spacing: 1px; }
  header small { display: block; color: #444; }
  h2 { font-size: 15px; margin: 18px 0 6px; }
  table { border-collapse: collapse; }
  table.kv th { text-align: left; padding: 2px 16px 2px 0; color: #444; font-weight: 600; }
  table.grid th, table.grid td { border: 1px solid #000; padding: 6px 10px; text-align: left; }
  td.fill { min-width: 160px; } td.box { width: 60px; }
  .lines div { border-bottom: 1px solid #888; height: 28px; }
  @media print { body { margin: 10mm; } }
</style></head><body>
<header>${qrSvg(r.serial, 5)}<div><div class="serial">${esc(r.serial)}</div><small>Traveler${t.workspace ? ` · ${esc(t.workspace)}` : ""}${t.at ? ` · printed ${esc(t.at.slice(0, 10))}` : ""}</small></div></header>
<h2>Unit</h2><table class="kv">${rows.filter(([, v]) => v).map(([k, v]) => `<tr><th>${k}</th><td>${esc(v!)}</td></tr>`).join("")}</table>
${slots}${rework}
<h2>Notes</h2><div class="lines"><div></div><div></div><div></div><div></div></div>
<h2>Signed off</h2><table class="grid"><tr><th>Step</th><th>Who</th><th>Date</th></tr><tr><td class="fill"></td><td class="fill"></td><td class="fill"></td></tr><tr><td class="fill"></td><td class="fill"></td><td class="fill"></td></tr></table>
</body></html>
`;
}
