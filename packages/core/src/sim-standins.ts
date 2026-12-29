/**
 * Stand-in models (D0097): simple, honest models for parts that have no
 * SPICE model, so a hobbyist can still ask "will it work?". Each is written
 * by Zhinü (not copied from any library), says what it ignores, and is
 * recorded as a stand-in with provenance whenever a person or agent picks
 * one (`sim.model.set`), so results made with it are labelled as such.
 *
 * Portable (D0019).
 */

import { isDcMotor } from "./dc-motor.ts";

/** One pin of a part, as the netlist builder sees it. */
export interface PartPin {
  number: string;
  name: string;
  type: string;
  /** Unit the pin belongs to (0 = every unit). */
  unit: number;
}

export interface StandInParam {
  name: string;
  default: string;
  unit?: string;
  description: string;
}

export interface StandInPort {
  /** Port name inside the stand-in, e.g. "inp". */
  name: string;
  description: string;
  /** Picks the symbol pin for this port by name/type (used when no explicit pin map is given). */
  match: (p: PartPin) => boolean;
  /** May stay unconnected (e.g. op-amp supply pins). */
  optional?: boolean;
}

export interface StandIn {
  id: string;
  label: string;
  /** What it models and what it leaves out, in plain words. */
  description: string;
  /** Reference prefixes it is usually right for (suggestions for parts without a model). */
  prefixes: string[];
  /** Words in the library id or value that suggest it (e.g. "opamp", "LM358"). */
  hints: RegExp[];
  ports: StandInPort[];
  params: StandInParam[];
  /** One element per unit that has the unit-specific ports (multi-unit op-amps). */
  perUnit?: boolean;
  /**
   * Parameter defaults read from the part itself (e.g. a crystal's frequency
   * from its value "16MHz" or a Frequency field), over `params[].default`.
   */
  defaultsFor?(value: string, fields: Record<string, string>): Record<string, string>;
  /**
   * The SPICE text: element line(s) and any .subckt/.model block. `name` is
   * the element name (e.g. "XU1A"), `nodes` the node of each port in `ports`
   * order (an unconnected optional port is undefined), `p` the parameters.
   */
  spice(name: string, nodes: (string | undefined)[], p: Record<string, string>): { lines: string[]; models: string[]; notes: string[] };
}

const n = (s: string) => s.replace(/[^A-Za-z0-9_]/g, "_");
const has = (re: RegExp) => (p: PartPin) => re.test(p.name);
const numbered = (k: string) => (p: PartPin) => p.number === k;

/** Thermal voltage at 27 °C, for diode saturation currents from a forward voltage. */
const VT = 0.025852;

const STAND_INS: StandIn[] = [
  {
    id: "opamp",
    label: "Op-amp (ideal, limited to its supplies)",
    description:
      "Gain 100 000, no input current, 1 Ω output; the output stops at the supply pins (a smooth limit, no headroom). Ignores bandwidth, slew rate, offset and input limits. Without supply pins wired it is linear (no limit).",
    prefixes: ["U", "IC", "A"],
    hints: [/op.?amp|amplifier_operational|lm358|lm324|tl07|tl08|ne5532|mcp60|lm741|ua741|opa\d|ad8\d/i],
    perUnit: true,
    ports: [
      { name: "inp", description: "non-inverting input (+)", match: has(/^\+$|^\+in|^in\+|^v?in_?p$|non.?inv/i) },
      { name: "inn", description: "inverting input (−)", match: has(/^-$|^−$|^-in|^in-|^v?in_?n$|^inv/i) },
      { name: "out", description: "output", match: (p) => /^~$|^out|^vo(ut)?$/i.test(p.name) || (p.type === "output" && !/^v[+-]/i.test(p.name)) },
      { name: "vcc", description: "positive supply", match: has(/^v\+$|^v(cc|dd|s\+|pos)$|^\+v/i), optional: true },
      { name: "vee", description: "negative supply (or ground)", match: has(/^v-$|^v(ee|ss|s-|neg)$|^-v|^gnd$/i), optional: true },
    ],
    params: [{ name: "gain", default: "100k", description: "open-loop gain" }],
    spice(name, [inp, inn, out, vcc, vee], p) {
      const sub = `zhinu_opamp_${n(name)}`;
      const limited = vcc !== undefined && vee !== undefined;
      const body = limited
        ? [
            `.subckt ${sub} inp inn out vcc vee`,
            "* Zhinü stand-in: ideal op-amp, output limited to the supplies (smooth)",
            "Rin inp inn 1e12",
            `Bo oi 0 V = (v(vcc)+v(vee))/2 + (v(vcc)-v(vee))/2 * tanh(2*${p["gain"]}*(v(inp)-v(inn)) / max(v(vcc)-v(vee), 1e-3))`,
            "Ro oi out 1",
            ".ends",
          ]
        : [`.subckt ${sub} inp inn out`, "* Zhinü stand-in: ideal op-amp, linear (supply pins not wired)", "Rin inp inn 1e12", `Eo oi 0 inp inn ${p["gain"]}`, "Ro oi out 1", ".ends"];
      return {
        lines: [`${name} ${[inp, inn, out, ...(limited ? [vcc, vee] : [])].join(" ")} ${sub}`],
        models: [body.join("\n")],
        notes: limited ? [] : [`${name}: supply pins not wired, so the stand-in op-amp's output isn't limited`],
      };
    },
  },
  {
    id: "switch",
    label: "Switch (closed or open)",
    description: "A resistor: 10 mΩ when closed, 1 GΩ when open. No bounce, no contact rating.",
    prefixes: ["SW", "S", "K", "RL"],
    hints: [/switch|sw_|button|relay|push/i],
    ports: [
      { name: "a", description: "one side", match: numbered("1") },
      { name: "b", description: "other side", match: numbered("2") },
    ],
    params: [
      { name: "state", default: "closed", description: "closed or open" },
      { name: "ron", default: "10m", unit: "Ω", description: "closed resistance" },
      { name: "roff", default: "1G", unit: "Ω", description: "open resistance" },
    ],
    spice(name, [a, b], p) {
      const closed = !/^(open|off|0|false)$/i.test(p["state"] ?? "closed");
      return { lines: [`R${n(name)}_sw ${a} ${b} ${closed ? p["ron"] : p["roff"]}`], models: [], notes: [] };
    },
  },
  {
    id: "supply",
    label: "Supply (battery, bench supply, input connector)",
    description: "An ideal DC voltage source between two pins: no internal resistance, no current limit.",
    prefixes: ["J", "BT", "P", "CN", "X"],
    hints: [/conn|battery|barrel|jack|header|terminal|power/i],
    ports: [
      { name: "pos", description: "positive pin", match: (p) => /^(\+|v\+|vcc|vin|pos|\+\d)/i.test(p.name) || p.number === "1" },
      { name: "neg", description: "negative pin (ground side)", match: (p) => /^(-|v-|gnd|neg|0v)/i.test(p.name) || p.number === "2" },
    ],
    params: [{ name: "volts", default: "9", unit: "V", description: "voltage" }],
    // The voltage written on the part ("POWER 250V", "+12V", "HEATER 6.3V"), else 9 V (D0124).
    defaultsFor(value): Record<string, string> {
      const v = value.match(/([+-]?\d+(?:[.,]\d+)?)\s*V\b/i) ?? value.match(/(\d+)V(\d+)/i);
      if (!v) return {};
      return { volts: v[2] !== undefined && /\d+V\d+/i.test(v[0]) ? `${v[1]}.${v[2]}` : v[1]!.replace(",", ".").replace(/^\+/, "") };
    },
    spice(name, [pos, neg], p) {
      return { lines: [`V${n(name)}_sup ${pos} ${neg} DC ${p["volts"]}`], models: [], notes: [] };
    },
  },
  {
    id: "regulator",
    label: "Linear regulator (fixed output)",
    description: "Output = the set voltage, or the input minus the dropout when the input is too low. Ignores ground current, current limit, ripple rejection and stability.",
    prefixes: ["U", "IC", "VR"],
    hints: [/regulator|78\d\d|lm317|ams1117|ld1117|lm1117|mcp17|ap2112|ldo/i],
    ports: [
      { name: "in", description: "input", match: has(/^(vi|vin|in|input)$/i) },
      { name: "gnd", description: "ground / adjust", match: has(/^(gnd|adj|adj\/gnd|gnd\/adj|com)$/i) },
      { name: "out", description: "output", match: has(/^(vo|vout|out|output)$/i) },
    ],
    params: [
      { name: "vout", default: "5", unit: "V", description: "output voltage" },
      { name: "dropout", default: "2", unit: "V", description: "dropout voltage" },
    ],
    spice(name, [inp, gnd, out], p) {
      const sub = `zhinu_reg_${n(name)}`;
      return {
        lines: [`${name} ${inp} ${gnd} ${out} ${sub}`],
        models: [
          [
            // `com`, not `gnd`: ngspice ties a subcircuit port called gnd to node 0, wrong when the pin is lifted (batch 43 l3).
            `.subckt ${sub} in com out`,
            "* Zhinü stand-in: linear regulator, fixed output with dropout",
            "Rq in com 1e6",
            `Bo oi com V = min(${p["vout"]}, max(v(in,com) - ${p["dropout"]}, 0))`,
            "Ro oi out 0.1",
            ".ends",
          ].join("\n"),
        ],
        notes: [],
      };
    },
  },
  {
    id: "led",
    label: "LED (forward voltage)",
    description: "A diode that drops the forward voltage at 10 mA (default 2 V, red). Ignores light output, colour and reverse breakdown.",
    prefixes: ["D", "LED"],
    hints: [/led/i],
    ports: [
      { name: "a", description: "anode", match: (p) => /^a(node)?$/i.test(p.name) || p.number === "2" },
      { name: "k", description: "cathode", match: (p) => /^k|^c(athode)?$/i.test(p.name) || p.number === "1" },
    ],
    params: [
      { name: "vf", default: "2", unit: "V", description: "forward voltage at 10 mA" },
      { name: "n", default: "2", description: "emission coefficient" },
    ],
    spice(name, [a, k], p) {
      const vf = Number(p["vf"]), nn = Number(p["n"]);
      const is = Number.isFinite(vf) && Number.isFinite(nn) ? 0.01 / Math.exp(vf / (nn * VT)) : 1e-18;
      const m = `zhinu_led_${n(name)}`;
      return { lines: [`${name.startsWith("D") ? name : `D${name}`} ${a} ${k} ${m}`], models: [`.model ${m} D(is=${is.toExponential(4)} n=${nn} rs=2)`], notes: [] };
    },
  },
  {
    id: "diode",
    label: "Diode (generic silicon)",
    description: "ngspice's default silicon diode (about 0.6–0.7 V forward). Ignores reverse recovery, breakdown (Zeners) and ratings.",
    prefixes: ["D"],
    hints: [/diode|1n4|1n9|bat[-_ ]?\d|schottky/i],
    ports: [
      { name: "a", description: "anode", match: (p) => /^a(node)?$/i.test(p.name) || p.number === "2" },
      { name: "k", description: "cathode", match: (p) => /^k|^c(athode)?$/i.test(p.name) || p.number === "1" },
    ],
    params: [],
    spice(name, [a, k]) {
      const m = `zhinu_d_${n(name)}`;
      return { lines: [`${name.startsWith("D") ? name : `D${name}`} ${a} ${k} ${m}`], models: [`.model ${m} D`], notes: [] };
    },
  },
  ...(["npn", "pnp"] as const).map(
    (kind): StandIn => ({
      id: kind,
      label: `${kind.toUpperCase()} transistor (generic)`,
      description: "A Gummel-Poon BJT with gain (β) 100 and ngspice's other defaults. Fine for switching and biasing sketches; ignores ratings and speed.",
      prefixes: ["Q"],
      hints: [kind === "npn" ? /npn|2n2222|2n3904|bc54|bc33|s8050/i : /pnp|2n2907|2n3906|bc55|bc32|s8550/i],
      ports: [
        { name: "c", description: "collector", match: has(/^c(ollector)?$/i) },
        { name: "b", description: "base", match: has(/^b(ase)?$/i) },
        { name: "e", description: "emitter", match: has(/^e(mitter)?$/i) },
      ],
      params: [{ name: "bf", default: "100", description: "current gain β" }],
      spice(name, [c, b, e], p) {
        const m = `zhinu_${kind}_${n(name)}`;
        return { lines: [`${name.startsWith("Q") ? name : `Q${name}`} ${c} ${b} ${e} ${m}`], models: [`.model ${m} ${kind.toUpperCase()}(bf=${p["bf"]})`], notes: [] };
      },
    }),
  ),
  ...(["nmos", "pmos"] as const).map(
    (kind): StandIn => ({
      id: kind,
      label: `${kind === "nmos" ? "N" : "P"}-channel MOSFET (generic)`,
      description: "A three-pin power MOSFET (ngspice VDMOS, with its body diode): threshold 2 V, transconductance 0.5 A/V². Ignores capacitances and ratings.",
      prefixes: ["Q", "M"],
      hints: [kind === "nmos" ? /n.?mos|n.?channel|2n7000|bss138|irlz|irf[^9]|ao34/i : /p.?mos|p.?channel|irf9|ao34[01]|si23/i],
      ports: [
        { name: "d", description: "drain", match: has(/^d(rain)?$/i) },
        { name: "g", description: "gate", match: has(/^g(ate)?$/i) },
        { name: "s", description: "source", match: has(/^s(ource)?$/i) },
      ],
      params: [
        { name: "vto", default: kind === "nmos" ? "2" : "-2", unit: "V", description: "threshold voltage" },
        { name: "kp", default: "0.5", unit: "A/V²", description: "transconductance" },
      ],
      spice(name, [d, g, s], p) {
        const m = `zhinu_${kind}_${n(name)}`;
        return { lines: [`${name.startsWith("M") ? name : `M${name}`} ${d} ${g} ${s} ${m}`], models: [`.model ${m} VDMOS(${kind === "pmos" ? "pchan " : ""}vto=${p["vto"]} kp=${p["kp"]})`], notes: [] };
      },
    }),
  ),
  {
    id: "pot",
    label: "Potentiometer",
    description: "Two resistors split at the wiper position (0 = at pin 1, 1 = at pin 3).",
    prefixes: ["RV", "VR", "R"],
    hints: [/pot|trim/i],
    ports: [
      { name: "a", description: "end 1", match: numbered("1") },
      { name: "w", description: "wiper", match: numbered("2") },
      { name: "b", description: "end 3", match: numbered("3") },
    ],
    params: [
      { name: "r", default: "10k", unit: "Ω", description: "total resistance" },
      { name: "position", default: "0.5", description: "wiper position, 0 to 1" },
    ],
    spice(name, [a, w, b], p) {
      const pos = Math.min(1, Math.max(0, Number(p["position"]) || 0.5));
      return { lines: [`R${n(name)}_a ${a} ${w} {max(${p["r"]}*${pos}, 1m)}`, `R${n(name)}_b ${w} ${b} {max(${p["r"]}*${1 - pos}, 1m)}`], models: [], notes: [] };
    },
  },
  {
    id: "crystal",
    label: "Quartz crystal (Butterworth–Van Dyke)",
    description:
      "The usual crystal equivalent circuit: a series motional arm (ESR, Lm, Cm) with the holder capacitance C0 across it. The frequency is read from the value (e.g. \"16MHz\"); Lm is worked out so the crystal resonates there with its load capacitance CL. Defaults for ESR, C0 and Cm are typical values (FITTED), not this part's: take them from its datasheet. Ignores overtones, drive level and temperature.",
    prefixes: ["Y", "X", "XTAL"],
    hints: [/crystal|xtal|quartz|resonator/i],
    ports: [
      { name: "a", description: "one side", match: numbered("1") },
      { name: "b", description: "other side", match: (p) => (p.number === "2" || p.number === "3") && !/gnd/i.test(p.name) },
    ],
    params: [
      { name: "freq", default: "16Meg", unit: "Hz", description: "nominal frequency (at the load capacitance CL, when CL is given)" },
      { name: "esr", default: "40", unit: "Ω", description: "equivalent series resistance (motional R)" },
      { name: "c0", default: "3p", unit: "F", description: "shunt (holder) capacitance" },
      { name: "cm", default: "10f", unit: "F", description: "motional capacitance" },
      { name: "cl", default: "0", unit: "F", description: "load capacitance the frequency is specified at (0: series resonant)" },
    ],
    defaultsFor(value, fields) {
      const f = frequencyOf(value, fields);
      const out: Record<string, string> = {};
      if (f !== undefined) out["freq"] = spiceSi(f);
      // FITTED: tuning-fork watch crystals (≈32 kHz) have far higher ESR and smaller C0, Cm than AT-cut MHz crystals.
      if (f !== undefined && f < 200e3) Object.assign(out, { esr: "50k", c0: "1.5p", cm: "3f", cl: "12.5p" });
      return out;
    },
    spice(name, [a, b], p) {
      const f = siNumber(p["freq"]!), cm = siNumber(p["cm"]!), c0 = siNumber(p["c0"]!), cl = siNumber(p["cl"] ?? "0") ?? 0;
      if (f === undefined || cm === undefined || c0 === undefined || !(f > 0) || !(cm > 0)) throw new Error("crystal needs freq and cm as positive numbers");
      // With a load capacitance, the labelled frequency is the load resonance: fL = fs·(1 + Cm / (2·(C0 + CL))).
      const fs = cl > 0 ? f / (1 + cm / (2 * (c0 + cl))) : f;
      const lm = 1 / ((2 * Math.PI * fs) ** 2 * cm);
      const sub = `zhinu_xtal_${n(name)}`;
      return {
        lines: [`${name} ${a} ${b} ${sub}`],
        models: [
          [
            `.subckt ${sub} a b`,
            `* Zhinü stand-in: crystal, Butterworth-Van Dyke model (series resonance ${spiceSi(fs)}Hz)`,
            `Rm a m1 ${p["esr"]}`,
            `Lm m1 m2 ${lm.toExponential(6)}`,
            `Cm m2 b ${p["cm"]}`,
            `C0 a b ${p["c0"]}`,
            ".ends",
          ].join("\n"),
        ],
        notes: [],
      };
    },
  },
  {
    id: "oscillator",
    label: "Clock oscillator (square wave)",
    description:
      "A packaged oscillator as a square wave on its output at the part's frequency (read from the value or a Frequency field), swinging from ground to its supply pin (or to vhigh when the supply pin isn't wired), with a 50 % duty cycle and a short rise time. Stops (output low) when an enable pin is wired and low. Ignores start-up time, jitter, current draw and load drive.",
    prefixes: ["Y", "X", "U", "OSC"],
    hints: [/oscillat|\bxo\d|^xo|[:_ ]xo|tcxo|vcxo|ocxo|\bosc|clock/i],
    ports: [
      { name: "out", description: "clock output", match: (p) => /^(out|output|clk|clkout|~?q|fout)$/i.test(p.name) || p.type === "output" },
      { name: "gnd", description: "ground", match: has(/^(gnd|vss|0v|com)$/i) },
      { name: "vcc", description: "supply", match: has(/^(v\+|vcc|vdd|v|vs|\+v)$/i), optional: true },
      { name: "en", description: "enable / output enable", match: has(/^(en|oe|st|e\/d|~?oe|~?st|~?en|tri)$/i), optional: true },
    ],
    params: [
      { name: "freq", default: "1Meg", unit: "Hz", description: "output frequency" },
      { name: "vhigh", default: "3.3", unit: "V", description: "high level when the supply pin isn't wired" },
      { name: "rise", default: "5n", unit: "s", description: "rise and fall time" },
    ],
    defaultsFor(value, fields) {
      const f = frequencyOf(value, fields);
      return f !== undefined ? { freq: spiceSi(f) } : ({} as Record<string, string>);
    },
    spice(name, [out, gnd, vcc, en], p) {
      const f = siNumber(p["freq"]!), rise = siNumber(p["rise"]!) ?? 5e-9;
      if (f === undefined || !(f > 0)) throw new Error("oscillator needs freq as a positive number");
      const per = 1 / f;
      const tr = Math.min(rise, per / 20);
      const sub = `zhinu_osc_${n(name)}`;
      const ports = ["out", "com", ...(vcc !== undefined ? ["vcc"] : []), ...(en !== undefined ? ["en"] : [])];
      const high = vcc !== undefined ? "v(vcc,com)" : String(p["vhigh"]);
      const enable = en !== undefined ? ` * u(v(en,com) - 0.5*${vcc !== undefined ? "v(vcc,com)" : String(p["vhigh"])})` : "";
      return {
        lines: [`${name} ${[out, gnd, ...(vcc !== undefined ? [vcc] : []), ...(en !== undefined ? [en] : [])].join(" ")} ${sub}`],
        models: [
          [
            `.subckt ${sub} ${ports.join(" ")}`,
            `* Zhinü stand-in: clock oscillator, ${spiceSi(f)}Hz square wave`,
            `Vclk clk 0 PULSE(0 1 0 ${tr.toExponential(3)} ${tr.toExponential(3)} ${(per / 2 - tr).toExponential(6)} ${per.toExponential(6)})`,
            `Bo oi com V = v(clk) * ${high}${enable}`,
            "Ro oi out 10",
            ...(vcc !== undefined ? ["Rq vcc com 10k"] : []),
            ".ends",
          ].join("\n"),
        ],
        notes: vcc === undefined ? [`${name}: supply pin not wired, so the stand-in oscillator swings to ${p["vhigh"]} V`] : [],
      };
    },
  },
  {
    id: "short",
    label: "Short (wire link)",
    description: "A 1 mΩ link between two pins: for jumpers, fuses, ferrite beads and solder bridges.",
    prefixes: ["JP", "F", "FB", "L", "SJ"],
    hints: [/jumper|fuse|ferrite|bead|link|solder/i],
    ports: [
      { name: "a", description: "one side", match: numbered("1") },
      { name: "b", description: "other side", match: numbered("2") },
    ],
    params: [],
    spice(name, [a, b]) {
      return { lines: [`R${n(name)}_link ${a} ${b} 1m`], models: [], notes: [] };
    },
  },
];

export const standIns: readonly StandIn[] = STAND_INS;

const SI: Record<string, number> = { f: 1e-15, p: 1e-12, n: 1e-9, u: 1e-6, "µ": 1e-6, m: 1e-3, k: 1e3, meg: 1e6, g: 1e9, t: 1e12 };

/** "16Meg", "10f", "4.7k", "1e-12" → number (SPICE suffixes; "M" alone is milli, like SPICE). */
export function siNumber(text: string): number | undefined {
  const m = text.trim().match(/^([-+]?\d*\.?\d+(?:e[-+]?\d+)?)\s*(meg|[fpnuµmkgt])?/i);
  if (!m) return undefined;
  const v = Number(m[1]) * (m[2] ? SI[m[2].toLowerCase()]! : 1);
  return Number.isFinite(v) ? v : undefined;
}

/** A number in SPICE notation, short: 16000000 → "16Meg", 3e-15 → "3f". */
export function spiceSi(v: number): string {
  if (v === 0) return "0";
  const steps: [number, string][] = [[1e12, "T"], [1e9, "G"], [1e6, "Meg"], [1e3, "k"], [1, ""], [1e-3, "m"], [1e-6, "u"], [1e-9, "n"], [1e-12, "p"], [1e-15, "f"]];
  const a = Math.abs(v);
  const [k, s] = steps.find(([k]) => a >= k * 0.9999) ?? steps[steps.length - 1]!;
  return `${Number((v / k).toPrecision(6))}${s}`;
}

/**
 * A part's frequency from a Frequency field or its value: "16MHz",
 * "32.768kHz", "XO32 1MHz", "8M" (on a crystal, M means MHz). Undefined when none.
 */
export function frequencyOf(value: string, fields: Record<string, string> = {}): number | undefined {
  const field = Object.entries(fields).find(([k]) => /^(freq|frequency|f)$/i.test(k))?.[1];
  for (const text of [field, value]) {
    if (!text) continue;
    const hz = text.match(/(\d+(?:[.,]\d+)?)\s*([kmg]?)\s*hz/i);
    if (hz) return Number(hz[1]!.replace(",", ".")) * ({ "": 1, k: 1e3, m: 1e6, g: 1e9 } as Record<string, number>)[hz[2]!.toLowerCase()]!;
    const bare = text.match(/(?:^|[\s_])(\d+(?:\.\d+)?)\s*(k|m|meg|g)(?:$|[\s_])/i);
    if (bare) return Number(bare[1]) * ({ k: 1e3, m: 1e6, meg: 1e6, g: 1e9 } as Record<string, number>)[bare[2]!.toLowerCase()]!;
  }
  return undefined;
}

/** A stand-in's parameters for a part: defaults, then what the part says (value, fields), then what was picked. */
export function standInParams(s: StandIn, value: string, fields: Record<string, string>, picked: Record<string, string> = {}): Record<string, string> {
  return { ...Object.fromEntries(s.params.map((p) => [p.name, p.default])), ...(s.defaultsFor?.(value, fields) ?? {}), ...Object.fromEntries(Object.entries(picked).filter(([k]) => s.params.some((p) => p.name === k))) };
}

export const standInById = (id: string) => STAND_INS.find((s) => s.id === id);

/** Stand-ins that probably fit a part, best first (by its prefix, library id and value). */
export function suggestStandIns(ref: string, libId: string, value: string, pinCount: number): string[] {
  // Nothing here stands in for a motor, whatever its Value speaks of ("Motor and LED").
  if (isDcMotor({ libId, fields: {} }, pinCount)) return [];
  const prefix = ref.match(/^[A-Za-z]+/)?.[0]?.toUpperCase() ?? "";
  const text = `${libId} ${value}`;
  // A battery by its symbol or its BT is no diode, whatever its Value: "BAT 9V" reads like a BAT54.
  const symbol = libId.split(":").pop()!, battery = prefix === "BT" || (/batter(y|ies)/i.test(symbol) && !/diode|led|schottky/i.test(symbol));
  const scored = STAND_INS.map((s) => {
    let score = 0;
    if (s.hints.some((h) => h.test(text))) score += 2;
    // A crystal that is really an oscillator ("Crystal Clock Oscillator"): the oscillator wins.
    if (s.id === "crystal" && /oscillat|\bxo\d|[:_ ]xo/i.test(text)) score = 0;
    if (s.prefixes.includes(prefix)) score += 1;
    if (battery && (s.id === "diode" || s.id === "led")) score = 0;
    const required = s.ports.filter((p) => !p.optional).length;
    if (pinCount < required) score = 0;
    return { id: s.id, score };
  });
  // When the library id or value names a kind of part, only those fit (a prefix alone is a weak hint: Y is a crystal or an oscillator).
  const named = scored.some((s) => s.score >= 2);
  return scored.filter((s) => s.score >= (named ? 2 : 1)).sort((a, b) => b.score - a.score).map((s) => s.id);
}

/**
 * The stand-in Zhinü adds by itself when a run needs one (D0124): the best
 * suggestion, but only when the library id or value names that kind of part
 * (a prefix alone is a guess), and a supply only on a connector that says it
 * brings power (POWER, VIN, BATT, 12V…): a supply on a signal input or an
 * output would be wrong, so those stay out and the person is told.
 */
export function autoStandIn(ref: string, libId: string, value: string, pinCount: number): string | undefined {
  const id = suggestStandIns(ref, libId, value, pinCount)[0];
  if (!id) return undefined;
  const s = standInById(id)!;
  const text = `${libId} ${value}`;
  if (!s.hints.some((h) => h.test(text))) return undefined;
  if (id === "supply" && !/power|supply|batt|\bv(in|cc|dd|bat|bus)\b|\bdc\b|barrel|\d+(\.\d+)?\s*v\b|\+\d/i.test(value + " " + (libId.split(":").pop() ?? ""))) return undefined;
  return id;
}
