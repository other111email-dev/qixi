/**
 * Importing netlists from other EDA tools (D0054): Altium (Protel netlist),
 * OrCAD (PCB II), Allegro (telesis), PADS (PADS-PCB ASCII), CADSTAR and
 * Cadence Virtuoso (CDL / SPICE). A netlist has the parts and the
 * connections, not the drawing, so Zhinü draws a schematic from it: each part
 * as a box with its pins, each connected pin labelled with its net name
 * (global labels, so names stay as they were). Formats are read as the
 * matching exporters write them (netlist-formats.ts, KiCad's exporters) and
 * as the tools document them; FITTED for files from the tools themselves.
 */
import type { CommandCall } from "@zhinu/core";
import { strNumCmp } from "@zhinu/core";
import { readEdifNetlist } from "./edif.ts";
import { parseSymbolLibrary } from "./schematic.ts";

export type NetlistKind = "protel" | "orcadpcb2" | "allegro" | "pads" | "cadstar" | "cdl" | "edif";

export interface NetlistData {
  format: NetlistKind;
  parts: { ref: string; value: string; footprint: string }[];
  nets: { name: string; pins: { ref: string; pin: string }[] }[];
  warnings: string[];
}

export const NETLIST_KINDS: Record<NetlistKind, { label: string; from: string; ext: string }> = {
  protel: { label: "Protel netlist", from: "Altium Designer (Design » Netlist For Project » Protel)", ext: ".net" },
  orcadpcb2: { label: "OrCAD PCB II netlist", from: "OrCAD Capture, KiCad and others", ext: ".net" },
  allegro: { label: "Allegro netlist (telesis)", from: "OrCAD Capture / Allegro, KiCad", ext: ".net" },
  pads: { label: "PADS-PCB ASCII netlist", from: "PADS Logic / PADS Designer, Altium, KiCad", ext: ".asc" },
  cadstar: { label: "CADSTAR netlist", from: "CADSTAR, KiCad", ext: ".frp" },
  cdl: { label: "CDL / SPICE netlist", from: "Cadence Virtuoso (CDL Out), SPICE tools", ext: ".cdl" },
  edif: { label: "EDIF 2 0 0 netlist", from: "OrCAD Capture, Cadence Virtuoso, Altium and others", ext: ".edf" },
};

/** Which format a netlist file is in, from its content. */
export function detectNetlist(text: string): NetlistKind | undefined {
  const t = text.replace(/^﻿/, "").trimStart();
  if (/^\(\s*edif\b/i.test(t)) return "edif";
  if (/^\*PADS-PCB\*|^\*PADS/m.test(t.slice(0, 200))) return "pads";
  if (/^\(NETLIST\)|^\$PACKAGES/m.test(t)) return "allegro";
  if (/^\.HEA\b|^\.ADD_COM\b/m.test(t)) return "cadstar";
  if (/^\(\s*\{/.test(t) || /^\s*\(\s*\/\S*\s/m.test(t.split("\n").slice(0, 3).join("\n"))) return "orcadpcb2";
  if (/^\[\s*$/m.test(t) && /^\(\s*$/m.test(t)) return "protel";
  if (/^\.SUBCKT\b/im.test(t) || /^[RCLXMQD]\S*\s+\S+\s+\S+/im.test(t)) return "cdl";
  return undefined;
}

const splitLines = (t: string) => t.replace(/\r/g, "").split("\n");

function protel(text: string, d: NetlistData) {
  // [ designator footprint value … ] blocks, then ( netname ref-pin … ) blocks.
  const lines = splitLines(text).map((l) => l.trim());
  for (let i = 0; i < lines.length; i++) {
    if (lines[i] === "[") {
      const body: string[] = [];
      for (i++; i < lines.length && lines[i] !== "]"; i++) body.push(lines[i]!);
      d.parts.push({ ref: body[0] ?? "", footprint: body[1] ?? "", value: body[2] ?? "" });
    } else if (lines[i] === "(") {
      const body: string[] = [];
      for (i++; i < lines.length && lines[i] !== ")"; i++) if (lines[i]) body.push(lines[i]!);
      const [name, ...nodes] = body;
      d.nets.push({ name: name ?? "", pins: nodes.map((n) => { const k = n.lastIndexOf("-"); return { ref: n.slice(0, k), pin: n.slice(k + 1) }; }) });
    }
  }
}

function orcad(text: string, d: NetlistData) {
  const byNet = new Map<string, { ref: string; pin: string }[]>();
  let ref = "";
  for (const line of splitLines(text)) {
    const part = line.match(/^\s*\(\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S*)\s*$/);
    const pin = line.match(/^\s*\(\s*(\S+)\s+(\S+)\s*\)\s*$/);
    if (part && !line.includes("{")) {
      ref = part[3]!;
      d.parts.push({ ref, footprint: part[2] === "$noname" ? "" : part[2]!, value: part[4] ?? "" });
    } else if (pin && ref) {
      const net = pin[2]!;
      byNet.set(net, [...(byNet.get(net) ?? []), { ref, pin: pin[1]! }]);
    }
  }
  for (const [name, pins] of byNet) d.nets.push({ name, pins });
}

function allegro(text: string, d: NetlistData) {
  // Statements end with no trailing comma; continuation lines start with whitespace.
  const unq = (s: string) => s.trim().replace(/^'(.*)'$/, "$1");
  let section = "";
  const stmts: { section: string; text: string }[] = [];
  for (const line of splitLines(text)) {
    if (/^\$\w+/.test(line)) section = line.trim();
    else if (/^\s/.test(line) && stmts.length) stmts.at(-1)!.text += ` ${line.trim()}`;
    else if (line.trim() && !line.startsWith("(")) stmts.push({ section, text: line.trim() });
  }
  for (const s of stmts) {
    const [head, tail = ""] = s.text.split(";");
    const items = tail.split(",").map((x) => x.trim()).filter(Boolean);
    if (s.section === "$PACKAGES") {
      const fields = head!.split("!").map(unq);
      for (const ref of items) d.parts.push({ ref, footprint: fields[1] ?? "", value: fields[2] ?? fields[1] ?? "" });
    } else if (s.section === "$NETS") {
      d.nets.push({ name: unq(head!), pins: items.map((n) => { const k = n.lastIndexOf("."); return { ref: n.slice(0, k), pin: n.slice(k + 1) }; }) });
    }
  }
}

function pads(text: string, d: NetlistData) {
  let section = "";
  let net: NetlistData["nets"][number] | undefined;
  for (const raw of splitLines(text)) {
    const line = raw.trim();
    if (!line) continue;
    const sig = line.match(/^\*SIGNAL\*\s+(.*)$/);
    if (sig) {
      net = { name: sig[1]!.trim(), pins: [] };
      d.nets.push(net);
      section = "NET";
      continue;
    }
    if (/^\*(PART|NET|END|PADS)/.test(line)) {
      section = line.startsWith("*PART") ? "PART" : line.startsWith("*NET") ? "NET" : section;
      continue;
    }
    if (section === "PART") {
      const [ref, fp = ""] = line.split(/\s+/);
      // PADS writes "footprint" or "part type@footprint".
      const [type, foot] = fp.includes("@") ? fp.split("@") : [fp, fp];
      d.parts.push({ ref: ref!, value: type ?? "", footprint: foot ?? "" });
    } else if (section === "NET" && net) {
      for (const node of line.split(/\s+/)) {
        const k = node.lastIndexOf(".");
        if (k > 0) net.pins.push({ ref: node.slice(0, k), pin: node.slice(k + 1) });
      }
    }
  }
}

function cadstar(text: string, d: NetlistData) {
  const unq = (s: string) => s.replace(/^"(.*)"$/, "$1");
  let net: NetlistData["nets"][number] | undefined;
  for (const raw of splitLines(text)) {
    const line = raw.trim();
    const com = line.match(/^\.ADD_COM\s+(\S+)\s+("[^"]*"|\S+)\s+("[^"]*"|\S+)/);
    const ter = line.match(/^\.ADD_TER\s+(\S+)\s+(\S+)\s+("[^"]*"|\S+)/);
    const more = line.match(/^(?:\.TER\s+)?(\S+)\s+(\S+)$/);
    if (com) d.parts.push({ ref: com[1]!, value: unq(com[2]!), footprint: unq(com[3]!) === "$noname" ? "" : unq(com[3]!) });
    else if (ter) {
      net = { name: unq(ter[3]!), pins: [{ ref: ter[1]!, pin: ter[2]! }] };
      d.nets.push(net);
    } else if (net && more && !line.startsWith(".") ) net.pins.push({ ref: more[1]!, pin: more[2]! });
    else if (net && line.startsWith(".TER")) {
      const m = line.match(/^\.TER\s+(\S+)\s+(\S+)/);
      if (m) net.pins.push({ ref: m[1]!, pin: m[2]! });
    } else if (line.startsWith(".")) net = undefined;
  }
}

function cdl(text: string, d: NetlistData) {
  // Join "+" continuation lines; read the first .SUBCKT (or the whole file if none).
  const lines: string[] = [];
  for (const raw of splitLines(text)) {
    const l = raw.replace(/\$.*$/, "").trimEnd();
    if (/^\s*\+/.test(l) && lines.length) lines[lines.length - 1] += ` ${l.replace(/^\s*\+/, "")}`;
    else lines.push(l);
  }
  const byNet = new Map<string, { ref: string; pin: string }[]>();
  let inSub = false, done = false, sawSub = false;
  for (const l of lines) {
    const t = l.trim();
    if (!t || t.startsWith("*")) continue;
    if (/^\.SUBCKT\b/i.test(t)) {
      if (sawSub) d.warnings.push(`Only the first .SUBCKT is read; skipped ${t.split(/\s+/)[1]}`);
      inSub = !sawSub;
      sawSub = true;
      continue;
    }
    if (/^\.ENDS\b/i.test(t)) {
      if (inSub) done = true;
      inSub = false;
      continue;
    }
    if (t.startsWith(".") || done || (sawSub && !inSub)) continue;
    const tok = t.split(/\s+/).filter((x) => !x.includes("="));
    const name = tok[0]!;
    const kind = name[0]!.toUpperCase();
    let nets: string[], value: string;
    if (kind === "X") {
      const slash = tok.indexOf("/");
      nets = slash > 0 ? tok.slice(1, slash) : tok.slice(1, -1);
      value = slash > 0 ? (tok[slash + 1] ?? "") : (tok.at(-1) ?? "");
    } else if (kind === "M" || kind === "Q") {
      nets = tok.slice(1, kind === "M" ? 5 : 4);
      value = tok[kind === "M" ? 5 : 4] ?? "";
    } else {
      nets = tok.slice(1, 3);
      value = tok.slice(3).join(" ");
    }
    const ref = kind === "X" ? name.slice(1) || name : name;
    d.parts.push({ ref, value, footprint: "" });
    nets.forEach((n, i) => byNet.set(n, [...(byNet.get(n) ?? []), { ref, pin: String(i + 1) }]));
  }
  for (const [name, pins] of byNet) d.nets.push({ name, pins });
}

export function parseNetlist(text: string, format = detectNetlist(text)): NetlistData {
  if (!format) throw new Error("Not a netlist format Zhinü knows (Protel, OrCAD PCB II, Allegro, PADS, CADSTAR, CDL/SPICE)");
  const d: NetlistData = { format, parts: [], nets: [], warnings: [] };
  ({ protel, orcadpcb2: orcad, allegro, pads, cadstar, cdl, edif: readEdifNetlist })[format](text, d);
  // Parts named only in nets (some formats list parts separately, some don't).
  const known = new Set(d.parts.map((p) => p.ref));
  for (const n of d.nets) for (const p of n.pins) if (!known.has(p.ref)) {
    known.add(p.ref);
    d.parts.push({ ref: p.ref, value: "", footprint: "" });
    d.warnings.push(`${p.ref} is only in the net list (no value or footprint)`);
  }
  if (!d.parts.length) throw new Error(`No parts found in this ${NETLIST_KINDS[format].label}`);
  return d;
}

// ---------- Drawing a schematic from a netlist ----------

const G = 2.54;
const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');

/** A box symbol with these pins (half down the left side, half down the right), as KiCad library text. */
function boxSymbol(name: string, ref: string, value: string, footprint: string, pins: string[]): string {
  const left = Math.ceil(pins.length / 2), right = pins.length - left;
  const rows = Math.max(left, right, 1);
  const w = 10.16, h = (rows + 1) * G;
  const top = h / 2;
  const f = (n: number) => String(Math.round(n * 1e4) / 1e4);
  const prefix = ref.match(/^[A-Za-z_#]+/)?.[0] ?? "U";
  const prop = (k: string, v: string, y: number, hide = false) => `(property "${k}" "${esc(v)}" (at 0 ${f(y)} 0) (effects (font (size 1.27 1.27))${hide ? " (hide yes)" : ""}))`;
  const pin = (num: string, x: number, y: number, angle: number) =>
    `(pin passive line (at ${f(x)} ${f(y)} ${angle}) (length ${G}) (name "~" (effects (font (size 1.27 1.27)))) (number "${esc(num)}" (effects (font (size 1.27 1.27)))))`;
  const pinsText = pins.map((p, i) => (i < left ? pin(p, -w / 2 - G, top - G * (i + 1), 0) : pin(p, w / 2 + G, top - G * (i - left + 1), 180)));
  return `(kicad_symbol_lib (version 20241209) (generator "zhinu")
(symbol "${esc(name)}" (pin_names (offset 1.016)) (exclude_from_sim no) (in_bom yes) (on_board yes)
${prop("Reference", prefix, top + 1.27)}
${prop("Value", value, -top - 1.27)}
${prop("Footprint", footprint, 0, true)}
${prop("Datasheet", "", 0, true)}
${prop("Description", "Drawn by Zhinü from a netlist", 0, true)}
(symbol "${esc(name)}_0_1" (rectangle (start ${f(-w / 2)} ${f(top)}) (end ${f(w / 2)} ${f(-top)}) (stroke (width 0.254) (type default)) (fill (type background))))
(symbol "${esc(name)}_1_1" ${pinsText.join(" ")})
))`;
}

/**
 * Commands that draw the netlist on a sheet: parts in rows, each connected
 * pin with a global label of its net (pins alone on a net stay bare).
 */
export function netlistCommands(d: NetlistData, sheet: string): CommandCall[] {
  const pinsOf = new Map<string, Set<string>>();
  for (const n of d.nets) for (const p of n.pins) pinsOf.set(p.ref, (pinsOf.get(p.ref) ?? new Set()).add(p.pin));
  const netOf = new Map<string, string>();
  for (const n of d.nets) if (new Set(n.pins.map((p) => `${p.ref}.${p.pin}`)).size > 1) for (const p of n.pins) netOf.set(`${p.ref}.${p.pin}`, n.name);
  const parts = [...d.parts].sort((a, b) => strNumCmp(a.ref, b.ref, true));
  const cmds: CommandCall[] = [];
  const perRow = Math.max(1, Math.ceil(Math.sqrt(parts.length)));
  let x = 25.4, y = 25.4, rowH = 0, col = 0;
  const snap = (v: number) => Math.round(v / G) * G;
  for (const part of parts) {
    const pins = [...(pinsOf.get(part.ref) ?? [])].sort((a, b) => strNumCmp(a, b, true));
    const name = part.ref.replace(/[^\w.-]/g, "_");
    const text = boxSymbol(name, part.ref, part.value, part.footprint, pins.length ? pins : ["1"]);
    const entry = [...parseSymbolLibrary(text, "Netlist").values()][0]!;
    const left = Math.ceil(pins.length / 2), rows = Math.max(left, pins.length - left, 1);
    const h = (rows + 1) * G;
    const at = { x: snap(x + 25.4), y: snap(y + h / 2 + 5.08) };
    cmds.push({ type: "symbol.place", args: { sheet, libSymbol: entry.symbol, kicad: entry.kicad, at, reference: part.ref, fields: { Value: part.value, Footprint: part.footprint } } } as CommandCall);
    for (const p of entry.symbol.pins) {
      const net = netOf.get(`${part.ref}.${p.number}`);
      if (!net) continue;
      // The pin's outer end, in sheet coordinates (library y is up).
      const end = { x: at.x + p.at.x, y: at.y - p.at.y };
      cmds.push({ type: "label.add", args: { sheet, kind: "global", text: net, at: end, angle: p.angle === 0 ? 180 : 0, shape: "passive" } } as CommandCall);
    }
    rowH = Math.max(rowH, h + 15.24);
    x += 76.2;
    if (++col >= perRow) {
      col = 0;
      x = 25.4;
      y += rowH;
      rowH = 0;
    }
  }
  return cmds;
}
