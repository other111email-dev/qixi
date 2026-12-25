/**
 * A schematic on a breadboard (batch 45 N): where the parts stand and which wires join them, by rule. The Uno left, the
 * breadboard right of it; parts left to right in the order their nets lead from the board, a part that shares a net with
 * the one before it in the same column; 5 V and ground on the rails; wires in the free holes in front. `checkWiring`
 * reads an arrangement back as nets, the breadboard's strips included, and compares them with the schematic's: the rule's
 * own result and a kept `wiring.json` both go through it.
 *
 * Prototype. The stand-ins' sizes are for show; the hole grid is 2.54 mm and the Uno's sockets are where the board has them.
 */
import { buzzerPins, type Connect, firmwarePins, isBuzzer, isServo, type NetlistResult, potStart, servoData, servoPins, servoStart, type Project, sheetInstances, type Wiring, type WiringKind, type WiringPart } from "@zhinu/core";

export const PITCH = 2.54;
export const BREADBOARD = "BB1";
/** The breadboard's top face above the table (mm). */
const TOP = 8.5;
const LOWER = "abcde", UPPER = "fghij";
type V3 = [number, number, number];
const UP: V3 = [0, 0, 1];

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

/** `n` legs in a row along x, `span` steps apart, the origin midway. */
const legs = (n: number, span: number): Connect["points"] =>
  Object.fromEntries(Array.from({ length: n }, (_, i) => [String(i + 1), { at: [(i - (n - 1) / 2) * span * PITCH, 0, 0] as V3, out: UP }]));

/**
 * A servo stands beside the breadboard; wires go to the plug at the end of its cable. The frame of the library's
 * Servo-standard (scripts/hobby-parts), so either has its shaft and plug at the same place.
 */
export function servoConnect(): Connect {
  return {
    schemaVersion: 1,
    points: { PWM: { at: [62, 9.5 + PITCH, 2.6], out: UP }, "+": { at: [62, 9.5, 2.6], out: UP }, "-": { at: [62, 9.5 - PITCH, 2.6], out: UP } },
    moving: [{ body: "arm", kind: "turn", origin: [37.9, 9.5, 40], axis: UP, from: 0, to: 180 }],
  };
}

export function standInConnect(kind: WiringKind, pins: number): Connect {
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
      points[String(i + 1)] = { at: [x, -1.5 * PITCH, 0], out: UP };
      points[String(2 * n - i)] = { at: [x, 1.5 * PITCH, 0], out: UP };
    }
    return { schemaVersion: 1, points };
  }
  return { schemaVersion: 1, points: legs(pins, 1) };
}

// ---------- What the schematic's parts are ----------

const plain = (n: string) => n.replace(/~\{([^}]*)\}/g, "$1").trim();
/** A pin name on the board as its print has it. */
const PRINT: Record<string, string> = { vcc: "5V", v3v3: "3V3", ioref: "IOREF", aref: "AREF", vin: "VIN", reset: "RESET" };

function kindOf(ref: string, lib: string, pins: number, value = ""): WiringKind {
  if (isBuzzer(lib, value) && pins === 2) return "buzzer";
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

/** The schematic's parts for the breadboard, and what is left out and why. */
/** An LED's colours by name, as it looks lit (a choice, for the picture; not a wavelength). */
const LED_COLOURS: Record<string, string> = { red: "#ff3b28", green: "#2fd84a", blue: "#3a7bff", yellow: "#ffd02e", amber: "#ffa51a", orange: "#ff7a1a", white: "#fff4e0", pink: "#ff6ab0", purple: "#a65cff", violet: "#a65cff" };
/** The colour an LED's schematic gives: its Color field (a name or #rrggbb), else a colour's name in its value ("LED_Green"). */
export function ledColour(fields: Record<string, string>): string | undefined {
  const own = Object.entries(fields).find(([k, v]) => /^colou?r$/i.test(k) && v.trim())?.[1].trim();
  if (own && /^#[0-9a-f]{6}$/i.test(own)) return own;
  const word = (own ?? fields["Value"] ?? "").toLowerCase().split(/[^a-z]+/).find((w) => Object.hasOwn(LED_COLOURS, w));
  return word && LED_COLOURS[word];
}

export function wiringParts(project: Project, netlist: NetlistResult): { parts: WiringPart[]; notes: string[] } {
  const netOf = new Map<string, string>();
  // A pin on a net of its own is not wired.
  for (const n of netlist.nets) if (n.nodes.length > 1) for (const p of n.nodes) netOf.set(`${p.ref}.${p.pin}`, n.name);
  const found = new Map<string, { lib: string; value?: string; symbol: { uuid: string; path: string }; start: number; arm: number; colour?: string; pins: Map<string, string>; names: (string | undefined)[] }>();
  for (const inst of sheetInstances(project)) {
    const doc = project.sheets[inst.file];
    for (const s of doc?.symbols ?? []) {
      const ref = s.annotations.find((a) => a.path === inst.path)?.reference, lib = doc!.libSymbols[s.libId];
      if (!ref || ref.startsWith("#") || !lib) continue;
      const f = found.get(ref) ?? { lib: s.libId, ...(s.fields["Value"] ? { value: s.fields["Value"] } : {}), symbol: { uuid: s.uuid, path: inst.path }, start: potStart(s.fields), arm: servoStart(servoData(s.fields).data), ...(ledColour(s.fields) ? { colour: ledColour(s.fields)! } : {}), pins: new Map<string, string>(), names: [s.libId.split(":").pop(), s.fields["Value"], lib.fields["Value"]] };
      for (const p of lib.pins) f.pins.set(p.number, plain(p.name));
      found.set(ref, f);
    }
  }
  const parts: WiringPart[] = [], notes: string[] = [];
  let boards = 0;
  for (const [ref, f] of [...found].sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true }))) {
    const list = [...f.pins].map(([number, name]) => ({ number, name }));
    if (!list.length) continue;
    const fw = firmwarePins(f.names, list);
    const base = { ref, ...(f.value ? { value: f.value } : {}), symbol: f.symbol };
    const net = (number: string) => { const n = netOf.get(`${ref}.${number}`); return n === undefined ? {} : { net: n }; };
    if (fw?.chip === "uno") {
      if (boards++) { notes.push(`${ref}: a second board isn't drawn yet`); continue; }
      const at = new Map<string, string>();
      for (const [role, numbers] of fw.roles) numbers.forEach((n, i) => at.set(n, role === "gnd" ? ["GND", "GND2", "GND3"][i] ?? "GND" : PRINT[role] ?? fw.names.get(role) ?? role));
      parts.push({ ...base, kind: "board", pins: list.flatMap((p) => { const point = at.get(p.number); return point ? [{ ...p, ...net(p.number), point }] : []; }), connect: unoConnect() });
      continue;
    }
    const servo = isServo(f.lib, f.value) ? servoPins(list) : undefined;
    if (servo) {
      // Its plug by what each pin is, whatever the symbol calls it.
      parts.push({ ...base, kind: "servo", start: f.arm, pins: list.flatMap((p) => { const i = servo.indexOf(p.number); return i < 0 ? [] : [{ ...p, ...net(p.number), point: ["PWM", "+", "-"][i]! }]; }), connect: servoConnect() });
      continue;
    }
    const kind = kindOf(ref, f.lib, list.length, f.value);
    if (list.length > 40) { notes.push(`${ref}: ${list.length} pins, too many for a breadboard; left out`); continue; }
    // A chip's pins by number where they count 1..n, as on a dual in-line package; else in the order the symbol has them.
    const counted = list.every((p) => Number(p.number) >= 1 && Number(p.number) <= list.length);
    const connect = standInConnect(kind, list.length);
    // A buzzer's legs by what each is: its symbol may number them anyhow.
    const plus = kind === "buzzer" ? buzzerPins(list)?.[0] : undefined;
    parts.push({ ...base, kind, ...(kind === "pot" ? { start: f.start } : {}), ...(kind === "led" && f.colour ? { colour: f.colour } : {}), pins: list.map((p, i) => ({ ...p, ...net(p.number), point: plus !== undefined ? (p.number === plus ? "+" : "-") : counted ? p.number : String(i + 1) })), connect });
    if (kind === "chip" || kind === "header") notes.push(`${ref}: drawn as a plain ${kind === "chip" ? "chip" : "row of pins"}; its real shape isn't known here`);
  }
  return { parts, notes };
}

/** The point of a shape that is this pin: a board's print, else the pin's name, else its number (LiveRun Connect: "the name the pin has"). */
export const pointFor = (c: Connect, pin: { number: string; name: string; point: string }): string | undefined =>
  [...(/^\d+$/.test(pin.point) ? [] : [pin.point]), pin.name, pin.number, pin.point].find((n) => n && n !== "~" && c.points[n] !== undefined);

/** A push button's second leg on the same contact ("1b" beside "1"). */
const twinOf = (p: WiringPart, point: string): string | undefined => (p.kind === "button" && p.connect.points[`${point}b`] ? `${point}b` : undefined);

// ---------- Laying out ----------

const COLOURS = ["#e08a1e", "#e0b51e", "#3f9d5a", "#3b78c9", "#8a5cc2", "#d9d9d6", "#8b5a2b", "#5fb7c9"];
const RED = "#c8402f", BLACK = "#2a2b30";

const isGround = (net: string) => /^\/?(GND|GNDD|GNDA|VSS|0)$/i.test(net);
const isFive = (net: string) => /^\/?(\+?5V|VCC|VDD)$/i.test(net);

/** Where a point of a placed part is on the table (the part's turn about z, then its place). */
export function placePoint(at: readonly number[], turn: number, p: readonly number[]): V3 {
  const a = (turn * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return [at[0]! + p[0]! * c - p[1]! * s, at[1]! + p[0]! * s + p[1]! * c, at[2]! + p[2]!];
}

export interface LaidOut { wiring: Wiring; breadboard: WiringPart; notes: string[] }

/** Lay the parts out by rule. `board`: the breadboard's own connection points for a number of columns (a library shape's), else the stand-in's. */
export function layOut(parts: WiringPart[], board: (columns: number) => Connect = breadboardConnect): LaidOut {
  const uno = parts.find((p) => p.kind === "board");
  let rest = parts.filter((p) => p.kind !== "board" && p.kind !== "servo" && p.pins.some((q) => q.net !== undefined));
  /** Parts on a cable of their own: beside the breadboard, a wire to each pin. */
  const beside = parts.filter((p) => p.kind === "servo" && p.pins.some((q) => q.net !== undefined));
  const notes = parts.filter((p) => p.kind !== "board" && !p.pins.some((q) => q.net !== undefined)).map((p) => `${p.ref}: connected to nothing; left out`);
  // The rails: what the board calls GND and 5V, else nets named so.
  const onBoard = (point: string) => uno?.pins.find((p) => p.point === point && p.net)?.net;
  const nets = [...new Set(parts.flatMap((p) => p.pins.flatMap((q) => (q.net ? [q.net] : []))))];
  const ground = ["GND", "GND2", "GND3"].map(onBoard).find((n) => n && usedBy(n)) ?? nets.find(isGround);
  const five = [onBoard("5V")].find((n) => n && usedBy(n)) ?? nets.find(isFive);
  function usedBy(net: string) { return [...rest, ...beside].some((p) => p.pins.some((q) => q.net === net)); }
  const rail = (net: string | undefined) => (net === undefined ? undefined : net === ground ? "-" : net === five ? "+" : undefined);

  // In the order the nets lead: from the board's pins outwards, always on with a part that shares the last one's net,
  // first one that no board pin joins (it can stand in the same column, with no wire). Knobs are tall: they come last,
  // right of the LEDs, where the starting view from the front left sees past them.
  const order: WiringPart[] = [];
  const signals = (p: WiringPart) => p.pins.flatMap((q) => (q.net && !rail(q.net) ? [q.net] : []));
  const boardNets = new Set(uno ? signals(uno) : []);
  while (rest.length) {
    const last = order.at(-1), near = last ? signals(last) : [];
    const score = (p: WiringPart) => { const s = signals(p); return (near.some((n) => s.includes(n)) ? 4 : 0) + (near.some((n) => s.includes(n) && !boardNets.has(n)) ? 2 : 0) + (s.some((n) => boardNets.has(n)) ? 1 : 0) - (p.kind === "pot" ? 3 : 0); };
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
    const connect = board(columns);
    const at: V3 = [uno ? 82 : 0, 0, 0];
    const used = new Set<string>();
    /** Strip ("L12", "U12") → its net. */
    const strip = new Map<string, string>();
    /** Next free column in front and behind. */
    const next = { L: 2, U: 2 };
    const wiring: Wiring = { schemaVersion: 1, parts: [], wires: [] };
    if (uno) wiring.parts.push({ ref: uno.ref, at: [0, 0, 0], turn: 0 });
    wiring.parts.push({ ref: BREADBOARD, params: { columns }, at, turn: 0 });
    let lastEnd: { half: "L" | "U"; col: number; net: string; row: number } | undefined;

    for (const p of order) {
      const pts = p.pins.flatMap((q) => {
        const name = pointFor(p.connect, q)!, twin = twinOf(p, name);
        return [{ q, twin: false, at: p.connect.points[name]!.at }, ...(twin ? [{ q, twin: true, at: p.connect.points[twin]!.at }] : [])];
      });
      const grid = (turn: 0 | 90 | 180) => {
        const g = pts.map(({ q, twin, at: a }) => ({ q, twin, x: turn === 90 ? -a[1] : turn ? -a[0] : a[0], y: turn === 90 ? a[0] : turn ? -a[1] : a[1] }));
        const x0 = Math.min(...g.map((k) => k.x)), y0 = Math.min(...g.map((k) => k.y));
        return g.map((k) => ({ ...k, c: Math.round((k.x - x0) / PITCH), r: Math.round((k.y - y0) / PITCH) }));
      };
      const reach = (turn: 0 | 90) => Math.max(...grid(turn).map((k) => k.r));
      const deep = reach(0) > 0;
      // Turned round when that puts the net it shares with the part before it on the left.
      const left = (turn: 0 | 180) => grid(turn).find((k) => k.c === 0)!.q.net;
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
      // Rows by index from the front: 0..4 are a..e, 5 and 6 the gap, 7..11 f..j. Two-row parts stand over the gap.
      const depth = Math.max(...g.map((k) => k.r));
      if (deep) row = 4; // the front legs in e, the others behind the gap
      const letter = (i: number) => (i <= 4 ? LOWER[i] : i >= 7 && i <= 11 ? UPPER[i - 7] : undefined);
      const base = half === "U" ? 7 : 0;
      // Two rows of legs less than the gap apart would join in a column.
      let ok = !deep || depth >= 3;
      for (const k of g) {
        const l = letter(base + row + k.r);
        if (!l || !ok) { ok = false; break; }
        used.add(`${l}${col + k.c}`);
        const key = `${l <= "e" ? "L" : "U"}${col + k.c}`;
        // A twin leg is joined inside the part: its strip needs no wire.
        if (k.q.net !== undefined && !k.twin) strip.set(key, k.q.net);
      }
      if (!ok) { notes.push(`${p.ref}: its legs don't fit over a breadboard's gap; left out`); continue; }
      // Legs a little off the 2.54 mm grid (2.5 mm, 6.5 mm) share the difference.
      const off = g.map((k) => { const h = connect.points[`${letter(base + row + k.r)}${col + k.c}`]!.at; return [h[0] - k.x, h[1] - k.y, h[2]] as const; });
      const mean = (i: 0 | 1 | 2) => off.reduce((a, o) => a + o[i], 0) / off.length;
      wiring.parts.push({ ref: p.ref, at: [at[0] + mean(0), at[1] + mean(1), at[2] + mean(2)], turn });
      const end = g.find((k) => k.c === width)!;
      lastEnd = !wide && end.q.net !== undefined && !rail(end.q.net) ? { half, col: col + width, net: end.q.net, row } : undefined;
      const after = col + width + (p.kind === "capacitor" || p.kind === "led" || wide ? 3 : 2) + (p.kind === "led" ? room : 0);
      if (wide) next.L = next.U = after;
      else next[half] = after;
    }

    // Behind the breadboard, turned round: the plug towards the Uno, and the arm's half circle towards the viewer.
    const behind = Math.max(...Object.values(connect.points).map((q) => q.at[1])) + 4;
    beside.forEach((p, i) => wiring.parts.push({ ref: p.ref, at: [at[0] + 72 + i * 80, at[1] + behind + 34, 0], turn: 180 }));
    // A net two of them share, or one no board pin or other part has, needs a column of its own.
    for (const net of new Set(beside.flatMap(signals))) {
      if ([...strip.values()].includes(net)) continue;
      const ends = beside.flatMap((p) => p.pins.filter((q) => q.net === net)).length;
      if (ends < 2 && uno?.pins.some((q) => q.net === net)) continue;
      const col = next.L <= columns ? `L${next.L++}` : `U${next.U++}`;
      if (Number(col.slice(1)) > columns) return undefined;
      strip.set(col, net);
    }

    // Wires: a strip's free hole nearest the front (behind the gap: nearest the back).
    const holeOf = (key: string): string | undefined => {
      const c = key.slice(1), rows = key[0] === "L" ? LOWER : [...UPPER].reverse().join("");
      const h = [...rows].map((r) => `${r}${c}`).find((n) => !used.has(n) && connect.points[n]);
      if (h) used.add(h);
      return h;
    };
    const railHole = (sign: "+" | "-", back: boolean, x: number): string => {
      const all = Object.entries(connect.points).filter(([n]) => n.startsWith(back ? `j${sign}` : sign) && !used.has(n));
      const best = all.reduce((a, b) => (Math.abs(b[1].at[0] - x) < Math.abs(a[1].at[0] - x) ? b : a));
      used.add(best[0]);
      return best[0];
    };
    const bb = (point: string) => ({ ref: BREADBOARD, point });
    let hue = 0, full = false;
    const colourOf = new Map<string, string>();
    const colour = (net: string) => {
      const s = rail(net);
      if (s) return s === "-" ? BLACK : RED;
      if (!colourOf.has(net)) colourOf.set(net, COLOURS[hue++ % COLOURS.length]!);
      return colourOf.get(net)!;
    };
    const wire = (net: string, from: { ref: string; point: string }, to: string | undefined) => (to === undefined ? void (full = true) : void wiring.wires.push({ net, colour: colour(net), from, to: bb(to) }));
    // The board's ground sockets are one piece of copper: the one in front is the nearest to the rail.
    const frontGround = (point: string) => (/^GND\d?$/.test(point) ? ["GND", "GND2", "GND3"].filter((n) => uno!.connect.points[n]).reduce((a, b) => (uno!.connect.points[b]!.at[1] < uno!.connect.points[a]!.at[1] ? b : a), point) : point);
    const firstPin = (net: string) => uno?.pins.find((q) => q.net === net);
    const strips = [...strip].sort(([a], [b]) => Number(a.slice(1)) - Number(b.slice(1)));
    for (const net of [five, ground]) {
      const mine = strips.filter(([, n]) => n === net), leads = beside.flatMap((p) => p.pins.filter((q) => q.net === net).map((q) => ({ ref: p.ref, point: pointFor(p.connect, q)! })));
      if (!net || !(mine.length || leads.length)) continue;
      const sign = rail(net)! as "+" | "-";
      const pin = firstPin(net);
      if (pin) wire(net, { ref: uno!.ref, point: net === ground ? frontGround(pin.point) : pin.point }, railHole(sign, false, 0));
      if (leads.length || mine.some(([k]) => k[0] === "U")) wire(net, bb(railHole(sign, false, 1e4)), railHole(sign, true, 1e4));
      for (const [k] of mine) {
        const h = holeOf(k);
        if (h) wire(net, bb(h), railHole(sign, k[0] === "U", connect.points[h]!.at[0]));
        else full = true;
      }
      for (const [i, l] of leads.entries()) wire(net, l, railHole(sign, true, 10 + i * 80));
    }
    for (const p of beside) for (const q of p.pins) {
      if (!q.net || rail(q.net)) continue;
      const lead = { ref: p.ref, point: pointFor(p.connect, q)! }, key = strips.find(([, n]) => n === q.net)?.[0];
      if (key) wire(q.net, lead, holeOf(key));
      else wiring.wires.push({ net: q.net, colour: colour(q.net), from: { ref: uno!.ref, point: firstPin(q.net)!.point }, to: lead });
    }
    for (const net of new Set(strips.map(([, n]) => n))) {
      if (rail(net)) continue;
      const mine = strips.filter(([, n]) => n === net).map(([k]) => k);
      const pin = firstPin(net);
      if (pin) wire(net, { ref: uno!.ref, point: pin.point }, holeOf(mine[0]!));
      for (let i = 1; i < mine.length; i++) {
        const a = holeOf(mine[i - 1]!), b = holeOf(mine[i]!);
        if (a && b) wire(net, bb(a), b);
        else full = true;
      }
    }
    // The board's other pins on a net it already has (GND twice, two pins joined with no part between).
    for (const net of uno ? new Set(uno.pins.flatMap((q) => (q.net ? [q.net] : []))) : []) {
      const same = uno!.pins.filter((q) => q.net === net && q.point !== "GND2" && q.point !== "GND3").filter((q, i, l) => l.findIndex((x) => x.point === q.point) === i);
      if (net === ground || net === five) continue;
      for (let i = 1; i < same.length; i++) wiring.wires.push({ net, colour: colour(net), from: { ref: uno!.ref, point: same[i - 1]!.point }, to: { ref: uno!.ref, point: same[i]!.point } });
    }
    if (full) return undefined;
    return { wiring, breadboard: { ref: BREADBOARD, kind: "breadboard", value: `${columns} columns`, pins: [], connect }, notes };
  }
}

// ---------- Read back as nets ----------

/** The breadboard's joined holes: a column's front five, its back five, a whole rail. */
const stripOf = (hole: string): string => {
  const m = /^(j?[+-]|[a-j])(\d+)$/.exec(hole);
  if (!m) return hole;
  if (/[+-]$/.test(m[1]!)) return m[1]!;
  return `${m[1]! <= "e" ? "L" : "U"}${m[2]}`;
};

/** What this arrangement joins or leaves apart that the schematic doesn't, in plain words; none: it is the same circuit. */
export function checkWiring(w: Wiring, parts: WiringPart[]): string[] {
  const parent = new Map<string, string>();
  const find = (a: string): string => { const p = parent.get(a); return p === undefined || p === a ? a : find(p); };
  const join = (a: string, b: string) => void parent.set(find(a), find(b));
  const byRef = new Map(parts.map((p) => [p.ref, p]));
  const holes: { key: string; at: V3 }[] = [];
  for (const p of w.parts) {
    const i = byRef.get(p.ref);
    if (i?.kind === "breadboard") for (const [n, q] of Object.entries(i.connect.points)) holes.push({ key: `${p.ref}|${stripOf(n)}`, at: placePoint(p.at, p.turn, q.at) });
  }
  const end = (e: { ref: string; point: string }) => (byRef.get(e.ref)?.kind === "breadboard" ? `${e.ref}|${stripOf(e.point)}` : `${e.ref}|${e.point}`);
  // The Uno's ground sockets are one piece of copper.
  for (const p of parts) if (p.kind === "board") for (const g of ["GND2", "GND3"]) join(`${p.ref}|${g}`, `${p.ref}|GND`);
  const out: string[] = [];
  for (const x of w.wires) {
    for (const e of [x.from, x.to]) if (!byRef.get(e.ref)?.connect.points[e.point]) out.push(`A wire of ${x.net} ends at ${e.ref} ${e.point}, which isn't there`);
    join(end(x.from), end(x.to));
  }
  const nets = new Map<string, { net: string; pin: string }[]>();
  const placed = new Set(w.parts.map((p) => p.ref));
  for (const p of w.parts) {
    const i = byRef.get(p.ref);
    if (!i) { out.push(`${p.ref} isn't in the schematic any more`); continue; }
    if (i.kind === "breadboard") continue;
    for (const q of i.pins) {
      const point = pointFor(i.connect, q) ?? q.point, self = `${p.ref}|${point}`;
      if (i.kind !== "board") for (const leg of [point, twinOf(i, point)]) {
        const c = leg === undefined ? undefined : i.connect.points[leg];
        if (!c) continue;
        const a = placePoint(p.at, p.turn, c.at);
        const h = holes.find((k) => Math.hypot(k.at[0] - a[0], k.at[1] - a[1]) < 1);
        if (h) join(self, h.key);
      }
    }
  }
  for (const p of w.parts) for (const q of byRef.get(p.ref)?.pins ?? []) {
    if (q.net === undefined) continue;
    const i = byRef.get(p.ref)!, root = find(`${p.ref}|${pointFor(i.connect, q) ?? q.point}`);
    nets.set(root, [...(nets.get(root) ?? []), { net: q.net, pin: `${p.ref}.${q.number}` }]);
  }
  for (const g of nets.values()) if (new Set(g.map((x) => x.net)).size > 1) out.push(`Joined here but not in the schematic: ${g.map((x) => x.pin).join(", ")}`);
  const seen = new Map<string, string>();
  for (const [root, g] of nets) for (const x of g) {
    const r = seen.get(x.net);
    if (r !== undefined && r !== root) out.push(`${x.net}: ${x.pin} isn't joined to the rest of the net here`);
    seen.set(x.net, r ?? root);
  }
  for (const p of parts) if (p.kind !== "breadboard" && !placed.has(p.ref) && p.pins.some((q) => q.net !== undefined)) out.push(`${p.ref} is in the schematic but not on the breadboard`);
  return [...new Set(out)];
}
