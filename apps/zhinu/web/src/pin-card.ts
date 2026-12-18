/**
 * What a pin's card says (batch 18 item 10, D0385): the part, number and name, electrical type, its net and the
 * other pins on it, the datasheet row it came from (D0135), and the chip "Ask about this" puts in the chat (D0165).
 * Plain code; the card itself is PinCard.tsx.
 */
import type { DatasheetDoc, DsPinRow, NetlistResult, PinType, Project } from "@zhinu/core";
import type { ChatRef } from "./ask-about.tsx";
import { parsePinKey, PIN_TYPE_WORDS } from "./pin-marks.ts";

export interface PinInfo {
  /** The selection id (pinKey). */
  key: string;
  /** The part's uuid. */
  id: string;
  ref: string;
  pin: string;
  name: string;
  type: PinType;
  /** KiCad's words for the type ("tri-state"). */
  typeWords: string;
  value: string;
  /** The part number the datasheet is looked up by (MPN field, else the value). */
  mpn: string;
  net?: string;
  /** Other pins on the net ("R2.1"), in order. */
  others: { ref: string; pin: string; name: string; type: PinType }[];
  path: string;
}

/** The card of pin `key` (pinKey) on the sheet `file` at instance `path`, or undefined when it isn't there. */
export function pinInfo(project: Project, netlist: Pick<NetlistResult, "itemNets" | "nets"> | undefined, file: string, path: string, key: string): PinInfo | undefined {
  const k = parsePinKey(key);
  const doc = project.sheets[file];
  const s = k && doc?.symbols.find((x) => x.uuid === k.id);
  if (!k || !doc || !s) return undefined;
  const ann = s.annotations.find((a) => a.path === path);
  const ref = ann?.reference ?? s.fields["Reference"] ?? "?";
  const lp = doc.libSymbols[s.libId]?.pins.find((p) => p.number === k.pin && (p.unit === 0 || p.unit === (ann?.unit ?? s.unit)));
  if (!lp) return undefined;
  const net = netlist?.itemNets.get(`${path}|${s.uuid}|${k.pin}`) ?? netlist?.nets.find((n) => n.nodes.some((x) => x.ref === ref && x.pin === k.pin))?.name;
  const nodes = net ? (netlist?.nets.find((n) => n.name === net)?.nodes ?? []) : [];
  const others = nodes
    .filter((x) => !(x.ref === ref && x.pin === k.pin))
    .map((x) => ({ ref: x.ref, pin: x.pin, name: x.pinName && x.pinName !== "~" ? x.pinName : "", type: x.pinType }))
    .sort((a, b) => a.ref.localeCompare(b.ref, "en", { numeric: true }) || a.pin.localeCompare(b.pin, "en", { numeric: true }));
  const value = s.fields["Value"] ?? "";
  return {
    key,
    id: s.uuid,
    ref,
    pin: k.pin,
    name: lp.name && lp.name !== "~" ? lp.name : "",
    type: lp.type,
    typeWords: PIN_TYPE_WORDS[lp.type],
    value,
    mpn: s.fields["MPN"] || s.fields["Mpn"] || s.fields["Manufacturer Part Number"] || value,
    ...(net ? { net } : {}),
    others,
    path,
  };
}

/**
 * The datasheet's pin-table row for this pin: the row whose number (for any package, "3, 4" lists several) is the
 * pin's number, else the one with the pin's name (case and spaces aside). Undefined when nothing matches.
 */
export function datasheetRow(ds: Pick<DatasheetDoc, "pins"> | undefined, pin: string, name: string): DsPinRow | undefined {
  if (!ds) return undefined;
  const norm = (s: string) => s.toLowerCase().replace(/[\s_~{}]/g, "");
  const byNumber = ds.pins.find((r) => Object.values(r.numbers).some((v) => v.split(/[,/]\s*|\s+/).map((x) => x.trim()).includes(pin)));
  return byNumber ?? (name ? ds.pins.find((r) => norm(r.name) === norm(name)) : undefined);
}

/** "R1.1" / "U1.3 (OE)". */
export const pinName = (p: Pick<PinInfo, "ref" | "pin" | "name">) => `${p.ref}.${p.pin}${p.name && p.name !== p.pin ? ` (${p.name})` : ""}`;

/** The chat chip for a pin (D0165), the same id and anchor the right-click menu gives (ask-targets.ts). */
export function pinRef(p: PinInfo): ChatRef {
  const text = `pin ${pinName(p)}, ${p.typeWords}${p.value ? `, of ${p.ref} (${p.value})` : ""}${p.net ? `, on net ${p.net}` : ", not on a net"}`;
  return { id: `${p.id}:${p.pin}`, kind: "pin", label: `${p.ref}.${p.pin}`, text, anchor: { type: "pin", id: p.id, pin: p.pin, path: p.path } };
}
