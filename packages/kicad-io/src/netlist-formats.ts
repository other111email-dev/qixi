/**
 * Netlists for other EDA tools (D0054): what OrCAD, Allegro, PADS, CADSTAR,
 * Altium and Cadence Virtuoso exchange when they can't read each other's
 * schematics.
 *
 * Export: ported from KiCad 9.0.8's netlist exporters
 * (eeschema/netlist_exporters/netlist_exporter_base.cpp: findNextSymbol,
 * CreatePinList, eraseDuplicatePins, findAllUnitsOfSymbol;
 * netlist_exporter_orcadpcb2.cpp, netlist_exporter_pads.cpp,
 * netlist_exporter_cadstar.cpp), reimplemented, and checked against
 * `kicad-cli sch export netlist --format …`. CDL (the SPICE dialect Cadence
 * Virtuoso reads) has no KiCad exporter: written from the CDL conventions
 * (FITTED, untested against Virtuoso).
 */
import { edifNetlist } from "./edif.ts";
import { computeNetlist, type Project, sheetInstances, strNumCmp, type SymbolInstance } from "@zhinu/core";

export type NetlistFormat = "orcadpcb2" | "pads" | "cadstar" | "cdl" | "protel" | "allegro" | "edif";

interface BoardPart {
  ref: string;
  value: string;
  footprint: string;
  /** KiCad's path string for the sheet copy + uuid, e.g. "/0bd1…" or "/<sheet>/<uuid>". */
  path: string;
  pins: { num: string; net: string }[];
}

/** KiCad's SCH_SHEET_PATH::PathAsString: "/" for the root, "/<sheet uuid>/…/" below it. */
const kicadPath = (path: string) => {
  const rest = path.split("/").slice(2);
  return rest.length ? `/${rest.join("/")}/` : "/";
};

const unitCount = (project: Project, s: SymbolInstance) => {
  for (const d of Object.values(project.sheets)) {
    const lib = d.libSymbols[s.libId];
    if (lib && d.symbols.includes(s)) return Math.max(1, ...lib.pins.map((p) => p.unit), ...lib.graphics.map((g) => g.unit));
  }
  return 1;
};

/**
 * Parts as KiCad's netlist exporters see them: each sheet copy in order, parts
 * sorted by uuid, power symbols and "not on board" parts left out, a
 * multi-unit part once with the pins of all its units, pins sorted by number
 * and de-duplicated.
 */
export function boardParts(project: Project): BoardPart[] {
  const { itemNets } = computeNetlist(project);
  const insts = sheetInstances(project);
  const found = new Set<string>();
  const out: BoardPart[] = [];
  const pinsOf = (s: SymbolInstance, path: string, file: string) => {
    const lib = project.sheets[file]!.libSymbols[s.libId];
    const unit = s.annotations.find((a) => a.path === path)?.unit ?? s.unit;
    return (lib?.pins ?? [])
      .filter((p) => (p.unit === 0 || p.unit === unit) && (p.bodyStyle === 0 || p.bodyStyle === s.bodyStyle))
      .map((p) => ({ num: p.number, net: itemNets.get(`${path}|${s.uuid}|${p.number}`) ?? "" }));
  };
  for (const inst of insts) {
    const doc = project.sheets[inst.file]!;
    for (const s of [...doc.symbols].sort((a, b) => (a.uuid < b.uuid ? -1 : a.uuid > b.uuid ? 1 : 0))) {
      const ref = s.annotations.find((a) => a.path === inst.path)?.reference;
      const lib = doc.libSymbols[s.libId];
      if (!ref || ref.startsWith("#") || !lib) continue;
      const units = unitCount(project, s);
      if (units > 1) {
        if (found.has(ref)) continue;
        found.add(ref);
      }
      if (!s.onBoard) continue;
      let pins: { num: string; net: string }[] = [];
      if (lib.power !== "none") pins = [];
      else if (units > 1) {
        // findAllUnitsOfSymbol: every unit with this designator, on every sheet copy.
        for (const i2 of insts)
          for (const s2 of project.sheets[i2.file]!.symbols) {
            const r2 = s2.annotations.find((a) => a.path === i2.path)?.reference;
            if (r2 && r2.toLowerCase() === ref.toLowerCase()) pins.push(...pinsOf(s2, i2.path, i2.file));
          }
      } else pins = pinsOf(s, inst.path, inst.file);
      pins = pins.map((p, i) => ({ ...p, i })).sort((a, b) => strNumCmp(a.num, b.num, true) || a.i - b.i).map(({ num, net }) => ({ num, net }));
      // eraseDuplicatePins: the first of each number stays.
      pins = pins.filter((p, i) => i === 0 || pins[i - 1]!.num !== p.num);
      out.push({ ref, value: s.fields["Value"] ?? "", footprint: s.fields["Footprint"] ?? "", path: `${kicadPath(inst.path)}${s.uuid}`, pins });
    }
  }
  return out;
}

/** Nets with their pins (power symbols left out), pins sorted by designator then pin number as plain text. */
function netPins(project: Project): { name: string; pins: { ref: string; pin: string }[] }[] {
  const { nets } = computeNetlist(project);
  return nets.map((n) => {
    const pins = n.nodes.map((x) => ({ ref: x.ref, pin: x.pin })).sort((a, b) => (a.ref === b.ref ? (a.pin < b.pin ? -1 : a.pin > b.pin ? 1 : 0) : a.ref < b.ref ? -1 : 1));
    return { name: n.name, pins: pins.filter((p, i) => i === 0 || p.ref !== pins[i - 1]!.ref || p.pin !== pins[i - 1]!.pin) };
  });
}

const iso = (d = new Date()) => {
  const pad = (n: number) => String(n).padStart(2, "0");
  const off = -d.getTimezoneOffset();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${off >= 0 ? "+" : "-"}${pad(Math.floor(Math.abs(off) / 60))}${pad(Math.abs(off) % 60)}`;
};
const us = (s: string) => s.replace(/ /g, "_");

/** OrCAD PCB II netlist (also read by Allegro, PADS and many others). netlist_exporter_orcadpcb2.cpp. */
export function orcadPcb2(project: Project, now = new Date()): string {
  const lines = [`( { EESchema Netlist Version 1.1 created  ${iso(now)} }`];
  for (const p of boardParts(project)) {
    lines.push(` ( ${p.path} ${us(p.footprint) || "$noname"}  ${p.ref} ${us(p.value)}`);
    for (const pin of p.pins) if (pin.num) lines.push(`  ( ${pin.num.slice(0, 4).padStart(4)} ${us(pin.net)} )`);
    lines.push(" )");
  }
  return `${lines.join("\n")}\n)\n*\n`;
}

/** PADS-PCB ASCII netlist. netlist_exporter_pads.cpp. */
export function padsNetlist(project: Project): string {
  let out = "*PADS-PCB*\n*PART*\n";
  for (const p of boardParts(project)) {
    const fp = us(p.footprint.trim()) || us(p.value).trim();
    out += `${p.ref.padEnd(16)} ${fp}\n`;
  }
  out += "\n*NET*\n";
  for (const n of netPins(project)) {
    if (n.pins.length < 2) continue;
    out += `*SIGNAL* ${n.name}\n`;
    n.pins.forEach((p, i) => (out += `${p.ref}.${p.pin.slice(0, 4)}${i !== 0 && i % 6 === 0 ? "\n" : " "}`));
    out += "\n";
  }
  return `${out}*END*\n`;
}

/** CADSTAR netlist. netlist_exporter_cadstar.cpp. */
export function cadstarNetlist(project: Project, now = new Date()): string {
  let out = `.HEA\n.TIM ${iso(now)}\n.APP "Eeschema 9.0.8 (Zhinü)"\n.TYP FULL\n\n`;
  for (const p of boardParts(project)) out += `.ADD_COM     ${p.ref}     "${us(p.value)}"     "${p.footprint || "$noname"}"\n`;
  out += "\n";
  const nets = netPins(project).map((n) => ({ ...n, quoted: `"${n.name}"` })).sort((a, b) => (a.quoted < b.quoted ? -1 : a.quoted > b.quoted ? 1 : 0));
  for (const n of nets) {
    n.pins.forEach((p, i) => {
      if (i === 0) return;
      if (i === 1) out += `\n.ADD_TER   ${n.pins[0]!.ref}   ${n.pins[0]!.pin.slice(0, 4)}     ${n.quoted}\n.TER       ${p.ref}   ${p.pin.slice(0, 4)}\n`;
      else out += `            ${p.ref}   ${p.pin.slice(0, 4)}\n`;
    });
  }
  return `${out}\n.END\n`;
}

/** Parts by designator ("R2" before "R10"), for the formats Zhinü writes itself (stable output). */
const byRef = (parts: BoardPart[]) => [...parts].sort((a, b) => strNumCmp(a.ref, b.ref, true));

/** A name CDL accepts: letters, digits and _ < > [ ] ! . : - (others become "_"). */
const cdlName = (s: string) => s.replace(/^\//, "").replace(/[^A-Za-z0-9_<>[\]!.:-]/g, "_") || "_";

/**
 * CDL netlist for Cadence Virtuoso (and LVS tools): one .SUBCKT for the
 * design; R, C and L parts as devices with their value, everything else as an
 * X instance of a cell named after its value, pins in pin-number order.
 * FITTED: CDL conventions, not checked against Virtuoso.
 */
export function cdlNetlist(project: Project): string {
  const names = new Map<string, string>();
  const net = (n: string) => {
    if (!names.has(n)) {
      let c = cdlName(n);
      while ([...names.values()].includes(c)) c += "_";
      names.set(n, c);
    }
    return names.get(n)!;
  };
  const top = cdlName(project.name);
  const body: string[] = [];
  for (const p of byRef(boardParts(project))) {
    const nets = p.pins.map((x) => net(x.net || `NC_${p.ref}_${x.num}`));
    const kind = p.ref.match(/^[A-Za-z]+/)?.[0]?.toUpperCase() ?? "";
    if (["R", "C", "L"].includes(kind) && nets.length === 2) body.push(`${p.ref} ${nets.join(" ")} ${p.value.replace(/\s+/g, "")}`);
    else body.push(`X${p.ref} ${nets.join(" ")} / ${cdlName(p.value || p.ref)}`);
  }
  const map = [...names].filter(([a, b]) => a !== b).map(([a, b]) => `*  ${b} = ${a}`);
  return [`* CDL netlist of ${project.name}, written by Zhinü`, ...(map.length ? ["* Net names changed for CDL:", ...map] : []), `.SUBCKT ${top}`, ...body, `.ENDS ${top}`, ""].join("\n");
}

/**
 * Protel netlist, the format Altium Designer reads and writes by default:
 * "[ designator footprint value ]" per part, "( net designator-pin … )" per net.
 * FITTED: from the format's public descriptions; no KiCad exporter to compare with.
 */
export function protelNetlist(project: Project): string {
  let out = "";
  for (const p of byRef(boardParts(project))) out += `[\n${p.ref}\n${p.footprint}\n${p.value}\n\n\n\n]\n`;
  for (const n of netPins(project)) if (n.pins.length > 1) out += `(\n${n.name}\n${n.pins.map((x) => `${x.ref}-${x.pin}`).join("\n")}\n)\n`;
  return out;
}

// ---------- Allegro (Cadence PCB, "telesis") ----------
// netlist_exporter_allegro.cpp: extractComponentsInfo, toAllegroPackages,
// toAllegroPackageProperties, toAllegroNets, formatText, formatDevice,
// CompareSymbolRef; NET_NODE::operator< (netlist_exporter_allegro.h).
// The device files KiCad also writes (devices/*.txt) are not made here.

const removeTailDigits = (s: string) => s.replace(/\d+$/, "");
const tailNumber = (s: string) => Number(s.match(/(\d+)$/)?.[1] ?? 0);
const lt = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/** CompareSymbolRef: same prefix → by trailing number, else as text. */
const compareRef = (a: string, b: string) => (removeTailDigits(a) === removeTailDigits(b) ? tailNumber(a) - tailNumber(b) : lt(a, b));
/** formatText: µ → u, ! ' and non-ASCII → ?, quoted if anything but [A-Za-z0-9_/] remains. */
/** UTF-8 length of a character: KiCad runs these regexes on UTF-8 bytes, one replacement per byte. */
const bytes = (c: string) => { const n = c.codePointAt(0)!; return n < 0x80 ? 1 : n < 0x800 ? 2 : n < 0x10000 ? 3 : 4; };
function formatText(s: string): string {
  if (!s) return "";
  const t = s.replace(/[µ\u03bc]/g, "u").replace(/[!']|[^ -~]/gu, (c) => "?".repeat(bytes(c)));
  return /[^a-zA-Z0-9_/]/.test(t) ? `'${t}'` : t;
}
const formatDevice = (s: string) => s.toLowerCase().replace(/[^a-z0-9_-]/gu, (c) => "_".repeat(bytes(c)));

/**
 * Sheet copies in KiCad's order: SCHEMATIC::Hierarchy() is sorted by page
 * number, read from the KiCad text kept for each sheet box (root first;
 * sheets made in Zhinü, without one, keep their drawing order).
 */
function byPage(project: Project) {
  const insts = sheetInstances(project);
  const page = (i: (typeof insts)[number]) => {
    if (!i.parent) return "1";
    const parent = insts.find((x) => x.path === i.parent!.path)!;
    const raw = project.sheets[parent.file]!.kicad?.items[i.parent.sheetUuid] ?? "";
    const m = raw.match(new RegExp(`\\(path "${i.parent.path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"\\s*\\(page "([^"]*)"\\)`));
    return m?.[1] ?? "";
  };
  return insts.map((inst, n) => ({ inst, n, page: page(inst) })).sort((a, b) => (a.page && b.page ? strNumCmp(a.page, b.page, true) : 0) || a.n - b.n).map((x) => x.inst);
}

export function allegroNetlist(project: Project, source = project.rootFile, now = new Date()): string {
  const insts = byPage(project);
  const human = (path: string): string => {
    const inst = insts.find((i) => i.path === path)!;
    if (!inst.parent) return "/";
    const box = project.sheets[insts.find((i) => i.path === inst.parent!.path)!.file]!.sheets.find((b) => b.uuid === inst.parent!.sheetUuid)!;
    return `${human(inst.parent.path)}${box.name}/`;
  };
  type Placed = { sym: SymbolInstance; ref: string; path: string; file: string };
  const ordered: Placed[] = [];
  const props: { room: string; ref: string }[] = [];
  const found = new Set<string>();
  for (const inst of insts) {
    const doc = project.sheets[inst.file]!;
    // One symbol per designator on this sheet copy (the lowest uuid), ordered by designator.
    const byRef = new Map<string, SymbolInstance>();
    for (const sym of doc.symbols) {
      const ref = sym.annotations.find((a) => a.path === inst.path)?.reference;
      if (!ref) continue;
      const key = [...byRef.keys()].find((k) => strNumCmp(k, ref, true) === 0) ?? ref;
      const cur = byRef.get(key);
      if (!cur || sym.uuid < cur.uuid) {
        byRef.delete(key);
        byRef.set(ref, sym);
      }
    }
    for (const [ref, sym] of [...byRef].sort((a, b) => strNumCmp(a[0], b[0], true))) {
      const lib = doc.libSymbols[sym.libId];
      if (ref.startsWith("#") || !lib) continue;
      if (unitCount(project, sym) > 1) {
        if (found.has(ref)) continue;
        found.add(ref);
      }
      if (!sym.onBoard || !lib.pins.length) continue;
      props.push({ room: human(inst.path), ref });
      ordered.push({ sym, ref, path: inst.path, file: inst.file });
    }
  }
  // Groups: same value, footprint and designator prefix.
  const groups: Placed[][] = [];
  const rest = [...ordered];
  while (rest.length) {
    const first = rest.shift()!;
    const g = [first];
    for (let i = 0; i < rest.length; i++) {
      const o = rest[i]!;
      if ((o.sym.fields["Value"] ?? "") !== (first.sym.fields["Value"] ?? "") || (o.sym.fields["Footprint"] ?? "") !== (first.sym.fields["Footprint"] ?? "") || removeTailDigits(o.ref) !== removeTailDigits(first.ref)) continue;
      g.push(o);
      rest.splice(i--, 1);
    }
    groups.push(g);
  }
  const field = (g: Placed[], names: string[]) => {
    for (const p of g) for (const n of names) {
      const k = Object.keys(p.sym.fields).find((f) => f.toLowerCase() === n.toLowerCase());
      if (k && p.sym.fields[k]) return formatText(p.sym.fields[k]!);
    }
    for (const p of g) for (const n of names) {
      const lib = project.sheets[p.file]!.libSymbols[p.sym.libId]!;
      const k = Object.keys(lib.fields).find((f) => f.toLowerCase() === n.toLowerCase());
      if (k && lib.fields[k]) return formatText(lib.fields[k]!);
    }
    return "";
  };
  const packages = new Map<string, { value: string; tol: string; refs: string[] }>();
  for (const g of groups) {
    const s0 = g[0]!.sym;
    const device = formatDevice(`${s0.fields["Value"] ?? ""}_${s0.fields["Footprint"] ?? ""}`.replace(/_+$/, ""));
    if (packages.has(device)) continue; // std::map::insert keeps the first
    const sorted = [...g].sort((a, b) => (a.ref === b.ref ? lt(human(a.path), human(b.path)) : compareRef(a.ref, b.ref)));
    packages.set(device, { value: field(g, ["Spice_Model", "VALUE"]).replace(/^'(.*)'$/, "$1"), tol: field(g, ["TOLERANCE", "TOL"]), refs: sorted.map((p) => p.ref) });
  }
  let out = `(NETLIST)\n(Source: ${source})\n(Date: ${iso(now)})\n$PACKAGES\n`;
  for (const [device, p] of [...packages].sort((a, b) => lt(a[0], b[0]))) {
    out += !p.value && !p.tol ? `! '${device}' ; ` : !p.tol ? `! '${device}' ! '${p.value}' ; ` : `! '${device}' ! '${p.value}' ! ${p.tol} ; `;
    out += `${p.refs.join(",\n\t")}\n`;
  }
  out += "$A_PROPERTIES\n";
  const rooms = [...new Set(props.map((p) => p.room))].sort(lt);
  for (const room of rooms) out += `'ROOM' '${formatText(room)}' ; ${props.filter((p) => p.room === room).map((p) => p.ref).sort(compareRef).join(",\n\t")}\n`;
  out += "$NETS\n";
  const offBoard = new Set(insts.flatMap((i) => project.sheets[i.file]!.symbols.filter((x) => !x.onBoard).map((x) => x.annotations.find((a) => a.path === i.path)?.reference ?? "")));
  const nets = netPins(project)
    .map((n) => ({ name: n.name, pins: n.pins.filter((x) => !offBoard.has(x.ref)) }))
    .filter((n) => n.pins.length)
    .sort((a, b) => lt(a.name, b.name));
  const pinOrder = (a: { ref: string; pin: string }, b: { ref: string; pin: string }) => {
    if (a.ref !== b.ref) return compareRef(a.ref, b.ref);
    const na = /^\d+$/.test(a.pin), nb = /^\d+$/.test(b.pin);
    return na && nb ? Number(a.pin) - Number(b.pin) : lt(a.pin, b.pin);
  };
  for (const n of nets) out += `${formatText(n.name).toUpperCase()}; ${[...n.pins].sort(pinOrder).map((x) => `${x.ref}.${x.pin}`).join(",\n\t")}\n`;
  return `${out}$END\n`;
}

export function exportNetlist(project: Project, format: NetlistFormat): string {
  switch (format) {
    case "protel": return protelNetlist(project);
    case "allegro": return allegroNetlist(project);
    case "edif": return edifNetlist(project);
    case "orcadpcb2": return orcadPcb2(project);
    case "pads": return padsNetlist(project);
    case "cadstar": return cadstarNetlist(project);
    case "cdl": return cdlNetlist(project);
  }
}
