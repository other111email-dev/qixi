/**
 * An old paper or scanned schematic, read by an image model into parts and
 * connections, then built and checked by plain code (D0144, first version):
 * like D0134 (a vision model reads a drawn block diagram; code checks it),
 * the model only says what it sees; code decides what can be built.
 *
 * The model answers with JSON (READING_PROMPT). This module:
 *  1. parses it (anything malformed is dropped, with a note);
 *  2. maps each part's kind to a KiCad library symbol and each pin to a pin
 *     of that symbol (by name or number);
 *  3. checks: every part has a symbol, every pin exists, every net joins two
 *     or more pins, no pin is on two nets, parts with pins on no net;
 *     whatever the model marked unsure stays marked;
 *  4. gives a block template for the block expander (block-expand.ts, D0133),
 *     which places the parts, routes unnamed nets as wires, labels named ones
 *     and puts power symbols on rails. The session dispatches the result as a
 *     proposal: nothing is kept until the person keeps it.
 *
 * Item 23 (2026-11-21, Ben's F24/FX24 tractor wiring): terminals named as printed (C, B, BR, R1)
 * are pins, and a part whose terminals its library symbol doesn't have becomes a box symbol with
 * them (planBoxSymbol, the same code as make_symbol); parts go where the drawing has them
 * (positions as fractions of the image); a module drawn as a box with terminals on its edge
 * becomes a sub-sheet with sheet pins and its parts inside (or one box symbol when nothing is
 * drawn inside it); automatic placement never puts a pin on another part's pin (D0163).
 *
 * Portable (D0019): the library comes from the host through `lib`, box symbols through `box`.
 */
import { z } from "zod";
import { expandBlock, type LibLookup } from "./block-expand.ts";
import type { BlockTemplate, TemplatePart } from "./block-templates.ts";
import { railName } from "./block-templates.ts";
import type { LibSymbol, Point, Project, Rotation, SheetDoc } from "./model.ts";
import { type BoxPinSpec, planBoxSymbol, type SymbolPlan } from "./symbol-gen.ts";
import type { BlockShape } from "./sketch-recognize.ts";
import type { Sketch } from "./sketch.ts";

export const READING_PROMPT = `This image is an electronic or wiring schematic (often an old paper drawing, a scan or a photo). Read it into JSON only, no other words:
{"title": "...", "parts": [{"ref": "R1", "kind": "resistor", "value": "10k", "at": {"x": 0.42, "y": 0.3}, "rotation": 0, "unsure": false}], "modules": [{"ref": "WL", "label": "Warning Lamp Circuit", "box": {"x": 0.5, "y": 0.1, "w": 0.3, "h": 0.2}, "terminals": [{"name": "IGN", "side": "top"}]}], "nets": [{"name": "VIN", "pins": ["R1.1", "C1.1", "WL.IGN"], "unsure": false}], "notes": ["..."]}
Kinds: resistor, variable-resistor (a sender, rheostat or thermistor: 2 pins), capacitor, polarized-capacitor, inductor, diode, led, zener, npn, pnp, nmos, pmos, opamp, potentiometer (3 pins), crystal, fuse, switch, relay, lamp, solenoid, motor, heater (a glow plug), battery, connector, transformer, ic; for anything else give your own word for it (starter, alternator, regulator…).
Pins: give each pin as printed on the drawing. Two-pin parts with no printed names use 1 and 2 (diodes and LEDs: 1 = cathode K, 2 = anode A); transistors B C E or G D S; op-amps + - OUT V+ V-; relays A1 A2 for the coil, COM NO NC for the contact; connectors 1..n. A terminal printed with letters (B, BR, C, R1, IG, ST, H, L…) keeps its letters: "S1.BR". For an ic give its pin numbers or names.
Where: "at" is the centre of each part as a fraction of the image (0..1, x from the left, y from the top); "rotation" 0, 90, 180 or 270 when it's drawn turned.
Modules: a labelled shape (a box or circle) with dots or named terminals on its edge is a module (a fuse panel, a regulator, a controller, a sub-assembly): list it under "modules" with its "box" (fractions of the image), its terminals and which edge each is on (left, right, top, bottom). Parts drawn inside it are its contents: give them "inside": "<module ref>". A connection to a terminal is the pin "<module ref>.<terminal>".
Every connection is a net: list every pin on it. Name a net only when the drawing names it (a label, a supply like +12V, or ground: GND); otherwise leave "name" out.
Set "unsure": true on anything you can't read clearly. Don't invent parts or connections that aren't drawn.`;

const Frac = z.object({ x: z.number().min(-0.1).max(1.1), y: z.number().min(-0.1).max(1.1) });
const Side = z.enum(["left", "right", "top", "bottom"]);
const Reading = z.object({
  title: z.string().max(200).optional(),
  parts: z.array(z.object({
    ref: z.string().min(1).max(20), kind: z.string().max(40), value: z.string().max(60).optional(), unsure: z.boolean().optional(),
    pins: z.union([z.number().int().min(1).max(200), z.array(z.string().max(20)).max(200)]).optional(),
    at: Frac.optional(), rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).optional(),
    inside: z.string().max(20).optional(),
  })).max(200),
  modules: z.array(z.object({
    ref: z.string().min(1).max(20), label: z.string().max(80).optional(), unsure: z.boolean().optional(),
    box: z.object({ x: z.number(), y: z.number(), w: z.number().min(0), h: z.number().min(0) }).optional(),
    terminals: z.array(z.union([z.string().max(20), z.object({ name: z.string().min(1).max(20), side: Side.optional() })])).max(80).optional(),
  })).max(40).optional(),
  nets: z.array(z.object({ name: z.string().max(60).optional(), pins: z.array(z.string().max(30)).max(200), unsure: z.boolean().optional() })).max(400),
  notes: z.array(z.string().max(400)).max(40).optional(),
});
export type SchematicReading = z.infer<typeof Reading>;

/** The first JSON object in a model's answer (fenced or not). */
export function parseReading(text: string): SchematicReading | undefined {
  const start = text.indexOf("{"), end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  try {
    const r = Reading.safeParse(JSON.parse(text.slice(start, end + 1)));
    return r.success ? r.data : undefined;
  } catch {
    return undefined;
  }
}

/** Library symbols per kind (first found wins), and how the model's pin names map to the symbol's. */
const KINDS: Record<string, { lib: string[]; pins?: Record<string, string> }> = {
  resistor: { lib: ["Device:R"] },
  "variable-resistor": { lib: ["Device:R_Variable"] },
  sender: { lib: ["Device:R_Variable"] },
  rheostat: { lib: ["Device:R_Variable"] },
  thermistor: { lib: ["Device:Thermistor"] },
  capacitor: { lib: ["Device:C"] },
  "polarized-capacitor": { lib: ["Device:C_Polarized"], pins: { "+": "1", "-": "2" } },
  inductor: { lib: ["Device:L"] },
  diode: { lib: ["Device:D"], pins: { K: "1", A: "2" } },
  led: { lib: ["Device:LED"], pins: { K: "1", A: "2" } },
  zener: { lib: ["Device:D_Zener"], pins: { K: "1", A: "2" } },
  npn: { lib: ["Device:Q_NPN_BCE"] },
  pnp: { lib: ["Device:Q_PNP_BCE"] },
  nmos: { lib: ["Device:Q_NMOS_GDS"] },
  pmos: { lib: ["Device:Q_PMOS_GDS"] },
  opamp: { lib: ["Simulation_SPICE:OPAMP", "Amplifier_Operational:TL071"], pins: { OUT: "~", "V+": "V+", "V-": "V-" } },
  potentiometer: { lib: ["Device:R_Potentiometer"], pins: { W: "2", WIPER: "2" } },
  crystal: { lib: ["Device:Crystal"] },
  fuse: { lib: ["Device:Fuse"] },
  switch: { lib: ["Switch:SW_SPST", "Switch:SW_Push"] },
  battery: { lib: ["Device:Battery"], pins: { "+": "+", "-": "-" } },
  transformer: { lib: ["Device:Transformer_1P_1S"] },
  // Item 23: the kinds a vehicle or machine wiring drawing has.
  lamp: { lib: ["Device:Lamp"], pins: { "1": "1", "2": "2" } },
  bulb: { lib: ["Device:Lamp"] },
  solenoid: { lib: ["Device:ElectromagneticActor"] },
  heater: { lib: ["Device:Heater"] },
  "glow-plug": { lib: ["Device:Heater"] },
  motor: { lib: ["Motor:Motor_DC"], pins: { "+": "1", "-": "2", M: "1" } },
  horn: { lib: ["Device:Buzzer"], pins: { "+": "1", "-": "2" } },
  buzzer: { lib: ["Device:Buzzer"], pins: { "+": "1", "-": "2" } },
  relay: { lib: ["Relay:Relay_SPDT", "Relay:Relay_SPST-NO"], pins: { COIL1: "A1", "COIL+": "A1", "COIL2": "A2", "COIL-": "A2", "85": "A1", "86": "A2", COM: "11", C: "11", "30": "11", NC: "12", "87A": "12", NO: "14", "87": "14" } },
};

const conn = (n: number) => `Connector_Generic:Conn_01x${String(Math.max(1, Math.min(40, n))).padStart(2, "0")}`;
const numeric = (p: string) => /^\d+$/.test(p);

/** A box symbol made by the host from a plan (KiCad's reader on its text: kicad-io parseSymbolLibrary). */
export type BoxMaker = (plan: SymbolPlan) => { symbol: LibSymbol; kicad?: string } | undefined;

/** A sub-sheet for a module drawn with parts inside it. */
export interface ReadingSheet {
  module: string;
  label: string;
  /** Its box on the image (fractions), when the model gave one. */
  box?: { x: number; y: number; w: number; h: number };
  /** Its sheet pins: the terminal, its edge, and the net it joins on the parent sheet. */
  pins: { name: string; side: "left" | "right" | "top" | "bottom"; net: string }[];
  template: BlockTemplate;
  rails: string[];
  /** Nets inside labelled with hierarchical labels (they meet the sheet pins). */
  hier: string[];
}

export interface ReadingPlan {
  template: BlockTemplate;
  /** Nets drawn with power symbols. */
  rails: string[];
  /** Modules with parts inside: each a sub-sheet. */
  sheets: ReadingSheet[];
  /** What the model or the checks aren't sure of, in words (each becomes part of the proposal's note). */
  unsure: string[];
  /** What can't be built as read. */
  problems: string[];
  parts: number;
  nets: number;
}

/** Plan the schematic: template(s), checks. `taken`: references already in the design (renumbered, not doubled). */
export function planReading(r: SchematicReading, lib: LibLookup, taken: Set<string> = new Set(), opts: { box?: BoxMaker } = {}): ReadingPlan {
  const unsure: string[] = [], problems: string[] = [];
  const up = (x: string) => x.trim().toUpperCase();
  const pinOf = (raw: string) => {
    const i = raw.indexOf(".");
    return { ref: up(i > 0 ? raw.slice(0, i) : raw), pin: i > 0 ? raw.slice(i + 1).trim() : "" };
  };
  // Every pin each part (or module) is wired at, as printed, in the order first seen.
  const wired = new Map<string, string[]>();
  for (const n of r.nets) for (const raw of n.pins) {
    const { ref, pin } = pinOf(raw);
    if (!pin) continue;
    const list = wired.get(ref) ?? [];
    if (!list.some((x) => up(x) === up(pin))) list.push(pin);
    wired.set(ref, list);
  }

  // Modules: with parts inside → a sub-sheet; without → one box symbol with its terminals as pins.
  const modules = new Map<string, NonNullable<SchematicReading["modules"]>[number]>();
  for (const m of r.modules ?? []) {
    if (modules.has(up(m.ref))) problems.push(`module ${up(m.ref)} is read twice: only the first is built`);
    else modules.set(up(m.ref), m);
  }
  const insideOf = (p: SchematicReading["parts"][number]) => (p.inside && modules.has(up(p.inside)) ? up(p.inside) : undefined);
  for (const p of r.parts) if (p.inside && !modules.has(up(p.inside))) unsure.push(`${up(p.ref)} is read as inside "${p.inside}", which isn't a module of the reading: placed on the main sheet`);
  const withContents = new Set(r.parts.map(insideOf).filter((x): x is string => !!x));
  const terminalsOf = (ref: string) => {
    const m = modules.get(ref)!;
    const out: { name: string; side?: "left" | "right" | "top" | "bottom" }[] = (m.terminals ?? []).map((t) => (typeof t === "string" ? { name: t } : { name: t.name, ...(t.side ? { side: t.side } : {}) }));
    for (const w of wired.get(ref) ?? []) if (!out.some((t) => up(t.name) === up(w))) out.push({ name: w });
    return out;
  };

  // The scope each part is in ("" = the main sheet), its template part and its pin map.
  interface Built { part: TemplatePart; scope: string; map: (pin: string) => string | undefined }
  const built = new Map<string, Built>();
  const makeBox = (ref: string, pins: BoxPinSpec[], value: string, prefix: string): { symbol: LibSymbol; kicad?: string } | undefined => {
    if (!opts.box) return undefined;
    const plan = planBoxSymbol({ name: `${ref}_${value}`.slice(0, 40), pins, reference: prefix, value, lib: "Zhinu_Read" });
    const bad = plan.checks.filter((c) => !c.ok && c.level === "error");
    if (bad.length) {
      problems.push(`${ref}: its box symbol fails a check (${bad.map((c) => c.message).join("; ")})`);
      return undefined;
    }
    return opts.box(plan);
  };
  const boxMap = (sym: LibSymbol) => (pin: string) => sym.pins.find((x) => up(x.number) === up(pin))?.number ?? sym.pins.find((x) => up(x.name) === up(pin))?.number;
  const prefixOf = (ref: string) => ref.match(/^[A-Z_]+/)?.[0] ?? "U";
  const frac = (p: { x: number; y: number }) => ({ x: Math.min(1, Math.max(0, p.x)), y: Math.min(1, Math.max(0, p.y)) });

  for (const p of r.parts) {
    const ref = up(p.ref);
    if (built.has(ref) || modules.has(ref)) {
      problems.push(`${ref} is read twice: only the first is built`);
      continue;
    }
    const kind = p.kind.toLowerCase().trim().replace(/[\s_]+/g, "-");
    const known = KINDS[kind];
    const pins = [...(Array.isArray(p.pins) ? p.pins : []), ...(wired.get(ref) ?? [])].filter((x, i, a) => a.findIndex((y) => up(y) === up(x)) === i);
    const scope = insideOf(p) ?? "";
    let hit: { id: string; s: { symbol: LibSymbol; kicad?: string } } | undefined;
    let map: Built["map"] | undefined;
    let boxed = false;
    if (known) {
      const h = known.lib.map((id) => ({ id, s: lib(id) })).find((x) => x.s);
      if (h?.s) {
        const symPins = h.s.symbol.pins.filter((x) => x.unit === 0 || x.unit === 1);
        const m = (pin: string) => {
          const want = known.pins?.[pin.toUpperCase()] ?? known.pins?.[pin] ?? pin;
          const found = symPins.find((x) => x.number === want) ?? symPins.find((x) => x.name.toUpperCase() === want.toUpperCase()) ?? (want === "~" ? symPins.find((x) => x.name === "~" || /out/i.test(x.name)) : undefined);
          return found ? (symPins.filter((x) => x.name === found.name).length === 1 && found.name !== "~" ? found.name : found.number) : undefined;
        };
        // Named pins count as pins: terminals the symbol doesn't have, printed with letters, make it a box with them.
        const missing = pins.filter((x) => !m(x));
        if (missing.length && missing.some((x) => !numeric(x))) boxed = true;
        else [hit, map] = [{ id: h.id, s: h.s }, m];
      } else if (pins.length) boxed = true;
    } else if (kind === "connector" || kind === "ic") {
      if (pins.every(numeric)) {
        const id = conn(Math.max(typeof p.pins === "number" ? p.pins : 0, ...pins.map(Number), 2));
        const s = lib(id);
        if (s) [hit, map] = [{ id, s }, (pin: string) => s.symbol.pins.find((x) => x.number === pin)?.number];
      } else boxed = true;
    } else if (pins.length) boxed = true;
    if (boxed) {
      const s = makeBox(ref, pins.map((x) => ({ number: x })), p.value?.trim() || p.kind, prefixOf(ref));
      if (s) {
        [hit, map] = [{ id: s.symbol.libId, s }, boxMap(s.symbol)];
        unsure.push(`${ref} (${p.kind}) is drawn as a box with its terminals as printed (${pins.join(", ")}): choose its real symbol if there is one`);
      }
    }
    if (!hit || !map) {
      if (!problems.some((x) => x.startsWith(`${ref}:`))) problems.push(`${ref} (${p.kind}): no symbol for it in the library (${known?.lib.join(", ") ?? (kind === "connector" || kind === "ic" ? "header" : "unknown kind")}); left out`);
      continue;
    }
    if (kind === "ic" && !boxed) unsure.push(`${ref} is an IC drawn as a ${hit.id.split(":")[1]} header: choose its real symbol`);
    if (p.unsure) unsure.push(`${ref}${p.value ? ` (${p.value})` : ""}: the model wasn't sure it read this part right`);
    const renamed = taken.has(ref);
    if (renamed) unsure.push(`${ref} is already used in this design: the part read as ${ref} gets the next free number`);
    // Inside a module, the position is within the module's box.
    let at = p.at ? frac(p.at) : undefined;
    const mb = scope ? modules.get(scope)!.box : undefined;
    if (at && scope) at = mb && mb.w > 0 && mb.h > 0 ? frac({ x: (at.x - mb.x) / mb.w, y: (at.y - mb.y) / mb.h }) : undefined;
    const part: TemplatePart = { key: ref, lib: [hit.id], ...(boxed ? { symbol: hit.s } : {}), ...(p.value ? { value: p.value } : {}), ...(renamed ? {} : { fields: { Reference: ref } }), ...(at ? { at } : {}), ...(p.rotation ? { rotation: p.rotation as Rotation } : {}) };
    built.set(ref, { part, scope, map });
  }
  // A module with nothing drawn inside: one box symbol, its terminals as pins on the edges they're drawn on.
  for (const [ref, m] of modules) {
    if (withContents.has(ref)) continue;
    const label = m.label?.trim() || ref;
    const terms = terminalsOf(ref);
    if (!terms.length) {
      problems.push(`module ${ref} (${label}) has no terminals and nothing inside: left out`);
      continue;
    }
    const s = makeBox(ref, terms.map((t) => ({ number: t.name, ...(t.side ? { side: t.side } : {}) })), label, prefixOf(ref));
    if (!s) {
      if (!problems.some((x) => x.startsWith(`${ref}:`))) problems.push(`module ${ref} (${label}): no box symbol could be made here; left out`);
      continue;
    }
    if (m.unsure) unsure.push(`${ref} (${label}): the model wasn't sure it read this module right`);
    const at = m.box ? frac({ x: m.box.x + m.box.w / 2, y: m.box.y + m.box.h / 2 }) : undefined;
    built.set(ref, { part: { key: ref, lib: [s.symbol.libId], symbol: s, value: label, ...(taken.has(ref) ? {} : { fields: { Reference: ref } }), ...(at ? { at } : {}) }, scope: "", map: boxMap(s.symbol) });
  }

  // Nets: each lands in the scope(s) of its pins; one that reaches into a sub-sheet crosses it at a sheet pin.
  const scopes = new Map<string, { nets: Record<string, string[]>; rails: string[]; hier: Set<string> }>();
  const scopeOf = (k: string) => {
    if (!scopes.has(k)) scopes.set(k, { nets: {}, rails: [], hier: new Set() });
    return scopes.get(k)!;
  };
  scopeOf("");
  for (const m of withContents) scopeOf(m);
  const sheetPins = new Map<string, ReadingSheet["pins"]>([...withContents].map((m) => [m, []]));
  const usedPins = new Map<string, string>();
  let unnamed = 0, crossing = 0;
  const netKeys = new Set<string>();
  for (const n of r.nets) {
    const byScope = new Map<string, string[]>();
    const terms: { module: string; name: string }[] = [];
    for (const raw of n.pins) {
      const { ref, pin } = pinOf(raw);
      if (withContents.has(ref)) {
        const t = terminalsOf(ref).find((x) => up(x.name) === up(pin));
        if (t && !terms.some((x) => x.module === ref && x.name === t.name)) terms.push({ module: ref, name: t.name });
        continue;
      }
      const b = built.get(ref);
      if (!b) {
        if (!problems.some((x) => x.startsWith(`${ref} `) || x.startsWith(`module ${ref} `))) problems.push(`${raw}: no part ${ref} was built`);
        continue;
      }
      const sym = b.map(pin);
      if (!sym) {
        problems.push(`${raw}: ${ref} has no pin "${pin}"`);
        continue;
      }
      byScope.set(b.scope, [...(byScope.get(b.scope) ?? []), `${ref}.${sym}`]);
    }
    const name = n.name?.trim();
    const railed = name ? (/^(GND|0V|GROUND|VSS|EARTH|CHASSIS)$/i.test(name) ? "GND" : railName(name)) : undefined;
    // A rail only when the library has its power symbol; otherwise it's a named net with labels.
    const rail = railed && lib(`power:${railed}`) ? railed : undefined;
    const all = [...byScope.values()].flat();
    const label = name ?? `net ${unnamed + 1}`;
    if (n.unsure) unsure.push(`${label}: the model wasn't sure of this connection`);
    if (!all.length && !terms.length) {
      unsure.push(`${label}: none of its pins could be built`);
      if (!name) unnamed++;
      continue;
    }
    if (all.length + terms.length < 2 && !rail) unsure.push(`${label} joins only ${all[0] ?? `${terms[0]!.module}.${terms[0]!.name}`}: a connection may be missing`);
    const crosses = terms.length > 0 || byScope.size > 1;
    let key = rail ?? (name ? name.toUpperCase().replace(/[^A-Z0-9_+-]+/g, "_") : crosses ? "" : `~N${++unnamed}`);
    if (!key) {
      // An unnamed net crossing a module's edge gets a name, so the labels on both sides meet.
      key = terms.length ? `${terms[0]!.module}_${terms[0]!.name.toUpperCase().replace(/[^A-Z0-9_+-]+/g, "_")}` : `X${++crossing}`;
      while (netKeys.has(key) && !rail) key = `${key}_${++crossing}`;
    }
    netKeys.add(key);
    for (const p of all) {
      const other = usedPins.get(p);
      if (other && other !== key) problems.push(`${p} is on two nets (${other.replace(/^~/, "")}, ${key.replace(/^~/, "")}): they'd be joined; check the drawing`);
      usedPins.set(p, key);
    }
    for (const [sc, pins] of byScope) {
      // Inside a module, a net crossing its edge is named after the terminal (below), not the parent's net.
      if (crosses && !rail && sc) continue;
      const s = scopeOf(sc);
      s.nets[key] = [...new Set([...(s.nets[key] ?? []), ...pins])];
      if (rail && !s.rails.includes(rail)) s.rails.push(rail);
    }
    // Rails join by their power symbols on every sheet; other nets cross each module edge at a sheet pin.
    if (crosses && !rail) {
      const mods = new Set([...terms.map((t) => t.module), ...[...byScope.keys()].filter(Boolean)]);
      for (const m of mods) {
        let t = terms.find((x) => x.module === m)?.name;
        if (!t) {
          t = key;
          unsure.push(`${m}: ${key} reaches parts inside it with no terminal drawn for it: given a sheet pin ${key}`);
        }
        const list = sheetPins.get(m)!;
        const side = terminalsOf(m).find((x) => x.name === t)?.side ?? "left";
        if (!list.some((x) => x.name === t)) list.push({ name: t, side, net: key });
        const inner = scopeOf(m);
        inner.hier.add(t);
        inner.nets[t] = [...new Set([...(inner.nets[t] ?? []), ...(byScope.get(m) ?? [])])];
      }
      // On the main sheet the net is named: the sheet pins' labels meet its pins.
      if (!byScope.has("")) scopeOf("").nets[key] ??= [];
    } else if (rail && terms.length) for (const t of terms) unsure.push(`${t.module}.${t.name} is on ${rail}: inside the sub-sheet it joins by its ${rail} power symbol, not a sheet pin`);
  }
  for (const [m] of sheetPins) for (const t of terminalsOf(m)) if (!sheetPins.get(m)!.some((x) => x.name === t.name)) unsure.push(`${m}.${t.name}: a terminal drawn on the module with nothing wired to it; left out`);

  // Parts with pins on no net.
  for (const b of built.values()) {
    const s = b.part.symbol?.symbol ?? lib(b.part.lib[0]!)?.symbol;
    const key = b.part.key;
    const vis = (s?.pins ?? []).filter((x) => (x.unit === 0 || x.unit === 1) && !x.hidden);
    const open = vis.filter((x) => ![...usedPins.keys()].some((k) => k === `${key}.${x.name}` || k === `${key}.${x.number}`));
    if (open.length && open.length < vis.length) unsure.push(`${key}: pin${open.length > 1 ? "s" : ""} ${open.map((x) => (x.name && x.name !== "~" ? x.name : x.number)).join(", ")} connect${open.length > 1 ? "" : "s"} to nothing`);
    else if (open.length && open.length === vis.length) unsure.push(`${key}: read, but on no net`);
  }

  // A template per scope. Parts with no position sit beside a pin of an earlier part they connect to (the expander's `near`).
  const templateFor = (sc: string, title: string): BlockTemplate => {
    const parts = [...built.values()].filter((b) => b.scope === sc).map((b) => b.part);
    const nets = Object.fromEntries(Object.entries(scopeOf(sc).nets).filter(([, pins]) => pins.length));
    for (const [i, p] of parts.entries()) {
      if (i === 0 || p.at) continue;
      const earlier = new Set(parts.slice(0, i).map((x) => x.key));
      for (const pins of Object.values(nets)) {
        if (!pins.some((x) => x.startsWith(`${p.key}.`))) continue;
        const hit = pins.find((x) => earlier.has(x.slice(0, x.indexOf("."))));
        if (hit) {
          p.near = hit;
          break;
        }
      }
    }
    return { role: "paper-schematic", summary: `${title}: ${parts.length} part${parts.length === 1 ? "" : "s"}, ${Object.keys(nets).length} net${Object.keys(nets).length === 1 ? "" : "s"}`, parts, nets };
  };
  const title = r.title?.trim() || "schematic from an image";
  const template = templateFor("", `${title}, read from an image`);
  const sheets: ReadingSheet[] = [...withContents].map((m) => {
    const mod = modules.get(m)!;
    const label = mod.label?.trim() || m;
    if (mod.unsure) unsure.push(`${m} (${label}): the model wasn't sure it read this module right`);
    return { module: m, label, ...(mod.box ? { box: mod.box } : {}), pins: sheetPins.get(m)!, template: templateFor(m, label), rails: scopeOf(m).rails, hier: [...scopeOf(m).hier] };
  });
  const partCount = built.size, netCount = netKeys.size;
  return { template, rails: scopeOf("").rails, sheets, unsure, problems, parts: partCount, nets: netCount };
}

/** What a reading builds: commands for the main sheet and one sub-sheet per module, as one proposal. */
export interface ReadingBuild {
  commands: { type: string; args: unknown }[];
  summary: string;
  warnings: string[];
}

/**
 * Build a reading on `file` in `area` (sheet mm): parts scaled from the image into it, each module with
 * contents a sub-sheet box with its pins where the module was drawn, its parts inside the sub-sheet.
 * Plain code (D0133's expander); the session dispatches the commands as a proposal.
 */
export function buildReading(plan: ReadingPlan, project: Project, file: string, area: { x: number; y: number; w: number; h: number }, lib: LibLookup, opts: { id?: string; newId?: () => string } = {}): ReadingBuild {
  const id = opts.id ?? "paper";
  let n = 0;
  const newId = opts.newId ?? (() => `${id}-sheet-${++n}`);
  const commands: ReadingBuild["commands"] = [];
  const warnings: string[] = [];
  const doc = JSON.parse(JSON.stringify(project.sheets[file]!)) as SheetDoc;
  const G = 2.54, snap = (v: number) => Math.round(v / 1.27) * 1.27, r4 = (v: number) => Math.round(v * 1e4) / 1e4;
  const used = new Set(Object.keys(project.sheets));
  const summaries: string[] = [];
  // 1. Sub-sheet boxes on the main sheet, where the modules are drawn (big enough for their pins).
  const boxes: { sheet: ReadingSheet; uuid: string; file: string; at: Point; size: Point }[] = [];
  for (const [i, s] of plan.sheets.entries()) {
    const count = (side: string) => s.pins.filter((p) => p.side === side).length;
    const w = Math.max(snap(s.box ? s.box.w * area.w : 0), (Math.max(count("top"), count("bottom")) + 1) * G * 2, 25.4);
    const h = Math.max(snap(s.box ? s.box.h * area.h : 0), (Math.max(count("left"), count("right")) + 1) * G * 2, 20.32);
    const at = s.box ? { x: snap(area.x + s.box.x * area.w), y: snap(area.y + s.box.y * area.h) } : { x: snap(area.x + area.w + 20 + i * 0), y: snap(area.y + i * (h + 15)) };
    const base = s.label.replace(/[^\w.+ -]+/g, "_").trim() || s.module;
    let f = `${base}.kicad_sch`;
    for (let k = 2; used.has(f); k++) f = `${base} (${k}).kicad_sch`;
    used.add(f);
    const uuid = newId();
    let name = s.label;
    for (let k = 2; doc.sheets.some((x) => x.name === name); k++) name = `${s.label} ${k}`;
    commands.push({ type: "sheet.add", args: { parent: file, name, file: f, at, size: { x: w, y: h }, uuid } });
    doc.sheets.push({ uuid, name, file: f, pins: [], at, size: { x: w, y: h } });
    boxes.push({ sheet: s, uuid, file: f, at, size: { x: w, y: h } });
  }
  // 2. The main sheet's parts and nets, clear of the boxes.
  const block = (label: string, box: { x: number; y: number; w: number; h: number }, key: string): { b: BlockShape; k: Sketch } => {
    const b = { kind: "block", id: `${id}-${key}`, label, box } as BlockShape;
    return { b, k: { id: b.id, name: label, kind: "schematic", shapes: [b] } as unknown as Sketch };
  };
  const shown = { ...project, sheets: { ...project.sheets, [file]: doc } } as Project;
  if (plan.template.parts.length || Object.keys(plan.template.nets).length) {
    const label = plan.template.summary.split(":")[0] ?? "From an image";
    const { b, k } = block(label, area, "main");
    const out = expandBlock({ project: shown, sketch: k, file, lib, boxFor: () => area, template: plan.template, rails: plan.rails }, b, doc);
    commands.push(...out.commands);
    warnings.push(...out.warnings);
    summaries.push(out.summary.startsWith(`${label}: `) ? out.summary.slice(label.length + 2) : out.summary);
    applyPlanned(doc, out.commands);
  }
  // 3. Each sheet pin on its edge, a stub out and a label with the net's name on the main sheet; inside, the parts.
  for (const { sheet: s, uuid, file: f, at, size } of boxes) {
    const per = { left: 0, right: 0, top: 0, bottom: 0 };
    for (const p of s.pins) {
      const k = ++per[p.side];
      const across = p.side === "top" || p.side === "bottom";
      const total = s.pins.filter((x) => x.side === p.side).length;
      const span = across ? size.x : size.y;
      const offset = r4(Math.max(G, Math.round((span / (total + 1)) * k / G) * G));
      commands.push({ type: "sheetPin.add", args: { sheet: uuid, name: p.name, side: p.side, offset, shape: "passive" } });
      const pt = across ? { x: r4(at.x + offset), y: r4(p.side === "top" ? at.y : at.y + size.y) } : { x: r4(p.side === "left" ? at.x : at.x + size.x), y: r4(at.y + offset) };
      const out = { left: { x: -1, y: 0 }, right: { x: 1, y: 0 }, top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 } }[p.side];
      const end = { x: r4(pt.x + out.x * G * 2), y: r4(pt.y + out.y * G * 2) };
      commands.push({ type: "wire.add", args: { sheet: file, a: pt, b: end } });
      commands.push({ type: "label.add", args: { sheet: file, kind: "local", text: p.net, at: end, angle: out.x > 0 ? 0 : out.x < 0 ? 180 : out.y < 0 ? 90 : 270 } });
    }
    const child: SheetDoc = { file: f, uuid: `${uuid}-doc`, libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } };
    const inner = { x: 30, y: 30, w: Math.max(150, size.x * 4), h: Math.max(100, size.y * 4) };
    const { b, k } = block(s.label, inner, s.module);
    const out = expandBlock({ project: { ...shown, sheets: { ...shown.sheets, [f]: child } } as Project, sketch: k, file: f, lib, boxFor: () => inner, template: s.template, rails: s.rails, hierNets: new Set(s.hier) }, b, child);
    commands.push(...out.commands);
    warnings.push(...out.warnings.map((w) => `${s.label}: ${w}`));
    summaries.push(`Sub-sheet ${out.summary.startsWith(`${s.label}: ${s.label}: `) ? out.summary.slice(s.label.length + 2) : out.summary}`);
  }
  return { commands, summary: summaries.join(" "), warnings };
}

/** Planned commands applied to a working copy of the sheet, so later steps keep clear of them (symbols only). */
function applyPlanned(doc: SheetDoc, commands: { type: string; args: unknown }[]) {
  for (const c of commands) {
    const a = c.args as { sheet?: string; libSymbol?: LibSymbol; at?: Point; rotation?: Rotation; a?: Point; b?: Point; text?: string; kind?: string; angle?: number };
    if (a.sheet !== doc.file) continue;
    if (c.type === "symbol.place" && a.libSymbol && a.at) {
      doc.libSymbols[a.libSymbol.libId] ??= a.libSymbol;
      doc.symbols.push({ uuid: `planned:${doc.symbols.length}`, libId: a.libSymbol.libId, at: a.at, rotation: a.rotation ?? 0, mirror: null, unit: 1, bodyStyle: 1, fields: {}, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false, annotations: [] });
    } else if (c.type === "wire.add" && a.a && a.b) doc.wires.push({ a: a.a, b: a.b });
    else if (c.type === "label.add" && a.at && a.text) doc.labels.push({ kind: (a.kind ?? "local") as "local", text: a.text, at: a.at, angle: a.angle ?? 0, size: 1.27 });
  }
}
