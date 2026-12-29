/**
 * The generic library shipped with Zhinü (D0206 rule 4, D0208): resistor,
 * capacitor, inductor, diode, LED, Zener, BJT NPN / PNP, MOSFET N / P, op-amp,
 * comparator, crystal, switch, fuse, connector (pin count a parameter) and
 * power symbols; since batch 33 (D0511) voltage and current sources, the
 * controlled sources E / G / F / H, a battery, and one switch whose poles,
 * throws and form are inputs (simulated with no Sim fields, generic-sim.ts). Values and packages are parameters; each package names a
 * KiCad footprint from KiCad's standard footprint libraries (checked against
 * the installed footprint index by generic-library.test.ts where KiCad is
 * installed); models are KiCad's `Sim.*` fields, which spice.ts reads.
 *
 * Generic parts are **not buyable**: no MPN, no sourcing. A design binds them
 * to real parts later (D0206 rule 7), and the release check flags any that
 * are still generic (rule 8).
 *
 * The symbols are drawn here, not copied from KiCad's symbol library (D0206:
 * "our own symbols"): a zigzag resistor, plain shapes, pins on the 100 mil
 * grid (KiCad Library Conventions S4.1, followed as documentation, not code).
 * Coordinates are library millimetres, y up, as in KiCad's `.kicad_sym` files
 * (`LibSymbol`); a pin's `at` is its connection point and `angle` the way it
 * points into the body (KiCad 9.0.8 `sch_io_kicad_sexpr_parser.cpp`
 * parseSymbolPin reads `(at x y angle)` the same way).
 *
 * Pin numbers follow the package's pads where a footprint has a common
 * pinout: SOT-23 transistors are B E C and G S D (pads 1 2 3, as most SOT-23
 * parts and KiCad's `Device:Q_NPN_BEC` / `Q_NMOS_GSD`), diodes are 1 = K,
 * 2 = A (KiCad's diode footprints mark pad 1 as the cathode), the op-amp is the
 * classic single op-amp SOIC-8 / DIP-8 pinout with a pin map for SOT-23-5.
 * Which pinout a generic part gets is our choice, marked FITTED: binding to a
 * real part checks its own.
 *
 * Portable (D0019).
 */
import type { LibGraphic, LibPin, LibSymbol, PinType, Point } from "./model.ts";
import { GENERIC_KICAD_LIB, GENERIC_LIBRARY, type Library, LibraryCell, type CellPackage, type CellParameter, type PartKind, cellPinCount, parameterType, withPackages } from "./library.ts";
import { MOTOR_FIGURES, MOTOR_SOURCE } from "./dc-motor.ts";
import { type BuiltinGenerator, registerGenerator, runGenerator, type Generated } from "./generators.ts";

/** The IPC-7351B footprint generator's id (land-pattern.ts registers it; not imported here, to keep generic-library light). */
const IPC_FOOTPRINT_GENERATOR_ID = "zhinu.ipc7351b";
import type { Provenance } from "./provenance.ts";
import { defaultPorts, nportCell, NPORT_GENERATOR } from "./nport.ts";
import { defaultLogicEntry, genericModelEntries, LOGIC_PARTS, type LogicPart } from "./generic-logic.ts";

const G = 2.54;
const W = 0.254;

/** Millimetres rounded to 0.1 µm (as KiCad's files keep them), so computed positions read back the same. */
const q = (v: number) => Math.round(v * 1e4) / 1e4 + 0; // + 0: never -0 (KiCad writes 0)
const pin = (number: string, name: string, type: PinType, x: number, y: number, angle: number, length = G, hidden = false): LibPin => ({
  number, name, type, at: { x: q(x), y: q(y) }, angle, length: q(length), hidden, nameSize: 1.27, numberSize: 1.27, unit: 1, bodyStyle: 1,
});
const line = (pts: [number, number][], width = W, fill: LibGraphic["fill"] = "none"): LibGraphic => ({ kind: "polyline", pts: pts.map(([x, y]) => ({ x: q(x), y: q(y) })), unit: 1, bodyStyle: 1, width, fill });
const rect = (a: [number, number], b: [number, number], fill: LibGraphic["fill"] = "none", width = W): LibGraphic => ({ kind: "rect", a: { x: q(a[0]), y: q(a[1]) }, b: { x: q(b[0]), y: q(b[1]) }, unit: 1, bodyStyle: 1, width, fill });
const circle = (c: [number, number], radius: number, fill: LibGraphic["fill"] = "none", width = W): LibGraphic => ({ kind: "circle", center: { x: q(c[0]), y: q(c[1]) }, radius, unit: 1, bodyStyle: 1, width, fill });
const arc = (s: [number, number], m: [number, number], e: [number, number]): LibGraphic => ({ kind: "arc", start: { x: q(s[0]), y: q(s[1]) }, mid: { x: q(m[0]), y: q(m[1]) }, end: { x: q(e[0]), y: q(e[1]) }, unit: 1, bodyStyle: 1, width: W, fill: "none" });

const PROVENANCE: Provenance = {
  origin: "ai",
  createdBy: { kind: "agent", id: "batch-6-s1", model: "claude-opus-5-5", provider: "anthropic (cloud)", onBehalfOf: "Ben" },
  createdAt: "2026-11-24T00:00:00.000Z",
  why: "Zhinü's generic library (D0206 rule 4, D0208): symbols drawn for Zhinü, footprints named from KiCad's standard libraries, models as KiCad Sim fields.",
  verification: { level: "unverified", stale: false, history: [] },
};

interface CellSpec {
  /** "off": it isn't soldered to a board, so it has no footprint (Q0023). */
  board?: "off";
  name: string;
  kind: PartKind;
  description: string;
  keywords?: string[];
  reference: string;
  pins: LibPin[];
  graphics: LibGraphic[];
  parameters?: Record<string, CellParameter>;
  packages?: Record<string, CellPackage>;
  defaultPackage?: string;
  model?: Record<string, string>;
  subckt?: string;
  power?: LibSymbol["power"];
  pinNames?: LibSymbol["pinNames"];
  pinNumbersHidden?: boolean;
  /** Other drawings, same pins (D0331): "iec" beside the ANSI default, "bar" beside a rail's arrow. */
  styles?: Record<string, LibGraphic[]>;
  /**
   * The chip packages' footprint view is generated by the IPC-7351B generator from the EIA chip sizes
   * (cell-output.ts, Zhinü D0376); the other packages stay stored. Placing still writes the stored KiCad
   * footprint of the same size (what the generated one is baked as on export: KiCad's own chip footprints).
   */
  ipcChips?: boolean;
}

function cell(s: CellSpec): LibraryCell {
  const value = s.parameters?.["value"]?.default ?? s.name;
  const symbol: LibSymbol = {
    libId: `${GENERIC_KICAD_LIB}:${s.name}`,
    fields: { Reference: s.reference, Value: value, Footprint: "", Datasheet: "", Description: s.description },
    power: s.power ?? "none",
    unitCount: 1,
    pins: s.pins,
    graphics: s.graphics,
    pinNames: s.pinNames ?? { offset: 0, hidden: true },
    pinNumbersHidden: s.pinNumbersHidden ?? true,
  };
  // Library format v2 (D0368): the generic cells are specs (real families implement them); the package is a
  // choice parameter and each package's footprint the stored footprint view.
  const params = Object.fromEntries(Object.entries(s.parameters ?? {}).map(([k, v]) => [k, { type: parameterType(v), ...v }]));
  return LibraryCell.parse(withPackages({
    name: s.name, kind: s.kind, ...(s.board ? { board: s.board } : {}), role: "spec", source: { kind: "spec", ref: "Zhinü generic library (D0208)" }, description: s.description, keywords: s.keywords ?? [], symbol,
    parameters: params,
    ...(s.model || s.subckt ? { model: { fields: s.model ?? {}, ...(s.subckt ? { subckt: s.subckt } : {}) } } : {}),
    ...(s.styles ? { styles: Object.fromEntries(Object.entries(s.styles).map(([k, graphics]) => [k, { graphics }])) } : {}),
    ...(s.ipcChips ? { views: { footprint: { byPackage: {}, generator: { id: IPC_FOOTPRINT_GENERATOR_ID, version: 1, settings: { dims: "eia-chip" } } } } } : {}),
    provenance: PROVENANCE,
  }, s.packages ?? {}, s.defaultPackage));
}

// ---------- Packages ----------

/** Chip packages of two-terminal SMD parts: package → KiCad metric suffix. */
const CHIP: Record<string, string> = { "0402": "0402_1005Metric", "0603": "0603_1608Metric", "0805": "0805_2012Metric", "1206": "1206_3216Metric" };
const chips = (lib: string, prefix: string, sizes = Object.keys(CHIP)): Record<string, CellPackage> =>
  Object.fromEntries(sizes.map((k) => [k, { footprint: `${lib}:${prefix}_${CHIP[k]}` }]));

const value = (def: string, unit: string, description: string): CellParameter => ({ default: def, unit, field: "Value", description });

// ---------- Two-terminal parts (vertical, pin 1 on top) ----------

const TOP = (len = 1.27) => pin("1", "", "passive", 0, 3.81, 270, len);
const BOTTOM = (len = 1.27) => pin("2", "", "passive", 0, -3.81, 90, len);

const zigzag: [number, number][] = [[0, 2.54], [0, 2.286], [1.016, 1.905], [-1.016, 1.143], [1.016, 0.381], [-1.016, -0.381], [1.016, -1.143], [-1.016, -1.905], [0, -2.286], [0, -2.54]];

const resistor = cell({
  name: "R", kind: "resistor", reference: "R", description: "Resistor (generic: value and package are parameters; not a buyable part)",
  keywords: ["resistor", "R", "res"],
  pins: [TOP(), BOTTOM()],
  graphics: [line(zigzag)],
  // IEC 60617 S00555: a plain rectangle, the same pins (D0331).
  styles: { iec: [rect([-1.016, -2.54], [1.016, 2.54])] },
  parameters: { value: value("10k", "Ω", "Resistance"), tolerance: { default: "1%", description: "Tolerance" }, power: { default: "0.1W", unit: "W", description: "Power rating" } },
  packages: { ...chips("Resistor_SMD", "R"), "THT-0207": { footprint: "Resistor_THT:R_Axial_DIN0207_L6.3mm_D2.5mm_P10.16mm_Horizontal", description: "Axial ¼ W" } },
  defaultPackage: "0603",
  ipcChips: true,
});

const capacitor = cell({
  name: "C", kind: "capacitor", reference: "C", description: "Capacitor (generic, non-polarised: value, voltage and package are parameters; not a buyable part)",
  keywords: ["capacitor", "C", "cap"],
  pins: [TOP(3.048), BOTTOM(3.048)],
  graphics: [line([[-2.032, 0.762], [2.032, 0.762]], 0.508), line([[-2.032, -0.762], [2.032, -0.762]], 0.508)],
  parameters: { value: value("100n", "F", "Capacitance"), voltage: { default: "16V", unit: "V", description: "Voltage rating" }, dielectric: { default: "X7R", choices: ["C0G", "X5R", "X7R", "Y5V"], description: "Dielectric" } },
  packages: { ...chips("Capacitor_SMD", "C"), "THT-5mm": { footprint: "Capacitor_THT:C_Disc_D5.0mm_W2.5mm_P5.00mm", description: "Disc, 5 mm pitch" } },
  ipcChips: true,
  defaultPackage: "0603",
});

/** Potentiometer: pins 1 and 3 the ends, 2 the wiper on the right (D0331: ANSI zigzag / IEC box, arrow onto the body). */
const wiper = (x0: number): LibGraphic[] => [line([[2.54, 0], [x0, 0]]), line([[x0 + 0.762, 0.508], [x0, 0], [x0 + 0.762, -0.508], [x0 + 0.762, 0.508]], W, "outline")];
const potentiometer = cell({
  name: "R_Pot", kind: "potentiometer", reference: "RV", description: "Potentiometer / variable resistor (generic: value and package are parameters; not a buyable part). Pins 1 and 3 the track, 2 the wiper.",
  keywords: ["potentiometer", "pot", "trimmer", "variable resistor", "RV"],
  pins: [pin("1", "1", "passive", 0, 3.81, 270, 1.27), pin("3", "3", "passive", 0, -3.81, 90, 1.27), pin("2", "2", "passive", 3.81, 0, 180, 1.27)],
  graphics: [line(zigzag), ...wiper(1.016)],
  styles: { iec: [rect([-1.016, -2.54], [1.016, 2.54]), ...wiper(1.016)] },
  parameters: { value: value("10k", "Ω", "Resistance") },
  packages: { "Trimmer-3296W": { footprint: "Potentiometer_THT:Potentiometer_Bourns_3296W_Vertical" }, "Trimmer-3314J": { footprint: "Potentiometer_SMD:Potentiometer_Bourns_3314J_Vertical" } },
  defaultPackage: "Trimmer-3296W",
});

/** Polarised capacitor, + on pin 1 (top). ANSI: a straight and a curved plate; IEC 60617 S00571: an open and a filled plate (D0331). */
const polarized = cell({
  name: "C_Polarized", kind: "capacitor", reference: "C", description: "Polarised capacitor (electrolytic / tantalum; generic: value, voltage and package are parameters; not a buyable part). Pin 1 is +.",
  keywords: ["electrolytic", "tantalum", "polarised", "polarized", "capacitor", "C"],
  pins: [TOP(3.048), BOTTOM(3.048)],
  graphics: [line([[-2.032, 0.762], [2.032, 0.762]], 0.508), arc([-2.032, -1.397], [0, -0.762], [2.032, -1.397]), line([[-1.524, 1.778], [-0.508, 1.778]]), line([[-1.016, 2.286], [-1.016, 1.27]])],
  styles: { iec: [rect([-2.032, 0.508], [2.032, 1.016]), rect([-2.032, -1.016], [2.032, -0.508], "outline"), line([[-1.524, 1.778], [-0.508, 1.778]]), line([[-1.016, 2.286], [-1.016, 1.27]])] },
  parameters: { value: value("10u", "F", "Capacitance"), voltage: { default: "25V", unit: "V", description: "Voltage rating" } },
  packages: { "THT-5x11": { footprint: "Capacitor_THT:CP_Radial_D5.0mm_P2.00mm" }, "SMD-6.3": { footprint: "Capacitor_SMD:CP_Elec_6.3x5.4" }, "Tantalum-A": { footprint: "Capacitor_Tantalum_SMD:CP_EIA-3216-18_Kemet-A" } },
  defaultPackage: "THT-5x11",
});

const inductor = cell({
  name: "L", kind: "inductor", reference: "L", description: "Inductor (generic: value, current and package are parameters; not a buyable part)",
  keywords: ["inductor", "L", "coil", "choke"],
  pins: [TOP(), BOTTOM()],
  graphics: [0, 1, 2, 3].map((i) => arc([0, 2.54 - i * 1.27], [0.635, 1.905 - i * 1.27], [0, 1.27 - i * 1.27])),
  parameters: { value: value("10u", "H", "Inductance"), current: { default: "1A", unit: "A", description: "Current rating" } },
  packages: { ...chips("Inductor_SMD", "L", ["0603", "0805", "1206"]) },
  ipcChips: true,
  defaultPackage: "0805",
});

const fuse = cell({
  name: "Fuse", kind: "fuse", reference: "F", description: "Fuse (generic: current and package are parameters; not a buyable part)",
  keywords: ["fuse", "F", "polyfuse"],
  pins: [TOP(), BOTTOM()],
  // ANSI (IEEE 315): an S-curve; IEC 60617 (S00362): a box with the line through it, which was its only drawing
  // before batch 33 (Ben's b9: "IEC's fuse (a box with a line through it) differs from ANSI's S-curve").
  graphics: [arc([0, 2.54], [0.762, 1.27], [0, 0]), arc([0, 0], [-0.762, -1.27], [0, -2.54])],
  styles: { iec: [rect([-0.762, -2.54], [0.762, 2.54]), line([[0, 2.54], [0, -2.54]])] },
  parameters: {
    value: value("500mA", "A", "Rated current"),
    speed: { default: "fast", choices: ["fast", "slow"], labels: { fast: "Fast", slow: "Slow" }, description: "Fast or slow blow" },
    resistance: { default: "0.1", unit: "Ω", description: "Cold resistance (simulation: a resistor; it doesn't blow)" },
  },
  packages: { "0603": { footprint: "Fuse:Fuse_0603_1608Metric" }, "1206": { footprint: "Fuse:Fuse_1206_3216Metric" } },
  defaultPackage: "1206",
});

// ---------- Diodes (horizontal, anode left: 1 = K right, 2 = A left) ----------

const K = pin("1", "K", "passive", 3.81, 0, 180);
const A = pin("2", "A", "passive", -3.81, 0, 0);
const triangle = line([[-1.27, 1.27], [1.27, 0], [-1.27, -1.27], [-1.27, 1.27]], W, "none");
const wireThrough = line([[-1.27, 0], [1.27, 0]]);
const diodePackages = { "SOD-123": { footprint: "Diode_SMD:D_SOD-123" }, "SOD-323": { footprint: "Diode_SMD:D_SOD-323" }, "SMA": { footprint: "Diode_SMD:D_SMA" }, "DO-41": { footprint: "Diode_THT:D_DO-41_SOD81_P10.16mm_Horizontal" } };

const diode = cell({
  name: "D", kind: "diode", reference: "D", description: "Diode (generic rectifier / signal diode; not a buyable part)",
  keywords: ["diode", "D", "rectifier"],
  pins: [K, A],
  graphics: [triangle, line([[1.27, 1.27], [1.27, -1.27]]), wireThrough],
  parameters: { value: value("D", "", "Shown value"), voltage: { default: "100V", unit: "V", description: "Reverse voltage" }, current: { default: "1A", unit: "A", description: "Forward current" } },
  packages: diodePackages,
  defaultPackage: "SOD-123",
  // KiCad's diode model with pins mapped by name (sim_model.cpp InferSimModel doesn't cover D: Sim fields needed).
  model: { "Sim.Device": "D", "Sim.Pins": "1=K 2=A", "Sim.Params": "is=2.52n n=1.752 rs=0.568 bv=100 ibv=100u cjo=4p" },
});

const zener = cell({
  name: "D_Zener", kind: "zener", reference: "D", description: "Zener diode (generic: Zener voltage is a parameter; not a buyable part)",
  keywords: ["zener", "diode", "reference"],
  pins: [K, A],
  graphics: [triangle, line([[0.762, 1.778], [1.27, 1.27], [1.27, -1.27], [1.778, -1.778]]), wireThrough],
  parameters: { value: value("5.1V", "V", "Zener voltage"), power: { default: "0.5W", unit: "W", description: "Power rating" } },
  packages: { "SOD-123": diodePackages["SOD-123"], "SOD-323": diodePackages["SOD-323"], "SOT-23": { footprint: "Package_TO_SOT_SMD:SOT-23", pinMap: { "1": "3", "2": "1" }, description: "SOT-23 Zener: pad 3 cathode, pad 1 anode" } },
  defaultPackage: "SOD-123",
  model: { "Sim.Device": "D", "Sim.Pins": "1=K 2=A", "Sim.Params": "is=1n n=1 bv=5.1 ibv=5m rs=1" },
});

const led = cell({
  name: "LED", kind: "led", reference: "D", description: "LED (generic: colour and package are parameters; not a buyable part)",
  keywords: ["LED", "light", "indicator"],
  pins: [K, A],
  graphics: [
    triangle, line([[1.27, 1.27], [1.27, -1.27]]), wireThrough,
    line([[-0.508, 1.778], [0.762, 3.048]]), line([[0.254, 3.048], [0.762, 3.048], [0.762, 2.54]]),
    line([[0.508, 1.778], [1.778, 3.048]]), line([[1.27, 3.048], [1.778, 3.048], [1.778, 2.54]]),
  ],
  parameters: { value: { default: "red", choices: ["red", "green", "blue", "yellow", "orange", "white"], field: "Value", description: "Colour" }, current: { default: "10mA", unit: "A", description: "Forward current" } },
  packages: { "0603": { footprint: "LED_SMD:LED_0603_1608Metric" }, "0805": { footprint: "LED_SMD:LED_0805_2012Metric" }, "THT-3mm": { footprint: "LED_THT:LED_D3.0mm" }, "THT-5mm": { footprint: "LED_THT:LED_D5.0mm" } },
  defaultPackage: "0603",
  // A red LED's forward drop (~1.8 V at 10 mA): a diode with a larger n. FITTED, not from a datasheet.
  model: { "Sim.Device": "D", "Sim.Pins": "1=K 2=A", "Sim.Params": "is=1e-19 n=1.9 rs=5 cjo=10p" },
});

// ---------- Transistors (SOT-23: B E C / G S D) ----------

const sot23 = { "SOT-23": { footprint: "Package_TO_SOT_SMD:SOT-23" } };

function bjt(npn: boolean): LibraryCell {
  const arrow = npn
    ? line([[1.778, -1.778], [2.286, -2.286], [1.27, -2.032], [1.778, -1.778]], W, "outline")
    : line([[1.27, -1.016], [0.889, -0.889], [1.016, -1.524], [1.27, -1.016]], W, "outline");
  return cell({
    name: npn ? "Q_NPN" : "Q_PNP", kind: npn ? "bjt-npn" : "bjt-pnp", reference: "Q",
    description: `${npn ? "NPN" : "PNP"} bipolar transistor (generic small-signal; not a buyable part). Pins B E C (SOT-23 pads 1 2 3).`,
    keywords: [npn ? "NPN" : "PNP", "BJT", "transistor"],
    pins: [pin("1", "B", "input", -5.08, 0, 0, 5.715), pin("2", "E", "passive", 2.54, -5.08, 90), pin("3", "C", "passive", 2.54, 5.08, 270)],
    graphics: [circle([1.27, 0], 2.794), line([[0.635, 1.905], [0.635, -1.905]], 0.508), line([[0.635, 0.635], [2.54, 2.54]]), line([[0.635, -0.635], [2.54, -2.54]]), arrow],
    parameters: { value: value(npn ? "NPN" : "PNP", "", "Shown value"), vce: { default: "40V", unit: "V", description: "Max collector–emitter voltage" }, ic: { default: "200mA", unit: "A", description: "Max collector current" } },
    packages: sot23, defaultPackage: "SOT-23",
    // A 2N3904 / 2N3906-like Gummel–Poon model (FITTED, typical values).
    model: { "Sim.Device": npn ? "NPN" : "PNP", "Sim.Type": "GUMMELPOON", "Sim.Pins": "1=B 2=E 3=C", "Sim.Params": npn ? "is=6.734f bf=416.4 vaf=74.03 ikf=66.78m br=0.7371 cjc=3.638p cje=4.493p tf=301.2p" : "is=1.41f bf=180.7 vaf=18.7 ikf=80m br=4.977 cjc=9.728p cje=8.063p tf=513.8p" },
  });
}

function mosfet(n: boolean): LibraryCell {
  const arrow = n
    ? line([[1.016, 0], [2.032, 0.508], [2.032, -0.508], [1.016, 0]], W, "outline")
    : line([[2.286, 0], [1.27, 0.508], [1.27, -0.508], [2.286, 0]], W, "outline");
  return cell({
    name: n ? "Q_NMOS" : "Q_PMOS", kind: n ? "mosfet-n" : "mosfet-p", reference: "Q",
    description: `${n ? "N" : "P"}-channel enhancement MOSFET (generic small-signal; not a buyable part). Pins G S D (SOT-23 pads 1 2 3).`,
    keywords: [n ? "NMOS" : "PMOS", "MOSFET", "FET", "transistor"],
    pins: [pin("1", "G", "input", -5.08, 0, 0, 5.334), pin("2", "S", "passive", 2.54, -5.08, 90), pin("3", "D", "passive", 2.54, 5.08, 270)],
    graphics: [
      line([[0.254, 1.905], [0.254, -1.905]]),
      line([[0.762, 2.032], [0.762, 1.27]], 0.508), line([[0.762, 0.381], [0.762, -0.381]], 0.508), line([[0.762, -1.27], [0.762, -2.032]], 0.508),
      line([[0.762, 1.651], [2.54, 1.651], [2.54, 2.54]]), line([[0.762, -1.651], [2.54, -1.651], [2.54, -2.54]]), line([[0.762, 0], [2.54, 0], [2.54, -1.651]]),
      arrow, circle([1.27, 0], 2.794),
    ],
    parameters: { value: value(n ? "NMOS" : "PMOS", "", "Shown value"), vds: { default: "30V", unit: "V", description: "Max drain–source voltage" }, id: { default: "1A", unit: "A", description: "Max drain current" } },
    packages: sot23, defaultPackage: "SOT-23",
    // Level-1 model with a 1.5 V threshold (FITTED, typical small-signal FET); body tied to source.
    model: { "Sim.Device": n ? "NMOS" : "PMOS", "Sim.Type": "VDMOS", "Sim.Pins": "1=G 2=S 3=D", "Sim.Params": n ? "vto=1.5 kp=0.5 rd=0.1 rs=0.1 cgdmax=50p cgdmin=5p cgs=100p" : "vto=-1.5 kp=0.3 rd=0.2 rs=0.2 cgdmax=50p cgdmin=5p cgs=100p" },
  });
}

// ---------- Op-amp and comparator ----------

const opampTriangle = line([[-5.08, 5.08], [5.08, 0], [-5.08, -5.08], [-5.08, 5.08]], W, "background");

/** Single op-amp, numbered for SOIC-8 / DIP-8 (2 −, 3 +, 4 V−, 6 out, 7 V+). */
const opamp = cell({
  name: "OpAmp", kind: "opamp", reference: "U", description: "Op-amp (generic single op-amp; not a buyable part). Pins numbered for the common SOIC-8 / DIP-8 single op-amp pinout.",
  keywords: ["op-amp", "opamp", "amplifier", "operational"],
  pins: [
    pin("3", "+", "input", -7.62, 2.54, 0), pin("2", "-", "input", -7.62, -2.54, 0), pin("6", "", "output", 7.62, 0, 180),
    pin("7", "V+", "power_in", -2.54, 7.62, 270, 3.81), pin("4", "V-", "power_in", -2.54, -7.62, 90, 3.81),
  ],
  graphics: [opampTriangle],
  pinNames: { offset: 0.254, hidden: false },
  pinNumbersHidden: false,
  parameters: { value: value("OpAmp", "", "Shown value"), gbw: { default: "1MHz", unit: "Hz", description: "Gain–bandwidth" } },
  packages: {
    "SOIC-8": { footprint: "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm" },
    "DIP-8": { footprint: "Package_DIP:DIP-8_W7.62mm" },
    "SOT-23-5": { footprint: "Package_TO_SOT_SMD:SOT-23-5", pinMap: { "6": "1", "4": "2", "3": "3", "2": "4", "7": "5" }, description: "SOT-23-5 single op-amp: 1 out, 2 V−, 3 +, 4 −, 5 V+" },
  },
  defaultPackage: "SOIC-8",
  subckt: [
    "* Zhinü generic op-amp: gain 100k, single pole at 10 Hz (1 MHz GBW), output soft-limited 0.1 V inside the rails (FITTED).",
    "* The limit is a tanh, not min/max: ngspice can't find a DC point through a hard clamp in a feedback loop (batch 7).",
    ".subckt zhinu_opamp inp inn vp vn out",
    "rin inp inn 10Meg",
    "g1 0 n2 inp inn 100u",
    "r1 n2 0 1G",
    "c1 n2 0 15.9p",
    "b1 out 0 v=(v(vp)+v(vn))/2+(v(vp)-v(vn)-0.2)/2*tanh(2*(v(n2)-(v(vp)+v(vn))/2)/(v(vp)-v(vn)-0.2))",
    ".ends",
  ].join("\n"),
  model: { "Sim.Device": "SUBCKT", "Sim.Name": "zhinu_opamp", "Sim.Pins": "3=inp 2=inn 7=vp 4=vn 6=out", "Sim.Library": "${ZHINU_GENERIC}/zhinu_opamp.lib" },
});

/** Single comparator, numbered for the common SOT-23-5 pinout (1 +, 2 V−, 3 −, 4 out, 5 V+). */
const comparator = cell({
  name: "Comparator", kind: "comparator", reference: "U", description: "Comparator (generic single comparator, push-pull output; not a buyable part). Pins numbered for the common SOT-23-5 pinout.",
  keywords: ["comparator", "compare"],
  pins: [
    pin("1", "+", "input", -7.62, 2.54, 0), pin("3", "-", "input", -7.62, -2.54, 0), pin("4", "", "output", 7.62, 0, 180),
    pin("5", "V+", "power_in", -2.54, 7.62, 270, 3.81), pin("2", "V-", "power_in", -2.54, -7.62, 90, 3.81),
  ],
  // The triangle with a hysteresis mark inside.
  graphics: [opampTriangle, line([[-1.27, -0.635], [0, -0.635], [0, 0.635], [1.27, 0.635]]), line([[-0.635, -0.635], [-0.635, 0.635], [0.635, 0.635]])],
  pinNames: { offset: 0.254, hidden: false },
  pinNumbersHidden: false,
  parameters: { value: value("Comparator", "", "Shown value") },
  packages: { "SOT-23-5": { footprint: "Package_TO_SOT_SMD:SOT-23-5" } },
  defaultPackage: "SOT-23-5",
  subckt: [
    "* Zhinü generic comparator: output switches between the rails (FITTED).",
    ".subckt zhinu_comparator inp inn vp vn out",
    "rin inp inn 10Meg",
    "b1 out 0 v=v(vn)+(v(vp)-v(vn))*(0.5+0.5*tanh(1000*(v(inp)-v(inn))))",
    ".ends",
  ].join("\n"),
  model: { "Sim.Device": "SUBCKT", "Sim.Name": "zhinu_comparator", "Sim.Pins": "1=inp 3=inn 5=vp 2=vn 4=out", "Sim.Library": "${ZHINU_GENERIC}/zhinu_comparator.lib" },
});

// ---------- Crystal, switch ----------

const crystal = cell({
  name: "Crystal", kind: "crystal", reference: "Y", description: "Crystal (generic two-pin: frequency and load capacitance are parameters; not a buyable part)",
  keywords: ["crystal", "xtal", "quartz", "resonator"],
  pins: [pin("1", "1", "passive", -3.81, 0, 0, 1.778), pin("2", "2", "passive", 3.81, 0, 180, 1.778)],
  graphics: [rect([-1.016, -1.778], [1.016, 1.778]), line([[-2.032, 1.27], [-2.032, -1.27]], 0.508), line([[2.032, 1.27], [2.032, -1.27]], 0.508)],
  parameters: { value: value("16MHz", "Hz", "Frequency"), load: { default: "18pF", unit: "F", description: "Load capacitance" } },
  packages: { "HC49-SMD": { footprint: "Crystal:Crystal_SMD_HC49-SD" }, "HC49-THT": { footprint: "Crystal:Crystal_HC49-U_Vertical" } },
  defaultPackage: "HC49-SMD",
  // A crystal's motional arm (series RLC) with its shunt capacitance, for 16 MHz (FITTED).
  subckt: [
    "* Zhinü generic crystal, 16 MHz (FITTED: typical motional values).",
    ".subckt zhinu_crystal 1 2",
    "c0 1 2 5p",
    "rm 1 a 40",
    "lm a b 9.9m",
    "cm b 2 10f",
    ".ends",
  ].join("\n"),
  model: { "Sim.Device": "SUBCKT", "Sim.Name": "zhinu_crystal", "Sim.Pins": "1=1 2=2", "Sim.Library": "${ZHINU_GENERIC}/zhinu_crystal.lib" },
});

/** The old push button (kept so parts placed before batch 33 keep working); new ones are the Switch, form Push NO (D0511). */
const pushSwitch = cell({
  name: "SW_Push", kind: "switch", reference: "SW", description: "Push button, normally open (generic; not a buyable part). Kept for parts placed before batch 33: new ones are the Switch, form Push NO (D0511)",
  keywords: ["switch", "button", "push", "tactile"],
  pins: [pin("1", "1", "passive", -5.08, 0, 0), pin("2", "2", "passive", 5.08, 0, 180)],
  graphics: [circle([-2.032, 0], 0.508), circle([2.032, 0], 0.508), line([[-2.54, 1.524], [2.54, 1.524]]), line([[0, 1.524], [0, 3.048]]), line([[-1.016, 3.048], [1.016, 3.048]])],
  parameters: { value: value("SW_Push", "", "Shown value") },
  packages: { "6mm-THT": { footprint: "Button_Switch_THT:SW_PUSH_6mm" }, "6mm-SMD": { footprint: "Button_Switch_SMD:SW_SPST_PTS645Sx43SMTR92" } },
  defaultPackage: "6mm-THT",
});

// ---------- Connector (pin count a parameter) ----------

const CONNECTOR_PINS = Array.from({ length: 40 }, (_, i) => String(i + 1));
const JST_PH_PINS = Array.from({ length: 15 }, (_, i) => i + 2);

/** A 1×N connector: pins down the left, a box with a stub per pin. */
export function connectorCell(n: number): LibraryCell {
  const top = ((n - 1) * G) / 2;
  const pins = Array.from({ length: n }, (_, i) => pin(String(i + 1), `Pin_${i + 1}`, "passive", -5.08, top - i * G, 0, 3.81));
  const graphics = [rect([-1.27, top + 1.27], [1.27, -top - 1.27], "background"), ...pins.map((p) => line([[-1.27, p.at.y], [0, p.at.y]], 0.1524))];
  const two = String(n).padStart(2, "0");
  const packages: Record<string, CellPackage> = { "PinHeader-2.54": { footprint: `Connector_PinHeader_2.54mm:PinHeader_1x${two}_P2.54mm_Vertical` } };
  if (JST_PH_PINS.includes(n)) packages["JST-PH"] = { footprint: `Connector_JST:JST_PH_B${n}B-PH-K_1x${two}_P2.00mm_Vertical` };
  const c = cell({
    name: "Conn_1x", kind: "connector", reference: "J",
    description: "Connector, one row (generic: pin count and type are parameters; not a buyable part)",
    keywords: ["connector", "header", "conn", "pins"],
    pins, graphics,
    pinNames: { offset: 1.016, hidden: true },
    parameters: { pins: { default: String(n), choices: CONNECTOR_PINS, description: "Number of pins" }, value: { default: `Conn_1x${two}`, field: "Value", description: "Shown value" } },
    packages, defaultPackage: "PinHeader-2.54",
  });
  // One cell, Conn_1x; each pin count is its own KiCad symbol. Its symbol view is generated from the pin count (D0369).
  return { ...c, symbol: { ...c.symbol, libId: `${GENERIC_KICAD_LIB}:Conn_1x${two}` }, views: { ...c.views, symbol: { generator: { id: CONNECTOR_GENERATOR_ID, version: CONNECTOR_GENERATOR_VERSION } } } };
}

const CONNECTOR_GENERATOR_ID = "zhinu.connector-1xn", CONNECTOR_GENERATOR_VERSION = 1;

/** Inputs of a generated symbol view (D0369): the parameters as placed and the pin count asked for. */
export interface SymbolGenInputs {
  parameters: Record<string, string>;
  pins?: number;
}

/** The 1×N connector as a built-in generator of the symbol view (D0369): pin count → cell. */
export const CONNECTOR_GENERATOR: BuiltinGenerator<SymbolGenInputs, LibraryCell> = registerGenerator({
  id: CONNECTOR_GENERATOR_ID, version: CONNECTOR_GENERATOR_VERSION, kind: "builtin", view: "symbol",
  title: "1×N connector", description: "A one-row connector's symbol and footprints for its pin count (2.54 mm header; JST PH where made)",
  run: (i) => connectorCell(i.pins ?? (Number(i.parameters["pins"]) || 2)),
});

/** The connector cell (drawn with two pins), and the variant for another count when placed. */
const connector: LibraryCell = connectorCell(2);
/**
 * A generic cell for another pin count (connectors, n-ports), through its symbol generator (D0369):
 * same inputs, same cell, cached. `generatedVariant` also says where it came from.
 */
export function generatedVariant(c: LibraryCell, pins: number): Generated<LibraryCell> | undefined {
  if (c.kind === "connector") return runGenerator(CONNECTOR_GENERATOR, { parameters: {}, pins });
  if (c.kind === "nport") return runGenerator(NPORT_GENERATOR, { parameters: {}, pins });
  return undefined;
}
export const genericVariant = (c: LibraryCell, pins: number): LibraryCell => generatedVariant(c, pins)?.output ?? c;

/** The n-port block (nport.ts, D0212), drawn with four pins; placing it with a port layout or a pin count makes the rest. */
const nport: LibraryCell = nportCell(defaultPorts(4));

// ---------- Power symbols ----------

/**
 * A power symbol: the net is its Value (connectivity.ts, as KiCad's SCH_PIN::IsGlobalPower). Its pin
 * is at the origin; `down` rails (ground, negative supplies) are drawn below it, the others above, so
 * at rotation 0 every one is upright (KiCad's power.kicad_sym draws -12V pointing down the same way).
 * Its value is shown (symbol.place), so every rail says its name (batch 14 item 19).
 */
function power(name: string, rail: string, graphics: LibGraphic[], description: string, down: boolean, styles?: Record<string, LibGraphic[]>): LibraryCell {
  return cell({
    name, kind: "power", reference: "#PWR", description, keywords: ["power", "rail", rail],
    pins: [pin("1", rail, "power_in", 0, 0, down ? 270 : 90, 0, true)],
    graphics,
    power: "global",
    pinNames: { offset: 0, hidden: true },
    parameters: { value: { default: rail, field: "Value", description: "Net name" } },
    ...(styles ? { styles } : {}),
  });
}
/** Signal ground: a stem and a hollow triangle (common US and KiCad practice). */
const ground = power("GND", "GND", [line([[0, 0], [0, -1.27], [1.27, -1.27], [0, -2.54], [-1.27, -1.27], [0, -1.27]])], "Ground (power symbol: joins the net named by its value)", true);
/** Earth: three shortening bars (IEEE 315 and IEC 60617 S00200 draw it alike). */
const earth = power("Earth", "Earth", [line([[0, 0], [0, -1.27]]), line([[-1.524, -1.27], [1.524, -1.27]]), line([[-1.016, -1.778], [1.016, -1.778]]), line([[-0.508, -2.286], [0.508, -2.286]])], "Earth ground (power symbol: joins the net named by its value)", true);
/** Chassis / frame: a bar with three slanted strokes (IEEE 315 and IEC 60617 S00203 alike). */
const chassis = power("Chassis", "Chassis", [line([[0, 0], [0, -1.27]]), line([[-1.524, -1.27], [1.524, -1.27]]), ...[-1.524, 0, 1.524].map((x) => line([[x, -1.27], [x - 0.762, -2.286]]))], "Chassis / frame ground (power symbol: joins the net named by its value)", true);
const upArrow = [line([[0, 0], [0, 1.27]]), line([[-0.762, 1.27], [0, 2.54], [0.762, 1.27]])];
const upBar = [line([[0, 0], [0, 1.778]]), line([[-1.27, 1.778], [1.27, 1.778]])];
const rail = power("VCC", "VCC", upArrow, "Supply rail, positive (power symbol: the net is its value: VCC, +3V3, +5V, …); drawn above its pin", false, { bar: upBar });
const negativeRail = power("VEE", "VEE", upArrow.map((g) => ({ ...g, pts: (g as { pts: Point[] }).pts.map((p) => ({ x: p.x, y: p.y ? -p.y : 0 })) }) as LibGraphic), "Supply rail, negative (power symbol: the net is its value: VEE, -5V, -12V, …); drawn below its pin, pointing down", true, { bar: upBar.map((g) => ({ ...g, pts: (g as { pts: Point[] }).pts.map((p) => ({ x: p.x, y: p.y ? -p.y : 0 })) }) as LibGraphic) });

// ---------- Logic (D0510, batch 32 g12) ----------

/**
 * A generic logic part: an IEC 60617 box with its qualifying symbol (&, ≥1, =1, 1), inputs left, outputs right,
 * VDD on top and VSS below. Its models are entries (generic-logic.ts), named in Zhinu.Sim.Model; no KiCad Sim.* fields.
 * Pin numbers follow the single-gate SOT-23-5 parts (74LVC1G00: 1 A, 2 B, 3 GND, 4 Y, 5 VCC) where there is one; the
 * flip-flop's and counter's are FITTED.
 */
function logicCell(p: LogicPart): LibraryCell {
  const ins = p.pins.filter((x) => x.side === "in");
  const outs = p.pins.filter((x) => x.side === "out");
  const rows = Math.max(ins.length, outs.length, 2);
  const h = Math.ceil(rows / 2) * G + G / 2 + (rows % 2 ? G / 2 : 0);
  const half = Math.max(5.08, Math.ceil(h / 1.27) * 1.27);
  const ys = (n: number) => Array.from({ length: n }, (_, i) => q(((n - 1) / 2 - i) * G));
  const pins: LibPin[] = [
    ...ins.map((x, i) => pin(x.number, x.name, "input", -7.62, ys(ins.length)[i]!, 0)),
    ...outs.map((x, i) => pin(x.number, x.name, "output", 7.62, ys(outs.length)[i]!, 180)),
    ...p.pins.filter((x) => x.side === "vdd").map((x) => pin(x.number, x.name, "power_in", 0, half + G, 270)),
    ...p.pins.filter((x) => x.side === "vss").map((x) => pin(x.number, x.name, "power_in", 0, -half - G, 90)),
  ];
  const graphics: LibGraphic[] = [
    rect([-5.08, half], [5.08, -half], "background"),
    { kind: "text", at: { x: 0, y: q(half - 1.524) }, text: p.label, style: { size: 1.27, angle: 0, h: "center", v: "center", hidden: false, bold: false, italic: false }, unit: 1, bodyStyle: 1, width: 0, fill: "none" } as LibGraphic,
    ...(p.invert ? outs.map((_, i) => circle([5.715, ys(outs.length)[i]!], 0.635)) : []),
  ];
  const fn = p.pins.length === 5 || p.pins.length === 4;
  return cell({
    name: p.name, kind: "ic", reference: "U",
    description: `${p.title} (generic logic: functional XSPICE model${p.electrical ? " and a CMOS electrical model" : ""}; not a buyable part)`,
    keywords: p.keywords,
    pins, graphics,
    pinNames: { offset: 0.254, hidden: false },
    pinNumbersHidden: false,
    parameters: { value: value(p.name, "", "Shown value") },
    ...(p.package
      ? { packages: { [p.package.name]: { footprint: p.package.footprint, ...(p.package.description ? { description: p.package.description } : {}) } }, defaultPackage: p.package.name }
      : fn ? { packages: { "SOT-23-5": { footprint: "Package_TO_SOT_SMD:SOT-23-5" } }, defaultPackage: "SOT-23-5" } : {}),
    // spice.ts LIBRARY_MODEL_FIELD (not imported: spice.ts is heavy and imports the library side).
    model: { "Zhinu.Sim.Model": defaultLogicEntry(p) },
  });
}
const logicCells = LOGIC_PARTS.map(logicCell);

// ---------- Sources, battery, switches (batch 33 g1, D0511) ----------
//
// Drawn to the approved mockup apps/zhinu/docs/mockups/generic-symbols-batch-33.html, with the pins placed
// where KiCad 9.0.8's own symbols have them (Simulation_SPICE.kicad_sym VDC / IDC / ESOURCE / GSOURCE,
// Device.kicad_sym Battery, Switch.kicad_sym SW_SPST / SW_SPDT / SW_Push), so `libraries.setStyle adopt`
// can turn those into these cells (style-switch.ts). One cell per kind; what changes between forms is an
// input (the waveform, E / G / F / H, cells, poles × throws × form): the cells whose drawing changes with
// an input are drawn by the `zhinu.generic-symbol` generator (`parametricCell`), as the connector's is by
// its pin count (D0369). Simulated with no Sim fields (generic-sim.ts), as R / C / L are.
//
// ANSI / IEC (b9): checked as far as published sources allow; the IEC 60617 tables themselves are paid
// and weren't read, so every IEC form is FITTED (D0511 lists what each one rests on).

const plus = (x: number, y: number, s = 0.635): LibGraphic[] => [line([[x - s, y], [x + s, y]]), line([[x, y - s], [x, y + s]])];
const minus = (x: number, y: number, s = 0.635): LibGraphic => line([[x - s, y], [x + s, y]]);
/** An arrow from a to b, its head at b. */
function arrow(a: [number, number], b: [number, number], h = 0.635): LibGraphic[] {
  const t = Math.atan2(b[1] - a[1], b[0] - a[0]);
  const w = 0.4;
  const p = (dt: number): [number, number] => [b[0] - h * Math.cos(t + dt), b[1] - h * Math.sin(t + dt)];
  return [line([a, b]), line([p(w), b, p(-w)])];
}
/** A dashed straight line as short strokes (KiCad's symbol strokes are solid here). */
function dashed(a: [number, number], b: [number, number], on = 0.508, off = 0.381): LibGraphic[] {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len;
  const out: LibGraphic[] = [];
  for (let s = 0; s < len - 1e-9; s += on + off) {
    const e = Math.min(len, s + on);
    out.push(line([[a[0] + ux * s, a[1] + uy * s], [a[0] + ux * e, a[1] + uy * e]]));
  }
  return out;
}

const SRC_R = 3.048;
const SRC_TOP = (name = "+") => pin("1", name, "passive", 0, 5.08, 270, 5.08 - SRC_R);
const SRC_BOTTOM = (name = "-") => pin("2", name, "passive", 0, -5.08, 90, 5.08 - SRC_R);

/** A source's waveforms (b8): the value says the waveform as KiCad infers it from a V / I part's Value (spice.ts `inferredSource`). */
export const SOURCE_WAVEFORMS = ["dc", "ac", "sine", "pulse", "pwl", "exp"] as const;
const WAVEFORM_LABELS: Record<string, string> = { dc: "DC", ac: "AC", sine: "Sine", pulse: "Pulse", pwl: "PWL", exp: "Exp" };
const SOURCE_VALUES: Record<"V" | "I", Record<string, string>> = {
  V: { dc: "5", ac: "AC 1", sine: "SIN(0 1 1k)", pulse: "PULSE(0 5 0 1n 1n 0.5m 1m)", pwl: "PWL(0 0 1m 5)", exp: "EXP(0 5 0 0.1m 1m 0.1m)" },
  I: { dc: "1m", ac: "AC 1", sine: "SIN(0 1m 1k)", pulse: "PULSE(0 1m 0 1n 1n 0.5m 1m)", pwl: "PWL(0 0 1m 1m)", exp: "EXP(0 1m 0 0.1m 1m 0.1m)" },
};
const waveform = (): CellParameter => ({ default: "dc", choices: [...SOURCE_WAVEFORMS], labels: WAVEFORM_LABELS, description: "Waveform" });

/**
 * Independent voltage source. ANSI (IEEE 315 as commonly drawn): a circle with + and −, kept for sine and AC
 * too (Ben's b7: "can we just have circle with plus minus?"). IEC 60617: a circle with a line along the
 * conductors (an ideal voltage source is a short for its internal resistance), + beside pin 1 (FITTED).
 */
const voltageSource = cell({
  name: "V", kind: "source", reference: "V", description: "Voltage source (generic: the waveform is an input and the value says it: 5, AC 1, SIN(0 1 1k), PULSE(…), PWL(…); simulated with no Sim fields)",
  keywords: ["source", "voltage", "V", "supply", "sine", "pulse", "pwl", "dc", "ac", "VDC", "VSIN", "VPULSE"],
  pins: [SRC_TOP(), SRC_BOTTOM()],
  graphics: [circle([0, 0], SRC_R), ...plus(0, 1.524), minus(0, -1.524)],
  styles: { iec: [circle([0, 0], SRC_R), line([[0, SRC_R], [0, -SRC_R]]), ...plus(-1.905, 4.064, 0.508)] },
  parameters: { waveform: waveform(), value: value(SOURCE_VALUES.V.dc!, "V", "Value (5, AC 1, SIN(…), PULSE(…), PWL(…), EXP(…))") },
});

/**
 * Independent current source. The arrow is the way current flows through the source, pin 1 to pin 2, as in
 * SPICE (`I n+ n-`) and KiCad's IDC. IEC 60617: a circle with a line across the conductors (an ideal current
 * source is open for its internal resistance), the arrow beside it (FITTED).
 */
const currentSource = cell({
  name: "I", kind: "source", reference: "I", description: "Current source (generic: the waveform is an input and the value says it; the arrow is the current through it, pin 1 to pin 2; simulated with no Sim fields)",
  keywords: ["source", "current", "I", "IDC", "ISIN", "IPULSE"],
  pins: [SRC_TOP(), SRC_BOTTOM()],
  graphics: [circle([0, 0], SRC_R), ...arrow([0, 1.905], [0, -1.905], 0.762)],
  styles: { iec: [circle([0, 0], SRC_R), line([[-SRC_R, 0], [SRC_R, 0]]), ...arrow([1.524, 4.572], [1.524, 2.794], 0.508)] },
  parameters: { waveform: waveform(), value: value(SOURCE_VALUES.I.dc!, "A", "Value (1m, AC 1, SIN(…), PULSE(…), PWL(…), EXP(…))") },
});

/** E / G / F / H (b8): which one is an input; the output and control pins where KiCad's ESOURCE / GSOURCE have them. */
export const CONTROLLED_TYPES = ["E", "G", "F", "H"] as const;
const CONTROLLED_LABELS: Record<string, string> = { E: "E V→V", G: "G V→I", F: "F I→I", H: "H I→V" };
const CONTROLLED_VALUES: Record<string, string> = { E: "10", G: "1m", F: "100", H: "1k" };
const CONTROLLED_UNITS: Record<string, string> = { E: "", G: "S", F: "", H: "Ω" };
const diamond = line([[0, 2.54], [2.54, 0], [0, -2.54], [-2.54, 0], [0, 2.54]]);
function controlledGraphics(type: string): LibGraphic[] {
  const voltageOut = type === "E" || type === "H";
  const currentIn = type === "F" || type === "H";
  return [
    diamond,
    ...(voltageOut ? [...plus(0, 1.016, 0.508), minus(0, -1.016, 0.508)] : arrow([0, 1.524], [0, -1.524], 0.635)),
    // Control: a voltage sensed across 3 (+) and 4 (−), or the current that flows in 3 and out 4 (a short between them).
    ...(currentIn ? arrow([-5.08, 2.54], [-5.08, -2.54], 0.635) : [...plus(-3.81, 3.302, 0.381), minus(-3.81, -3.302, 0.381)]),
  ];
}
function controlledCell(type: string): LibraryCell {
  const t = (CONTROLLED_TYPES as readonly string[]).includes(type) ? type : "E";
  const currentIn = t === "F" || t === "H";
  const c = cell({
    name: "Controlled", kind: "source", reference: t, description: "Controlled source: E (voltage-controlled voltage), G (voltage-controlled current), F (current-controlled current), H (current-controlled voltage); the type is an input, the value its gain (simulated with no Sim fields)",
    keywords: ["controlled", "dependent", "VCVS", "VCCS", "CCCS", "CCVS", "E", "G", "F", "H", "ESOURCE", "GSOURCE"],
    pins: [
      pin("1", "+", "passive", 0, 5.08, 270), pin("2", "-", "passive", 0, -5.08, 90),
      pin("3", currentIn ? "in" : "C+", "input", -5.08, 5.08, 270), pin("4", currentIn ? "out" : "C-", "input", -5.08, -5.08, 90),
    ],
    graphics: controlledGraphics(t),
    parameters: {
      type: { default: t, choices: [...CONTROLLED_TYPES], labels: CONTROLLED_LABELS, description: "Type" },
      value: value(CONTROLLED_VALUES[t]!, CONTROLLED_UNITS[t]!, "Gain"),
    },
  });
  return { ...c, symbol: { ...c.symbol, libId: `${GENERIC_KICAD_LIB}:Controlled_${t}` }, views: { ...c.views, symbol: { generator: { id: GENERIC_SYMBOL_GENERATOR_ID, version: GENERIC_SYMBOL_GENERATOR_VERSION } } } };
}

/** A battery (IEC 60617 S00898 / IEEE 315: the same in both, a long thin plate (+) and a short thick one): one cell or several. */
function batteryCell(cells: string): LibraryCell {
  const one = cells !== "several";
  const plate = (y: number, long: boolean): LibGraphic => (long ? line([[-2.032, y], [2.032, y]]) : line([[-1.016, y], [1.016, y]], 0.508));
  const top = one ? 0.635 : 2.286;
  const graphics = one
    ? [plate(0.635, true), plate(-0.635, false), ...plus(-2.286, 2.032, 0.381)]
    : [plate(2.286, true), plate(1.524, false), ...dashed([0, 1.016], [0, -1.016], 0.381, 0.254), plate(-1.524, true), plate(-2.286, false), ...plus(-2.286, 3.556, 0.381)];
  const c = cell({
    name: "Battery", kind: "battery", reference: "BT", description: "Battery (generic: voltage, cells and internal resistance are inputs; simulated as a DC source with no Sim fields; not a buyable part)",
    keywords: ["battery", "cell", "BT", "coin", "accumulator"],
    pins: [pin("1", "+", "passive", 0, 5.08, 270, 5.08 - top), pin("2", "-", "passive", 0, -5.08, 90, 5.08 - top)],
    graphics,
    parameters: {
      cells: { default: one ? "1" : "several", choices: ["1", "several"], labels: { "1": "1 cell", several: "Several cells" }, description: "Cells drawn" },
      value: value(one ? "3V" : "9V", "V", "Voltage"),
      r: { default: "0", unit: "Ω", description: "Internal resistance (simulation)" },
    },
    packages: { "CR2032": { footprint: "Battery:BatteryHolder_Keystone_3034_1x20mm" }, "9V-clip": { footprint: "Battery:BatteryHolder_MPD_BA9VPC_1xPP3" } },
    defaultPackage: one ? "CR2032" : "9V-clip",
  });
  return { ...c, symbol: { ...c.symbol, libId: `${GENERIC_KICAD_LIB}:${one ? "Battery_Cell" : "Battery"}` }, views: { ...c.views, symbol: { generator: { id: GENERIC_SYMBOL_GENERATOR_ID, version: GENERIC_SYMBOL_GENERATOR_VERSION } } } };
}

/**
 * A brushed DC motor's blank form (Q0150): every number is empty, since a motor nobody named has none. A real one is a cell
 * with the same fields filled in, each with where it is from. Simulated from them alone (dc-motor.ts).
 */
const motor = cell({
  name: "Motor", kind: "other", board: "off", reference: "M", description: "DC motor with brushes, with or without a gearbox (generic: a blank form; fill in what its data sheet or seller says, and it turns in a simulation; not a buyable part)",
  keywords: ["motor", "dc motor", "gearmotor", "brushed", "wheel", "M"],
  pins: [pin("1", "+", "passive", 0, 5.08, 270, 2.54), pin("2", "-", "passive", 0, -5.08, 90, 2.54)],
  graphics: [circle([0, 0], 2.54), line([[-1.016, -1.016], [-1.016, 1.016], [0, -0.254], [1.016, 1.016], [1.016, -1.016]]), ...plus(-1.778, 3.81, 0.381)],
  parameters: {
    value: value("DC motor", "", "Its name"),
    ...Object.fromEntries(MOTOR_FIGURES.map((f) => [f.key, { default: "", ...(f.unit ? { unit: f.unit } : {}), field: f.field, description: `${f.about}, like ${f.form}${f.needed ? "" : ". May stay blank"}` }])),
    source: { default: "", field: MOTOR_SOURCE, description: "Where the numbers are from: a data sheet, a seller's page, or who measured them. For one of them: Stall current: measured by …; the rest" },
  },
});

// ----- Switches (b11): poles × throws × form; the position is a field (simulation), the drawing its rest -----

export const SWITCH_FORMS = ["toggle", "slide", "rotary", "push-no", "push-nc"] as const;
export type SwitchForm = (typeof SWITCH_FORMS)[number];
const FORM_LABELS: Record<string, string> = { toggle: "Toggle", slide: "Slide", rotary: "Rotary", "push-no": "Push NO", "push-nc": "Push NC" };
export const SWITCH_MAX_POLES = 4, SWITCH_MAX_THROWS = 12;
/** KiCad's 2.54 mm pin header with n pins (one row up to 40, else two rows; KiCad makes 1x01…1x40, 2x01…2x40). */
const header = (n: number) => (n <= 40 ? `Connector_PinHeader_2.54mm:PinHeader_1x${String(n).padStart(2, "0")}_P2.54mm_Vertical` : `Connector_PinHeader_2.54mm:PinHeader_2x${String(Math.ceil(n / 2)).padStart(2, "0")}_P2.54mm_Vertical`);

/** One switch's shape: poles, throws, form (as placed: binding parameters). */
export interface SwitchShape {
  poles: number;
  throws: number;
  form: SwitchForm;
}
export function switchShape(p: Record<string, string | undefined>): SwitchShape {
  const n = (v: string | undefined, max: number) => Math.min(max, Math.max(1, Math.floor(Number(v)) || 1));
  const form = (SWITCH_FORMS as readonly string[]).includes(p["form"] ?? "") ? (p["form"] as SwitchForm) : "toggle";
  return { poles: n(p["poles"], SWITCH_MAX_POLES), throws: n(p["throws"], SWITCH_MAX_THROWS), form };
}
const push = (f: SwitchForm) => f === "push-no" || f === "push-nc";

/**
 * The pin numbers of pole `p` (1-based): its common, then its throws in order. One throw: 1 common, 2 throw
 * (KiCad's SW_SPST, SW_Push). Two: 1 throw 1, 2 common, 3 throw 2 (KiCad's SW_SPDT, the usual 1-2-3 with the
 * centre common). More (rotary): 1 common, 2 … m+1 the throws. The next pole goes on from there.
 */
export function switchPins(s: Pick<SwitchShape, "throws">, p: number): { common: string; throws: string[] } {
  const base = (p - 1) * (s.throws + 1);
  if (s.throws === 2) return { common: String(base + 2), throws: [String(base + 1), String(base + 3)] };
  return { common: String(base + 1), throws: Array.from({ length: s.throws }, (_, i) => String(base + 2 + i)) };
}

/**
 * The position a switch rests in (how it's drawn, IEEE 315 / IEC 60617: unoperated): 0 = no throw made,
 * else the throw (1-based). One-throw toggles and push NO rest open, push NC rests closed, the rest on throw 1.
 */
export const switchRest = (s: SwitchShape): number => (s.throws === 1 ? (s.form === "push-nc" ? 1 : 0) : 1);

/** The words for a position on this switch, and what a position text means (0 = open). */
export function switchPositions(s: SwitchShape): string[] {
  if (push(s.form)) return ["released", "pressed"];
  if (s.throws === 1) return ["open", "closed"];
  return [...Array.from({ length: s.throws }, (_, i) => String(i + 1)), "off"];
}
export function switchPosition(s: SwitchShape, text: string): number | undefined {
  const t = text.trim().toLowerCase().replace(/^(throw|position|pos)\s*/, "");
  if (t === "" || t === "rest") return switchRest(s);
  if (push(s.form)) {
    if (t === "released") return switchRest(s);
    if (t === "pressed") return s.throws === 1 ? 1 - switchRest(s) : 2;
  }
  if (t === "open" || t === "off") return 0;
  if (t === "closed" || t === "on") return s.throws === 1 ? 1 : undefined;
  const n = Number(t);
  return Number.isInteger(n) && n >= 1 && n <= s.throws ? n : undefined;
}

function switchCell(s: SwitchShape): LibraryCell {
  const m = s.throws;
  const pitch = (Math.max(m, 2) + 1) * G;
  const ys = (y0: number) => (m === 1 ? [y0] : m === 2 ? [y0 + G, y0 - G] : Array.from({ length: m }, (_, i) => y0 + ((m - 1) / 2 - i) * G));
  const pins: LibPin[] = [];
  const ansi: LibGraphic[] = [], iec: LibGraphic[] = [];
  const rest = switchRest(s);
  const blades: [number, number][] = [];
  for (let p = 1; p <= s.poles; p++) {
    const y0 = -(p - 1) * pitch;
    const nums = switchPins(s, p);
    pins.push(pin(nums.common, "", "passive", -5.08, y0, 0));
    const ty = ys(y0);
    ty.forEach((y, i) => pins.push(pin(nums.throws[i]!, "", "passive", 5.08, y, 180)));
    // ANSI: open contacts as small circles; the blade from the common's contact to the rest position.
    ansi.push(circle([-2.032, y0], 0.508), ...ty.map((y) => circle([2.032, y], 0.508)));
    const at = rest ? ty[rest - 1]! : undefined;
    if (s.form === "push-no" && m === 1) ansi.push(line([[-2.54, y0 + 1.524], [2.54, y0 + 1.524]]));
    else if (s.form === "push-nc" && m === 1) ansi.push(line([[-2.54, y0 - 0.762], [2.54, y0 - 0.762]]));
    else if (at !== undefined) ansi.push(line([[-1.651, y0 + (at > y0 ? 0.381 : at < y0 ? -0.381 : 0.381)], [1.651, at + (at > y0 ? -0.254 : at < y0 ? 0.254 : 0.381)]]));
    else ansi.push(line([[-1.651, y0 + 0.381], [2.032, y0 + 2.032]]));
    // IEC 60617 (S00227 make contact, S00230 change-over, FITTED): the blade from the line end, the fixed
    // contacts as short stubs, no circles.
    if (m === 1) iec.push(line([[2.54, y0], [2.54, y0 + 1.016]]));
    else ty.forEach((y) => iec.push(line([[2.54, y], [1.524, y]])));
    const iecEnd: [number, number] = at !== undefined ? (m === 1 ? [2.54, y0] : [1.524, at]) : [2.286, y0 + 2.286];
    if (s.form === "push-nc" && m === 1) iec.push(line([[-2.54, y0], [2.794, y0 + 0.762]]), line([[2.54, y0], [2.54, y0 + 1.016]]));
    else iec.push(line([[-2.54, y0], iecEnd]));
    blades.push([0, y0 + (at !== undefined ? (at - y0) / 2 : 1.143)]);
    if (s.form === "rotary") {
      const turn = arc([-0.762, y0 + 2.286], [0.381, y0 + 1.27], [0.508, y0 - 0.508]);
      ansi.push(turn);
      iec.push(turn);
    }
  }
  // Push operators: a plunger above the top pole (ANSI: a stem and a cap; IEC: a dashed link to a push cap, S00254, FITTED).
  if (push(s.form)) {
    const y = 3.048 + (m === 1 && s.form === "push-no" ? 0 : 0.762);
    const from = m === 1 && s.form === "push-no" ? 1.524 : m === 1 ? -0.762 : blades[0]![1];
    ansi.push(line([[0, from], [0, y]]), line([[-1.016, y], [1.016, y]]));
    iec.push(...dashed([0, blades[0]![1]], [0, y]), line([[-0.762, y + 0.762], [-0.762, y], [0.762, y], [0.762, y + 0.762]]));
  }
  // Poles move together: a dashed link through the blades (IEEE 315 / IEC 60617 S00146 mechanical link).
  if (s.poles > 1) {
    const link = dashed([0, blades[0]![1]], [0, blades[blades.length - 1]![1]]);
    ansi.push(...link);
    iec.push(...link);
  }
  const short = s.poles === 1 && m <= 2 && !push(s.form) ? (m === 1 ? "SPST" : "SPDT") : s.poles === 2 && m <= 2 && !push(s.form) ? (m === 1 ? "DPST" : "DPDT") : push(s.form) ? (s.form === "push-no" ? "SW_Push" : "SW_Push_NC") : `${s.poles}P${m}T`;
  const name = `SW_${s.poles}P${m}T_${s.form.replace("-", "_").toUpperCase()}`;
  const positions = switchPositions(s);
  const restWord = push(s.form) ? "released" : m === 1 ? (rest ? "closed" : "open") : String(rest);
  const c = cell({
    name: "Switch", kind: "switch", reference: "SW",
    description: "Switch (generic: poles, throws, form and position are inputs; simulated with no Sim fields, the position changing at given times; not a buyable part)",
    keywords: ["switch", "SPST", "SPDT", "DPDT", "toggle", "slide", "rotary", "push", "button", "tactile", "pole", "throw"],
    pins, graphics: ansi, styles: { iec },
    parameters: {
      poles: { default: String(s.poles), choices: Array.from({ length: SWITCH_MAX_POLES }, (_, i) => String(i + 1)), description: "Poles" },
      throws: { default: String(m), choices: Array.from({ length: SWITCH_MAX_THROWS }, (_, i) => String(i + 1)), description: "Throws" },
      form: { default: s.form, choices: [...SWITCH_FORMS], labels: FORM_LABELS, description: "Form" },
      position: { default: restWord, choices: positions, field: "Position", description: "Position (where a run starts; drawn at rest)" },
      switching: { default: "", field: "Switching", description: "Switching (2 at 1ms, 1 at 3ms)" },
      ron: { default: "10m", unit: "Ω", description: "On resistance (simulation)" },
      roff: { default: "1G", unit: "Ω", description: "Off resistance (simulation)" },
      value: value(short, "", "Shown value"),
    },
    // A panel switch on wires: a pin header with a pin per contact (1 … n, the switch's own numbers); the push
    // button's 6 mm tactile footprints where it has two pins, as SW_Push had.
    packages: {
      ...(push(s.form) && s.poles === 1 && m === 1 ? { "6mm-THT": { footprint: "Button_Switch_THT:SW_PUSH_6mm" }, "6mm-SMD": { footprint: "Button_Switch_SMD:SW_SPST_PTS645Sx43SMTR92" } } : {}),
      "wires": { footprint: header(pins.length), description: "On wires (a panel switch): a pin header, a pin per contact" },
    },
    defaultPackage: push(s.form) && s.poles === 1 && m === 1 ? "6mm-THT" : "wires",
  });
  return { ...c, symbol: { ...c.symbol, libId: `${GENERIC_KICAD_LIB}:${name}` }, views: { ...c.views, symbol: { generator: { id: GENERIC_SYMBOL_GENERATOR_ID, version: GENERIC_SYMBOL_GENERATOR_VERSION } } } };
}

const GENERIC_SYMBOL_GENERATOR_ID = "zhinu.generic-symbol", GENERIC_SYMBOL_GENERATOR_VERSION = 1;
/** The cells whose drawing follows their inputs (D0511): Switch (poles, throws, form), Controlled (type), Battery (cells). */
export const PARAMETRIC_CELLS = new Set(["Switch", "Controlled", "Battery"]);
const symbolInputs = (cellName: string, p: Record<string, string | undefined>): Record<string, string> =>
  cellName === "Switch" ? (({ poles, throws, form }) => ({ poles: String(poles), throws: String(throws), form }))(switchShape(p))
    : cellName === "Controlled" ? { type: (CONTROLLED_TYPES as readonly string[]).includes(p["type"] ?? "") ? p["type"]! : "E" }
      : { cells: p["cells"] === "several" ? "several" : "1" };

export const GENERIC_SYMBOL_GENERATOR: BuiltinGenerator<{ cell: string; parameters: Record<string, string> }, LibraryCell> = registerGenerator({
  id: GENERIC_SYMBOL_GENERATOR_ID, version: GENERIC_SYMBOL_GENERATOR_VERSION, kind: "builtin", view: "symbol",
  title: "Generic symbol by inputs", description: "The generic switch (poles × throws × form), controlled source (E / G / F / H) and battery (cells) drawn for their inputs (D0511)",
  run: (i) => (i.cell === "Switch" ? switchCell(switchShape(i.parameters)) : i.cell === "Controlled" ? controlledCell(i.parameters["type"] ?? "E") : batteryCell(i.parameters["cells"] ?? "1")),
});

/**
 * A generic cell for these inputs (D0511), or undefined when its drawing and defaults don't depend on them:
 * the switch, controlled source and battery through their generator (cached; `.provenance` says which),
 * a source with its value's default for the waveform. Placing, updating and the Library view's output all
 * go through it, so the inputs picked are the part placed.
 */
export function parametricGenerated(c: Pick<LibraryCell, "name" | "symbol">, parameters: Record<string, string | undefined> = {}): Generated<LibraryCell> | undefined {
  if (!PARAMETRIC_CELLS.has(c.name) || !c.symbol.libId.startsWith(`${GENERIC_KICAD_LIB}:`)) return undefined;
  return runGenerator(GENERIC_SYMBOL_GENERATOR, { cell: c.name, parameters: symbolInputs(c.name, parameters) });
}
export function parametricCell(c: LibraryCell, parameters: Record<string, string | undefined> = {}): LibraryCell {
  const g = parametricGenerated(c, parameters);
  if (g) return g.output;
  if ((c.name === "V" || c.name === "I") && c.symbol.libId.startsWith(`${GENERIC_KICAD_LIB}:`)) {
    const w = parameters["waveform"];
    const v = w && Object.hasOwn(SOURCE_VALUES[c.name], w) ? SOURCE_VALUES[c.name][w] : undefined; // "constructor", "toString" aren't waveforms (batch 33 review)
    if (v && c.parameters["value"]?.default !== v) return { ...c, parameters: { ...c.parameters, value: { ...c.parameters["value"]!, default: v } } };
  }
  return c;
}


// ---------- The library ----------

const CELLS: LibraryCell[] = [
  resistor, potentiometer, capacitor, polarized, inductor, fuse, diode, zener, led, bjt(true), bjt(false), mosfet(true), mosfet(false), opamp, comparator, crystal,
  switchCell({ poles: 1, throws: 1, form: "toggle" }), pushSwitch, connector, nport, ...logicCells,
  voltageSource, currentSource, controlledCell("E"), batteryCell("1"), motor,
  ground, earth, chassis, rail, negativeRail,
];
export { genericModelEntries };

let built: Library | undefined;
/** Zhinü's generic library (built once). */
export function genericLibrary(): Library {
  built ??= { name: GENERIC_LIBRARY, title: "Zhinü generic parts", description: "Generic parts shipped with Zhinü: values and packages as parameters, SPICE models, a KiCad footprint per package. Not buyable: bind them to real parts before ordering.", builtin: true, cells: Object.fromEntries(CELLS.map((c) => [c.name, c])) };
  return built;
}

/** Subcircuit files of the generic library's models, by file name (what `${ZHINU_GENERIC}/<file>` names in Sim.Library). */
export function genericModelFiles(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const c of CELLS) {
    const lib = c.model?.fields["Sim.Library"];
    if (lib && c.model?.subckt) out[lib.replace("${ZHINU_GENERIC}/", "")] = `${c.model.subckt}\n`;
  }
  return out;
}

/** Points used by tests: every pin's connection point is on the 50 mil grid. */
export const onGrid = (p: Point) => [p.x, p.y].every((v) => Math.abs(v / 1.27 - Math.round(v / 1.27)) < 1e-6);
export { cellPinCount };
