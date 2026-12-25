/**
 * What is known of a breadboard's voltages, and what can burn a part (batch 46 item 5). Known is: a board's supply pins
 * (boards.ts, from the makers' documents) and a net whose name says its voltage. Everything else stays unknown: no
 * voltage is guessed, and nothing is worked out for a net that only a chip drives.
 */
import { boardFacts, boardTitle, netVolts, parseOhms, plainNet, type WiringPart } from "@zhinu/core";

/** A net's voltage; "+" or "-": only which side of ground it is on; undefined: not known. */
export type Level = number | "+" | "-" | undefined;

/** The last word of a net's name: "/power/GND" is a sheet's own GND. */
const last = (net: string) => plainNet(net).split("/").pop()!;
export const isGround = (net: string) => /^(GND|GND[AD]|[ADP]GND|VSS|0)$/i.test(last(net));

/** What a net's name says of its voltage. */
export function namedLevel(net: string): Level {
  if (isGround(net)) return 0;
  const n = last(net);
  // "-IN" and "-OUT" are signals: only a voltage or a supply's name says negative.
  return netVolts(n) ?? (/^(\+?(VCC|VDD)|V\+|\+VS)$/i.test(n) ? "+" : /^(VEE|V-|-V(CC|DD|EE|SS|S)?)$/i.test(n) ? "-" : undefined);
}

const volts = (v: number) => `${+v.toFixed(2)} V`;
/** Names and prints round a little (3 V, 3.3 V). */
const SAME = 0.35;
/** A pin takes this much over its supply (ESP32 datasheet v5.3 table 5-3: VDD + 0.3 V; the lowest of the boards'). */
const OVER = 0.3;

export interface Voltages {
  level: (net: string) => Level;
  /** Nets whose voltage is known (V). */
  known: Record<string, number>;
  /** What can burn a part, in plain words. */
  warn: string[];
}

export function voltages(parts: readonly WiringPart[]): Voltages {
  const main = parts.find((p) => p.kind === "board"), f = main && boardFacts(main.board ?? "uno");
  const nets = [...new Set(parts.flatMap((p) => p.pins.flatMap((q) => (q.net === undefined ? [] : [q.net]))))];
  const warn: string[] = [];
  /** The board's supplies on each net, once each; `volts` undefined: an input for a supply, its voltage not known. */
  const on = new Map<string, { pin: string; volts: number | undefined }[]>();
  if (main && f) {
    const also = Object.entries(f.also ?? {}), of = (v: number) => also.filter(([, x]) => x === v).map(([n]) => n);
    const kinds: [string[], number | undefined][] = [[[...f.five, ...of(5)], 5], [[...f.three, ...of(3.3)], 3.3], [[...f.ground, ...of(0)], 0], ...Object.keys(f.inputs).map((n): [string[], undefined] => [[n], undefined])];
    for (const [points, v] of kinds) for (const net of new Set(main.pins.filter((q) => points.includes(q.point)).flatMap((q) => q.net ?? []))) {
      on.set(net, [...(on.get(net) ?? []), { pin: main.pins.find((q) => q.net === net && points.includes(q.point))!.point, volts: v }]);
    }
  }
  const level = (net: string): Level => { const s = (on.get(net) ?? []).flatMap((x) => x.volts ?? []); return s.length ? Math.max(...s) : namedLevel(net); };
  /** Its voltage, or the most a supply input on it takes: with USB plugged in, the Pico's VSYS has close to its 5 V. */
  const most = (net: string): Level => level(net) ?? (on.get(net) ?? []).flatMap((x) => f?.takes?.[x.pin] ?? [])[0];
  const what = (x: { pin: string; volts: number | undefined }) => `${x.pin} (${x.volts === undefined ? "a supply input" : x.volts ? volts(x.volts) : "ground"})`;

  for (const [net, s] of on) {
    const name = plainNet(net), says = namedLevel(net), a = s[0]!;
    if (s.length > 1) {
      const g = s.find((x) => x.volts === 0), other = s.find((x) => x.volts !== 0)!;
      if (g) warn.push(`Short circuit: ${main!.ref}'s ${what(other)} and its ${what(g)} are on one net (${name})`);
      else if (s.length > 2 || !s.some((x) => x.volts === undefined && s.some((y) => y.pin === f!.inputs[x.pin]?.with))) warn.push(`${main!.ref}'s ${s.map(what).join(" and ")} are on one net (${name}): two supplies tied together can destroy the board`);
      continue;
    }
    const wrong = a.volts === undefined ? says === "-" || (typeof says === "number" && says <= 0) : typeof says === "number" ? Math.abs(says - a.volts) > SAME : says === "-" || (says === "+" && !a.volts);
    if (wrong) warn.push(`${name} is on ${main!.ref}'s ${a.pin}, which is ${a.volts === undefined ? "a supply input" : a.volts ? volts(a.volts) : "ground (0 V)"}, but the net's name says ${typeof says === "number" ? (says ? volts(says) : "ground (0 V)") : says === "-" ? "a negative supply" : "a supply"}. One of the two is wrong: check it before you power it`);
  }

  if (main && f) {
    const title = boardTitle(main.board ?? "uno"), high = f.io + OVER;
    const free = new Set([...f.five, ...f.three, ...f.ground, ...f.notIo, ...Object.keys(f.also ?? {}), ...Object.keys(f.inputs)]);
    const seen = new Set<string>();
    for (const q of main.pins) {
      if (q.net === undefined || !q.point || seen.has(q.net)) continue;
      const own = f.takes?.[q.point];
      if (own !== undefined) {
        const v = level(q.net);
        if (typeof v === "number" && v > own + SAME) warn.push(`${plainNet(q.net)} (${volts(v)}) is on ${main.ref}'s ${q.point}, which takes ${volts(own)} at most. Check it before you power it`);
      }
      if (free.has(q.point)) continue;
      seen.add(q.net);
      const pins = main.pins.filter((x) => x.net === q.net && !free.has(x.point)).map((x) => x.point).join(", ");
      const direct = level(q.net), input = most(q.net);
      if (direct !== undefined) {
        if (direct === "-" || (typeof direct === "number" && (direct > high || direct < -OVER))) warn.push(`${plainNet(q.net)} (${typeof direct === "number" ? volts(direct) : "a negative supply"}) goes straight to ${main.ref}'s ${pins}, and ${title}'s pins are for 0 to ${volts(f.io)}: that can destroy the board`);
        continue;
      }
      if (typeof input === "number") {
        if (input > high) warn.push(`Check ${main.ref}'s ${pins}: ${plainNet(q.net)} is on its ${on.get(q.net)![0]!.pin} too, a supply input that can have up to ${volts(input)}, and ${title}'s pins are for 0 to ${volts(f.io)}`);
        continue;
      }
      const r = reach(q.net, parts, most);
      if (!r || (r.max <= high && r.min >= -OVER)) continue;
      const v = r.max > high ? r.max : r.min;
      warn.push(`Check ${main.ref}'s ${pins}: up to ${volts(v)} can get there from ${r.from.map(plainNet).join(", ")} through ${r.by.join(", ")}, and ${title}'s pins are for 0 to ${volts(f.io)}`);
    }
  }
  const known: Record<string, number> = {};
  for (const n of nets) { const v = level(n); if (typeof v === "number" && new Set((on.get(n) ?? []).flatMap((x) => x.volts ?? [])).size < 2) known[n] = v; }
  return { level, known, warn };
}

/**
 * Is a net of unknown voltage above ground, never below it? Only when a board's pin or a supply above ground reaches it,
 * and everything on it, and on what it is joined to
 * through resistors, knobs, buttons and LEDs, is a board's pin or a net of known voltage from ground up. A capacitor to
 * such a net counts too; a chip, a connector, a part left out, or a
 * supply symbol whose voltage isn't known makes it unknown.
 * `caps`: the capacitors' two nets; `nodes`: the parts on each net; `fed`: the nets with a supply symbol.
 */
export function aboveGround(net: string, parts: readonly WiringPart[], caps: ReadonlyMap<string, readonly (string | undefined)[]>, nodes: ReadonlyMap<string, readonly string[]>, fed: ReadonlySet<string>, level: (net: string) => Level): boolean {
  const by = new Map(parts.map((p) => [p.ref, p])), known = (n: string) => { const l = level(n); return l === undefined ? undefined : l === "+" || (typeof l === "number" && l >= 0); };
  const seen = new Set([net]), todo = [net];
  let up = false;
  for (let n = todo.pop(); n !== undefined; n = todo.pop()) {
    const k = known(n);
    if (k === false) return false;
    if (k) { up ||= level(n) !== 0; continue; }
    if (fed.has(n)) return false;
    for (const ref of nodes.get(n) ?? []) {
      if (ref.startsWith("#")) continue;
      const c = caps.get(ref), p = by.get(ref);
      if (c) {
        if (c.some((o) => o !== undefined && o !== n && !known(o))) return false;
      } else if (p && ["resistor", "pot", "button", "led"].includes(p.kind)) {
        for (const q of p.pins) if (q.net !== undefined && !seen.has(q.net)) { seen.add(q.net); todo.push(q.net); }
      } else if (p?.kind === "board") up = true;
      else return false;
    }
  }
  return up;
}

/**
 * The highest and lowest voltage a net can have from nets of known voltage through resistors, knobs and buttons, over
 * every place of a knob's end stops and every button; a resistor whose value isn't read may be anything. What else is
 * on the nets (chips, LEDs) isn't counted. Undefined: nothing of a known voltage reaches it.
 */
function reach(net: string, parts: readonly WiringPart[], level: (net: string) => Level): { min: number; max: number; from: string[]; by: string[] } | undefined {
  const fixed = (n: string) => typeof level(n) === "number";
  type Link = { a: string; b: string; ohm: number };
  /** Each part's possible states, as links between nets. */
  const all: { ref: string; ends: string[]; states: Link[][] }[] = [];
  const LOW = 1, HIGH = 1e9;
  for (const p of parts) {
    const at = (point: string) => p.pins.find((q) => q.number === point)?.net;
    if (p.kind === "pot") {
      const [a, w, b] = [at("1") ?? `\0${p.ref}1`, at("2"), at("3") ?? `\0${p.ref}3`];
      if (w === undefined) { if (at("1") && at("3")) all.push({ ref: p.ref, ends: [a, b], states: [[{ a, b, ohm: parseOhms(p.value ?? "") ?? HIGH }]] }); continue; }
      const values = [parseOhms(p.value ?? "")].flatMap((v) => (v ? [v] : [LOW, HIGH]));
      all.push({ ref: p.ref, ends: [a, w, b], states: values.flatMap((v) => [[{ a, b: w, ohm: 1e-3 }, { a: w, b, ohm: v }], [{ a, b: w, ohm: v }, { a: w, b, ohm: 1e-3 }]]) });
    } else if (p.kind === "resistor" || p.kind === "button") {
      const [a, b] = p.pins.map((q) => q.net);
      if (a === undefined || b === undefined || a === b) continue;
      const v = parseOhms(p.value ?? "");
      all.push({ ref: p.ref, ends: [a, b], states: p.kind === "button" ? [[], [{ a, b, ohm: 1e-3 }]] : (v === undefined ? [LOW, HIGH] : [Math.max(v, 1e-3)]).map((ohm) => [{ a, b, ohm }]) });
    }
  }
  // Only what hangs together with this net, up to nets whose voltage is known.
  const nets = new Set([net]), mine = new Set<(typeof all)[number]>();
  for (let more = true; more;) {
    more = false;
    for (const p of all) if (!mine.has(p) && p.ends.some((n) => nets.has(n) && !fixed(n))) { mine.add(p); for (const n of p.ends) nets.add(n); more = true; }
  }
  const from = [...nets].filter(fixed);
  if (!from.length) return undefined;
  const list = [...mine], count = list.reduce((n, p) => n * p.states.length, 1);
  let min = Infinity, max = -Infinity;
  if (count > 512) { for (const n of from) { min = Math.min(min, level(n) as number); max = Math.max(max, level(n) as number); } }
  else for (let k = 0; k < count; k++) {
    let rest = k;
    const links = list.flatMap((p) => { const s = p.states[rest % p.states.length]!; rest = Math.floor(rest / p.states.length); return s; });
    const v = solve(net, links, (n) => (fixed(n) ? (level(n) as number) : undefined));
    min = Math.min(min, v);
    max = Math.max(max, v);
  }
  const worst = from.filter((n) => (max > -min ? (level(n) as number) > 0 : (level(n) as number) < 0));
  return { min, max, from: worst.length ? worst : from, by: list.map((p) => p.ref) };
}

/** One net's voltage in a network of resistors; an open end is at 0 V. */
function solve(net: string, links: { a: string; b: string; ohm: number }[], fixed: (n: string) => number | undefined): number {
  const free = [...new Set([net, ...links.flatMap((l) => [l.a, l.b])])].filter((n) => fixed(n) === undefined), at = new Map(free.map((n, i) => [n, i]));
  const m = free.map((_, i) => free.map((__, j) => (i === j ? 1e-12 : 0)).concat(0));
  for (const l of links) for (const [n, o] of [[l.a, l.b], [l.b, l.a]] as const) {
    const i = at.get(n), g = 1 / l.ohm;
    if (i === undefined) continue;
    const j = at.get(o);
    m[i]![i]! += g;
    if (j === undefined) m[i]![free.length]! += g * fixed(o)!;
    else m[i]![j]! -= g;
  }
  for (let i = 0; i < free.length; i++) {
    let p = i;
    for (let r = i + 1; r < free.length; r++) if (Math.abs(m[r]![i]!) > Math.abs(m[p]![i]!)) p = r;
    [m[i], m[p]] = [m[p]!, m[i]!];
    for (let r = 0; r < free.length; r++) if (r !== i) { const k = m[r]![i]! / m[i]![i]!; if (k) for (let c = i; c <= free.length; c++) m[r]![c]! -= k * m[i]![c]!; }
  }
  return m[0]![free.length]! / m[0]![0]!;
}
