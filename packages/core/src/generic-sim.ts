/**
 * Simulating the generic cells that have no KiCad Sim fields (batch 33 g1, D0511): the switch, the
 * controlled sources, the battery and the fuse. spice.ts calls `genericSimElement` for a part bound to the
 * generic library when it has no `Sim.Device` / `Sim.Library` field (fields, a chosen entry or a stand-in win).
 * The voltage and current sources need nothing here: KiCad infers them from their reference and value
 * (spice.ts `inferredSource`, KiCad 9.0.8 sim_model.cpp `SIM_MODEL::InferSimModel`), as R / C / L.
 *
 * - **Switch** (b11): every pole × throw an ideal switch, ngspice's `S` element (as KiCad's own
 *   `Sim.Device SW` is written, eeschema/sim/sim_model_switch.cpp `SPICE_GENERATOR_SWITCH::ItemLine`: S, the
 *   two switched nodes, the control nodes, the model), its control a source of its own that is 1 V while
 *   the pole is on that throw. `Ron` / `Roff` from the inputs (10 mΩ, 1 GΩ). The position comes from the
 *   part's `Position` field; `Switching` changes it during a run ("2 at 1ms, 1 at 3ms"), break before make:
 *   the old throw opens at the time given, the new one closes `break` later (1 µs unless the text says
 *   "break 10u"), edges 1 ns (FITTED: short against a run's step, long enough for ngspice's breakpoints).
 * - **Controlled** (b8): E and G as `E/G out+ out- ctl+ ctl- gain` (KiCad's ESOURCE / GSOURCE pins: 1 out+,
 *   2 out−, 3 ctl+, 4 ctl−). F and H sense the current flowing in pin 3 and out pin 4 through a 0 V source
 *   `V__<ref>` between them, as KiCad writes its current-controlled switch (`V__<ref>`, ItemLine above).
 * - **Battery**: `V… + − DC <value>`, through its internal resistance when it has one.
 * - **Fuse**: a resistor of its cold resistance; it doesn't blow.
 *
 * Portable (D0019).
 */
import { type SwitchShape, switchPins, switchPosition, switchShape } from "./generic-library.ts";
import type { PartBinding } from "./library-stack.ts";

export interface GenericSimPart {
  ref: string;
  binding: PartBinding;
  fields: Record<string, string>;
  /** The SPICE node of a symbol pin (undefined: not connected). */
  node(pin: string): string | undefined;
  toSpiceValue(text: string): string | undefined;
}

export interface GenericSimElement {
  name: string;
  model: string;
  pins: { pin: string; port: string; node: string }[];
  lines: string[];
  defs: string[];
}

/** The cells handled here. */
export const GENERIC_SIM_CELLS = new Set(["Switch", "Controlled", "Battery", "Fuse"]);

/** How a generic cell simulates with no Sim fields, in words (the Library view's Model), or undefined. */
export function genericSimWords(c: { name: string; kind: string; model?: unknown; symbol: { libId: string } }): string | undefined {
  if (c.model) return undefined;
  // Only the generic library's own cells (spice.ts reads their binding); R / C / L from anywhere (KiCad's inference).
  if (c.symbol.libId.startsWith("Zhinu_Generic:")) switch (c.name) {
    case "V": case "I": return "The simulator takes the source from its value, as KiCad does (5, AC 1, SIN(…), PULSE(…), PWL(…), EXP(…)): no Sim fields needed.";
    case "Controlled": return "An ideal E, G, F or H source; its value is the gain. F and H sense the current flowing in pin 3 and out pin 4. No Sim fields needed.";
    case "Battery": return "An ideal DC source of its voltage, through its internal resistance. No Sim fields needed.";
    case "Motor": return "It turns by the numbers in its fields, the same in a live run and in ngspice. Blank ones that are needed are named. No Sim fields needed. A plain transient in ngspice begins with it turning already, as it begins with charged capacitors; to see it start, add .ic v(X<its reference>.x)=0 (XM1.x for M1).";
    case "Fuse": return "A resistor of its cold resistance; it doesn't blow. No Sim fields needed.";
    case "Switch": return "An ideal switch per pole and throw (Ron, Roff). It starts in its Position field's position; the Switching field moves it during a run (\"2 at 1ms, 1 at 3ms\"), break before make. No Sim fields needed.";
  }
  return c.kind === "resistor" || c.kind === "capacitor" || c.kind === "inductor" ? `The simulator takes its model from its value (an ideal ${c.kind}): no Sim fields needed.` : undefined;
}

/**
 * A SPICE-safe suffix from a reference ("SW1" stays). A reference with other characters gets them replaced and a short
 * hash of the original after it ("SW-1" → "SW_1_<hash>"), so it never meets "SW_1"'s names (batch 33 review).
 */
const safe = (s: string) => {
  if (/^[A-Za-z0-9_]+$/.test(s)) return s;
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return `${s.replace(/[^A-Za-z0-9_]/g, "_")}_${h.toString(36)}`;
};

/** One position change of a switch's `Switching` field. */
export interface SwitchEvent {
  /** Seconds. */
  at: number;
  /** 0 = open, else the throw. */
  to: number;
}

/**
 * The `Switching` field read: "2 at 1ms, 1 at 3ms", "pressed at 1m; released at 2m", "break 10u". Times in
 * order, a position the switch has, else an error saying which part didn't read.
 */
export function parseSwitching(s: SwitchShape, text: string, num: (t: string) => number | undefined): { events: SwitchEvent[]; brk: number } | string {
  const events: SwitchEvent[] = [];
  let brk = 1e-6;
  const time = (t: string) => num(t.replace(/(?<=[\dpnuµmk])s$/i, "")); // "1ms" → 1m, "2s" → 2
  for (const raw of text.split(/[,;\n]/).map((x) => x.trim()).filter(Boolean)) {
    const b = raw.match(/^break(?:\s+|\s*=\s*)(\S+)$/i);
    if (b) {
      const v = time(b[1]!);
      if (v === undefined || v < 0) return `can't read the break time "${b[1]}"`;
      brk = v;
      continue;
    }
    const m = raw.match(/^(.+?)\s+at\s+(\S+)$/i);
    if (!m) return `can't read "${raw}" (write "2 at 1ms")`;
    const to = switchPosition(s, m[1]!);
    if (to === undefined) return `"${m[1]}" isn't a position of this switch`;
    const at = time(m[2]!);
    if (at === undefined || at < 0) return `can't read the time "${m[2]}"`;
    if (events.length && at <= events[events.length - 1]!.at) return `the times must go up ("${raw}")`;
    events.push({ at, to });
  }
  return { events, brk };
}

const EDGE = 1e-9;
/** A time for a PWL, exact to 12 digits (engineering notation's 3 digits would merge an edge's two points). */
const exact = (v: number) => String(Number(v.toPrecision(12)));

/** A throw's control: "DC 1" / "DC 0", or a PWL that is 1 V while the pole is on that throw. */
function control(throwNo: number, start: number, events: SwitchEvent[], brk: number): string {
  if (!events.length) return `DC ${start === throwNo ? 1 : 0}`;
  const pts: [number, number][] = [[0, start === throwNo ? 1 : 0]];
  let now = start;
  for (const e of events) {
    const was = now === throwNo ? 1 : 0;
    const will = e.to === throwNo ? 1 : 0;
    now = e.to;
    if (was === will) continue;
    // Break before make: opening at the time given, closing `brk` later.
    const t = will ? e.at + brk : e.at;
    const last = pts[pts.length - 1]!;
    pts.push([Math.max(t, last[0] + EDGE), was], [Math.max(t, last[0] + EDGE) + EDGE, will]);
  }
  return `PWL(${pts.map(([t, v]) => `${exact(t)} ${v}`).join(" ")})`;
}

/** The SPICE lines for a generic part (see the file comment), or why it can't be simulated. */
export function genericSimElement(p: GenericSimPart, fmt: (v: number) => string, num: (t: string) => number | undefined): GenericSimElement | string | undefined {
  const { ref, binding, fields } = p;
  if (!GENERIC_SIM_CELLS.has(binding.cell)) return undefined;
  let nc = 1;
  const pinNode = (pin: string, port: string) => ({ pin, port, node: p.node(pin) ?? `NC-${ref}-${nc++}` });
  const value = fields["Value"] ?? binding.parameters["value"] ?? "";
  const val = (t: string) => p.toSpiceValue(t.replace(/^(gain|gm|rm|r)\s*/i, ""));

  if (binding.cell === "Fuse") {
    const r = val(binding.parameters["resistance"] ?? "0.1");
    if (r === undefined) return `can't read the fuse's cold resistance "${binding.parameters["resistance"]}"`;
    const pins = [pinNode("1", "1"), pinNode("2", "2")];
    const name = ref.toUpperCase().startsWith("R") ? ref : `R${ref}`;
    return { name, model: `R ${r} (the fuse's cold resistance; it doesn't blow)`, pins, lines: [`${name} ${pins[0]!.node} ${pins[1]!.node} ${r}`], defs: [] };
  }

  if (binding.cell === "Battery") {
    const v = val(value.replace(/^dc\s+/i, ""));
    if (v === undefined) return `can't read the battery's voltage "${value}"`;
    const r = binding.parameters["r"] ? val(binding.parameters["r"]) : undefined;
    const pins = [pinNode("1", "+"), pinNode("2", "-")];
    const name = `V${ref}`;
    if (!r || Number(num(r) ?? 0) === 0) return { name, model: `battery: DC ${v}`, pins, lines: [`${name} ${pins[0]!.node} ${pins[1]!.node} DC ${v}`], defs: [] };
    const mid = `__${safe(ref)}_int`;
    return { name, model: `battery: DC ${v}, ${r} Ω inside`, pins, lines: [`${name} ${mid} ${pins[1]!.node} DC ${v}`, `R__${safe(ref)} ${pins[0]!.node} ${mid} ${r}`], defs: [] };
  }

  if (binding.cell === "Controlled") {
    const type = (binding.parameters["type"] ?? "E").toUpperCase();
    const g = val(value);
    if (g === undefined) return `can't read the ${type} source's gain "${value}"`;
    const pins = [pinNode("1", "+"), pinNode("2", "-"), pinNode("3", type === "F" || type === "H" ? "in" : "ctl+"), pinNode("4", type === "F" || type === "H" ? "out" : "ctl-")];
    const name = ref.toUpperCase().startsWith(type) ? ref : `${type}${ref}`;
    const [o1, o2, c1, c2] = pins.map((x) => x.node);
    if (type === "E" || type === "G") return { name, model: `${type} ${g}`, pins, lines: [`${name} ${o1} ${o2} ${c1} ${c2} ${g}`], defs: [] };
    if (type === "F" || type === "H") {
      const sense = `V__${safe(ref)}`;
      return { name, model: `${type} ${g} (senses the current in pin 3, out pin 4)`, pins, lines: [`${sense} ${c1} ${c2} 0`, `${name} ${o1} ${o2} ${sense} ${g}`], defs: [] };
    }
    return `controlled source type ${type} isn't E, G, F or H`;
  }

  // The switch.
  const s = switchShape(binding.parameters);
  const start = switchPosition(s, fields["Position"] ?? binding.parameters["position"] ?? "");
  if (start === undefined) return `"${fields["Position"]}" isn't a position of this switch (${s.throws === 1 ? "open, closed" : `1 … ${s.throws}, off`}${s.form.startsWith("push") ? ", released, pressed" : ""})`;
  const sw = parseSwitching(s, fields["Switching"] ?? binding.parameters["switching"] ?? "", num);
  if (typeof sw === "string") return `Switching: ${sw}`;
  const ron = val(binding.parameters["ron"] ?? "10m"), roff = val(binding.parameters["roff"] ?? "1G");
  if (ron === undefined || roff === undefined) return "can't read its Ron / Roff";
  const id = safe(ref);
  const modelName = `__${id}_sw`;
  const pins: GenericSimElement["pins"] = [];
  const lines: string[] = [];
  for (let pole = 1; pole <= s.poles; pole++) {
    const nums = switchPins(s, pole);
    const com = pinNode(nums.common, `pole${pole}`);
    pins.push(com);
    nums.throws.forEach((t, i) => {
      const th = pinNode(t, `pole${pole}.${i + 1}`);
      pins.push(th);
      const ctl = `__${id}_c${pole}_${i + 1}`;
      lines.push(`V__${id}_${pole}_${i + 1} ${ctl} 0 ${control(i + 1, start, sw.events, sw.brk)}`);
      lines.push(`S${id}_${pole}_${i + 1} ${com.node} ${th.node} ${ctl} 0 ${modelName}`);
    });
  }
  const def = `.model ${modelName} SW(vt=0.5 vh=0 ron=${ron} roff=${roff})`;
  const says = sw.events.length ? `, then ${sw.events.map((e) => `${e.to || "open"} at ${fmt(e.at)}`).join(", ")}` : "";
  return { name: `S${id}`, model: `switch ${s.poles}P${s.throws}T, ${start ? `throw ${start}` : "open"}${says}`, pins, lines, defs: [def] };
}
