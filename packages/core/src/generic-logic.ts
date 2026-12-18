/**
 * The generic library's logic parts and their model entries (D0510, batch 32 g12): gates (AND, OR, NAND, NOR, XOR,
 * NOT, Schmitt NOT), a D flip-flop and a 4-bit binary counter. Each has a **functional** entry (level functional,
 * language xspice: ngspice's built-in digital code models, bridged to analog nets by spice.ts) and the simple ones an
 * **electrical** entry too (a CMOS transistor-level subcircuit in the style of a CD4000 part, FITTED). A placed part
 * names its entry in `Zhinu.Sim.Model` (the electrical one where there is one); a config's rule (g9, Q0020's
 * `SpiceOptions.entries`) or the person can pick the other per part.
 *
 * Entries of a built-in library live in code, not in a folder: `genericModelEntries()` gives them to the netlister
 * the same way a knowledge base's `views/models/<entry>/` would (Q0020's shape, sidecar v2). They have no checks yet
 * and are unverified (`source.kind` library).
 *
 * Portable (D0019).
 */
import { modelEntryDocId } from "@zhinu/kb";
import { SIM_MODEL_KIND, SIM_MODEL_SCHEMA_VERSION, type SimModelDoc, type SimModelEntry } from "./sim-models.ts";

/** The generic library's name (library-stack.ts GENERIC_LIBRARY; repeated here to keep this file light). */
const LIB = "generic";

export interface LogicPart {
  name: string;
  title: string;
  /** IEC 60617 qualifying symbol drawn in the box ("&", "≥1", "=1", "1"). */
  label: string;
  /** Inverted output (a circle on it). */
  invert?: boolean;
  /** Symbol pins: number, name, side. */
  pins: { number: string; name: string; side: "in" | "out" | "vdd" | "vss" }[];
  /** Model ports, in subcircuit order (lower-case pin names). */
  ports: string[];
  functional: string;
  electrical?: string;
  keywords: string[];
  /**
   * Its package and footprint when it isn't a single gate's SOT-23-5 (D0206 rule 4: a generic part has a footprint per
   * package choice). Pin numbers are the package's.
   */
  package?: { name: string; footprint: string; description?: string };
}

const GATE_PINS = [
  { number: "1", name: "A", side: "in" as const },
  { number: "2", name: "B", side: "in" as const },
  { number: "4", name: "Y", side: "out" as const },
  { number: "5", name: "VDD", side: "vdd" as const },
  { number: "3", name: "VSS", side: "vss" as const },
];
const NOT_PINS = [
  { number: "2", name: "A", side: "in" as const },
  { number: "4", name: "Y", side: "out" as const },
  { number: "5", name: "VDD", side: "vdd" as const },
  { number: "3", name: "VSS", side: "vss" as const },
];

const FDELAY = "rise_delay=10n fall_delay=10n";
const fgate = (name: string, type: string) =>
  [
    `* Zhinü generic ${name.toUpperCase()}, functional: ngspice's built-in ${type} (XSPICE digital, D0510). Delays FITTED (10 ns).`,
    `.subckt zhinu_${name}_d a b y vdd vss`,
    `a1 [a b] y zhinu_${name}_m`,
    `.model zhinu_${name}_m ${type}(${FDELAY})`,
    ".ends",
  ].join("\n");

/** CMOS level-1 devices in the style of a CD4000 part at 5–15 V (FITTED: typical values, not from a datasheet). */
const CMOS_MODELS = [
  ".model zhinu_nmos_4000 nmos(level=1 vto=1.5 kp=40u lambda=0.02)",
  ".model zhinu_pmos_4000 pmos(level=1 vto=-1.5 kp=20u lambda=0.02)",
  ".model zhinu_dprot d(is=1e-14 rs=200)",
];
/** Input protection diodes and capacitance per input, a small load on the output (as a CD4000 part has; FITTED). */
const inputs = (names: string[]) => names.flatMap((n) => [`d${n}1 ${n} vdd zhinu_dprot`, `d${n}2 vss ${n} zhinu_dprot`, `c${n} ${n} vss 5p`]);

const NAND_E = [
  "* Zhinü generic NAND, electrical: CMOS transistor level in the style of a CD4011 gate (FITTED level-1 MOSFETs,",
  "* protection diodes, 5 pF inputs, 10 pF load). Slower than the functional entry, but analog at every node.",
  ".subckt zhinu_nand2_cmos a b y vdd vss",
  "mp1 y a vdd vdd zhinu_pmos_4000 w=20u l=5u",
  "mp2 y b vdd vdd zhinu_pmos_4000 w=20u l=5u",
  "mn1 y a n1 vss zhinu_nmos_4000 w=20u l=5u",
  "mn2 n1 b vss vss zhinu_nmos_4000 w=20u l=5u",
  ...inputs(["a", "b"]),
  "cy y vss 10p",
  ...CMOS_MODELS,
  ".ends",
].join("\n");
const NOR_E = [
  "* Zhinü generic NOR, electrical: CMOS transistor level in the style of a CD4001 gate (FITTED, as the NAND).",
  ".subckt zhinu_nor2_cmos a b y vdd vss",
  "mp1 n1 a vdd vdd zhinu_pmos_4000 w=40u l=5u",
  "mp2 y b n1 vdd zhinu_pmos_4000 w=40u l=5u",
  "mn1 y a vss vss zhinu_nmos_4000 w=10u l=5u",
  "mn2 y b vss vss zhinu_nmos_4000 w=10u l=5u",
  ...inputs(["a", "b"]),
  "cy y vss 10p",
  ...CMOS_MODELS,
  ".ends",
].join("\n");
const NOT_E = [
  "* Zhinü generic NOT, electrical: one CMOS pair in the style of a CD4069 inverter (FITTED, as the NAND).",
  ".subckt zhinu_not_cmos a y vdd vss",
  "mp1 y a vdd vdd zhinu_pmos_4000 w=20u l=5u",
  "mn1 y a vss vss zhinu_nmos_4000 w=10u l=5u",
  ...inputs(["a"]),
  "cy y vss 10p",
  ...CMOS_MODELS,
  ".ends",
].join("\n");

/** The generic logic parts (D0510's starter set). */
export const LOGIC_PARTS: LogicPart[] = [
  { name: "AND2", title: "2-input AND gate", label: "&", pins: GATE_PINS, ports: ["a", "b", "y", "vdd", "vss"], functional: fgate("and2", "d_and"), keywords: ["and", "gate", "logic"] },
  { name: "OR2", title: "2-input OR gate", label: "≥1", pins: GATE_PINS, ports: ["a", "b", "y", "vdd", "vss"], functional: fgate("or2", "d_or"), keywords: ["or", "gate", "logic"] },
  { name: "NAND2", title: "2-input NAND gate", label: "&", invert: true, pins: GATE_PINS, ports: ["a", "b", "y", "vdd", "vss"], functional: fgate("nand2", "d_nand"), electrical: NAND_E, keywords: ["nand", "gate", "logic", "4011", "7400"] },
  { name: "NOR2", title: "2-input NOR gate", label: "≥1", invert: true, pins: GATE_PINS, ports: ["a", "b", "y", "vdd", "vss"], functional: fgate("nor2", "d_nor"), electrical: NOR_E, keywords: ["nor", "gate", "logic", "4001", "7402"] },
  { name: "XOR2", title: "2-input XOR gate", label: "=1", pins: GATE_PINS, ports: ["a", "b", "y", "vdd", "vss"], functional: fgate("xor2", "d_xor"), keywords: ["xor", "exclusive", "gate", "logic"] },
  {
    name: "NOT", title: "Inverter (NOT gate)", label: "1", invert: true, pins: NOT_PINS, ports: ["a", "y", "vdd", "vss"], keywords: ["not", "inverter", "gate", "logic", "4069", "7404"],
    functional: [
      `* Zhinü generic NOT, functional: ngspice's built-in d_inverter (XSPICE digital, D0510). Delays FITTED (10 ns).`,
      ".subckt zhinu_not_d a y vdd vss",
      "a1 a y zhinu_not_m",
      `.model zhinu_not_m d_inverter(${FDELAY})`,
      ".ends",
    ].join("\n"),
    electrical: NOT_E,
  },
  {
    name: "NOT_Schmitt", title: "Schmitt-trigger inverter", label: "1", invert: true, pins: NOT_PINS, ports: ["a", "y", "vdd", "vss"], keywords: ["not", "inverter", "schmitt", "hysteresis", "logic", "40106", "7414"],
    functional: [
      "* Zhinü generic Schmitt NOT, functional (D0510): the input is read against the part's own supply with thresholds at",
      "* 1/3 and 2/3 of it (FITTED; a CD40106 is about there) and held in between by a latch: hysteresis. The input is analog",
      "* (no bridge), the output digital (bridged where it meets an analog net).",
      ".subckt zhinu_not_schmitt_d a y vdd vss",
      "bn an 0 v=(v(a)-v(vss))/max(v(vdd)-v(vss),1e-3)",
      "rn an 0 1G",
      "ahi [an] [hi] zhinu_st_hi",
      "alo [an] [lo] zhinu_st_lo",
      ".model zhinu_st_hi adc_bridge(in_low=0.666 in_high=0.667)",
      ".model zhinu_st_lo adc_bridge(in_low=0.333 in_high=0.334)",
      "ainv lo lon zhinu_st_inv",
      ".model zhinu_st_inv d_inverter(rise_delay=1n fall_delay=1n)",
      "aone one zhinu_st_one",
      ".model zhinu_st_one d_pullup(load=0)",
      "alat hi lon one NULL NULL q y zhinu_st_latch",
      ".model zhinu_st_latch d_srlatch(sr_delay=10n enable_delay=10n)",
      ".ends",
    ].join("\n"),
  },
  {
    name: "DFF", title: "D flip-flop (rising edge)", label: "D", keywords: ["flip-flop", "flipflop", "dff", "d-type", "register", "4013", "7474"],
    // The single D flip-flop's 8-pin pinout (74LVC1G74 in VSSOP-8 / US8: 1 CLK, 2 D, 3 ~Q, 4 GND, 5 Q, 8 VCC; 6 ~CLR and
    // 7 ~PRE aren't drawn, so they're left unconnected on a board: tie them high by hand). FITTED from the family's usual pinout.
    package: { name: "VSSOP-8", footprint: "Package_SO:VSSOP-8_2.3x2mm_P0.5mm", description: "VSSOP-8 (US8) single D flip-flop; pins 6 ~CLR and 7 ~PRE not drawn" },
    pins: [
      { number: "2", name: "D", side: "in" },
      { number: "1", name: "CLK", side: "in" },
      { number: "5", name: "Q", side: "out" },
      { number: "3", name: "~Q", side: "out" },
      { number: "8", name: "VDD", side: "vdd" },
      { number: "4", name: "VSS", side: "vss" },
    ],
    ports: ["d", "clk", "q", "qn", "vdd", "vss"],
    functional: [
      "* Zhinü generic D flip-flop, functional: ngspice's built-in d_dff, rising edge, no set or reset (D0510). Delay FITTED (10 ns).",
      ".subckt zhinu_dff_d d clk q qn vdd vss",
      "a1 d clk NULL NULL q qn zhinu_dff_m",
      ".model zhinu_dff_m d_dff(clk_delay=10n)",
      ".ends",
    ].join("\n"),
  },
  {
    name: "Counter4", title: "4-bit binary counter (ripple, asynchronous reset)", label: "CTR4", keywords: ["counter", "binary", "ripple", "divider", "4040", "7493", "74hc393"],
    // No buyable 4-bit counter has this 8-pin pinout (its numbers are FITTED): SOIC-8 gives it a footprint for layout.
    package: { name: "SOIC-8", footprint: "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm", description: "SOIC-8, pinout FITTED (no real part has it)" },
    pins: [
      { number: "1", name: "CLK", side: "in" },
      { number: "2", name: "R", side: "in" },
      { number: "3", name: "Q0", side: "out" },
      { number: "4", name: "Q1", side: "out" },
      { number: "5", name: "Q2", side: "out" },
      { number: "6", name: "Q3", side: "out" },
      { number: "8", name: "VDD", side: "vdd" },
      { number: "7", name: "VSS", side: "vss" },
    ],
    ports: ["clk", "r", "q0", "q1", "q2", "q3", "vdd", "vss"],
    functional: [
      "* Zhinü generic 4-bit binary counter, functional (D0510): four toggle flip-flops (ngspice's built-in d_tff) in a ripple",
      "* chain, counting on CLK's rising edge; R high clears it. Delays FITTED (10 ns).",
      ".subckt zhinu_counter4_d clk r q0 q1 q2 q3 vdd vss",
      "aone one zhinu_ctr_one",
      ".model zhinu_ctr_one d_pullup(load=0)",
      "a0 one clk NULL r q0 n0 zhinu_ctr_t",
      "a1 one n0 NULL r q1 n1 zhinu_ctr_t",
      "a2 one n1 NULL r q2 n2 zhinu_ctr_t",
      "a3 one n2 NULL r q3 n3 zhinu_ctr_t",
      ".model zhinu_ctr_t d_tff(clk_delay=10n reset_delay=10n)",
      ".ends",
    ].join("\n"),
  },
];

/** The library cell id of a generic logic part (library-layout.ts libraryCellId). */
export const logicCellId = (name: string) => `${LIB}-${name}`.toLowerCase();
/** The subcircuit name in a model text. */
const subcktName = (text: string) => text.match(/^\.subckt\s+(\S+)/m)![1]!;

/** The entry a placed generic logic part uses by default (its `Zhinu.Sim.Model`): electrical where there is one. */
export const defaultLogicEntry = (p: LogicPart) => `${logicCellId(p.name)}:${p.electrical ? "electrical" : "functional"}`;

function entryDoc(p: LogicPart, entry: "functional" | "electrical", text: string): SimModelDoc {
  const cell = logicCellId(p.name);
  const pins = Object.fromEntries(p.pins.map((x, i) => [x.number, p.ports[i]!]));
  return {
    id: modelEntryDocId(cell, entry),
    kind: SIM_MODEL_KIND,
    title: `${p.title}, ${entry === "functional" ? "functional (XSPICE)" : "electrical (CMOS transistors)"}`,
    simModelSchemaVersion: SIM_MODEL_SCHEMA_VERSION,
    entry,
    cell,
    level: entry,
    language: entry === "functional" ? "xspice" : "spice",
    source: { kind: "library", note: "Zhinü's generic library (D0510); FITTED, not from a datasheet" },
    sims: ["ngspice"],
    part: { mpn: p.name, aliases: [] },
    form: entry === "functional" ? "behavioural" : "subckt",
    file: `${p.name.toLowerCase()}-${entry}.cir`,
    name: subcktName(text),
    ports: p.ports,
    pins,
    method: entry === "functional" ? "ngspice's built-in XSPICE digital code models; bridges to analog nets added by the netlister from the part's logic family and supply (D0510)" : "CMOS transistor-level subcircuit, level-1 MOSFETs with typical CD4000-style values (FITTED)",
    numbers: [],
    checks: [],
    default: defaultLogicEntry(p) === `${cell}:${entry}`,
    limits: entry === "functional" ? "Logic levels and timing only: no supply current, no output drive strength beyond the bridge's levels, fixed delays (FITTED)." : "Typical CD4000-style transistors (FITTED): timing and thresholds are approximate; no datasheet checks.",
  } as SimModelDoc;
}

/** Every generic logic part's model entries, as the netlister reads model entries (Q0020's shape). */
export function genericModelEntries(): SimModelEntry[] {
  return LOGIC_PARTS.flatMap((p) =>
    ([["functional", p.functional], ...(p.electrical ? [["electrical", p.electrical]] : [])] as ["functional" | "electrical", string][]).map(([entry, text]) => {
      const doc = entryDoc(p, entry, text);
      const dir = `${LIB}/${p.name}/views/models/${entry}`;
      return { doc, text, path: `${dir}/entry.json`, file: `${dir}/${doc.file}` };
    }),
  );
}
