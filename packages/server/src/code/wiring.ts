/**
 * A schematic on a breadboard (batch 45 N): where the parts stand and which wires join them, by rule. The Uno left, the
 * breadboard right of it; a board on pins (core boards.ts) plugged in at its left end; parts left to right in the order their nets lead from the board, a part that shares a net with
 * the one before it in the same column; 5 V and ground on the rails; wires in the free holes in front. `checkWiring`
 * reads an arrangement back as nets, the breadboard's strips included, and compares them with the schematic's: the rule's
 * own result and a kept `wiring.json` both go through it.
 *
 * People build real circuits from this. What isn't known for sure (which leg is which, a hole nobody can reach) is left
 * out and said, never drawn as a guess (docs/batch-46-reports/review-45-b.md).
 *
 * Prototype. The stand-ins' sizes are for show; the hole grid is 2.54 mm and the Uno's sockets are where the board has them.
 */
import { besideIt, boardFacts, type BoardId, boardOfPart, boardTitle, buzzerPins, type Connect, deviceOf, devicePins, DISPLAY_BOARDS, firmwarePins, isBuzzer, isDcMotor, isServo, type NetlistResult, placePoint, PLUGGED_BOARDS, potStart, servoData, servoPins, servoStart, type Project, sheetInstances, holeStrip, standsInHoles, type Wiring, WiredNets, type WiringKind, type WiringPart } from "@zhinu/core";
import { aboveGround, isGround, type Level, type Voltages, voltages } from "./wiring-volts.ts";

export { placePoint };
export const PITCH = 2.54;
export const BREADBOARD = "BB1";
/** The breadboard's top face above the table (mm). */
const TOP = 8.5;
const LOWER = "abcde", UPPER = "fghij";
type V3 = [number, number, number];
const UP: V3 = [0, 0, 1], DOWN: V3 = [0, 0, -1];

// ---------- Connection points of the stand-ins ----------

/** A breadboard with `columns` columns: a..e in front, f..j behind the gap, a rail pair on each side ("+3", "-3"; behind "j+3", "j-3"). */
export function breadboardConnect(columns: number): Connect {
  const points: Connect["points"] = {};
  const x = (c: number) => 5 + (c - 1) * PITCH;
  const rowY: Record<string, number> = { "-": 4, "+": 4 + PITCH };
  [...LOWER].forEach((r, i) => (rowY[r] = 13 + i * PITCH));
  [...UPPER].forEach((r, i) => (rowY[r] = 13 + (4 + 3 + i) * PITCH));
  const back = rowY["j"]! + 6.5;
  for (let c = 1; c <= columns; c++) {
    for (const r of LOWER + UPPER) points[`${r}${c}`] = { at: [x(c), rowY[r]!, TOP], out: UP };
    for (const r of "+-") {
      points[`${r}${c}`] = { at: [x(c), rowY[r]!, TOP], out: UP };
      points[`j${r}${c}`] = { at: [x(c), r === "-" ? back : back + PITCH, TOP], out: UP };
    }
  }
  return { schemaVersion: 1, points };
}

/** The Uno's sockets, mm from its corner by the USB socket's front side (Arduino's published drawing: 2.54 mm steps, the 4.06 mm gap between D7 and D8). */
export function unoConnect(): Connect {
  const points: Connect["points"] = {};
  const z = 10.1;
  for (let i = 0; i <= 7; i++) points[`D${i}`] = { at: [63.5 - i * PITCH, 50.8, z], out: UP };
  [...Array.from({ length: 6 }, (_, i) => `D${8 + i}`), "GND3", "AREF"].forEach((n, i) => (points[n] = { at: [41.656 - i * PITCH, 50.8, z], out: UP }));
  ["IOREF", "RESET", "3V3", "5V", "GND", "GND2", "VIN"].forEach((n, i) => (points[n] = { at: [30.48 + i * PITCH, 2.54, z], out: UP }));
  for (let i = 0; i <= 5; i++) points[`A${i}`] = { at: [50.8 + i * PITCH, 2.54, z], out: UP };
  return { schemaVersion: 1, points };
}

/** The connection points of a known board: the Uno's sockets, or the pins a plugged one stands on. */
export function boardConnect(id: BoardId): Connect {
  if (id === "uno") return unoConnect();
  return { schemaVersion: 1, points: Object.fromEntries(PLUGGED_BOARDS[id].pins.map((p) => [p.point, { at: [p.at[0], p.at[1], 0] as V3, out: [0, 0, -1] as V3 }])) };
}
const UNO = boardFacts("uno");
/** A board that stands in the breadboard, unlike the Uno beside it. */
const pluggedIn = (p: WiringPart) => (p.kind === "board" && p.board !== undefined && p.board !== "uno" ? PLUGGED_BOARDS[p.board] : undefined);
/** What a board covers of the breadboard it stands on, in its own frame: a board on pins, or a display on its header. */
const outlineOf = (p: WiringPart) => pluggedIn(p)?.outline ?? (p.kind === "display" && p.model !== undefined ? DISPLAY_BOARDS[p.model]?.outline : undefined);
const joinedOn = (p: WiringPart): readonly string[][] => (p.kind === "board" ? boardFacts(p.board ?? "uno").joined : []);

/** `n` legs in a row along x, `span` steps apart, the origin midway. */
const legs = (n: number, span: number): Connect["points"] =>
  Object.fromEntries(Array.from({ length: n }, (_, i) => [String(i + 1), { at: [(i - (n - 1) / 2) * span * PITCH, 0, 0] as V3, out: DOWN }]));

/**
 * A servo stands beside the breadboard; wires go into the open end of the plug on its cable, level, as a jumper does. The frame of the library's
 * Servo-standard (scripts/hobby-parts), so either has its shaft and plug at the same place.
 */
export function servoConnect(): Connect {
  const LEVEL: V3 = [1, 0, 0];
  return {
    schemaVersion: 1,
    points: { PWM: { at: [70, 9.5 + PITCH, 1.3], out: LEVEL }, "+": { at: [70, 9.5, 1.3], out: LEVEL }, "-": { at: [70, 9.5 - PITCH, 1.3], out: LEVEL } },
    moving: [{ body: "arm", kind: "turn", origin: [37.9, 9.5, 40], axis: UP, from: 0, to: 180 }],
  };
}

/** A display's pins that point sideways, the first at the back; a jumper goes onto each, level. */
const leadsConnect = (l: { count: number; up: number }): Connect =>
  ({ schemaVersion: 1, points: Object.fromEntries(Array.from({ length: l.count }, (_, i) => [String(i + 1), { at: [0, ((l.count - 1) / 2 - i) * PITCH, l.up] as V3, out: [-1, 0, 0] as V3 }])) });

export function standInConnect(kind: WiringKind, pins: number, model?: string): Connect {
  const leads = kind === "display" && model !== undefined ? DISPLAY_BOARDS[model]?.leads : undefined;
  if (leads) return leadsConnect(leads);
  if (kind === "board") return unoConnect();
  if (kind === "led") return { schemaVersion: 1, points: legs(2, 1), light: { body: "lens", colour: "#ff3b28" } };
  if (kind === "resistor") return { schemaVersion: 1, points: legs(2, 4) };
  if (kind === "diode") return { schemaVersion: 1, points: legs(2, 3) };
  if (kind === "capacitor") return { schemaVersion: 1, points: legs(2, 1) };
  if (kind === "button") return { schemaVersion: 1, points: legs(2, 2) };
  // A stand-in's knob or cap doesn't move: how far a real one goes is its library part's to say (Niulang 0257).
  if (kind === "pot") return { schemaVersion: 1, points: legs(3, 2) };
  if (kind === "buzzer") {
    const p = legs(2, 3);
    return { schemaVersion: 1, points: { ...p, "+": p["1"]!, "-": p["2"]! } };
  }
  if (kind === "servo") return servoConnect();
  if (kind === "chip") {
    // Two rows over the gap: 1 at the front left, counting right, then back along the far row.
    const n = Math.ceil(pins / 2), points: Connect["points"] = {};
    for (let i = 0; i < n; i++) {
      const x = (i - (n - 1) / 2) * PITCH;
      points[String(i + 1)] = { at: [x, -1.5 * PITCH, 0], out: DOWN };
      points[String(2 * n - i)] = { at: [x, 1.5 * PITCH, 0], out: DOWN };
    }
    return { schemaVersion: 1, points };
  }
  return { schemaVersion: 1, points: legs(pins, 1) };
}

// ---------- What the schematic's parts are ----------

const plain = (n: string) => n.replace(/~\{([^}]*)\}/g, "$1").trim();
/** A pin name on the board as its print has it. */
const PRINT: Record<string, string> = { vcc: "5V", v3v3: "3V3", ioref: "IOREF", aref: "AREF", vin: "VIN", reset: "RESET" };

function kindOf(ref: string, lib: string, list: readonly { number: string; name: string }[], value = ""): WiringKind {
  const pins = list.length;
  if (isBuzzer(lib, value) && !isDcMotor({ libId: lib, fields: {} }, pins) && pins === 2) return "buzzer";
  // A module or a part with its legs in one row; one in a chip's package has more pins than a sensor with wire legs.
  const device = deviceOf(lib, value);
  if (device && (device.kind === "display" || pins <= 4) && devicePins(device, list)) return device.kind;
  const n = lib.split(":").pop() ?? "", r = /^[A-Za-z]+/.exec(ref)?.[0] ?? "";
  if (/^LED/i.test(n) && pins === 2) return "led";
  if ((/potentiometer|trim|^pot/i.test(n) || r === "RV") && pins === 3) return "pot";
  if ((/^SW_Push|button/i.test(n) || r === "SW" || r === "S") && pins === 2) return "button";
  if (pins === 2 && (/^R(_|$)/.test(n) || r === "R")) return "resistor";
  if (pins === 2 && (/^C(P|_|$)/.test(n) || r === "C")) return "capacitor";
  if (pins === 2 && (/^D(_|$)/.test(n) || r === "D")) return "diode";
  if (r === "U" && pins >= 4) return "chip";
  return "header";
}

/** An LED's colours by name, as it looks lit (a choice, for the picture; not a wavelength). */
const LED_COLOURS: Record<string, string> = { red: "#ff3b28", green: "#2fd84a", blue: "#3a7bff", yellow: "#ffd02e", amber: "#ffa51a", orange: "#ff7a1a", white: "#fff4e0", pink: "#ff6ab0", purple: "#a65cff", violet: "#a65cff" };
/** The colour an LED's schematic gives: its Color field (a name or #rrggbb), else a colour's name in its value ("LED_Green"). */
export function ledColour(fields: Record<string, string>): string | undefined {
  const own = Object.entries(fields).find(([k, v]) => /^colou?r$/i.test(k) && v.trim())?.[1].trim();
  if (own && /^#[0-9a-f]{6}$/i.test(own)) return own;
  const word = (own ?? fields["Value"] ?? "").toLowerCase().split(/[^a-z]+/).find((w) => Object.hasOwn(LED_COLOURS, w));
  return word && LED_COLOURS[word];
}

/** The schematic's parts for the breadboard, and what is left out and why (`left`: whoever builds it has to know). */
export function wiringParts(project: Project, netlist: NetlistResult): { parts: WiringPart[]; notes: string[]; left: string[]; danger: string[]; volts: Record<string, number> } {
  const netOf = new Map<string, string>();
  // A pin on a net of its own is not wired.
  for (const n of netlist.nets) if (n.nodes.length > 1) for (const p of n.nodes) netOf.set(`${p.ref}.${p.pin}`, n.name);
  const found = new Map<string, { lib: string; value?: string; symbol: { uuid: string; path: string }; start: number; arm: number; colour?: string; pins: Map<string, string>; names: (string | undefined)[]; /** Its symbol's units that are on a sheet, and each pin's. */ units: Set<number>; unitOf: Map<string, number>; /** Its symbols on the sheets, by unit. */ symbols: { uuid: string; path: string; unit: number }[] }>();
  /** Nets with a supply symbol on them: something not drawn here feeds them. */
  const fed = new Set<string>();
  for (const inst of sheetInstances(project)) {
    const doc = project.sheets[inst.file];
    for (const s of doc?.symbols ?? []) {
      const ref = s.annotations.find((a) => a.path === inst.path)?.reference, lib = doc!.libSymbols[s.libId];
      if (lib && ref?.startsWith("#")) for (const p of lib.pins) fed.add(netlist.itemNets?.get(`${inst.path}|${s.uuid}|${p.number}`) ?? s.fields["Value"] ?? "");
      if (!ref || ref.startsWith("#") || !lib) continue;
      const f = found.get(ref) ?? { lib: s.libId, ...(s.fields["Value"] ? { value: s.fields["Value"] } : {}), symbol: { uuid: s.uuid, path: inst.path }, start: potStart(s.fields), arm: servoStart(servoData(s.fields).data), ...(ledColour(s.fields) ? { colour: ledColour(s.fields)! } : {}), pins: new Map<string, string>(), names: [s.libId.split(":").pop(), s.fields["Value"], lib.fields["Value"]], units: new Set<number>(), unitOf: new Map<string, number>(), symbols: [] };
      const unit = s.annotations.find((a) => a.path === inst.path)?.unit ?? s.unit ?? 1;
      f.units.add(unit);
      f.symbols.push({ uuid: s.uuid, path: inst.path, unit });
      for (const p of lib.pins) { f.pins.set(p.number, plain(p.name)); f.unitOf.set(p.number, p.unit ?? 0); }
      found.set(ref, f);
    }
  }
  const parts: WiringPart[] = [], notes: string[] = [], left: string[] = [];
  let boards = 0;
  // The board first: its supplies say which side of ground the other parts' nets are on.
  const byRef = [...found].sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true })).map(([ref, f]) => ({ ref, f, board: boardOfPart(f.names, [...f.pins].map(([number, name]) => ({ number, name }))) }));
  let level: Voltages["level"] | undefined;
  const danger: string[] = [];
  // Capacitors last: which way round one goes can hang on everything else on its nets.
  const isCap = (x: (typeof byRef)[number]) => !x.board && kindOf(x.ref, x.f.lib, [...x.f.pins].map(([number, name]) => ({ number, name })), x.f.value) === "capacitor";
  const caps = new Map(byRef.filter(isCap).map((x) => [x.ref, [...x.f.pins.keys()].map((n) => netOf.get(`${x.ref}.${n}`))]));
  const nodes = new Map(netlist.nets.map((n) => [n.name, n.nodes.map((q) => q.ref)]));
  for (const { ref, f, board } of [...byRef.filter((x) => x.board), ...byRef.filter((x) => !x.board && !isCap(x)), ...byRef.filter(isCap)]) {
    const list = [...f.pins].map(([number, name]) => ({ number, name }));
    if (!list.length) continue;
    const units = f.symbols.length < 2 ? undefined : f.symbols.map((u) => ({ uuid: u.uuid, path: u.path, pins: [...f.unitOf].filter(([, of]) => of === u.unit || of === 0).map(([n]) => n) }));
    const base = { ref, ...(f.value ? { value: f.value } : {}), symbol: f.symbol, ...(units ? { units } : {}) };
    const net = (number: string) => { const n = netOf.get(`${ref}.${number}`); return n === undefined ? {} : { net: n }; };
    const out = (why: string) => void left.push(`${ref}: ${why}`);
    if (board) {
      if (boards++) { out("a second board isn't drawn yet"); continue; }
      const at = new Map(board.points);
      if (board.id === "uno") for (const [role, numbers] of firmwarePins(f.names, list)!.roles) numbers.forEach((n, i) => at.set(n, role === "gnd" ? UNO.ground[i] ?? "GND" : PRINT[role] ?? firmwarePins(f.names, list)!.names.get(role) ?? role));
      // A wired pin this board doesn't have keeps its place in the list with no point: `checkWiring` says it is missing.
      const pins = list.flatMap((p) => { const point = at.get(p.number); return point !== undefined ? [{ ...p, ...net(p.number), point }] : netOf.has(`${ref}.${p.number}`) ? [{ ...p, ...net(p.number), point: "" }] : []; });
      for (const p of pins) if (!p.point) notes.push(`${ref}: its pin ${p.number} (${p.name}) isn't one of the ${boardTitle(board.id)}'s, so it has no wire here`);
      parts.push({ ...base, kind: "board", board: board.id, pins, connect: boardConnect(board.id) });
      if (board.id !== "uno") {
        const b = PLUGGED_BOARDS[board.id], wired = new Set(pins.filter((p) => p.net !== undefined).map((p) => p.point));
        for (const n of b.notes) notes.push(`${ref}: ${n}`);
        for (const c of b.careful ?? []) if (c.points.some((x) => wired.has(x))) notes.push(`${ref}: ${c.text}`);
      }
      continue;
    }
    if (list.length > 4 && (/^(MCU|RF)_Module:/.test(f.lib) || /arduino|nucleo|devkit|esp32[ _-]?cam|raspberry|pico/i.test(f.names.filter(Boolean).join(" ")))) { out("this board's shape isn't known here"); continue; }
    const servo = isServo(f.lib, f.value) ? servoPins(list) : undefined;
    if (servo) {
      // Its plug by what each pin is, whatever the symbol calls it.
      parts.push({ ...base, kind: "servo", start: f.arm, pins: list.flatMap((p) => { const i = servo.indexOf(p.number); return i < 0 ? [] : [{ ...p, ...net(p.number), point: ["PWM", "+", "-"][i]! }]; }), connect: servoConnect() });
      continue;
    }
    const gone = list.filter((p) => { const u = f.unitOf.get(p.number)!; return u !== 0 && !f.units.has(u); });
    if (gone.length) {
      const words = `the part of its symbol with pin ${gone.map((p) => (/^~?$/.test(p.name) ? p.number : `${p.number} (${p.name})`)).join(", ")} isn't on a sheet, so nothing is wired there`;
      if (gone.some((p) => /^(V(CC|DD|SS|EE|S|[+-])?|VCC[+-]|VS[+-]|GND)$/i.test(p.name))) out(`${words}. It needs its supply: place that part in the schematic`);
      else notes.push(`${ref}: ${words}`);
    }
    const kind = kindOf(ref, f.lib, list, f.value), pad = kind === "chip" ? exposedPad(list) : undefined;
    if (pad) {
      out(`its exposed pad (pin ${pad.number}) has no hole on a breadboard${net(pad.number).net === undefined ? "" : `; the schematic has it on ${net(pad.number).net}`}. Only its legs are drawn`);
      list.splice(list.indexOf(pad), 1);
    }
    level ??= voltages(parts).level;
    const polar = /polar|^CP(_|$)/i.test(f.lib.split(":").pop() ?? "") || list.some((p) => p.name.trim() === "+");
    const on = legsOf(kind, list, { value: f.value, polar, level: (n) => { const at = net(n).net; if (at === undefined) return undefined; const l = level!(at); return l === undefined && kind === "capacitor" && aboveGround(at, parts, caps, nodes, fed, level!) ? "+" : l; } });
    if (typeof on === "string") { out(on); continue; }
    if (on.danger) danger.push(`${ref}: ${on.danger}`);
    const model = kind === "sensor" || kind === "display" ? deviceOf(f.lib, f.value)?.id : undefined;
    parts.push({ ...base, kind, ...(model ? { model } : {}), ...(on.polar ? { polar: true } : {}), ...(kind === "pot" ? { start: f.start } : {}), ...(kind === "led" && f.colour ? { colour: f.colour } : {}), pins: list.map((p) => ({ ...p, ...net(p.number), point: on.point.get(p.number)! })), connect: standInConnect(kind, on.legs, model) });
    if (kind === "chip" || kind === "header") notes.push(`${ref}: drawn as a plain ${kind === "chip" ? "chip" : "row of pins"}; its real shape isn't known here`);
    if (on.note) notes.push(`${ref}: ${on.note}`);
  }
  const place = new Map(byRef.map((x, i) => [x.ref, i]));
  parts.sort((a, b) => place.get(a.ref)! - place.get(b.ref)!);
  const v = voltages(parts);
  return { parts, notes, left, danger: [...v.warn, ...danger], volts: v.known };
}

/** Drawn with a + and a -: from 1 µF up. */
export function electrolytic(value: string | undefined): boolean {
  const m = /^\s*(\d*\.?\d+)\s*([pnuµμm])(\d*)/.exec(value ?? "");
  return !!m && Number(m[3] ? `${m[1]}.${m[3]}` : m[1]) * ({ p: 1e-12, n: 1e-9, m: 1e-3 }[m[2]!] ?? 1e-6) >= 0.999e-6;
}
/** A chip's exposed pad: its last pin, after an even number of legs, and named so. */
const exposedPad = (list: Pins) => {
  if (!wholes(list) || list.length < 5) return undefined;
  const top = list.reduce((a, b) => (Number(b.number) > Number(a.number) ? b : a));
  return Number(top.number) % 2 && /^EP$|PAD\b|exposed|thermal/i.test(top.name.trim()) ? top : undefined;
};
type Pins = readonly { number: string; name: string }[];
const KATHODE = /^(k|c|cathode|kathode|-)$/i, ANODE = /^(a|anode|\+)$/i;
const wholes = (list: Pins) => list.every((p) => /^[1-9]\d*$/.test(p.number));
/** Which of two is the higher voltage, 0 or 1; undefined: not known. */
function higher(a: Level, b: Level): 0 | 1 | undefined {
  if (a === undefined || b === undefined || a === b) return undefined;
  if (typeof a === "number" && typeof b === "number") return a > b ? 0 : 1;
  const side = (v: Level) => (v === "+" ? 1 : v === "-" ? -1 : Math.sign(v as number));
  return side(a) === side(b) ? undefined : side(a) > side(b) ? 0 : 1;
}
/**
 * Which leg of its stand-in each pin is, decided here and nowhere else, or why that can't be known. A package has a leg
 * for every number up to the highest, also those the symbol leaves out: a real 16-pin chip has 16 legs.
 */
function legsOf(kind: WiringKind, list: Pins, cap: { value?: string | undefined; polar: boolean; level: (number: string) => Level }): { point: Map<string, string>; legs: number; note?: string; /** Drawn with a + and a −: leg 1 is the +. */ polar?: boolean; danger?: string } | string {
  const to = (points: string[], note?: string) => ({ point: new Map(list.map((p, i) => [p.number, points[i]!])), legs: list.length, ...(note ? { note } : {}) });
  const counted = wholes(list) && Math.max(...list.map((p) => Number(p.number))) <= list.length;
  if (kind === "buzzer") {
    const plus = buzzerPins(list)![0];
    return to(list.map((p) => (p.number === plus ? "+" : "-")));
  }
  if (kind === "led" || kind === "diode") {
    // The stand-in's leg 1 is its cathode, as KiCad numbers them; the names count where the symbol has them.
    const k = list.findIndex((p) => KATHODE.test(p.name.trim())), a = list.findIndex((p) => ANODE.test(p.name.trim()));
    if (k >= 0 && a >= 0) return to(list.map((_, i) => (i === k ? "1" : "2")));
    return to(list.map((p, i) => (counted ? p.number : String(i + 1))), "its symbol doesn't say which pin is the cathode (K): drawn as KiCad numbers them, pin 1. Check it against the real part");
  }
  if (kind === "capacitor" && (cap.polar || electrolytic(cap.value))) {
    // Leg 1 is its +, and that goes to the higher voltage whatever the symbol says: the other way round it can burst.
    const sign = list.findIndex((p) => p.name.trim() === "+"), one = Math.max(0, list.findIndex((p) => p.number === "1"));
    const said = sign >= 0 ? sign : cap.polar ? one : undefined, [a, b] = [cap.level(list[0]!.number), cap.level(list[1]!.number)];
    const high = higher(a, b), plus = high ?? said ?? (a === 0 ? 1 : b === 0 ? 0 : one);
    const on = { ...to(list.map((_, k) => (k === plus ? "1" : "2"))), polar: true };
    if (high !== undefined && said !== undefined && high !== said) return { ...on, danger: "its symbol has the + on the lower voltage. It is drawn the right way round here, + to the higher voltage: an electrolytic the wrong way round can burst. Turn it round in the schematic" };
    if (high !== undefined || said !== undefined) return on;
    return { ...on, note: `which of its legs is at the higher voltage isn't known here, so ${a === 0 || b === 0 ? "it is drawn with its − at ground" : "the + drawn is only a guess"}. If yours is an electrolytic, its + goes to the higher voltage: check it` };
  }
  if (kind === "resistor" || kind === "capacitor" || kind === "button") return to(list.map((p, i) => (counted ? p.number : String(i + 1))));
  if (kind === "pot") return counted ? to(list.map((p) => p.number)) : "its legs aren't numbered 1 to 3, so which one is the wiper isn't known";
  if (!wholes(list)) return "its pins aren't all numbered, so which leg is which isn't known";
  const top = Math.max(...list.map((p) => Number(p.number))), legs = kind === "chip" ? top + (top % 2) : top;
  if (legs > 40) return `it has ${legs} legs, too many for a breadboard`;
  const has = new Set(list.map((p) => Number(p.number))), missing = Array.from({ length: legs }, (_, i) => i + 1).filter((n) => !has.has(n));
  // Only the last leg missing: that odd last pin may be a pad under the chip, by whatever name.
  const last = list.find((p) => Number(p.number) === top)!;
  if (kind === "chip" && top % 2 && missing.length === 1) return { point: new Map(list.map((p) => [p.number, p.number])), legs, note: `it is drawn with ${legs} legs, but its last pin, ${top}${/^~?$/.test(last.name) ? "" : ` (${last.name})`}, may be a pad under the chip. If it is, the real one has ${top - 1} legs and the back row is one column off here: look in its data sheet first` };
  return { point: new Map(list.map((p) => [p.number, p.number])), legs, ...(missing.length ? { note: `its symbol doesn't have pin ${missing.join(", ")}: nothing is wired there, so look in its data sheet for what it needs` } : {}) };
}

/** Where a pin is on its part's shape. */
export const pointFor = (c: Connect, pin: { point: string }): string | undefined => (pin.point && c.points[pin.point] !== undefined ? pin.point : undefined);

/**
 * The points of a library's shape that a part's pins are, or undefined when they can't all be told or two would share
 * one: by what the pin is, else its name, else its number. A name that is a number says nothing of the leg.
 */
export function shapePoints(p: WiringPart, c: Connect): string[] | undefined {
  const pins = p.pins;
  const at = pins.map((q): string | undefined => {
    if (p.kind === "board") return q.point === "" || c.points[q.point] ? q.point : undefined;
    // Which way round it goes was decided with its nets (legsOf); a pin's name must not turn it back.
    if (p.polar) return [q.point === "1" ? "+" : "-", q.point].find((n) => c.points[n] !== undefined);
    const role = (p.kind === "led" || p.kind === "diode") && (c.points["A"] || c.points["K"]) ? (q.point === "1" ? "K" : "A") : undefined;
    return [role, ...(/^\d+$/.test(q.point) ? [] : [q.point]), ...(/^(\d+|~|)$/.test(q.name) || role ? [] : [q.name]), q.point].find((n) => n !== undefined && c.points[n] !== undefined);
  });
  if (at.some((x) => x === undefined)) return undefined;
  if (p.kind !== "board" && new Set(at).size < at.length) return undefined;
  return at as string[];
}

/** The legs of a part that no pin of its symbol is at, one name for each place. */
function otherLegs(p: WiringPart): string[] {
  const place = (n: string) => p.connect.points[n]!.at.join();
  const seen = new Set(p.pins.flatMap((q) => { const n = pointFor(p.connect, q), t = n && twinOf(p, n); return [...(n ? [place(n)] : []), ...(t ? [place(t)] : [])]; }));
  return Object.keys(p.connect.points).filter((n) => !seen.has(place(n)) && !!seen.add(place(n)));
}
/** A push button's second leg on the same contact ("1b" beside "1"). */
const twinOf = (p: WiringPart, point: string): string | undefined => (p.kind === "button" && p.connect.points[`${point}b`] ? `${point}b` : undefined);

// ---------- Laying out ----------

const COLOURS = ["#e08a1e", "#e0b51e", "#3f9d5a", "#3b78c9", "#8a5cc2", "#d9d9d6", "#8b5a2b", "#5fb7c9"];
const RED = "#c8402f", BLACK = "#2a2b30";
/** 3.3 V, on a rail or not: never the red of 5 V. */
export const PINK = "#d94f8e";

/** From one servo beside the breadboard to the next (mm). */
const BESIDE = 100;
const isFive = (net: string) => /^\/?(\+?5V|VCC|VDD)$/i.test(net);

export interface LaidOut { wiring: Wiring; breadboard: WiringPart; notes: string[] }

/** x and y after a turn about z. */
const turned = (turn: number, x: number, y: number): [number, number] => (turn === 90 ? [-y, x] : turn === 180 ? [-x, -y] : turn === 270 ? [y, -x] : [x, y]);
/** Is a spot of the breadboard under this board? Its edge and a wire's thickness count. */
function coveredBy(p: WiringPart, at: readonly number[], turn: number, spot: readonly number[]): boolean {
  const outline = outlineOf(p);
  if (!outline) return false;
  const [x0, y0, x1, y1] = outline, a = placePoint(at, turn, [x0, y0, 0]), c = placePoint(at, turn, [x1, y1, 0]), m = 0.4;
  return spot[0]! > Math.min(a[0], c[0]) - m && spot[0]! < Math.max(a[0], c[0]) + m && spot[1]! > Math.min(a[1], c[1]) - m && spot[1]! < Math.max(a[1], c[1]) + m;
}

/** Lay the parts out by rule. `board`: the breadboard's own connection points for a number of columns (a library shape's), else the stand-in's. */
export function layOut(parts: WiringPart[], board: (columns: number) => Connect = breadboardConnect): LaidOut {
  const main = parts.find((p) => p.kind === "board"), plugged = main && pluggedIn(main) ? main : undefined, uno = plugged ? undefined : main;
  let rest = parts.filter((p) => p.kind !== "board" && !besideIt(p) && p.pins.some((q) => q.net !== undefined));
  /** Parts on a cable of their own: beside the breadboard, a wire to each pin. */
  const beside = parts.filter((p) => besideIt(p) && p.pins.some((q) => q.net !== undefined));
  const said = parts.filter((p) => p.kind !== "board" && !p.pins.some((q) => q.net !== undefined)).map((p) => `${p.ref}: connected to nothing; left out`);
  const nets = [...new Set(parts.flatMap((p) => p.pins.flatMap((q) => (q.net ? [q.net] : []))))];
  const usedBy = (net: string) => [...rest, ...beside].some((p) => p.pins.some((q) => q.net === net));

  // The rails: the nets on the board's own supply pins, else nets named as supplies that the board has no part in. A net
  // that only a digital pin is on is no supply, whatever it is called: it gets no rail, and that is said.
  const facts = main && boardFacts(main.board ?? "uno"), level = voltages(parts).level;
  const from = (points: string[] | undefined) => points?.flatMap((x) => main!.pins.find((q) => q.point === x && q.net !== undefined)?.net ?? []).find(usedBy);
  const named = (is: (n: string) => boolean, what: string) => {
    const n = nets.find((x) => is(x) && usedBy(x)), pin = n === undefined ? undefined : main?.pins.find((q) => q.net === n);
    if (pin) said.push(`${n}: in the schematic it is on ${main!.ref}'s ${pin.point || pin.name}, not on ${what} of the board`);
    return pin ? undefined : n;
  };
  const ground = from(facts?.ground) ?? named(isGround, "a ground pin");
  const power = from(facts?.five) ?? from(facts?.three) ?? named(isFive, "a supply pin");
  const rail = (net: string | undefined) => (net === undefined ? undefined : net === ground ? "-" : net === power ? "+" : undefined);

  // In the order the nets lead: from the board's pins outwards, always on with a part that shares the last one's net,
  // first one that no board pin joins (it can stand in the same column, with no wire). Knobs are tall: they come last,
  // right of the LEDs, where the starting view from the front left sees past them. A display covers the front of the board: last of all.
  const order: WiringPart[] = plugged ? [plugged] : [];
  const signals = (p: WiringPart) => p.pins.flatMap((q) => (q.net && !rail(q.net) ? [q.net] : []));
  const boardNets = new Set(main ? signals(main) : []);
  while (rest.length) {
    const last = order.at(-1), near = last ? signals(last) : [];
    const score = (p: WiringPart) => { const s = signals(p); return (near.some((n) => s.includes(n)) ? 4 : 0) + (near.some((n) => s.includes(n) && !boardNets.has(n)) ? 2 : 0) + (s.some((n) => boardNets.has(n)) ? 1 : 0) - (p.kind === "pot" ? 3 : 0) - (p.kind === "display" ? 20 : 0); };
    const next = rest.reduce((a, b) => (score(b) > score(a) ? b : a));
    order.push(next);
    rest = rest.filter((p) => p !== next);
  }

  // With room round the LEDs and knobs if it fits.
  for (const [columns, room] of [[30, 2], [30, 0], [63, 2], [63, 0]] as const) {
    const r = tryBoard(columns, room);
    if (r) return r;
  }
  throw new Error("Too many parts for one breadboard: only one is laid out so far");

  function tryBoard(columns: number, room: number): LaidOut | undefined {
    const connect = board(columns), notes = [...said];
    const at: V3 = [uno ? 82 : 0, 0, 0];
    /** Holes that are taken, or that a board covers. */
    const used = new Set<string>();
    /** Strip ("L12", "U12") → its net. */
    const strip = new Map<string, string>();
    /** Next free column in front and behind. */
    const next = { L: 2, U: 2 };
    const wiring: Wiring = { schemaVersion: 2, parts: [], wires: [] };
    if (uno) wiring.parts.push({ ref: uno.ref, at: [0, 0, 0], turn: 0 });
    wiring.parts.push({ ref: BREADBOARD, params: { columns }, at, turn: 0 });
    let lastEnd: { half: "L" | "U"; col: number; net: string; row: number } | undefined;
    // Rows by index from the front: 0..4 are a..e, 5 and 6 the gap, 7..11 f..j.
    const letter = (i: number) => (i >= 0 && i <= 4 ? LOWER[i] : i >= 7 && i <= 11 ? UPPER[i - 7] : undefined);
    const rowsOf = (key: string) => (key[0] === "L" ? LOWER : [...UPPER].reverse().join(""));
    const freeIn = (key: string, but: ReadonlySet<string> = used) => [...rowsOf(key)].map((r) => `${r}${key.slice(1)}`).filter((n) => connect.points[n] && !but.has(n));
    /** Where a part goes for its legs to be in these holes: legs a little off the 2.54 mm grid (2.5 mm, 6.5 mm) share the difference. */
    const settle = (g: readonly { x: number; y: number }[], holes: readonly string[]): V3 => {
      const off = g.map((k, i) => { const h = connect.points[holes[i]!]!.at; return [h[0] - k.x, h[1] - k.y, h[2]] as const; });
      return ([0, 1, 2] as const).map((i) => at[i] + off.reduce((a, o) => a + o[i], 0) / off.length) as V3;
    };

    for (const p of order) {
      const pts = p.pins.flatMap((q) => {
        const name = pointFor(p.connect, q), twin = name && twinOf(p, name);
        return [...(name ? [{ q, twin: false, at: p.connect.points[name]!.at }] : []), ...(twin ? [{ q, twin: true, at: p.connect.points[twin]!.at }] : [])];
      }) as { q: { net?: string }; twin: boolean; at: V3 }[];
      // A leg the symbol doesn't have (pin 1 of a row with pins 2, 5 and 6) needs its hole all the same.
      for (const name of otherLegs(p)) pts.push({ q: {}, twin: false, at: p.connect.points[name]!.at });
      const grid = (turn: number, all: readonly { at: readonly number[] }[] = pts) => {
        const g = all.map(({ at: a }) => { const [x, y] = turned(turn, a[0]!, a[1]!); return { x, y }; });
        const x0 = Math.min(...g.map((k) => k.x)), y0 = Math.min(...g.map((k) => k.y));
        return g.map((k) => ({ ...k, c: Math.round((k.x - x0) / PITCH), r: Math.round((k.y - y0) / PITCH) }));
      };

      const def = pluggedIn(p);
      if (def) {
        // Every leg of it stands in a hole, also those no symbol pin is for. Its rows over the gap, where most of its
        // wired pins keep holes beside the board; of equal places, where both sides have the most.
        const legs = Object.entries(p.connect.points).filter(([n, q], i, all) => all.findIndex(([, o]) => o.at[0] === q.at[0] && o.at[1] === q.at[1]) === i && n);
        const g = grid(def.turn, legs.map(([, q]) => q)), depth = Math.max(...g.map((k) => k.r)), width = Math.max(...g.map((k) => k.c)), col = 1;
        /** The board's wired pins, one for each net on each piece of its copper. */
        const own = p.pins.flatMap((q) => {
          const a = q.net === undefined ? undefined : pointFor(p.connect, q), i = a ? legs.findIndex(([, o]) => o.at.every((v, j) => v === p.connect.points[a]!.at[j])) : -1;
          return i < 0 ? [] : [{ q, i, copper: `${joinedOn(p).findIndex((s) => s.includes(q.point)) >= 0 ? joinedOn(p).findIndex((s) => s.includes(q.point)) : q.point} ${q.net}`, other: false }];
        });
        // Where the board covers every hole beside a pin, another leg of the same copper will do (its other grounds), if the schematic has that one on no other net.
        const wired = [...own, ...own.flatMap((w) => (joinedOn(p).find((s) => s.includes(w.q.point)) ?? []).flatMap((n) => {
          const a = p.connect.points[n]?.at, i = a ? legs.findIndex(([, o]) => o.at.every((v, j) => v === a[j])) : -1;
          return i < 0 || own.some((x) => x.i === i) ? [] : [{ q: { ...w.q, point: n }, i, copper: w.copper, other: true }];
        }))];
        let best: { holes: string[]; at: V3; used: Set<string>; pick: Map<string, { key: string; free: number; pin: string }>; cost: number } | undefined;
        for (let row = 0; row <= 4; row++) {
          const holes = g.map((k) => `${letter(row + k.r)}${col + k.c}`);
          if (g.some((k) => k.r > 0 && k.r < depth) || col + width > columns || holes.some((h) => !connect.points[h]) || row + depth < 7) continue;
          const place = settle(g, holes), taken = new Set([...holes, ...Object.entries(connect.points).filter(([, q]) => coveredBy(p, place, def.turn, placePoint(at, 0, q.at))).map(([n]) => n)]);
          const pick = new Map<string, { key: string; free: number; pin: string }>();
          for (const w of wired) {
            const h = holes[w.i]!, key = `${h[0]! <= "e" ? "L" : "U"}${h.slice(1)}`, free = freeIn(key, taken).length, old = pick.get(w.copper);
            if (!old || (w.other ? !old.free && free : free > old.free)) pick.set(w.copper, { key, free, pin: w.q.point });
          }
          const frees = [...pick.values()].map((x) => x.free), cost = frees.filter((n) => !n).length * 100 - Math.min(9, ...frees);
          if (!best || cost < best.cost) best = { holes, at: place, used: taken, pick, cost };
        }
        if (!best) return undefined;
        for (const h of best.used) used.add(h);
        const shut: string[] = [];
        for (const [copper, x] of best.pick) {
          if (x.free) strip.set(x.key, copper.slice(copper.indexOf(" ") + 1));
          else shut.push(x.pin);
        }
        if (shut.length) notes.push(`${p.ref}: on one breadboard this board covers every hole beside ${shut.join(", ")}, so no wire can go there. Use pins of its other row, or two breadboards side by side`);
        wiring.parts.push({ ref: p.ref, at: best.at, turn: def.turn });
        const [x0, y0, x1, y1] = def.outline, right = Math.max(placePoint(best.at, def.turn, [x0, y0, 0])[0], placePoint(best.at, def.turn, [x1, y1, 0])[0]) - at[0];
        next.L = next.U = col + width + 1 + Math.max(1, Math.ceil((right - connect.points[`a${col + width}`]!.at[0]) / PITCH));
        continue;
      }

      const lies = p.kind === "display" ? outlineOf(p) : undefined;
      if (lies) {
        // Its header in the last row at the front, so the rest of it hangs over the front edge and the holes behind take its wires.
        const g = grid(0), width = Math.max(...g.map((k) => k.c)), pin1 = Math.min(...pts.map((k) => k.at[0]));
        const col = next.L + Math.max(0, Math.ceil((pin1 - lies[0]) / PITCH) - 1), holes = g.map((k) => `a${col + k.c}`);
        if (holes.some((h) => !connect.points[h])) return undefined;
        const place = settle(g, holes);
        holes.forEach((h, i) => { used.add(h); const n = pts[i]!.q.net; if (n !== undefined) strip.set(`L${h.slice(1)}`, n); });
        for (const [n, q] of Object.entries(connect.points)) if (coveredBy(p, place, 0, placePoint(at, 0, q.at))) used.add(n);
        wiring.parts.push({ ref: p.ref, at: place, turn: 0 });
        next.L = col + width + 1 + Math.ceil((lies[2] + pin1) / PITCH);
        lastEnd = undefined;
        continue;
      }

      const reach = (turn: number) => Math.max(...grid(turn).map((k) => k.r));
      const deep = reach(0) > 0;
      // Turned round when that puts the net it shares with the part before it on the left.
      const left = (turn: number) => { const g = grid(turn); return pts[g.findIndex((k) => k.c === 0)]!.q.net; };
      const share = lastEnd && !deep && p.kind !== "pot" && (left(0) === lastEnd.net ? 0 : left(180) === lastEnd.net ? 180 : undefined);
      // A quarter turn when only that reaches over the gap (a push button's four legs).
      const turn: 0 | 90 | 180 = share === 180 ? 180 : deep && reach(0) < 3 && reach(90) >= 3 ? 90 : 0;
      const g = grid(turn), width = Math.max(...g.map((k) => k.c));
      const wide = deep || p.kind === "pot"; // its body or legs reach over the gap: both halves are taken
      let half: "L" | "U" = "L", col: number, row = 3;
      if (typeof share === "number" && lastEnd!.col + width <= columns) {
        half = lastEnd!.half;
        col = lastEnd!.col;
        row = lastEnd!.row === 3 ? 4 : 3;
      } else if (wide) col = Math.max(next.L, next.U) + (p.kind === "pot" ? room : 0);
      else if (next.L + width <= columns) col = next.L;
      else (half = "U", col = next.U);
      if (col + width > columns) return undefined;
      if (deep) row = 4; // the front legs in e, the others behind the gap
      const base = half === "U" ? 7 : 0;
      // Two rows of legs less than the gap apart would join in a column. Nothing is taken before every leg has its hole.
      const holes = g.map((k) => { const l = letter(base + row + k.r), h = l && `${l}${col + k.c}`; return h && connect.points[h] && !used.has(h) ? h : undefined; });
      if ((deep && Math.max(...g.map((k) => k.r)) < 3) || new Set(holes).size < holes.length || holes.some((h) => h === undefined)) { notes.push(`${p.ref}: its legs don't fit over a breadboard's gap; left out`); continue; }
      holes.forEach((h, i) => {
        used.add(h!);
        // A twin leg is joined inside the part: its strip needs no wire.
        const { q, twin } = pts[i]!;
        if (q.net !== undefined && !twin) strip.set(`${h![0]! <= "e" ? "L" : "U"}${h!.slice(1)}`, q.net);
      });
      wiring.parts.push({ ref: p.ref, at: settle(g, holes as string[]), turn });
      const end = pts[g.findIndex((k) => k.c === width)]!;
      lastEnd = !wide && end.q.net !== undefined && !rail(end.q.net) ? { half, col: col + width, net: end.q.net, row } : undefined;
      const after = col + width + (p.kind === "capacitor" || p.kind === "led" || wide ? 3 : 2) + (p.kind === "led" ? room : 0);
      if (wide) next.L = next.U = after;
      else next[half] = after;
    }

    // Behind the breadboard, turned round: the plug towards the Uno, and the arm's half circle towards the viewer.
    const behind = Math.max(...Object.values(connect.points).map((q) => q.at[1])) + 4;
    // Room between two for the jumpers that go level into a plug's open end, and their bend.
    beside.forEach((p, i) => wiring.parts.push({ ref: p.ref, ...(p.kind === "servo" ? { at: [at[0] + 72 + i * BESIDE, at[1] + behind + 34, 0] as V3, turn: 180 } : { at: [at[0] + 20 + i * BESIDE, at[1] + behind + 40, 0] as V3, turn: 0 }) }));

    // Wires. Each hole and each socket takes one.
    type End = { ref: string; point: string };
    const bb = (point: string): End => ({ ref: BREADBOARD, point });
    /** A strip's free hole nearest the front (behind the gap: nearest the back). */
    const holeOf = (key: string): string | undefined => {
      const h = freeIn(key)[0];
      if (h) used.add(h);
      return h;
    };
    const railHole = (sign: "+" | "-", back: boolean, x: number): string | undefined => {
      const all = Object.entries(connect.points).filter(([n]) => n.startsWith(back ? `j${sign}` : sign) && !used.has(n));
      if (!all.length) return undefined;
      const best = all.reduce((a, b) => (Math.abs(b[1].at[0] - x) < Math.abs(a[1].at[0] - x) ? b : a));
      used.add(best[0]);
      return best[0];
    };
    /** A column of its own, for wires to meet in. */
    const spare = (): string | undefined => (next.L <= columns ? `L${next.L++}` : next.U <= columns ? `U${next.U++}` : undefined);
    let hue = 0, full = false;
    const colourOf = new Map<string, string>();
    const colour = (net: string) => {
      const s = rail(net);
      if (s === "-") return BLACK;
      if (level(net) === 3.3) return PINK;
      if (s) return RED;
      if (!colourOf.has(net)) colourOf.set(net, COLOURS[hue++ % COLOURS.length]!);
      return colourOf.get(net)!;
    };
    const wire = (net: string, a: End | undefined, b: End | undefined) => (a && b ? void wiring.wires.push({ net, colour: colour(net), from: a, to: b }) : void (full = true));
    const hole = (h: string | undefined) => (h === undefined ? undefined : bb(h));
    /**
     * What a net has beside the breadboard: the Uno's sockets, its supply pin first, and the plugs of cables. Sockets that
     * are one piece of copper count once: of its grounds the one in front, nearest to the rail.
     */
    const endsOf = (net: string): End[] => {
      const sockets = new Map<string, string>();
      const y = (point: string) => uno!.connect.points[point]?.at[1] ?? Infinity;
      for (const q of uno?.pins ?? []) {
        if (q.net !== net || !pointFor(uno!.connect, q)) continue;
        const one = UNO.joined.find((s) => s.includes(q.point));
        sockets.set(one?.[0] ?? q.point, one ? one.filter((x) => uno!.connect.points[x]).reduce((a, b) => (y(b) < y(a) ? b : a)) : q.point);
      }
      const supply = [...UNO.ground, ...UNO.five, ...UNO.three];
      return [...[...sockets.values()].sort((a, b) => Number(supply.includes(b)) - Number(supply.includes(a))).map((point) => ({ ref: uno!.ref, point })), ...leadsOf(net)];
    };
    const leadsOf = (net: string): End[] => beside.flatMap((p) => p.pins.filter((q) => q.net === net).map((q) => ({ ref: p.ref, point: pointFor(p.connect, q)! })));
    const column = (k: string) => Number(k.slice(1));
    const strips = [...strip].sort(([a], [b]) => column(a) - column(b));

    for (const net of [power, ground]) {
      if (!net) continue;
      const mine = strips.filter(([, n]) => n === net).map(([k]) => k), leads = leadsOf(net), sign = rail(net)! as "+" | "-";
      if (!mine.length && !leads.length) continue;
      for (const e of endsOf(net)) if (!leads.some((l) => l.ref === e.ref && l.point === e.point)) wire(net, e, hole(railHole(sign, false, 0)));
      if (leads.length || mine.some((k) => k[0] === "U")) wire(net, hole(railHole(sign, false, 1e4)), hole(railHole(sign, true, 1e4)));
      for (const k of mine) {
        const h = holeOf(k);
        wire(net, hole(h), h === undefined ? undefined : hole(railHole(sign, k[0] === "U", connect.points[h]!.at[0])));
      }
      for (const [i, l] of leads.entries()) wire(net, l, hole(railHole(sign, true, 10 + i * BESIDE)));
    }
    for (const net of new Set([...strips.map(([, n]) => n), ...nets])) {
      if (rail(net)) continue;
      const mine = strips.filter(([, n]) => n === net).map(([k]) => k), ends = endsOf(net);
      if (!mine.length && ends.length === 2) { wire(net, ends[0], ends[1]); continue; }
      if (mine.length + ends.length < 2) continue;
      // Joined in a chain, strip to strip, each end in a hole: more columns when those there haven't holes enough.
      const room_ = () => mine.reduce((a, k) => a + freeIn(k).length, 0) - 2 * (mine.length - 1) - ends.length;
      while (!mine.length || room_() < 0) {
        const k = spare();
        if (!k) return undefined;
        mine.push(k);
      }
      // Those with a single free hole last: they end the chain.
      const chain = [...mine.filter((k) => freeIn(k).length > 1), ...mine.filter((k) => freeIn(k).length <= 1)], done = [chain[0]!];
      for (const k of chain.slice(1)) {
        const near = done.filter((x) => freeIn(x).length).sort((a, b) => Math.abs(column(a) - column(k)) - Math.abs(column(b) - column(k)))[0];
        wire(net, hole(near && holeOf(near)), hole(holeOf(k)));
        done.push(k);
      }
      for (const e of ends) { const k = done.find((x) => freeIn(x).length); wire(net, e, hole(k && holeOf(k))); }
    }
    if (full) return undefined;
    return { wiring, breadboard: { ref: BREADBOARD, kind: "breadboard", value: `${columns} columns`, pins: [], connect }, notes };
  }
}

// ---------- Read back as nets ----------

/** An arrangement read back: how it isn't the schematic's circuit, in plain words, and the schematic's net on each wire. */
function readBack(w: Wiring, parts: WiringPart[]): { differs: string[]; nets: (string | undefined)[] } {
  const parent = new Map<string, string>();
  const find = (a: string): string => { const p = parent.get(a); return p === undefined || p === a ? a : find(p); };
  const join = (a: string, b: string) => { const x = find(a), y = find(b); if (x !== y) parent.set(x, y); };
  const byRef = new Map(parts.map((p) => [p.ref, p]));
  const out: string[] = [];
  const holes: { key: string; hole: string; at: V3 }[] = [];
  for (const p of w.parts) {
    const i = byRef.get(p.ref);
    if (i?.kind === "breadboard") for (const [n, q] of Object.entries(i.connect.points)) holes.push({ key: `${p.ref}|${holeStrip(n)}`, hole: `${p.ref} ${n}`, at: placePoint(p.at, p.turn, q.at) });
  }
  /** A part's own copper: which of its points are one, whatever is wired to them. */
  const copperOf = (i: WiringPart, point: string) => {
    const at = i.connect.points[point]?.at, one = joinedOn(i).find((s) => s.includes(point));
    if (one) return `${i.ref}|${one[0]}`;
    // Two names of one place (a buzzer's "1" and "+") are one leg.
    return `${i.ref}|${(at && Object.entries(i.connect.points).find(([, q]) => q.at.every((v, k) => v === at[k]))?.[0]) ?? point}`;
  };
  const end = (e: { ref: string; point: string }) => { const i = byRef.get(e.ref); return !i ? `${e.ref}|${e.point}` : i.kind === "breadboard" ? `${e.ref}|${holeStrip(e.point)}` : copperOf(i, e.point); };
  /** What is in each hole and socket: one leg or one wire's end. */
  const inside = new Map<string, string>();
  const put = (hole: string, what: string) => {
    const old = inside.get(hole);
    if (old !== undefined && old !== what) out.push(`${hole} takes one leg or wire, and here it has two: ${old} and ${what}`);
    inside.set(hole, what);
  };
  // What each piece of a part's copper is in the schematic; a pin on no net is one of its own, so nothing may join it.
  const nets = new Map<string, { net: string; pins: string[] }[]>();
  const placed = new Set(w.parts.map((p) => p.ref));
  for (const p of w.parts) {
    const i = byRef.get(p.ref);
    if (!i) { out.push(`${p.ref} isn't in the schematic any more`); continue; }
    if (i.kind === "breadboard") continue;
    const own = new Map<string, { net: string; pins: string[] }[]>();
    for (const q of i.pins) {
      const point = pointFor(i.connect, q);
      if (point === undefined) {
        if (q.net !== undefined) out.push(`${p.ref}.${q.number} (${q.name}) has no place on the shape drawn here`);
        continue;
      }
      const copper = copperOf(i, point), of = own.get(copper) ?? [];
      own.set(copper, of);
      if (q.net !== undefined) {
        const same = of.find((x) => x.net === q.net);
        if (same) same.pins.push(`${p.ref}.${q.number}`);
        else of.push({ net: q.net, pins: [`${p.ref}.${q.number}`] });
      }
      if (besideIt(i) || (i.kind === "board" && !pluggedIn(i))) continue;
      for (const leg of [point, twinOf(i, point)]) {
        const c = leg === undefined ? undefined : i.connect.points[leg];
        if (!c) continue;
        const a = placePoint(p.at, p.turn, c.at), h = holes.find((k) => Math.hypot(k.at[0] - a[0], k.at[1] - a[1]) < 1);
        if (!h) { out.push(`${p.ref}'s leg ${q.number} isn't in a hole`); continue; }
        put(h.hole, `${p.ref}'s leg ${leg}`);
        join(copper, h.key);
      }
    }
    // Its legs that the symbol doesn't have stand in holes too, and nothing may join them.
    if (!besideIt(i) && (i.kind !== "board" || pluggedIn(i))) for (const leg of otherLegs(i)) {
      const a = placePoint(p.at, p.turn, i.connect.points[leg]!.at), h = holes.find((k) => Math.hypot(k.at[0] - a[0], k.at[1] - a[1]) < 1), copper = copperOf(i, leg);
      if (!h) { out.push(`${p.ref}'s leg ${leg} isn't in a hole`); continue; }
      put(h.hole, `${p.ref}'s leg ${leg}`);
      join(copper, h.key);
      if (!own.has(copper)) own.set(copper, []);
    }
    for (const [copper, of] of own) {
      const pin = i.pins.find((q) => pointFor(i.connect, q) !== undefined && copperOf(i, q.point) === copper);
      nets.set(copper, of.length ? of : [{ net: `\0${copper}`, pins: [pin ? `${p.ref}.${pin.number}` : `${p.ref}'s unused leg ${copper.split("|")[1]}`] }]);
    }
  }
  const cover = w.parts.flatMap((p) => { const i = byRef.get(p.ref); return i && outlineOf(i) ? [{ p, i }] : []; });
  w.wires.forEach((x, n) => {
    for (const e of [x.from, x.to]) {
      const i = byRef.get(e.ref);
      if (!i?.connect.points[e.point] || !placed.has(e.ref)) { out.push(`A wire of ${x.net} ends at ${e.ref} ${e.point}, which isn't there`); continue; }
      // Wires go into holes, sockets and plugs. A leg is in its hole already: a wire for it goes to another hole of its row.
      if (standsInHoles(i)) { out.push(`A wire of ${x.net} ends at ${e.ref}'s leg ${e.point}, where nothing takes a wire`); continue; }
      put(`${e.ref} ${e.point}`, `wire ${n + 1} (${x.net})`);
      if (i.kind === "breadboard") {
        const h = holes.find((k) => k.hole === `${e.ref} ${e.point}`)!;
        for (const c of cover) if (coveredBy(c.i, c.p.at, c.p.turn, h.at)) out.push(`A wire of ${x.net} ends at ${e.ref} ${e.point}, which ${c.p.ref} covers`);
      } else if (!nets.has(copperOf(i, e.point))) nets.set(copperOf(i, e.point), [{ net: `\0${copperOf(i, e.point)}`, pins: [`${e.ref} ${e.point}`] }]);
    }
    join(end(x.from), end(x.to));
  });

  const joined = new Map<string, { net: string; pins: string[] }[]>();
  for (const [copper, of] of nets) { const root = find(copper); joined.set(root, [...(joined.get(root) ?? []), ...of]); }
  for (const g of joined.values()) if (new Set(g.map((x) => x.net)).size > 1) out.push(`Joined here but not in the schematic: ${g.flatMap((x) => x.pins).join(", ")}`);
  const seen = new Map<string, string>();
  for (const [root, g] of joined) for (const x of g) {
    const old = seen.get(x.net);
    if (old !== undefined && old !== root) out.push(`${x.net}: ${x.pins[0]} isn't joined to the rest of the net here`);
    seen.set(x.net, old ?? root);
  }
  for (const p of parts) if (p.kind !== "breadboard" && !placed.has(p.ref) && p.pins.some((q) => q.net !== undefined)) out.push(`${p.ref} is in the schematic but not on the breadboard`);
  return {
    differs: [...new Set(out)],
    nets: w.wires.map((x) => { const of = [...new Set((joined.get(find(end(x.from))) ?? []).map((g) => g.net))].filter((n) => n[0] !== "\0"); return of.length === 1 ? of[0] : of.includes(x.net) ? x.net : undefined; }),
  };
}

/** What this arrangement joins or leaves apart that the schematic doesn't, in plain words; none: it is the same circuit. */
export const checkWiring = (w: Wiring, parts: WiringPart[]): string[] => readBack(w, parts).differs;

/** The same wires with the names their nets have in the schematic now: a net renamed since it was kept is the same circuit. */
export function renamed(w: Wiring, parts: WiringPart[]): Wiring {
  const { nets } = readBack(w, parts);
  return nets.every((n, i) => n === undefined || n === w.wires[i]!.net) ? w : { ...w, wires: w.wires.map((x, i) => ({ ...x, net: nets[i] ?? x.net })) };
}

const listed = (all: string[], most = 24) => (all.length ? `${all.slice(0, most).join(", ")}${all.length > most ? ` and ${all.length - most} more` : ""}` : "none");
/**
 * Wires of an arrangement someone wrote that end where no wire can go, or on another net than they say, and in each answer
 * the points there are: a hole of a breadboard, a socket of a board, a contact of a cable's plug.
 */
export function wrongEnds(w: Wiring, parts: WiringPart[]): string[] {
  const nets = new WiredNets({ wiring: { ...w, wires: [] }, parts }), out: string[] = [], byRef = new Map(parts.map((p) => [p.ref, p])), placed = new Set(w.parts.map((p) => p.ref));
  const taken = new Set(w.wires.flatMap((x) => [x.from, x.to].map((e) => `${e.ref} ${e.point}`)));
  /** Where a wire of this net can go: the sockets and plugs it is on, and the free holes of the rows its legs stand in. */
  const where = (net: string) => listed([
    ...parts.filter((p) => placed.has(p.ref) && p.kind !== "breadboard" && !standsInHoles(p)).flatMap((p) => p.pins.filter((q) => q.net === net && q.point).map((q) => `${p.ref} ${q.point}`)),
    ...nets.holesOn(net).filter((h) => !nets.hole(h.ref, h.point).leg && !taken.has(`${h.ref} ${h.point}`)).map((h) => `${h.ref} ${h.point}`),
  ]);
  const { nets: joined, differs } = readBack(w, parts);
  const known = new Set(parts.flatMap((p) => p.pins.flatMap((q) => (q.net === undefined ? [] : [q.net]))));
  /** What stands or ends in each row of holes: the legs, and the wires' ends. */
  const inRow = new Map<string, number>(), row = (e: { ref: string; point: string }) => `${e.ref} ${holeStrip(e.point)}`, add = (e: { ref: string; point: string } | undefined) => { if (e) inRow.set(row(e), (inRow.get(row(e)) ?? 0) + 1); };
  for (const p of parts) if (placed.has(p.ref) && p.kind !== "breadboard") for (const { point } of nets.pointsOf(p.ref)) add(nets.holeOf(p.ref, point));
  for (const x of w.wires) for (const e of [x.from, x.to]) if (byRef.get(e.ref)?.kind === "breadboard") add(e);
  w.wires.forEach((x, n) => {
    const wire = `Wire ${n + 1} (${x.net})`;
    if (!known.has(x.net)) { out.push(`${wire}: the schematic has no net ${x.net}; it has ${listed([...known])}`); return; }
    let real = true;
    for (const e of [x.from, x.to]) {
      const p = byRef.get(e.ref), at = `${wire} ends at ${e.ref} ${e.point}`;
      if (!p || !placed.has(e.ref)) out.push(`${at}, and there is no ${e.ref} here; there are ${listed([...placed])}`);
      else if (standsInHoles(p)) out.push(`${at}, a leg: a wire goes into a hole, a socket or a plug. For ${x.net} these are free or its own: ${where(x.net)}`);
      else if (!p.connect.points[e.point]) out.push(`${at}, which isn't there. ${p.kind === "breadboard" ? `${e.ref}'s holes are a to j with a column's number (a1), and the rails + and - in front, j+ and j- behind (+1, j-1)` : `${e.ref} has ${listed(Object.keys(p.connect.points), 40)}`}`);
      else {
        const has = p.kind === "breadboard" ? undefined : nets.pinAt(e.ref, e.point).pin;
        // Alone in its row it does nothing, but harms nothing either: only where the circuit isn't right can it be the cause.
        if (differs.length && p.kind === "breadboard" && inRow.get(row(e)) === 1) { out.push(`${at}, a row with nothing else in it. For ${x.net} these are free or its own: ${where(x.net)}`); real = false; }
        if (p.kind === "breadboard" || has?.net === x.net) continue;
        out.push(`${at}, which is ${has?.net === undefined ? "on no net" : `on ${has.net}`}. For ${x.net} these are free or its own: ${where(x.net)}`);
      }
      real = false;
    }
    if (real && joined[n] !== x.net) out.push(`${wire} goes from ${x.from.ref} ${x.from.point} to ${x.to.ref} ${x.to.point}, which ${joined[n] === undefined ? "joins nothing of it" : `is ${joined[n]}`}. For ${x.net} these are free or its own: ${where(x.net)}`);
  });
  return out;
}
