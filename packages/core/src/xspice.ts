/**
 * XSPICE in ngspice (D0510, batch 32 g12; D0130 steps 3 and 5): ngspice's **built-in** code models (the libraries
 * that come with ngspice and that its own `spinit` loads: digital.cm, analog.cm, xtradev.cm, xtraevt.cm, table.cm,
 * spice2poly.cm), their `A` element lines and `.model` cards, automatic bridges between digital pins and analog nets,
 * and ngspice's event output (`eprvcd`, a VCD file) as digital traces.
 *
 * KiCad 9.0.8 has no XSPICE marking of its own (read in eeschema/sim/): `SIM_MODEL::TYPE::XSPICE` (sim_model.cpp,
 * prefix "A") is never chosen from fields, and a library `.model x d_nand(…)` is read by
 * `SPICE_MODEL_PARSER::ReadTypeFromSpiceStrings` (spice_model_parser.cpp) as RAWSPICE, since `d_nand` isn't a type it
 * knows. A KiCad XSPICE part is therefore either a raw SPICE element (`Sim.Device=SPICE`, `Sim.Params` `type=A
 * model=<name> lib=<file>`, netlisted by `SPICE_GENERATOR_RAW_SPICE::ItemName / ItemPins`, sim_model_raw_spice.cpp: the
 * pins' nets in order, no brackets) or a `.subckt` whose inside holds `a` lines (KiCad's demo
 * simulation/up-down-counter). spice.ts netlists both as KiCad does. KiCad points ngspice's code-model input path at
 * the project folder (`NGSPICE::setCodemodelsInputPath`, ngspice.cpp), so `d_state` / `d_source` files are read from
 * there; Zhinü's runner does the same.
 *
 * Code models outside that set are refused: `codemodel` (loading a shared library) and the two built-in ones that
 * reach outside ngspice: `d_cosim` (dlopen of any library) and `d_process` (fork and exec of any program), both seen in
 * the strings of the installed digital.cm (ngspice-43, 2026-12-11).
 *
 * The port lists are FITTED to the ngspice manual's chapter on XSPICE code models (written from it, not read from
 * ngspice's ifspec files, which aren't installed here) and checked by running the ones Zhinü's starter entries use.
 *
 * Portable (D0019).
 */

/** Which kind of node a port takes: digital (event), analog, or real (event, xtraevt). */
export type XPortKind = "d" | "a" | "r";
export type XPortDir = "in" | "out" | "inout";
export interface XPort {
  name: string;
  kind: XPortKind;
  dir: XPortDir;
  /** A vector port: `[n1 n2 …]`. */
  vector?: boolean;
  /** May be NULL. */
  optional?: boolean;
}
export interface XModel {
  /** The code-model library ngspice loads it from. */
  lib: "digital" | "analog" | "xtradev" | "xtraevt" | "table" | "spice2poly";
  ports: XPort[];
  /** Parameters that name a file the model reads. */
  files?: string[];
  /** At DC its analog ports conduct to each other (a switch, a diode, a core); otherwise its analog outputs drive (to ground) and its inputs don't load. */
  conducts?: boolean;
  /** In words, for the agent's tool text and lists. */
  what: string;
}

const P = (name: string, kind: XPortKind, dir: XPortDir, more: Partial<XPort> = {}): XPort => ({ name, kind, dir, ...more });
const dIn = (n: string, o: Partial<XPort> = {}) => P(n, "d", "in", o);
const dOut = (n: string, o: Partial<XPort> = {}) => P(n, "d", "out", o);
const aIn = (n: string, o: Partial<XPort> = {}) => P(n, "a", "in", o);
const aOut = (n: string, o: Partial<XPort> = {}) => P(n, "a", "out", o);
const gate = (what: string): XModel => ({ lib: "digital", ports: [dIn("in", { vector: true }), dOut("out")], what });
const flop = (what: string, inputs: string[]): XModel => ({
  lib: "digital",
  ports: [...inputs.map((i) => dIn(i)), dIn("set", { optional: true }), dIn("reset", { optional: true }), dOut("out"), dOut("Nout", { optional: true })],
  what,
});

/** ngspice's built-in code models (D0510): every one an `A` line may name. Anything else is refused. */
export const XSPICE_MODELS: Record<string, XModel> = {
  // digital.cm: bridges
  adc_bridge: { lib: "digital", ports: [aIn("in", { vector: true }), dOut("out", { vector: true })], what: "analog → digital bridge (in_low, in_high)" },
  dac_bridge: { lib: "digital", ports: [dIn("in", { vector: true }), aOut("out", { vector: true })], what: "digital → analog bridge (out_low, out_high, out_undef, t_rise, t_fall)" },
  bidi_bridge: { lib: "digital", ports: [P("knode", "a", "inout", { vector: true }), P("dnode", "d", "inout", { vector: true })], what: "bidirectional bridge" },
  // digital.cm: gates
  d_buffer: { lib: "digital", ports: [dIn("in"), dOut("out")], what: "buffer" },
  d_inverter: { lib: "digital", ports: [dIn("in"), dOut("out")], what: "inverter (NOT)" },
  d_and: gate("AND gate"),
  d_nand: gate("NAND gate"),
  d_or: gate("OR gate"),
  d_nor: gate("NOR gate"),
  d_xor: gate("XOR gate"),
  d_xnor: gate("XNOR gate"),
  d_tristate: { lib: "digital", ports: [dIn("in"), dIn("enable"), dOut("out")], what: "tri-state buffer" },
  d_open_c: { lib: "digital", ports: [dIn("in"), dOut("out")], what: "open-collector buffer" },
  d_open_e: { lib: "digital", ports: [dIn("in"), dOut("out")], what: "open-emitter buffer" },
  d_pullup: { lib: "digital", ports: [dOut("out")], what: "digital pull-up (logic 1)" },
  d_pulldown: { lib: "digital", ports: [dOut("out")], what: "digital pull-down (logic 0)" },
  // digital.cm: flip-flops and latches
  d_dff: flop("D flip-flop", ["data", "clk"]),
  d_jkff: flop("JK flip-flop", ["j", "k", "clk"]),
  d_tff: flop("toggle flip-flop", ["t", "clk"]),
  d_srff: flop("SR flip-flop", ["s", "r", "clk"]),
  d_dlatch: flop("D latch", ["data", "enable"]),
  d_srlatch: flop("SR latch", ["s", "r", "enable"]),
  // digital.cm: larger blocks
  d_state: { lib: "digital", ports: [dIn("in", { vector: true }), dIn("clk"), dIn("reset", { optional: true }), dOut("out", { vector: true })], files: ["state_file"], what: "state machine (from a state file)" },
  d_source: { lib: "digital", ports: [dOut("out", { vector: true })], files: ["input_file"], what: "digital vector source (from a file)" },
  d_fdiv: { lib: "digital", ports: [dIn("freq_in"), dOut("freq_out")], what: "frequency divider" },
  d_ram: { lib: "digital", ports: [dIn("data_in", { vector: true }), dOut("data_out", { vector: true }), dIn("address", { vector: true }), dIn("write_en"), dIn("select", { vector: true })], what: "RAM" },
  d_lut: { lib: "digital", ports: [dIn("in", { vector: true }), dOut("out")], what: "look-up table (table_values)" },
  d_genlut: { lib: "digital", ports: [dIn("in", { vector: true }), dOut("out", { vector: true }), dIn("enable", { vector: true, optional: true })], what: "general look-up table" },
  d_osc: { lib: "digital", ports: [aIn("cntl_in"), dOut("out")], what: "controlled digital oscillator" },
  d_pwm: { lib: "digital", ports: [aIn("cntl_in"), dOut("out")], what: "controlled digital PWM" },
  // xtraevt.cm: real-valued event nodes
  d_to_real: { lib: "xtraevt", ports: [dIn("in"), dIn("enable", { optional: true }), P("out", "r", "out")], what: "digital → real" },
  real_delay: { lib: "xtraevt", ports: [P("in", "r", "in"), dIn("clk"), P("out", "r", "out")], what: "real delay" },
  real_gain: { lib: "xtraevt", ports: [P("in", "r", "in"), P("out", "r", "out")], what: "real gain" },
  real_to_v: { lib: "xtraevt", ports: [P("in", "r", "in"), aOut("out")], what: "real → analog voltage" },
  // analog.cm: behavioural analog
  gain: { lib: "analog", ports: [aIn("in"), aOut("out")], what: "gain" },
  summer: { lib: "analog", ports: [aIn("in", { vector: true }), aOut("out")], what: "summer" },
  mult: { lib: "analog", ports: [aIn("in", { vector: true }), aOut("out")], what: "multiplier" },
  divide: { lib: "analog", ports: [aIn("num"), aIn("den"), aOut("out")], what: "divider" },
  limit: { lib: "analog", ports: [aIn("in"), aOut("out")], what: "limiter" },
  climit: { lib: "analog", ports: [aIn("in"), aIn("cntl_upper"), aIn("cntl_lower"), aOut("out")], what: "controlled limiter" },
  pwl: { lib: "analog", ports: [aIn("in"), aOut("out")], what: "piecewise-linear transfer" },
  filesource: { lib: "analog", ports: [aOut("out", { vector: true })], files: ["file"], what: "waveform from a file" },
  int: { lib: "analog", ports: [aIn("in"), aOut("out")], what: "integrator" },
  d_dt: { lib: "analog", ports: [aIn("in"), aOut("out")], what: "differentiator" },
  s_xfer: { lib: "analog", ports: [aIn("in"), aOut("out")], what: "s-domain transfer function" },
  slew: { lib: "analog", ports: [aIn("in"), aOut("out")], what: "slew-rate limiter" },
  hyst: { lib: "analog", ports: [aIn("in"), aOut("out")], what: "hysteresis" },
  ilimit: { lib: "analog", ports: [aIn("in"), aIn("pos_pwr"), aIn("neg_pwr"), aOut("out")], what: "current limiter" },
  sine: { lib: "analog", ports: [aIn("cntl_in"), aOut("out")], what: "controlled sine oscillator" },
  triangle: { lib: "analog", ports: [aIn("cntl_in"), aOut("out")], what: "controlled triangle oscillator" },
  square: { lib: "analog", ports: [aIn("cntl_in"), aOut("out")], what: "controlled square oscillator" },
  oneshot: { lib: "analog", ports: [aIn("clk"), aIn("cntl_in"), aIn("clear"), aOut("out")], what: "one-shot" },
  // xtradev.cm: devices (their analog ports conduct)
  aswitch: { lib: "xtradev", ports: [aIn("cntl_in"), aOut("out")], conducts: true, what: "analog switch" },
  zener: { lib: "xtradev", ports: [P("z", "a", "inout")], conducts: true, what: "Zener diode" },
  core: { lib: "xtradev", ports: [aIn("in"), aOut("out")], conducts: true, what: "magnetic core" },
  lcouple: { lib: "xtradev", ports: [P("l", "a", "inout"), P("mmf_out", "a", "inout")], conducts: true, what: "inductive coupling" },
  capacitor: { lib: "xtradev", ports: [P("cap", "a", "inout")], conducts: true, what: "capacitor" },
  inductor: { lib: "xtradev", ports: [P("ind", "a", "inout")], conducts: true, what: "inductor" },
  memristor: { lib: "xtradev", ports: [P("memris", "a", "inout")], conducts: true, what: "memristor" },
  potentiometer: { lib: "xtradev", ports: [P("r0", "a", "inout"), P("wiper", "a", "inout"), P("r1", "a", "inout")], conducts: true, what: "potentiometer" },
  sidiode: { lib: "xtradev", ports: [P("ds", "a", "inout")], conducts: true, what: "simple diode" },
  pswitch: { lib: "xtradev", ports: [aIn("cntl_in"), aOut("out")], conducts: true, what: "switch" },
  cmeter: { lib: "xtradev", ports: [aIn("in"), aOut("out")], what: "capacitance meter" },
  lmeter: { lib: "xtradev", ports: [aIn("in"), aOut("out")], what: "inductance meter" },
  // table.cm
  table2d: { lib: "table", ports: [aIn("inx"), aIn("iny"), aOut("out")], files: ["file"], what: "2-D table (from a file)" },
  table3d: { lib: "table", ports: [aIn("inx"), aIn("iny"), aIn("inz"), aOut("out")], files: ["file"], what: "3-D table (from a file)" },
  spice2poly: { lib: "spice2poly", ports: [aIn("in", { vector: true }), aOut("out")], conducts: true, what: "POLY source (ngspice's own translation)" },
};

/** Built-in code models that reach outside ngspice: refused everywhere (D0510). */
export const XSPICE_REFUSED: Record<string, string> = {
  d_cosim: "d_cosim loads a shared library (co-simulation): not allowed here (to run Verilog, give a part its file: Model on the part's card, or set_verilog)",
  d_process: "d_process starts an outside program: not allowed",
};

const DIGITAL_RE = /^d_|^adc_bridge$|^dac_bridge$|^bidi_bridge$/;
/** A built-in digital (event-driven) model? */
export const isDigitalModel = (type: string) => DIGITAL_RE.test(type.toLowerCase()) && !!XSPICE_MODELS[type.toLowerCase()];

/** `.model <name> <type>` cards in SPICE text (lower-case name → lower-case type). */
export function modelTypes(text: string, into = new Map<string, string>()): Map<string, string> {
  for (const m of text.replace(/\r/g, "").matchAll(/^[ \t]*\.model[ \t]+(\S+)[ \t]+([A-Za-z_][\w]*)/gim)) {
    const name = m[1]!.toLowerCase();
    if (!into.has(name)) into.set(name, m[2]!.toLowerCase());
  }
  return into;
}

/** One connection of an `A` line's port: its nodes (a differential `(a b)` gives two) and whether it was NULL. */
export interface AConn {
  port: XPort;
  /** One entry per vector element (one for a scalar port); each holds its node names (lower-case as written). */
  nodes: string[][];
}

/**
 * An `A` line read against its model (ngspice manual, XSPICE element syntax): `aname conn… model`, a connection being
 * `[ … ]` for a vector port, an optional `%d`/`%v`/`%vd`/`%gd`… type before a node or a `(a b)` pair, `~` (inverted
 * digital input) before a node, or `NULL`. Undefined when it doesn't fit the model's ports (e.g. KiCad's raw element
 * written without brackets), so callers treat it as unknown.
 */
export function parseALine(line: string, types: Map<string, string>): { name: string; model: string; type: string; conns: AConn[] } | undefined {
  const toks = line.replace(/([[\]()])/g, " $1 ").trim().split(/\s+/);
  if (toks.length < 3 || !/^a/i.test(toks[0]!)) return undefined;
  // The model name is the last token that isn't a parameter (A lines carry none in ngspice; tolerate trailing k=v).
  let end = toks.length - 1;
  while (end > 0 && toks[end]!.includes("=")) end--;
  const model = toks[end]!.toLowerCase();
  const type = types.get(model);
  const spec = type ? XSPICE_MODELS[type] : undefined;
  if (!type || !spec) return undefined;
  let i = 1;
  const one = (): string[] | undefined => {
    if (toks[i]?.startsWith("%")) i++;
    const t = toks[i];
    if (t === undefined || i >= end) return undefined;
    if (t === "(") {
      const out: string[] = [];
      i++;
      while (i < end && toks[i] !== ")") out.push(toks[i++]!.replace(/^~/, "").toLowerCase());
      if (toks[i] !== ")") return undefined;
      i++;
      return out;
    }
    if (t === "[" || t === "]" || t === ")") return undefined;
    i++;
    return /^null$/i.test(t) ? [] : [t.replace(/^~/, "").toLowerCase()];
  };
  const conns: AConn[] = [];
  for (const port of spec.ports) {
    if (port.vector) {
      if (toks[i]?.startsWith("%")) i++;
      if (toks[i] !== "[") {
        // A vector port written NULL
        if (port.optional && /^null$/i.test(toks[i] ?? "")) {
          i++;
          conns.push({ port, nodes: [] });
          continue;
        }
        return undefined;
      }
      i++;
      const nodes: string[][] = [];
      while (i < end && toks[i] !== "]") {
        const n = one();
        if (!n) return undefined;
        nodes.push(n);
      }
      if (toks[i] !== "]") return undefined;
      i++;
      conns.push({ port, nodes });
    } else {
      const n = one();
      if (!n) return undefined;
      conns.push({ port, nodes: [n] });
    }
  }
  if (i !== end) return undefined;
  return { name: toks[0]!, model, type, conns };
}

/** Nodes of a parsed A line by kind: digital (and real) nodes, analog nodes it drives, analog nodes it only reads, and whether analog ones conduct together. */
export function aLineNodes(p: NonNullable<ReturnType<typeof parseALine>>): { digital: string[]; driven: string[]; read: string[]; conducts: boolean } {
  const spec = XSPICE_MODELS[p.type]!;
  const out = { digital: [] as string[], driven: [] as string[], read: [] as string[], conducts: !!spec.conducts };
  for (const c of p.conns) {
    const ns = c.nodes.flat();
    if (c.port.kind !== "a") out.digital.push(...ns);
    else if (c.port.dir === "in") out.read.push(...ns);
    else out.driven.push(...ns);
  }
  return out;
}

// ---------- Safety (D0122's rules for agent text; D0510) ----------

/**
 * SPICE text as ngspice reads it before parsing (inpcom.c, inp_readall → inp_stripcomments_deck and the `+`
 * continuation join): `*` comment lines and blank lines dropped, a `;` and what follows it removed, `+` lines joined
 * onto the line before. `line` is the 0-based physical line a logical line starts on. Safety checks read these, so a
 * `.model` split over `+` lines is seen whole (D0510 review).
 */
export function spiceLogicalLines(text: string): { text: string; line: number }[] {
  const out: { text: string; line: number }[] = [];
  text.replace(/\r/g, "").split("\n").forEach((raw, i) => {
    const l = raw.replace(/;.*$/, "").trim();
    if (!l || l.startsWith("*")) return;
    if (l.startsWith("+") && out.length) out[out.length - 1]!.text += ` ${l.slice(1).trim()}`;
    else out.push({ text: l, line: i });
  });
  return out;
}

/**
 * Why a raw line is an ngspice command although it looks like a comment (undefined: it isn't). ngspice runs a line that
 * starts `*#` as a command anywhere in a deck, an included file too (ngspice 47 src/frontend/inp.c, inp_spsource:
 * `commands || prefix("*#", dd->line)`), and a line starting `##` becomes `*#` (inpcom.c, inp_stripcomments_line), after
 * a byte order mark was dropped (inpcom.c, inp_read). Seen with ngspice 47: `*#shell …` in a model ran the shell
 * (batch 43 l1). A banner (`*#####`) names no command and stays a comment. `*ng_script` as a file's first line makes
 * every line a command (inpcom.c, inp_read).
 */
export function commandComment(raw: string): string | undefined {
  const l = raw.replace(/^[\s\uFEFF]+/, "");
  if (/^[*#]#/.test(l) && /[A-Za-z0-9_$`!./]/.test(l)) return "a comment starting *# (or ##) is a command to ngspice";
  if (/^\*\s*ng_script/i.test(l)) return "*ng_script makes ngspice run every line as a command";
  return undefined;
}

/**
 * A line that starts or ends a `.control` block, as ngspice decides it: by its first letters only, so `.controlled`
 * starts one too (ngspice 47 src/frontend/inp.c, inp_spsource: `ciprefix(".control", …)`, `ciprefix(".endc", …)`; seen to
 * run the block's commands). Only leading spaces and tabs are dropped before (inpcom.c, readline), so another blank before
 * `.endc` doesn't end the block; `startsControl` allows any, to be on the safe side. Give `endsControl` the raw line.
 */
export const startsControl = (line: string): boolean => /^\s*\.control/i.test(line);
export const endsControl = (line: string): boolean => /^[ \t]*\.endc/i.test(line);

const PLAIN_FILE = /^[\w][\w.+-]{0,100}$/;

/**
 * Why this SPICE text's XSPICE use can't run (undefined: fine): a `.model` of a code model that isn't built in, one of
 * the refused ones (d_cosim, d_process), or a file parameter that isn't a plain file name (a code model reads it from
 * the run's folder or the cell's: never a path).
 */
export function xspiceRisk(text: string): string | undefined {
  for (const { text: l } of spiceLogicalLines(text)) {
    if (/^codemodel\b/i.test(l)) return "\"codemodel\" isn't allowed: only ngspice's built-in code models (no outside libraries)";
    const m = l.match(/^\.model\s+\S+\s+([A-Za-z_]\w*)\s*(.*)$/i);
    if (!m) continue;
    const type = m[1]!.toLowerCase();
    if (XSPICE_REFUSED[type]) return XSPICE_REFUSED[type];
    const spec = XSPICE_MODELS[type];
    if (!spec) continue; // an ordinary SPICE model (D, NPN, NMOS…) or a name ngspice will report
    for (const f of spec.files ?? []) {
      const v = m[2]!.match(new RegExp(`\\b${f}\\s*=\\s*("[^"]*"|[^\\s)]+)`, "i"))?.[1]?.replace(/^"|"$/g, "");
      if (v !== undefined && !PLAIN_FILE.test(v)) return `${type} ${f}="${v}": only a plain file name (no folders), read from the simulation's own folder`;
    }
  }
  return undefined;
}

// ---------- Logic families and bridges (D0130 step 5) ----------

export interface LogicFamily {
  id: string;
  label: string;
  /** Input thresholds: absolute volts, or a fraction of the supply (`frac`). */
  vil: number;
  vih: number;
  vol: number;
  /** Output high: absolute, or `vohDrop` below the supply. */
  voh?: number;
  vohDrop?: number;
  frac?: boolean;
  /** Output rise and fall time (s). */
  t: number;
  /** Nominal supply (V) when the part's supply net has no DC source on it. */
  supply: number;
  /** Part numbers / values of the family. */
  match: RegExp;
}

/**
 * Typical input and output levels of common logic families. FITTED: written from the families' usual datasheet tables
 * (JEDEC-style levels), not read from a datasheet for the part; a part's own facts should win (D0130 step 5).
 */
export const LOGIC_FAMILIES: LogicFamily[] = [
  { id: "74hct", label: "74HCT", vil: 0.8, vih: 2.0, vol: 0, vohDrop: 0, t: 7e-9, supply: 5, match: /74(HCT|ACT|AHCT)\d/i },
  { id: "74hc", label: "74HC", vil: 0.3, vih: 0.7, vol: 0, vohDrop: 0, frac: true, t: 7e-9, supply: 5, match: /74(HC|AC|AHC)\d/i },
  { id: "74ls", label: "74LS", vil: 0.8, vih: 2.0, vol: 0.35, voh: 3.4, t: 10e-9, supply: 5, match: /74(LS|S|F|ALS)?\d{2,3}(?!\d)/i },
  { id: "74lvc", label: "74LVC", vil: 0.8, vih: 2.0, vol: 0, vohDrop: 0, t: 3e-9, supply: 3.3, match: /74(LVC|LV|AUC|AUP)\d|LVC1G|LVC2G/i },
  { id: "cmos4000", label: "CD4000 CMOS", vil: 0.3, vih: 0.7, vol: 0, vohDrop: 0, frac: true, t: 100e-9, supply: 5, match: /^(CD|HEF|MC1|TC|CD4)?4[05]\d\d(B|UB)?\b|CD4\d{3}|HEF4\d{3}|MC14\d{3}/i },
];

/** The FITTED default (D0130 step 5): CMOS at the net's supply, thresholds at 30 / 70 %. */
export const DEFAULT_FAMILY: LogicFamily = { id: "cmos", label: "CMOS (default)", vil: 0.3, vih: 0.7, vol: 0, vohDrop: 0, frac: true, t: 10e-9, supply: 5, match: /$^/ };

/** The family a part belongs to: its `Zhinu.Logic.Family` field, else its value, part number or symbol name. */
export function logicFamilyOf(fields: Record<string, string>, libId = ""): { family: LogicFamily; from: string } | undefined {
  const own = fields[LOGIC_FAMILY_FIELD]?.trim();
  if (own) {
    const f = LOGIC_FAMILIES.find((x) => x.id === own.toLowerCase() || x.label.toLowerCase() === own.toLowerCase()) ?? (own.toLowerCase() === "cmos" ? DEFAULT_FAMILY : undefined);
    if (f) return { family: f, from: `its ${LOGIC_FAMILY_FIELD} field (${own})` };
  }
  for (const [k, v] of [["MPN", fields["MPN"]], ["Value", fields["Value"]], ["symbol", libId.split(":").pop()]] as const) {
    if (!v) continue;
    const f = LOGIC_FAMILIES.find((x) => x.match.test(v));
    if (f) return { family: f, from: `its ${k} ${v}` };
  }
  return undefined;
}

/** A part's own logic family, when its value or part number doesn't say (D0510). */
export const LOGIC_FAMILY_FIELD = "Zhinu.Logic.Family";

export interface BridgeLevels {
  /** The family's input levels (guaranteed low / high), as its datasheet table gives them. */
  vil: number;
  vih: number;
  vol: number;
  voh: number;
  t: number;
  supply: number;
  /**
   * Where the adc bridge switches: the middle of VIL and VIH, in a band 1 % of their gap wide. A real input switches
   * at one point between its guaranteed levels; an adc bridge reads anything between its in_low and in_high as X, and
   * with the whole VIL–VIH band an RC oscillator locked up in X (the dac drives X at mid-supply, which reads back as X;
   * seen in ngspice-43, 2026-12-11).
   */
  switchAt: number;
}

export function bridgeLevels(f: LogicFamily, supply: number): BridgeLevels {
  const r = (v: number) => Math.round(v * 1e4) / 1e4;
  const vil = f.frac ? f.vil * supply : f.vil;
  const vih = f.frac ? f.vih * supply : f.vih;
  const voh = f.voh ?? supply - (f.vohDrop ?? 0);
  return { vil: r(vil), vih: r(vih), vol: r(f.vol), voh: r(voh), t: f.t, supply: r(supply), switchAt: r((vil + vih) / 2) };
}

const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
/** Half the adc bridge's X band: 0.5 % of the VIL–VIH gap (at least 1 mV). */
const band = (l: BridgeLevels) => Math.max(1e-3, Math.abs(l.vih - l.vil) * 0.005);
const sp = (v: number) => (v === 0 ? "0" : Math.abs(v) < 1e-3 ? v.toExponential(3).replace(/\.?0+e/, "e") : String(v));

/** The `.model` cards of a bridge pair at these levels (named by family and supply, so equal ones are shared). */
export function bridgeModels(familyId: string, l: BridgeLevels): { adc: string; dac: string; lines: string[] } {
  const tag = `${familyId}_${String(l.supply).replace(/\./g, "p").replace(/-/g, "m")}`;
  const adc = `zb_adc_${tag}`;
  const dac = `zb_dac_${tag}`;
  return {
    adc,
    dac,
    lines: [
      `.model ${adc} adc_bridge(in_low=${sp(r4(l.switchAt - band(l)))} in_high=${sp(r4(l.switchAt + band(l)))})`,
      `.model ${dac} dac_bridge(out_low=${sp(l.vol)} out_high=${sp(l.voh)} out_undef=${sp((l.vol + l.voh) / 2)} t_rise=${sp(l.t)} t_fall=${sp(l.t)})`,
    ],
  };
}

/** One bridge Zhinü added (run.json's `bridges`): where, which way, its levels and what they came from. */
export interface BridgeUse {
  /** The A element's name. */
  element: string;
  /** adc: analog net → digital input; dac: digital output → analog net. */
  dir: "adc" | "dac";
  /** The part and its pin. */
  ref: string;
  pin: string;
  net: string;
  /** The digital node on its digital side. */
  digitalNode: string;
  /** Other part pins that read the same bridge (an adc shared by inputs on one net). */
  alsoFor?: string[];
  family: string;
  levels: BridgeLevels;
  /** Which facts were used, in words ("its Value CD4011", "supply 5 V from V1 on VDD"). */
  used: string[];
  /** FITTED: no facts for the family or the supply. */
  fitted?: boolean;
}

// ---------- ngspice's event output (eprvcd → VCD) as digital traces ----------

/** One digital signal from a VCD: times (s) and levels "0" "1" "x" "z". */
export interface DigitalSignal {
  name: string;
  t: number[];
  v: ("0" | "1" | "x" | "z")[];
}

/** Per second (a divisor, so 100 ns reads back as exactly 1e-7). */
const PER_S: Record<string, number> = { s: 1, ms: 1e3, us: 1e6, ns: 1e9, ps: 1e12, fs: 1e15 };

/** The most that is read of one VCD file (chosen): a script may have written it (Q0095). */
export const VCD_MAX = { signals: 5000, changes: 4_000_000, words: 10_000_000 };

/**
 * A VCD file as ngspice's `eprvcd` writes it (1-bit wires; vectors read bit by bit as `b…`), once through. `said` hears
 * what was left out, in words.
 */
export function parseVcd(text: string, said?: string[]): DigitalSignal[] {
  const ids = new Map<string, DigitalSignal>();
  let mult = 1;
  let per = 1e12;
  let pos = 0, read = 0;
  /** The next word; none when there are too many, whatever they are for. */
  const next = (): string | undefined => {
    while (pos < text.length && text.charCodeAt(pos) <= 32) pos++;
    if (pos >= text.length || read > VCD_MAX.words || ++read > VCD_MAX.words) return undefined;
    const from = pos;
    while (pos < text.length && text.charCodeAt(pos) > 32) pos++;
    return text.slice(from, Math.min(pos, from + 10_000));
  };
  /** The words up to `$end`; the first few are all that is looked at. */
  const upToEnd = () => {
    const parts: string[] = [];
    for (let w = next(); w !== undefined && w !== "$end"; w = next()) if (parts.length < 8) parts.push(w);
    return parts;
  };
  let now = 0, changes = 0, more = 0;
  const set = (id: string, v: string) => {
    const s = ids.get(id);
    if (!s) return;
    const lv = (v.toLowerCase() === "u" ? "x" : v.toLowerCase()) as DigitalSignal["v"][number];
    if (!"01xz".includes(lv)) return;
    if (s.t.length && s.t[s.t.length - 1] === now) s.v[s.v.length - 1] = lv;
    else if (!s.v.length || s.v[s.v.length - 1] !== lv) (s.t.push(now), s.v.push(lv), changes++);
  };
  for (let t = next(); t !== undefined; t = next()) {
    if (changes >= VCD_MAX.changes) {
      read = Infinity;
      break;
    }
    if (t === "$timescale") {
      const m = upToEnd().join("").slice(0, 100).match(/^(\d+)(s|ms|us|ns|ps|fs)$/i);
      if (m) (mult = Number(m[1])), (per = PER_S[m[2]!.toLowerCase()]!);
    } else if (t === "$var") {
      // $var wire 1 ! name $end
      const parts = upToEnd();
      if (parts.length < 4) continue;
      if (ids.size < VCD_MAX.signals) ids.set(parts[2]!, { name: parts[3]!.slice(0, 500), t: [], v: [] });
      else more++;
    } else if (t.startsWith("$")) {
      if (t !== "$dumpvars" && t !== "$end") upToEnd();
    } else if (t.startsWith("#")) {
      now = (Number(t.slice(1)) * mult) / per;
    } else if (/^[01xzu]/i.test(t) && t.length > 1) {
      set(t.slice(1), t[0]!);
    } else if (/^b/i.test(t)) {
      const id = next();
      if (id !== undefined) set(id, t.slice(1).slice(-1));
    }
  }
  if (read > VCD_MAX.words) said?.push(`the digital signals change too often: they were read up to ${now} s`);
  if (more) said?.push(`only the first ${VCD_MAX.signals} digital signals were read, ${more} left out`);
  return [...ids.values()];
}

/** The trace a digital signal draws as (D0464 "steps"): y 1 high, 0 low, 0.5 for X and Z, with its levels kept. */
export function digitalTrace(s: DigitalSignal, name: string, end?: number): { name: string; x: number[]; y: number[]; kind: "steps"; logic: string } {
  const x = [...s.t];
  const v = [...s.v];
  if (end !== undefined && x.length && end > x[x.length - 1]!) (x.push(end), v.push(v[v.length - 1]!));
  return { name, x, y: v.map((c) => (c === "1" ? 1 : c === "0" ? 0 : 0.5)), kind: "steps", logic: v.join("") };
}

/** The ngspice commands that write the digital nodes after a transient (ngspice manual: eprvcd, ch. 13). */
export const eprvcdCommand = (nodes: string[], file: string) => `eprvcd ${nodes.filter(vcdSafeNode).join(" ")} > ${file}`;
/**
 * A node name that can go on an ngspice command line as it is (D0510 review): ngspice's command parser reads `;` as a
 * command break, and `$`, backquotes, quotes, `>`/`<` and spaces have meanings of their own there. A net named
 * `a;quit` would run a second command. Nodes outside these characters are left out of eprvcd (no digital trace).
 */
export const vcdSafeNode = (n: string) => /^[\w.#:/+-]+$/.test(n);

/** The run folder's digital result (D0510): ngspice's eprvcd output beside out.raw. */
export const DIGITAL_FILE = "digital.vcd";

/**
 * Buses among digital signals (D0510: "buses as value strips"): names that differ only in a trailing index (Q0 Q1 Q2,
 * D[0] D[1]) with at least two members, most significant bit first.
 */
export function digitalBuses(names: string[]): { name: string; members: string[] }[] {
  const groups = new Map<string, { i: number; n: string }[]>();
  for (const n of names) {
    const m = n.match(/^(.*?)(?:\[(\d+)\]|(\d+))(\)?)$/);
    if (!m) continue;
    const key = `${m[1]}${m[4]}`;
    const g = groups.get(key);
    if (g) g.push({ i: Number(m[2] ?? m[3]), n });
    else groups.set(key, [{ i: Number(m[2] ?? m[3]), n }]);
  }
  return [...groups.entries()]
    .filter(([, g]) => g.length >= 2)
    .map(([k, g]) => {
      const sorted = g.sort((a, b) => b.i - a.i);
      const base = k.replace(/\)$/, "");
      return { name: `${base}[${sorted[0]!.i}:${sorted[sorted.length - 1]!.i}]${k.endsWith(")") ? ")" : ""}`, members: sorted.map((x) => x.n) };
    });
}

/** A bus's value over time from its members (MSB first): hex text per change, "X" when any bit is x or z. */
export function busValues(members: { x: number[]; logic: string }[]): { t: number[]; v: string[] } {
  const times = [...new Set(members.flatMap((m) => m.x))].sort((a, b) => a - b);
  // The times only go up, so each member goes on from where it was.
  const now = members.map(() => -1);
  const at = (m: { x: number[]; logic: string }, j: number, t: number) => {
    let k = now[j]!;
    while (k + 1 < m.x.length && m.x[k + 1]! <= t) k++;
    now[j] = k;
    return k < 0 ? "x" : m.logic[k]!;
  };
  const out = { t: [] as number[], v: [] as string[] };
  for (const t of times) {
    const bits = members.map((m, j) => at(m, j, t));
    const v = bits.some((b) => b !== "0" && b !== "1") ? "X" : parseInt(bits.join(""), 2).toString(16).toUpperCase();
    if (out.v[out.v.length - 1] !== v) (out.t.push(t), out.v.push(v));
  }
  return out;
}
