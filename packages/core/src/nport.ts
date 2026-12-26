/**
 * The n-port block (D0206 rule 5, D0212): a generic library cell whose pins are parameters,
 * so a schematic can hold "something with these pins" before a real part exists (a block of a
 * block diagram, a chip no library has yet, an IC cell still being designed).
 *
 * Its pins are given as a **port layout**: how many on each side, each with a name and an
 * electrical type, written as text so it fits a cell parameter (and the part's binding in
 * libraries.json keeps it, D0207):
 *
 *   left: IN, EN:input; right: OUT:output, PG:open_collector; top: VIN:power_in; bottom: GND:power_in
 *
 * Sides are `left`, `right`, `top`, `bottom` (any order, any left out); each port is
 * `NAME[:type]`, type one of KiCad's pin types (default passive; names that look like power or
 * ground default to power_in, as planBoxSymbol does). Pins are numbered 1…n in the order
 * written (a side may appear more than once, to keep that order). A bare count (`8`) is eight passive pins P1…P8, half left and half right.
 *
 * The symbol is drawn here (our own drawing, D0206 rule 4): a rectangle sized to its pins and
 * names, pins on the 100 mil grid and their connection points on the 50 mil grid (KiCad Library
 * Conventions S4.1, as documentation). Pin `at` / `angle` as KiCad 9.0.8 reads them
 * (sch_io_kicad_sexpr_parser.cpp parseSymbolPin: the connection point, and the direction the pin
 * points from it into the body: 0 right, 90 up, 180 left, 270 down). The body's size from the
 * names' lengths is FITTED (by eye: 1.27 mm text is about 1 mm per character).
 *
 * The model is optional: none (drawing only), or a SPICE subcircuit whose ports are the pins
 * in order; its text is kept with the part's binding and put inline in the deck (spice.ts,
 * `NPORT_MODEL_LIBRARY`). Verilog-A / Verilog come later (D0206 consequences).
 *
 * Portable (D0019).
 */
import type { LibGraphic, LibPin, LibSymbol, PinType } from "./model.ts";
import { GENERIC_KICAD_LIB, LibraryCell } from "./library.ts";
import { type BuiltinGenerator, type Generated, registerGenerator, runGenerator } from "./generators.ts";
import type { Provenance } from "./provenance.ts";

export const NPORT_CELL = "NPort";
/** Sim.Library of a part whose subcircuit text is in its binding's `subckt` parameter (spice.ts puts it inline). */
export const NPORT_MODEL_LIBRARY = "zhinu:binding";

export type PortSide = "left" | "right" | "top" | "bottom";
export const PORT_SIDES: PortSide[] = ["left", "right", "top", "bottom"];
export const PIN_TYPES: PinType[] = ["input", "output", "bidirectional", "tri_state", "passive", "free", "unspecified", "power_in", "power_out", "open_collector", "open_emitter", "no_connect"];

export interface PortSpec {
  name: string;
  type?: PinType;
  side: PortSide;
}

const G = 2.54;
const W = 0.254;
const q = (v: number) => Math.round(v * 1e4) / 1e4;
const isGround = (n: string) => /^(A|D|P)?GND\w*$|^VSS\w*$|^V-$/i.test(n);
const isSupply = (n: string) => /^(A|D)?V(CC|DD|IN|BAT|BUS|S\+?)\w*$|^\+\d|^V\+$/i.test(n);

/** A KiCad pin name: no spaces (sch_pin.cpp SCH_PIN::SetName replaces them). */
const cleanName = (s: string) => s.trim().replace(/\s+/g, "_") || "~";

/** A bare pin count as a layout: P1…Pn, half on the left and the rest on the right. */
export function defaultPorts(n: number): PortSpec[] {
  const left = Math.ceil(n / 2);
  return Array.from({ length: n }, (_, i) => ({ name: `P${i + 1}`, side: i < left ? "left" : "right" }));
}

/** Read a port layout (see the file comment); throws with what's wrong. */
export function parsePorts(text: string): PortSpec[] {
  const t = text.trim();
  if (/^\d+$/.test(t)) {
    const n = Number(t);
    if (n < 1 || n > 400) throw new Error(`An n-port block has 1 to 400 pins (got ${n})`);
    return defaultPorts(n);
  }
  const out: PortSpec[] = [];
  for (const part of t.split(/[;\n]/).map((s) => s.trim()).filter(Boolean)) {
    const m = /^(left|right|top|bottom)\s*:\s*(.*)$/i.exec(part);
    if (!m) throw new Error(`"${part}": each part of a port layout starts with left:, right:, top: or bottom:`);
    const side = m[1]!.toLowerCase() as PortSide;
    for (const p of m[2]!.split(",").map((s) => s.trim()).filter(Boolean)) {
      const [name, type] = p.split(":").map((s) => s.trim());
      if (type && !PIN_TYPES.includes(type as PinType)) throw new Error(`Pin ${name}: type "${type}" isn't one of ${PIN_TYPES.join(", ")}`);
      out.push({ name: name!, side, ...(type ? { type: type as PinType } : {}) });
    }
  }
  if (!out.length) throw new Error("A port layout needs at least one pin, e.g. \"left: IN; right: OUT\" or \"8\"");
  if (out.length > 400) throw new Error(`An n-port block has at most 400 pins (got ${out.length})`);
  return out;
}

/** A port layout as text (parsePorts reads it back, in the same pin order): one `side: …` run per change of side, so a side may come back. */
export function portsText(ports: readonly PortSpec[]): string {
  const runs: { side: PortSide; ports: PortSpec[] }[] = [];
  for (const p of ports) {
    const last = runs.at(-1);
    if (last && last.side === p.side) last.ports.push(p);
    else runs.push({ side: p.side, ports: [p] });
  }
  return runs.map((r) => `${r.side}: ${r.ports.map((p) => `${cleanName(p.name)}${p.type ? `:${p.type}` : ""}`).join(", ")}`).join("; ");
}

/** FNV-1a of a text, 6 hex digits: tells n-port symbols with the same name but other pins apart. */
function shortHash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, "0").slice(0, 6);
}

/** Up to the next multiple of 2.54 mm. */
const up = (v: number) => Math.ceil(v / G - 1e-9) * G;

const PROVENANCE: Provenance = {
  origin: "ai",
  createdBy: { kind: "agent", id: "batch-6-s4", model: "claude-opus-5-5", provider: "anthropic (cloud)", onBehalfOf: "Ben" },
  createdAt: "2026-11-24T00:00:00.000Z",
  why: "Zhinü's generic n-port block (D0206 rule 5, D0212): pins per side as parameters, symbol drawn from them.",
  verification: { level: "unverified", stale: false, history: [] },
};

export interface NportOptions {
  /** What the block is ("USB2514B hub", "buck 12→5 V"): its Value and part of its symbol name. Default "NPort". */
  name?: string;
  /** A SPICE `.subckt` whose ports are the pins in order (pin 1 first). */
  subckt?: string;
}

/**
 * The n-port cell for a port layout. Its symbol's libId is `Zhinu_Generic:NPort_<name>_<hash>`,
 * one KiCad symbol per name and layout (as the connector is one per pin count).
 */
export function nportCell(portsIn: readonly PortSpec[], opts: NportOptions = {}): LibraryCell {
  if (!portsIn.length) throw new Error("An n-port block needs at least one pin");
  const ports = portsIn.map((p) => {
    const name = cleanName(p.name);
    return { ...p, name, type: p.type ?? (isGround(name) || isSupply(name) ? "power_in" : "passive") } as Required<PortSpec>;
  });
  const dup = ports.map((p) => p.name).filter((n, i, a) => n !== "~" && a.indexOf(n) !== i);
  if (dup.length) throw new Error(`Pin name used twice on the n-port block: ${[...new Set(dup)].join(", ")}`);
  const by = (s: PortSide) => ports.filter((p) => p.side === s);
  const [L, R, T, B] = PORT_SIDES.map(by) as [typeof ports, typeof ports, typeof ports, typeof ports];
  const chars = (ps: typeof ports) => Math.max(0, ...ps.map((p) => p.name.length));
  // Body: tall enough for the side pins (and the top / bottom pins' names, which read upwards), wide enough for both sides' names.
  const rows = Math.max(L.length, R.length, 1);
  const cols = Math.max(T.length, B.length);
  const vNames = Math.max(chars(T), chars(B));
  const halfH = Math.max(up(((rows + 1) * G) / 2 + (cols ? vNames * 0.5 : 0)), G);
  const halfW = Math.max(up(((cols + 1) * G) / 2), up((chars(L) + chars(R)) * 0.5 + 1.27), up(((opts.name ?? "").length * 1.0) / 2 + 0.5), G);
  const pins: LibPin[] = [];
  let n = 0;
  const pin = (p: (typeof ports)[number], x: number, y: number, angle: number): LibPin => ({
    number: String(++n), name: p.name, type: p.type, at: { x: q(x), y: q(y) }, angle, length: G, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 1, bodyStyle: 1,
  });
  // Pins in the order written, numbered 1…n; along a side top-to-bottom / left-to-right, centred.
  const along = (count: number, i: number) => ((count - 1) / 2 - i) * G;
  const pos = new Map<(typeof ports)[number], LibPin>();
  const place = (ps: typeof ports, f: (i: number) => [number, number, number]) => ps.forEach((p, i) => pos.set(p, { ...pin(p, ...f(i)), number: "" }));
  place(L, (i) => [-halfW - G, along(L.length, i), 0]);
  place(R, (i) => [halfW + G, along(R.length, i), 180]);
  place(T, (i) => [-along(T.length, i), halfH + G, 270]);
  place(B, (i) => [-along(B.length, i), -halfH - G, 90]);
  n = 0;
  for (const p of ports) pins.push({ ...pos.get(p)!, number: String(++n) });
  const name = (opts.name ?? NPORT_CELL).trim() || NPORT_CELL;
  const layout = portsText(ports);
  const symName = `NPort_${name.replace(/[^A-Za-z0-9.-]+/g, "_").slice(0, 40)}_${shortHash(layout)}`;
  const graphics: LibGraphic[] = [{ kind: "rect", a: { x: q(-halfW), y: q(halfH) }, b: { x: q(halfW), y: q(-halfH) }, unit: 1, bodyStyle: 1, width: W, fill: "background" }];
  const description = `n-port block${opts.name ? ` "${name}"` : ""}: ${ports.length} pins (generic: pins per side are parameters; not a buyable part)`;
  const symbol: LibSymbol = {
    libId: `${GENERIC_KICAD_LIB}:${symName}`,
    fields: { Reference: "U", Value: name, Footprint: "", Datasheet: "", Description: description },
    power: "none",
    unitCount: 1,
    pins,
    graphics,
    pinNames: { offset: 0.508, hidden: false },
    pinNumbersHidden: false,
  };
  const subckt = opts.subckt?.trim();
  return LibraryCell.parse({
    name: NPORT_CELL, kind: "nport", role: "spec", source: { kind: "spec", ref: "Zhinü n-port block (D0212)" }, description, keywords: ["n-port", "nport", "block", "box", "placeholder", "generic", "ic", "module"], symbol,
    parameters: {
      ports: { default: layout, description: "Pins per side with names and types: \"left: IN, EN:input; right: OUT:output; top: VIN:power_in; bottom: GND\", or a count (\"8\")" },
      pins: { default: String(ports.length), description: "Number of pins (P1…Pn, half left, half right, when no port layout is given)" },
      value: { default: name, field: "Value", description: "What the block is" },
      subckt: { ...(subckt ? { default: subckt } : {}), description: "Optional SPICE .subckt whose ports are the pins in order (pin 1 first)" },
    },
    ...(subckt ? { model: { fields: nportModelFields(subckt, pins.length), subckt } } : {}),
    // Its symbol view is generated from the parameters (D0369, NPORT_GENERATOR).
    views: { symbol: { generator: { id: NPORT_GENERATOR_ID, version: NPORT_GENERATOR_VERSION } } },
    provenance: PROVENANCE,
  });
}

const NPORT_GENERATOR_ID = "zhinu.nport", NPORT_GENERATOR_VERSION = 1;

/** Builds the n-port cell from its parameters (as placed) or a pin count. Not cached: use nportFromParameters. */
function nportFromInputs(parameters: Record<string, string> | undefined, pins?: number): LibraryCell {
  const p = parameters ?? {};
  const ports = p["ports"]?.trim() ? parsePorts(p["ports"]) : defaultPorts(pins ?? (p["pins"] ? Number(p["pins"]) : 2));
  return nportCell(ports, { ...(p["value"] ? { name: p["value"] } : {}), ...(p["subckt"]?.trim() ? { subckt: p["subckt"] } : {}) });
}

/**
 * The n-port block as a built-in generator of the symbol view (D0212, D0232, D0369): its parameters
 * (`ports`, `value`, `subckt`, or `pins`) → the cell with its symbol. Pure, so its outputs are cached.
 */
export const NPORT_GENERATOR: BuiltinGenerator<{ parameters: Record<string, string>; pins?: number }, LibraryCell> = registerGenerator({
  id: NPORT_GENERATOR_ID, version: NPORT_GENERATOR_VERSION, kind: "builtin", view: "symbol",
  title: "n-port block", description: "A box with the pins of a port layout (names, types, sides) and an optional SPICE subcircuit",
  run: (i) => nportFromInputs(i.parameters, i.pins),
});

/** The n-port inputs that change its drawing (the others, a binding's `power` say, don't). */
const nportInputs = (parameters: Record<string, string> | undefined, pins?: number) => {
  const p = parameters ?? {};
  const keep = Object.fromEntries((["ports", "value", "subckt", "pins"] as const).filter((k) => p[k] !== undefined && !(k === "pins" && p["ports"]?.trim())).map((k) => [k, p[k]!]));
  return { parameters: keep, ...(pins !== undefined && !p["ports"]?.trim() ? { pins } : {}) };
};

/** The n-port cell through its generator, with the generator's provenance (D0369). */
export const nportGenerated = (parameters: Record<string, string> | undefined, pins?: number): Generated<LibraryCell> => runGenerator(NPORT_GENERATOR, nportInputs(parameters, pins));

/** The name of the first `.subckt` in a text and its port count. */
export function subcktHead(text: string): { name: string; ports: number } | undefined {
  const m = /^[^\S\r\n\u2028\u2029]*\.subckt\s+(\S+)((?:[ \t]+[^\s=]+(?=[ \t]|$))*)/im.exec(text);
  if (!m) return undefined;
  const words = m[2]!.trim().split(/\s+/).filter((w) => w && !/^params:/i.test(w));
  return { name: m[1]!, ports: words.length };
}

/** Sim fields for an n-port with a subcircuit: its ports are pins 1…n in order. */
export function nportModelFields(subckt: string, pins: number): Record<string, string> {
  const head = subcktHead(subckt);
  if (!head) throw new Error("The n-port model must contain a .subckt line (.subckt NAME port1 port2 …)");
  if (head.ports !== pins) throw new Error(`The subcircuit ${head.name} has ${head.ports} ports but the block has ${pins} pins; they must match in order`);
  return { "Sim.Device": "SUBCKT", "Sim.Name": head.name, "Sim.Library": NPORT_MODEL_LIBRARY, "Sim.Pins": Array.from({ length: pins }, (_, i) => `${i + 1}=${i + 1}`).join(" ") };
}

/** The n-port variant a placement asks for: its `ports` parameter (a layout or a count), else `pins`. */
export function nportFromParameters(parameters: Record<string, string> | undefined, pins?: number): LibraryCell {
  return nportGenerated(parameters, pins).output;
}

// ---------- Editing a placed block (batch 10 item 7, D0232) ----------

/**
 * A placed n-port block's ports read back from its symbol, pin 1 first: the side from the pin's
 * direction (KiCad's pin angle points from the connection point into the body: 0 → the pin sits on
 * the left, 180 right, 270 top, 90 bottom; nportCell above draws them so). For a block whose binding
 * lost its `ports` text, and to check a layout round-trips.
 */
export function portsOfSymbol(sym: Pick<LibSymbol, "pins">): PortSpec[] {
  const side = (a: number): PortSide => {
    const n = ((Math.round(a) % 360) + 360) % 360;
    return n === 0 ? "left" : n === 180 ? "right" : n === 270 ? "top" : "bottom";
  };
  return [...sym.pins]
    .sort((a, b) => Number(a.number) - Number(b.number) || a.number.localeCompare(b.number))
    .map((p) => ({ name: p.name, side: side(p.angle), type: p.type }));
}

/** One row of the n-port editor: a port, and the pin number it was on the placed block (none: a new pin). */
export interface PortRow extends PortSpec {
  was?: string;
}

/**
 * Old pin number → new pin number for a block whose ports changed: rows that say which pin they were
 * (`was`, the editor keeps it through renames and reordering) keep it; other rows match an old pin
 * of the same name not taken yet. New pins are numbered 1…n in row order (as nportCell numbers them).
 * Old pins in no row are gone (their wires stay where they were).
 */
export function nportPinMap(oldPins: readonly Pick<LibPin, "number" | "name">[], rows: readonly Pick<PortRow, "name" | "was">[]): { map: Record<string, string>; removed: { number: string; name: string }[]; added: string[] } {
  const map: Record<string, string> = {};
  const taken = new Set<string>();
  const olds = new Map(oldPins.map((p) => [p.number, p]));
  rows.forEach((r, i) => {
    if (r.was && olds.has(r.was) && !taken.has(r.was)) (map[r.was] = String(i + 1)), taken.add(r.was);
  });
  const added: string[] = [];
  rows.forEach((r, i) => {
    if (r.was && map[r.was] === String(i + 1)) return;
    const same = oldPins.find((p) => !taken.has(p.number) && p.name === cleanName(r.name));
    if (same) (map[same.number] = String(i + 1)), taken.add(same.number);
    else added.push(cleanName(r.name));
  });
  const removed = oldPins.filter((p) => !taken.has(p.number)).map((p) => ({ number: p.number, name: p.name }));
  return { map, removed, added };
}
