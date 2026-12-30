/**
 * The quick circuit of a live run (D0528): the parts around an Arduino Uno or Nano, solved fast enough to keep up with the code
 * running at real speed. Resistors, capacitors, LEDs and diodes, pots, buttons and supplies; the board's pins with the same
 * resistances as in the full SPICE run (firmware.ts, from the datasheet); a servo (quick-servo.ts) and a buzzer's pitch
 * (quick-sound.ts) follow what the circuit does on their pins. Anything else is left open and named in `notes`.
 *
 * DC motors (quick-motor.ts) are solved along with it, and a motor driver (motor-driver.ts) switches its resistances (Q0150).
 *
 * It isn't SPICE: no inductors, transistors or other chips, no noise, no temperature in the parts themselves (what they give off can
 * warm a sensor: quick-heat.ts). `live.detail` runs a stretch in ngspice.
 *
 * Method: nodal analysis; capacitors by the two-stage, L-stable, second-order SDIRK formula (Alexander, "Diagonally implicit
 * Runge–Kutta methods for stiff O.D.E.'s", SIAM J. Numer. Anal. 14 (1977): γ = 1 − 1/√2), whose stages need no current from
 * before a pin switched; diodes by Newton's method, their series resistance inside each diode's own equation. Steps grow
 * and shrink by the difference between the two stages. Portable: no Node or browser API.
 */
import { computeNetlist } from "./connectivity.ts";
import { boardOfPart, wiringOnly } from "./boards.ts";
import { esp32camNotes, esp32camPins } from "./esp32-cam.ts";
import { ESP32_GPIOS, ESP32_IO } from "./esp32.ts";
import { PICO_IO } from "./rp2040.ts";
import { FIRMWARE_FIELD, type FirmwarePins, firmwarePins, FW_PIN_MAX_A, FW_R_HIGH, FW_R_LOW, FW_R_PULLUP, FW_RAIN } from "./firmware.ts";
import { figureTrouble, isDcMotor, maybeMotor, motorConstants, type MotorData, motorData, motorNotes, motorPins, readFigure } from "./dc-motor.ts";
import { QuickMotor } from "./quick-motor.ts";
import { BODY, DRIVER_LIMIT, DriverLogic, driverLimits, driverNotes, driverOf, type DriverPart, driverPins, driverSheet, SIDES } from "./motor-driver.ts";
import { QuickServo, type ServoData, servoData, servoNotes } from "./quick-servo.ts";
import { deviceModel, deviceOf, devicePins, type QuickDevice, signalsFor } from "./quick-devices.ts";
import type { DeviceLook } from "./live-run.ts";
import type { QuantityKind, SensorPart, Signal } from "./sources.ts";
import { QuickHeat } from "./quick-heat.ts";
import { QuickSound, type SoundState } from "./quick-sound.ts";
import type { LibSymbol, Project, SymbolInstance } from "./model.ts";
import { spiceToNumber } from "./sim.ts";
import { suggestStandIns } from "./sim-standins.ts";
import { buildSpice, type MissingModel, type SpiceElement, type SpiceOptions } from "./spice.ts";

export type QuickPart =
  | { kind: "R"; ref: string; a: string; b: string; ohms: number }
  | { kind: "C"; ref: string; a: string; b: string; farads: number }
  | { kind: "D"; ref: string; a: string; b: string; is: number; n: number; rs: number; led: boolean }
  /** `ohms`: a battery's inner resistance. */
  | { kind: "V"; ref: string; a: string; b: string; volts: number; ohms?: number }
  /** `a` is pin 1, `b` pin 3, `w` the wiper; position 0 is at pin 1. */
  | { kind: "pot"; ref: string; a: string; w: string; b: string; ohms: number; position: number }
  /** `closed`: a push-to-open one, which conducts until it is pressed. */
  | { kind: "button"; ref: string; a: string; b: string; pressed: boolean; closed?: true }
  /** Signal, + and −. The signal pin takes no current. */
  | { kind: "servo"; ref: string; s: string; p: string; n: string; data: ServoData }
  /** `a` is its + pin. It takes no current here. */
  | { kind: "buzzer"; ref: string; a: string; b: string }
  /** A sensor or a display (quick-devices.ts): the net of each of its roles that is wired. */
  | { kind: "device"; ref: string; model: string; pins: Record<string, string> }
  /** `a` is +. Open where its numbers don't make a motor (dc-motor.ts). */
  | { kind: "motor"; ref: string; a: string; b: string; data: MotorData }
  | ({ kind: "driver"; ref: string } & DriverPart);

/** The nets a part is on. */
export const quickNets = (p: QuickPart): string[] => (p.kind === "pot" ? [p.a, p.w, p.b] : p.kind === "servo" ? [p.s, p.p, p.n] : p.kind === "device" || p.kind === "driver" ? Object.values(p.pins) : [p.a, p.b]);

/** `port` "gp": a GPIO of the RP2040 or the ESP32, `bit` its number. */
export interface QuickPin { name: string; port: "b" | "c" | "d" | "gp"; bit: number; net?: string }

/** The electrical side of a chip's pins. */
export interface QuickIo {
  /** What a high pin and a pull-up go to (V). */
  volts: number;
  /** Resistance of a pin driven high and low (Ω), by its drive setting. */
  high: number[];
  low: number[];
  pull: number;
  pullDown: number;
}
/** The ATmega328P's (firmware.ts). It has no pull-downs, and one strength. */
const AVR_IO: QuickIo = { volts: 5, high: [FW_R_HIGH], low: [FW_R_LOW], pull: FW_R_PULLUP, pullDown: Infinity };

/** A schematic as a quick circuit: plain data, so it can go to a worker. */
export interface QuickNetlist {
  /** The part the program runs on. */
  ref: string;
  symbol: string;
  /** What runs the program; an ATmega328P when nothing is said. */
  chip?: "rp2040" | "esp32";
  /** An ESP32-CAM: an ESP32 with a camera and PSRAM. */
  camera?: true;
  /** Its pins' electrical side; an ATmega328P's at 5 V when nothing is said. */
  io?: QuickIo;
  /** Nets held at a voltage by the board: ground, 5 V, 3.3 V. */
  fixed: Record<string, number>;
  parts: QuickPart[];
  pins: QuickPin[];
  /** The Nano's A6 and A7, which reach only the ADC: no digital pin is there. */
  analog?: { name: string; channel: number; net?: string }[];
  /** Every net with more than one pin on it, for traces and names. */
  nets: string[];
  notes: string[];
  /** What its sensors sense, by ref: a slider of its own for what isn't here (sources.ts). */
  signals?: Record<string, Partial<Record<QuantityKind, Signal>>>;
  /** The schematic it was read from (debug-sim.ts `designHash`): parts, values and wiring, also of what is left out here. */
  design?: string;
}

/** Is it still the same circuit? What is said about it and what its sensors sense don't count. */
export const sameCircuit = (a: QuickNetlist, b: QuickNetlist): boolean => JSON.stringify({ ...a, notes: [], signals: undefined }) === JSON.stringify({ ...b, notes: [], signals: undefined });

/**
 * A push button or reed switch that is closed until it is worked. KiCad 9's Switch library: SW_Push_Open and its Dual ones
 * ("push-to-open", keywords "normally-closed") and SW_Reed_Opener ("default-closed"); a symbol of one's own by the same words.
 */
const closedAtRest = (libId: string, lib: LibSymbol | undefined): boolean =>
  /_open(er)?(_|$)/i.test(libId) || /push-to-open|normally[- ]closed|default-closed/i.test(`${lib?.fields["Description"] ?? ""} ${lib?.fields["ki_keywords"] ?? ""}`);

/** The generic LED or diode for a part with no model, here and in a stretch of the same run in full SPICE. */
const genericDiode = (m: Pick<MissingModel, "ref" | "libId" | "value">) => suggestStandIns(m.ref, m.libId, m.value, 2).find((x) => x === "led" || x === "diode");

/** For full SPICE of a quick circuit: its own stand-ins for parts with no model there, by symbol, and what to say about them. */
export function quickStandIns(missing: readonly MissingModel[], quick: QuickNetlist): { standIns: NonNullable<SpiceOptions["standIns"]>; notes: string[] } {
  const standIns: NonNullable<SpiceOptions["standIns"]> = {}, notes: string[] = [];
  for (const m of missing) {
    const p = quick.parts.find((x) => x.ref === m.ref);
    const id = p?.kind === "pot" ? "pot" : p?.kind === "button" ? "switch" : p?.kind === "D" ? genericDiode(m) : undefined;
    if (!p || !id) continue;
    standIns[m.symbolId] = { uuid: m.symbolId, symbolId: m.symbolId, standIn: id, params: p.kind === "pot" ? { r: String(p.ohms) } : {}, pins: {} };
    notes.push(`${m.ref} has no SPICE model: ${{ pot: "two plain resistors stand", switch: "a plain resistor, 10 mΩ or 1 GΩ, stands", led: "the same generic LED as in the quick run stands", diode: "the same generic diode as in the quick run stands" }[id]} in for it.`);
  }
  return { standIns, notes };
}

/** What a net is called to a person: without the root sheet's "/". */
export const plainNet = (n: string) => n.replace(/^\/(?=[^/]+$)/, "");

/** A SPICE number, or undefined. */
const num = (s: string): number | undefined => {
  const v = spiceToNumber(s);
  return Number.isFinite(v) ? v : undefined;
};

const TEMP_VT = 0.025852; // kT/q at 27 °C, ngspice's default temperature

interface Placed { ref: string; /** Its sheet's path. */ path: string; sym: SymbolInstance; lib?: LibSymbol }
function placed(project: Project): Placed[] {
  const out = new Map<string, Placed>();
  for (const d of Object.values(project.sheets)) for (const sym of d.symbols) {
    const lib = d.libSymbols[sym.libId];
    if (lib && lib.power !== "none") continue;
    for (const a of sym.annotations) if (!a.reference.startsWith("#") && !out.has(a.reference)) out.set(a.reference, { ref: a.reference, path: a.path, sym, ...(lib ? { lib } : {}) });
  }
  return [...out.values()];
}

/** Every part, by its symbol's uuid and its sheet's path. */
export const partsOf = (project: Project): { ref: string; part: string; path: string }[] => placed(project).map((p) => ({ ref: p.ref, part: p.sym.uuid, path: p.path }));

/** A board that runs a program, and its pins by function (`FirmwarePins`). */
export type BoardPins = Omit<FirmwarePins, "chip"> & { chip: "uno" | "nano" | "pico" | "esp32" | "esp32cam" };
/** The parts in a design that can run a program: an Uno, a Nano, a Pico, an ESP32-DevKitC or an ESP32-CAM, with their pins by function. */
export function boardsOf(project: Project): { ref: string; symbol: string; pins: BoardPins }[] {
  return placed(project).flatMap((p) => {
    const names = [p.sym.libId.split(":").pop(), p.sym.fields["Value"], p.lib?.fields["Value"]], pins = p.lib?.pins ?? [];
    const f = firmwarePins(names, pins);
    if (f) return f.chip !== "atmega328p" ? [{ ref: p.ref, symbol: p.sym.uuid, pins: { ...f, chip: f.chip } }] : [];
    const cam = esp32camPins(names, pins);
    if (cam) return [{ ref: p.ref, symbol: p.sym.uuid, pins: { chip: "esp32cam", ...cam } }];
    const b = boardOfPart(names, pins);
    const pins2 = b?.id === "pico" ? picoPins(b.points) : b?.id === "esp32-devkitc-v4" ? esp32Pins(b.points) : undefined;
    return pins2 ? [{ ref: p.ref, symbol: p.sym.uuid, pins: pins2 }] : [];
  });
}
/** A Pico's pins by function: "gp2", "gnd", "vbus"; `points` are boards.ts' names. */
function picoPins(points: Map<string, string>): BoardPins {
  const roles = new Map<string, string[]>(), names = new Map<string, string>();
  for (const [number, point] of points) {
    const role = /^A?GND\d*$/.test(point) ? "gnd" : point === "3V3" ? "v3v3" : point === "RUN" ? "reset" : point.toLowerCase();
    roles.set(role, [...(roles.get(role) ?? []), number]);
    if (!names.has(role)) names.set(role, point);
  }
  return { chip: "pico", roles, names };
}
/** The GPIOs of the ESP32-DevKitC's pins that aren't called by theirs (Espressif's pin table for the board). */
const ESP32_NAMED: Record<string, number> = { VP: 36, VN: 39, TX: 1, RX: 3, CLK: 6, D0: 7, D1: 8, D2: 9, D3: 10, CMD: 11 };
/** An ESP32-DevKitC's pins by function: "gp4", "gnd", "vcc". */
function esp32Pins(points: Map<string, string>): BoardPins {
  const roles = new Map<string, string[]>(), names = new Map<string, string>();
  for (const [number, point] of points) {
    const gpio = ESP32_NAMED[point] ?? (/^IO\d+$/.test(point) ? Number(point.slice(2)) : undefined);
    const role = gpio !== undefined ? `gp${gpio}` : /^GND\d*$/.test(point) ? "gnd" : point === "5V" ? "vcc" : point === "3V3" ? "v3v3" : point === "EN" ? "reset" : point.toLowerCase();
    roles.set(role, [...(roles.get(role) ?? []), number]);
    if (!names.has(role)) names.set(role, point);
  }
  return { chip: "esp32", roles, names };
}

/** What a motor without its numbers may be modelled as, by the SPICE element's letter. */
const INSTEAD: Record<string, string> = { R: "a resistor", C: "a capacitor", V: "a voltage source", D: "a diode" };
/** The servos of a schematic, with their figures (quick-servo.ts). */
export const servosOf = (project: Project): { ref: string; symbol: string; data: ServoData; wrong: string[] }[] =>
  placed(project).flatMap((p) => (!isDcMotor(p.sym, p.lib?.pins.length) && isServo(p.sym.libId, p.sym.fields["Value"]) ? [{ ref: p.ref, symbol: p.sym.uuid, ...servoData(p.sym.fields) }] : []));
/** The DC motors of a schematic (dc-motor.ts); `why`: its numbers don't make one. */
export const motorsOf = (project: Project): { ref: string; symbol: string; why?: string }[] =>
  placed(project).flatMap((p) => {
    if (!isDcMotor(p.sym, p.lib?.pins.length)) return [];
    const c = motorConstants(motorData(p.sym.fields).data);
    return [{ ref: p.ref, symbol: p.sym.uuid, ...("why" in c ? { why: c.why } : {}) }];
  });
/** The sensors of a schematic that are simulated (quick-devices.ts), and what each senses. */
export const sensorsOf = (project: Project): SensorPart[] =>
  placed(project).flatMap((p) => {
    const m = deviceOf(p.sym.libId, p.sym.fields["Value"]);
    return m?.senses.length && devicePins(m, p.lib?.pins ?? []) ? [{ ref: p.ref, part: p.sym.uuid, path: p.path, model: m.id, senses: m.senses }] : [];
  });
/** A board in the schematic that Qixi can wire up but not run a program on, and that in words. */
export function boardThatOnlyWires(project: Project): { ref: string; why: string } | undefined {
  for (const p of placed(project)) {
    const b = boardOfPart([p.sym.libId.split(":").pop(), p.sym.fields["Value"], p.lib?.fields["Value"]], p.lib?.pins ?? []), why = b && wiringOnly(b.id);
    if (why) return { ref: p.ref, why };
  }
  return undefined;
}

const modelParams = (defs: string[] | undefined, name: string): { params: Record<string, string>; type: string } | undefined => {
  for (const d of defs ?? []) {
    const m = new RegExp(`\\.model\\s+${name.replace(/[^\w]/g, "\\$&")}\\s+(\\w+)\\s*\\(?([^)]*)\\)?`, "i").exec(d.replace(/\n\+/g, " "));
    if (m) return { type: m[1]!.toUpperCase(), params: Object.fromEntries([...m[2]!.matchAll(/(\w+)\s*=\s*(\S+)/g)].map((x) => [x[1]!.toLowerCase(), x[2]!])) };
  }
  return undefined;
};

/** Where a pot starts, 0 to 1: `position=` in its simulation parameters, else half way. The wired-up view draws it there too. */
export function potStart(fields: Readonly<Record<string, string | undefined>>): number {
  const at = Number(/(?:^|\s)position=(\S+)/.exec(fields["Zhinu.Sim.Params"] ?? "")?.[1] ?? 0.5);
  return Number.isFinite(at) ? Math.min(1, Math.max(0, at)) : 0.5;
}

/** Read the open schematic for a quick run of the program on `symbol`. */
export function quickNetlist(project: Project, symbol: string, opts: Pick<SpiceOptions, "readLibrary" | "libraryModels"> = {}): QuickNetlist {
  const all = placed(project);
  const board = boardsOf(project).find((b) => b.symbol === symbol);
  if (!board) throw new Error("The part this program runs on isn't an Arduino Uno or Nano, a Raspberry Pi Pico, an ESP32-DevKitC or an ESP32-CAM in the open schematic");
  const pico = board.pins.chip === "pico", cam = board.pins.chip === "esp32cam", esp32 = cam || board.pins.chip === "esp32";
  const nl = computeNetlist(project);
  const netOf = new Map<string, string>();
  for (const n of nl.nets) if (n.nodes.length > 1) for (const x of n.nodes) netOf.set(`${x.ref}.${x.pin}`, plainNet(n.name));
  const notes: string[] = [];
  const parts: QuickPart[] = [];
  /** Taken up when every resistor is known. */
  const stiff: string[] = [];
  const drivers: (Extract<QuickPart, { kind: "driver" }> & { own?: string | undefined })[] = [];
  const fixed: Record<string, number> = {};
  const hold = (role: string, volts: number) => {
    for (const num of board.pins.roles.get(role) ?? []) {
      const net = netOf.get(`${board.ref}.${num}`);
      if (net) fixed[net] = volts;
    }
  };
  hold("gnd", 0);
  hold(pico ? "vbus" : "vcc", 5);
  if (pico) hold("adc_vref", PICO_IO.volts);
  hold("ioref", 5);
  hold("v3v3", 3.3);
  const vin = (board.pins.roles.get("vin") ?? []).some((n) => netOf.has(`${board.ref}.${n}`));
  if (cam) notes.push(...esp32camNotes(board.ref, (role) => (board.pins.roles.get(role) ?? []).some((n) => netOf.has(`${board.ref}.${n}`))));
  else notes.push(`${board.ref} is powered over USB: exactly 5 V and 3.3 V, with no limit on the current.`);
  if (vin) notes.push(`${board.ref}'s VIN isn't followed: the board runs from USB here.`);
  for (const [role, name] of [["vsys", "VSYS"], ["3v3_en", "3V3_EN"]] as const) if (pico && (board.pins.roles.get(role) ?? []).some((n) => netOf.has(`${board.ref}.${n}`))) notes.push(`${board.ref}'s ${name} isn't followed: the board runs from USB here.`);

  // The same values and models as a SPICE run gives the parts; a part with none gets the generic LED or diode.
  let sp = buildSpice(project, { ...opts }, nl);
  const assumed: NonNullable<SpiceOptions["standIns"]> = {};
  for (const m of sp.missing) {
    const id = genericDiode(m);
    if (!id) continue;
    assumed[m.symbolId] = { uuid: m.symbolId, symbolId: m.symbolId, standIn: id, params: {}, pins: {} };
    notes.push(id === "led" ? `${m.ref} has no model: a generic LED (2 V at 10 mA) stands in for it.` : `${m.ref} has no model: a generic silicon diode stands in for it.`);
  }
  if (Object.keys(assumed).length) sp = buildSpice(project, { ...opts, standIns: assumed }, nl);
  const byRef = new Map<string, SpiceElement[]>();
  for (const e of sp.elements) byRef.set(e.ref, [...(byRef.get(e.ref) ?? []), e]);

  for (const p of all) {
    if (p.ref === board.ref) continue;
    const pin = (n: string) => netOf.get(`${p.ref}.${n}`);
    const name = `${p.sym.libId} ${p.sym.fields["Value"] ?? ""}`;
    const nets = (p.lib?.pins ?? []).map((x) => pin(x.number)).filter((x): x is string => !!x);
    if (new Set(nets).size < 2 && !p.sym.fields[FIRMWARE_FIELD]) continue; // no electrical role
    // A motor first: those after it go by the Value too, and one may be called "DC motor for servo arm".
    const motor = isDcMotor(p.sym, p.lib?.pins.length);
    const model = motor ? undefined : deviceOf(p.sym.libId, p.sym.fields["Value"]);
    const on = model && devicePins(model, p.lib?.pins ?? []);
    if (model && on) {
      const wired = Object.entries(on).flatMap(([role, ns]) => ns.map(pin).filter((x) => x !== undefined).slice(0, 1).map((n) => [role, n] as const));
      parts.push({ kind: "device", ref: p.ref, model: model.id, pins: Object.fromEntries(wired) });
      notes.push(...model.notes.map((n) => `${p.ref} (${model.id}): ${n[0]!.toLowerCase()}${n.slice(1)}`), `The current ${p.ref} takes from its supply isn't in the quick circuit.`);
      continue;
    }
    // Pots and buttons first: they are worked by hand, whatever model they have for SPICE.
    if (/pot(entiometer)?\b|_potentiometer|trimpot/i.test(name) && (p.lib?.pins.length ?? 0) === 3) {
      const text = /(?:^|\s)r=(\S+)/.exec(p.sym.fields["Zhinu.Sim.Params"] ?? "")?.[1] ?? p.sym.fields["Value"] ?? "";
      const ohms = num(spiceText(text));
      if (ohms === undefined || !(ohms > 0)) {
        notes.push(`${p.ref} is left out: its value "${text}" isn't a resistance.`);
        continue;
      }
      // An unconnected end is a net of its own, which floats.
      parts.push({ kind: "pot", ref: p.ref, a: pin("1") ?? `${p.ref}.1`, w: pin("2") ?? `${p.ref}.2`, b: pin("3") ?? `${p.ref}.3`, ohms, position: potStart(p.sym.fields) });
      continue;
    }
    if (!motor && /^switch:|sw_push|sw_spst|push.?button/i.test(name) && new Set(nets).size === 2) {
      const [a, b] = [...new Set(nets)] as [string, string];
      const closed = closedAtRest(p.sym.libId, p.lib);
      parts.push({ kind: "button", ref: p.ref, a, b, pressed: false, ...(closed ? { closed } : {}) });
      if (closed) notes.push(`${p.ref} is a push-to-open button: it is closed until it is pressed.`);
      continue;
    }
    if (!motor && isServo(p.sym.libId, p.sym.fields["Value"])) {
      const on = servoPins(p.lib?.pins ?? []);
      if (!on) {
        notes.push(`${p.ref} is left out: which of its pins are the signal, + and − can't be told from their names.`);
        continue;
      }
      const { data, wrong } = servoData(p.sym.fields);
      const [sig, plus, minus] = on.map((x) => pin(x) ?? `${p.ref}.${x}`) as [string, string, string];
      parts.push({ kind: "servo", ref: p.ref, s: sig, p: plus, n: minus, data });
      notes.push(...servoNotes(p.ref, data, wrong));
      continue;
    }
    const buzzer = !motor && isBuzzer(p.sym.libId, p.sym.fields["Value"]) ? buzzerPins(p.lib?.pins ?? []) : undefined;
    if (buzzer) {
      const [a, b] = buzzer.map((x) => pin(x) ?? `${p.ref}.${x}`) as [string, string];
      parts.push({ kind: "buzzer", ref: p.ref, a, b });
      notes.push(`${p.ref}'s pitch follows the program. How loud it is, its tone and the current it takes aren't simulated, and a buzzer that sounds by itself on a steady voltage isn't followed.`);
      continue;
    }
    const els = byRef.get(p.ref) ?? [];
    const turns = motor ? motorData(p.sym.fields) : undefined, still = turns && motorConstants(turns.data);
    const asMotor = ({ data, wrong } = turns!) => {
      const [a, b] = motorPins(p.lib!.pins)!.map((x) => pin(x) ?? `${p.ref}.${x}`) as [string, string];
      parts.push({ kind: "motor", ref: p.ref, a, b, data });
      notes.push(...motorNotes(p.ref, data, wrong, els.some((x) => !x.motor)));
    };
    if (still && "is" in still) {
      asMotor();
      continue;
    }
    // Without its numbers, what else it is modelled as (a resistor, say) is used where the live run can, and said.
    const instead = () => { if (still) notes.push(`${p.ref} doesn't turn here: ${still.why}. It is calculated as its own model, ${INSTEAD[letter!] ?? "another part"}.`); };
    const sheet = driverOf(p.sym.libId, p.sym.fields["Value"]), legs = sheet && driverPins(sheet, p.lib?.pins ?? []);
    if (sheet && legs) {
      drivers.push({ kind: "driver", ref: p.ref, own: p.sym.fields[DRIVER_LIMIT], ...driverPart(sheet.id, p.ref, legs, pin) });
      if (els.some((x) => !x.motor)) notes.push(`${p.ref} has a SPICE model of its own, which the live run can't use: here it is calculated from its data sheet.`);
      continue;
    }
    const e = els[0];
    // A generic battery with an inner resistance is a source and a resistor (generic-sim.ts).
    const inner = e?.lines.length === 2 && /^V/i.test(e.lines[0]!) && /^R__/.test(e.lines[1]!) ? num(e.lines[1]!.trim().split(/\s+/)[3] ?? "") : undefined;
    const l = e?.lines.length === 1 || inner !== undefined ? e!.lines[0]!.trim().split(/\s+/) : [];
    const [a, b] = [e?.pins[0]?.net, e?.pins[1]?.net].map((x) => (x === undefined ? undefined : plainNet(x)));
    const letter = l[0]?.[0]?.toUpperCase();
    if (els.length === 1 && e && a && b && l.length >= 4) {
      const v = num(/^dc$/i.test(l[3]!) ? (l[4] ?? "") : l[3]!);
      if (letter === "R" && v !== undefined && v >= 0) {
        parts.push({ kind: "R", ref: p.ref, a, b, ohms: Math.max(v, 1e-3) });
        instead();
        continue;
      }
      if (letter === "C" && v !== undefined && v > 0) {
        parts.push({ kind: "C", ref: p.ref, a, b, farads: v });
        instead();
        continue;
      }
      if (letter === "V" && v !== undefined && l.length <= (/^dc$/i.test(l[3]!) ? 5 : 4)) {
        if (inner) parts.push({ kind: "V", ref: p.ref, a, b, volts: v, ohms: inner });
        else if (fixed[b] === 0 && fixed[a] === undefined) fixed[a] = v;
        else if (!(fixed[a] === v && fixed[b] === 0)) parts.push({ kind: "V", ref: p.ref, a, b, volts: v });
        if (!inner && /batter|accu|(^|[^a-z])cell(?![a-z])/i.test(name)) stiff.push(p.ref);
        instead();
        continue;
      }
      if (letter === "D") {
        const m = modelParams(e.defs ?? [sp.text], l[3]!) ?? modelParams([sp.text], l[3]!);
        if (m?.type === "D") {
          const par = (k: string, d: number) => num(m.params[k] ?? "") ?? d;
          parts.push({ kind: "D", ref: p.ref, a, b, is: par("is", 1e-14), n: par("n", 1), rs: Math.max(par("rs", 0), 0.01), led: /\bled\b|led_/i.test(name) || e.standIn?.id === "led" });
          if (m.params["bv"]) notes.push(`${p.ref}'s breakdown (Zener) voltage isn't in the quick circuit.`);
          instead();
          continue;
        }
      }
    }
    if (turns) {
      asMotor();
      continue;
    }
    if (!model && !els.length && maybeMotor(p.sym, p.lib?.pins.length ?? 0) && !suggestStandIns(p.ref, p.sym.libId, p.sym.fields["Value"] ?? "", 2).length) {
      asMotor(motorData(p.sym.fields));
      continue;
    }
    // Named like a sensor, but its pins aren't one's, and nothing above knew it either.
    if (model) notes.push(`${p.ref} (${model.id}) is left out: which of its pins is which can't be told from their names.`);
    else notes.push(`${p.ref} (${p.sym.fields["Value"] || p.sym.libId}) is left out: the quick circuit has no model for it. Its pins are open here.`);
  }

  // A supply between two nets that are held already can't change either: said, since a real one would fight what holds them.
  for (const p of parts) {
    if (p.kind !== "V") continue;
    const a = fixed[p.a], b = fixed[p.b];
    if (a === undefined || b === undefined || Math.abs(a - b - p.volts) < 1e-9) continue;
    notes.push(`${p.ref} (${p.volts} V) does nothing here: it is between ${p.a}, which is held at ${a} V, and ${p.b}, at ${b} V. On a real board the two would work against each other and could damage it.`);
  }

  for (const { own, ...d } of drivers) {
    const ohms = (net: string) => { const s = parts.reduce((x, p) => (p.kind === "R" && ((p.a === net && p.b === d.pins["gnd"]) || (p.b === net && p.a === d.pins["gnd"])) ? x + 1 / p.ohms : x), 0); return s ? 1 / s : undefined; };
    const given = own?.trim() ? readFigure("stall", own)?.value : undefined;
    if (own?.trim() && given === undefined) notes.push(`${figureTrouble("stall", `${d.ref}'s ${DRIVER_LIMIT.toLowerCase()}`, own, "1.5 A")}.`);
    d.limits = driverLimits(driverSheet(d.model), d.pins, ohms, given);
    parts.push(d);
    const { vm, gnd } = d.pins as { vm: string; gnd: string }, from = parts.find((p) => p.kind === "V" && p.a === vm && p.b === gnd) as { volts: number } | undefined;
    notes.push(...driverNotes(d.ref, d, from?.volts ?? (fixed[vm] === undefined || fixed[gnd] === undefined ? undefined : fixed[vm] - fixed[gnd])));
  }
  if (stiff.length && parts.some((p) => p.kind === "motor")) notes.push(`${stiff.join(", ")}: no inner resistance is given, so the voltage doesn't dip when a motor starts. A real battery's does.`);

  const roles: QuickPin[] = [];
  // 29 is VSYS/3 on the board, 23 and 24 its regulator's and USB's; 25 is its own LED and on no header pin.
  if (pico) for (let bit = 0; bit < 29; bit++) {
    const nums = board.pins.roles.get(`gp${bit}`), net = nums?.map((n) => netOf.get(`${board.ref}.${n}`)).find(Boolean);
    if (nums || bit === 25) roles.push({ name: `GP${bit}`, port: "gp", bit, ...(net ? { net } : {}) });
  }
  if (esp32) {
    const wiredTo = (n: number) => (board.pins.roles.get(`gp${n}`) ?? []).map((x) => netOf.get(`${board.ref}.${x}`)).find(Boolean);
    for (const bit of ESP32_GPIOS) {
      const net = wiredTo(bit);
      if (board.pins.roles.has(`gp${bit}`)) roles.push({ name: board.pins.names.get(`gp${bit}`)!, port: "gp", bit, ...(net ? { net } : {}) });
    }
    const flash = [6, 7, 8, 9, 10, 11].filter(wiredTo).map((n) => board.pins.names.get(`gp${n}`)!);
    if (flash.length) notes.push(`${board.ref}'s ${flash.join(", ")} ${flash.length > 1 ? "go" : "goes"} to the module's flash memory, on the real board too: what is wired there isn't followed.`);
    const straps = [0, 2, 5, 12, 15].filter(wiredTo).map((n) => board.pins.names.get(`gp${n}`)!);
    if (straps.length) notes.push(`A real ESP32 looks at ${straps.join(", ")} while it starts, to choose how. Here it always starts the program.`);
  }
  for (const port of ["d", "b", "c"] as const) for (let bit = 0; bit < 8; bit++) {
    const role = `p${port}${bit}`;
    const nums = board.pins.roles.get(role);
    if (!nums) continue;
    const net = nums.map((n) => netOf.get(`${board.ref}.${n}`)).find(Boolean);
    roles.push({ name: board.pins.names.get(role) ?? role.toUpperCase(), port, bit, ...(net ? { net } : {}) });
  }
  const analog = board.pins.chip !== "nano" ? [] : [6, 7].map((channel) => {
    const net = (board.pins.roles.get(`adc${channel}`) ?? []).map((n) => netOf.get(`${board.ref}.${n}`)).find(Boolean);
    return { name: `A${channel}`, channel, ...(net ? { net } : {}) };
  });
  if ((board.pins.roles.get("reset") ?? []).some((n) => netOf.has(`${board.ref}.${n}`))) notes.push(`${board.ref}'s ${pico ? "RUN" : esp32 ? "EN" : "RESET"} pin isn't followed.`);
  const nets = [...new Set(netOf.values())].sort();
  for (const n of nets) {
    if (fixed[n] !== undefined || /^(gnd|0)$/i.test(n)) continue;
    // A supply by its name with nothing making it: said, since every part on it would sit at 0 V.
    if (/^[+-]\d+(\.\d+)?v/i.test(n) && !parts.some((p) => p.kind === "V" && (p.a === n || p.b === n))) notes.push(`${n} has no source in the quick circuit: it floats.`);
  }
  return { ref: board.ref, symbol, ...(pico ? { chip: "rp2040" as const, io: PICO_IO } : esp32 ? { chip: "esp32" as const, ...(cam ? { camera: true as const } : {}), io: ESP32_IO } : {}), fixed, parts, pins: roles, ...(analog.length ? { analog } : {}), nets, notes, design: sp.designHash };
}

/** A driver's nets by role. Pins of one role are joined in the chip: the first that is wired stands for them. */
export function driverPart(model: string, ref: string, legs: Record<string, string[]>, net: (pin: string) => string | undefined): DriverPart {
  const pins: Record<string, string> = {};
  for (const [r, ns] of Object.entries(legs)) { const n = ns.map(net).find((x) => x !== undefined); if (n !== undefined) pins[r] = n; }
  // Without these nothing works, so they float on nets of their own.
  for (const r of ["vm", "gnd"]) pins[r] ??= `${ref}.${legs[r]![0]}`;
  return { model, pins, has: { sleep: !!legs["sleep"], sense: Object.keys(legs).some((r) => r.endsWith("sense")) }, limits: {} };
}

/** Servos and buzzers by their symbol's or value's name; the wired-up view goes by the same. */
export const isServo = (libId: string, value = ""): boolean => /(^|[^a-z])servo(?![a-z])/i.test(`${libId} ${value}`);
export const isBuzzer = (libId: string, value = ""): boolean => /(^|[^a-z])buzzer(?![a-z])/i.test(`${libId} ${value}`);
/** A buzzer symbol's pin numbers: + (by its name, else the first) and −. */
export function buzzerPins(pins: readonly { number: string; name: string }[]): [string, string] | undefined {
  if (pins.length !== 2) return undefined;
  const plus = pins.find((x) => /^(\+|a|p|pos)$/i.test(x.name.trim())) ?? pins[0]!;
  return [plus.number, pins.find((x) => x !== plus)!.number];
}
/** A servo symbol's pin numbers: signal, +, −. */
export function servoPins(pins: readonly { number: string; name: string }[]): [string, string, string] | undefined {
  const of = (re: RegExp) => pins.find((p) => re.test(p.name.trim()))?.number;
  const s = of(/^(pwm|sig(nal)?|s|in|ctrl|control)$/i), p = of(/^(\+|v\+|vcc|vdd|\+?5v|vs|vservo)$/i), n = of(/^(-|−|v-|gnd|vss)$/i);
  return s && p && n ? [s, p, n] : undefined;
}

/** "10k", "4k7", "1M" as a schematic writes them → SPICE's own (M is mega on a schematic, milli in SPICE). */
function spiceText(v: string): string {
  const t = v.trim().replace(/\s+/g, "").replace(/(ohms?|Ω|R)$/i, "");
  const m = /^(\d+)([kKMmR])(\d+)$/.exec(t);
  const s = m ? `${m[1]}.${m[3]}${m[2] === "R" ? "" : m[2]}` : t;
  return s.replace(/M$/, "Meg");
}

// ---------- The solver ----------

const GAMMA = 1 - Math.SQRT1_2;
/** Difference between the stages allowed in one step (V). The solution itself is a good deal closer. */
const TOL = 3e-3;
const H_FIRST = 62.5e-9;
const H_MAX = 1e-3;
const G_MIN = 1e-10;
const G_CLOSED = 100; // a pressed button: 10 mΩ
const G_SOURCE = 1e3;
/** A pot's stretch of track, no less than 1 Ω. */
const potSiemens = (ohms: number, share: number) => 1 / Math.max(ohms * share, 1);
/** Any voltage a servo's current doesn't depend on, to see whether it changed. */
const LOAD_V = 5;

export interface QuickState {
  t: number;
  v: Float64Array;
  high: Uint8Array;
  low: Uint8Array;
  pull: Uint8Array;
  pullDown: Uint8Array;
  drive: Uint8Array;
  h: number;
  positions: Float64Array;
  int: Float64Array;
  intD: Float64Array;
  intHigh: Float64Array;
  intLow: Float64Array;
  settled: boolean;
  servos: Float64Array[];
  sounds: SoundState[];
  devices: Float64Array[];
  motors: Float64Array[];
  drivers: Float64Array[];
  heat?: Float64Array;
}

export class QuickCircuit {
  readonly nodes: string[];
  readonly net: QuickNetlist;
  /** Volts by node. */
  v: Float64Array;
  t = 0;
  /** Each pin's node, −1 when nothing is wired there. */
  readonly pinNode: Int32Array;
  high: Uint8Array;
  low: Uint8Array;
  pull: Uint8Array;
  pullDown: Uint8Array;
  /** Each pin's drive setting: which of `io.high` and `io.low`. */
  drive: Uint8Array;
  readonly io: QuickIo;
  /** Time integrals: volts by node, diode amps, and pin amps (size, whichever way) while the pin is high and while it is low. */
  int: Float64Array;
  intD: Float64Array;
  intHigh: Float64Array;
  intLow: Float64Array;
  /** The first of `intD` are theirs; after them the ones inside drivers. */
  readonly diodes: Extract<QuickPart, { kind: "D" }>[];
  /** Called after each step with the time and `v`, and when something changes after a quiet stretch (which has no steps). */
  onPoint?: (t: number, v: Float64Array) => void;
  /** Steps taken, for tests and speed. */
  steps = 0;
  private readonly m: number;
  private readonly free: Int32Array; // node → unknown, −1 for a held one
  private readonly worked: (Extract<QuickPart, { kind: "pot" | "button" }>)[];
  private positions: Float64Array;
  private readonly caps: { a: number; b: number; c: number }[];
  private readonly dn: { a: number; b: number; is: number; nvt: number; rs: number }[];
  private readonly G: Float64Array;
  private readonly I: Float64Array;
  private readonly A: Float64Array;
  private readonly x: Float64Array;
  private readonly v1: Float64Array;
  private readonly v2: Float64Array;
  private readonly hist: Float64Array;
  private h = H_FIRST;
  private dirty = true;
  private settled = false;
  /** Servos and buzzers, with the nodes they are on. */
  readonly servos: { ref: string; s: number; p: number; n: number; run: QuickServo }[];
  readonly sounds: { ref: string; a: number; b: number; run: QuickSound }[];
  /** Sensors and displays: the node of each role (−1: not wired) and of its ground. */
  readonly devices: { ref: string; model: string; at: Int32Array; gnd: number; run: QuickDevice; signals: Signal[]; a: Float64Array; b: Float64Array }[];
  /** DC motors; `run` is undefined where the numbers don't make one, and `why` says so. */
  readonly motors: { ref: string; a: number; b: number; data: MotorData; run?: QuickMotor; why?: string }[];
  private readonly turning: { a: number; b: number; run: QuickMotor }[];
  /** Motor drivers: their nodes by role (undefined: not wired) and each bridge's. */
  readonly drivers: { ref: string; part: DriverPart; vm: number; gnd: number; sleep: number | undefined; bridges: { in: [number, number]; out: [number, number]; low: number; limit: number | undefined }[]; run: DriverLogic }[];
  /** What its parts give off that warms a sensor (quick-heat.ts), and how each of those takes it. */
  readonly heat: QuickHeat | undefined;
  private readonly heaters: ({ kind: "D"; i: number } | { kind: "R" | "pot"; a: number; w: number; b: number; ohms: number; /** Its place among `positions`. */ at: number })[];
  /** Servos whose current the circuit feels: not those straight across the board's own supply. */
  private readonly loads: QuickCircuit["servos"];
  private readonly amps: Float64Array;
  private readonly slope: Float64Array;

  constructor(net: QuickNetlist) {
    this.net = net;
    this.io = net.io ?? AVR_IO;
    const names = new Set<string>(Object.keys(net.fixed));
    for (const p of net.parts) for (const n of quickNets(p)) names.add(n);
    for (const p of net.pins) if (p.net) names.add(p.net);
    for (const p of net.analog ?? []) if (p.net) names.add(p.net);
    this.nodes = [...names];
    const at = new Map(this.nodes.map((n, i) => [n, i]));
    const N = this.nodes.length;
    this.v = new Float64Array(N);
    this.free = new Int32Array(N).fill(-1);
    let m = 0;
    this.nodes.forEach((n, i) => {
      if (net.fixed[n] !== undefined) this.v[i] = net.fixed[n];
      else this.free[i] = m++;
    });
    this.m = m;
    const P = net.pins.length;
    this.pinNode = Int32Array.from(net.pins, (p) => (p.net === undefined ? -1 : at.get(p.net)!));
    this.high = new Uint8Array(P);
    this.low = new Uint8Array(P);
    this.pull = new Uint8Array(P);
    this.pullDown = new Uint8Array(P);
    this.drive = new Uint8Array(P);
    this.int = new Float64Array(N);
    this.intHigh = new Float64Array(P);
    this.intLow = new Float64Array(P);
    this.caps = net.parts.flatMap((p) => (p.kind === "C" ? [{ a: at.get(p.a)!, b: at.get(p.b)!, c: p.farads }] : []));
    this.diodes = net.parts.filter((p) => p.kind === "D");
    this.dn = this.diodes.map((p) => ({ a: at.get(p.a)!, b: at.get(p.b)!, is: p.is, nvt: p.n * TEMP_VT, rs: p.rs }));
    this.worked = net.parts.filter((p) => p.kind === "pot" || p.kind === "button");
    this.positions = Float64Array.from(this.worked, (p) => (p.kind === "pot" ? p.position : p.pressed ? 1 : 0));
    this.servos = net.parts.flatMap((p) => (p.kind === "servo" ? [{ ref: p.ref, s: at.get(p.s)!, p: at.get(p.p)!, n: at.get(p.n)!, run: new QuickServo(p.data) }] : []));
    this.sounds = net.parts.flatMap((p) => (p.kind === "buzzer" ? [{ ref: p.ref, a: at.get(p.a)!, b: at.get(p.b)!, run: new QuickSound() }] : []));
    this.motors = net.parts.flatMap((p) => {
      if (p.kind !== "motor") return [];
      const c = motorConstants(p.data);
      return [{ ref: p.ref, a: at.get(p.a)!, b: at.get(p.b)!, data: p.data, ...("why" in c ? { why: c.why } : { run: new QuickMotor(c.is) }) }];
    });
    this.turning = this.motors.flatMap((x) => (x.run ? [{ a: x.a, b: x.b, run: x.run }] : []));
    this.drivers = net.parts.flatMap((p) => {
      if (p.kind !== "driver") return [];
      const { kind: _k, ref, ...part } = p, s = driverSheet(p.model), n = (r: string) => (p.pins[r] === undefined ? -1 : at.get(p.pins[r]!)!), run = new DriverLogic(s);
      const x = {
        ref, part, vm: n("vm"), gnd: n("gnd"), sleep: p.has.sleep ? n("sleep") : undefined, run,
        // A sense pin that isn't there is ground inside; one that isn't wired leads nowhere.
        bridges: s.bridges.map((b) => ({ in: [n(`${b}in1`), n(`${b}in2`)] as [number, number], out: [n(`${b}out1`), n(`${b}out2`)] as [number, number], low: p.has.sense ? n(`${b}sense`) : n("gnd"), limit: p.limits[b] })),
      };
      for (const b of x.bridges) for (const o of b.out) if (o >= 0) {
        this.dn.push({ a: o, b: x.vm, is: BODY.is, nvt: BODY.n * TEMP_VT, rs: BODY.rs });
        if (b.low >= 0) this.dn.push({ a: b.low, b: o, is: BODY.is, nvt: BODY.n * TEMP_VT, rs: BODY.rs });
      }
      return [x];
    });
    this.intD = new Float64Array(this.dn.length);
    this.amps = new Float64Array(this.dn.length);
    this.slope = new Float64Array(this.dn.length);
    // Those the circuit warms are copies of its own, one for all the sensors of a quantity.
    const own = new Map<string, Signal>();
    const mine = (g: Signal): Signal => { if (!g.heat?.length) return g; const had = own.get(g.id) ?? { ...g, warmer: 0 }; own.set(g.id, had); return had; };
    this.devices = net.parts.flatMap((p) => {
      if (p.kind !== "device") return [];
      const m = deviceModel(p.model), signals = signalsFor(p.ref, m, net.signals?.[p.ref]).map(mine);
      const nodes = Int32Array.from(m.roles, (r) => (p.pins[r.role] === undefined ? -1 : at.get(p.pins[r.role]!)!));
      return [{ ref: p.ref, model: p.model, at: nodes, gnd: nodes[m.roles.findIndex((r) => r.role === "gnd")]!, run: m.make(signals, new Set(Object.keys(p.pins))), signals, a: new Float64Array(nodes.length), b: new Float64Array(nodes.length) }];
    });
    this.heat = own.size ? new QuickHeat([...own.values()]) : undefined;
    this.heaters = (this.heat?.refs ?? []).map((ref) => {
      const p = net.parts.find((x) => x.ref === ref);
      if (p?.kind === "D") return { kind: "D", i: this.diodes.indexOf(p) };
      if (p?.kind !== "R" && p?.kind !== "pot") throw new Error(`What ${ref} gives off as heat isn't known in the quick circuit`);
      return { kind: p.kind, a: at.get(p.a)!, b: at.get(p.b)!, w: p.kind === "pot" ? at.get(p.w)! : -1, ohms: p.ohms, at: p.kind === "pot" ? this.worked.indexOf(p) : -1 };
    });
    this.loads = this.servos.filter((x) => this.free[x.p]! >= 0 || this.free[x.n]! >= 0);
    this.G = new Float64Array(m * m);
    this.I = new Float64Array(m);
    this.A = new Float64Array(m * (m + 1));
    this.x = new Float64Array(m);
    this.v1 = new Float64Array(N);
    this.v2 = new Float64Array(N);
    this.hist = new Float64Array(this.caps.length);
  }

  // ---- What changes from outside ----

  setPin(i: number, high: boolean, low: boolean, pull: boolean, pullDown = false, drive = 0): void {
    const h = high ? 1 : 0, l = low ? 1 : 0, p = pull ? 1 : 0, d = pullDown ? 1 : 0;
    if (this.high[i] === h && this.low[i] === l && this.pull[i] === p && this.pullDown[i] === d && this.drive[i] === drive) return;
    this.pullDown[i] = d;
    this.drive[i] = drive;
    this.high[i] = h;
    this.low[i] = l;
    this.pull[i] = p;
    if (this.pinNode[i]! >= 0) this.changed();
  }

  /** Turn a pot (0 to 1) or press a button (0 or 1). False when `ref` is neither. */
  work(ref: string, kind: "position" | "pressed", value: number): boolean {
    const i = this.worked.findIndex((p) => p.ref === ref && (p.kind === "pot") === (kind === "position"));
    if (i < 0) return false;
    this.positions[i] = Math.min(1, Math.max(0, value));
    this.changed();
    return true;
  }

  /**
   * What a sensor senses, set by hand or by another simulation (NaN: back to its source): of every sensor that senses the
   * same quantity. False when `ref` doesn't sense it.
   */
  sense(ref: string, kind: QuantityKind, value: number): boolean {
    const one = this.devices.find((x) => x.ref === ref), i = one ? deviceModel(one.model).senses.findIndex((x) => x.kind === kind) : -1;
    const id = one?.signals[i]?.id;
    if (id === undefined) return false;
    let moved = false;
    for (const x of this.devices) if (x.signals.some((g) => g.id === id) && x.run.set?.(kind, value, this.t)) moved = true;
    if (moved) this.changed();
    return true;
  }
  /** A device's pins against its ground (V), in the order of its model's roles. */
  private against(x: QuickCircuit["devices"][number], v: Float64Array, out: Float64Array): Float64Array {
    const g = x.gnd < 0 ? 0 : v[x.gnd]!;
    // Without its ground wired nothing in it works: every pin is at 0 V to it.
    for (let i = 0; i < out.length; i++) out[i] = x.gnd < 0 || x.at[i]! < 0 ? 0 : v[x.at[i]!]! - g;
    return out;
  }
  /** Is it a sensor that senses this? */
  senses(ref: string, kind: string): boolean {
    const x = this.devices.find((d) => d.ref === ref);
    return !!x && deviceModel(x.model).senses.some((s) => s.kind === kind);
  }
  deviceLooks(): { ref: string; look: DeviceLook & { model: string } }[] {
    return this.devices.map((x) => {
      const look = x.run.look(this.t, this.against(x, this.v, x.b));
      look.senses?.forEach((s, i) => { if (x.signals[i]?.heat && !s.set) s.warmed = x.signals[i]!.heat!.map((h) => ({ ref: h.ref, watts: this.heat!.watts(h.ref)! })); });
      return { ref: x.ref, look: { model: x.model, ...look } };
    });
  }

  /** Another simulation sets a servo's current (A) or its arm's real angle (deg); NaN gives it back. False when `ref` is no servo. */
  servo(ref: string, what: "draw" | "arm", value: number): boolean {
    const x = this.servos.find((p) => p.ref === ref);
    if (!x) return false;
    x.run.set(what, value, this.t, this.v[x.p]! - this.v[x.n]!);
    if (this.loads.includes(x)) this.changed();
    return true;
  }
  /** What moves a servo's arm with the run has gone on a step: its angle (deg), its load (N·mm) and its current (A), all at once. */
  moved(ref: string, angle: number, load: number, amps: number | undefined): void {
    const x = this.servos.find((p) => p.ref === ref)!, volts = this.v[x.p]! - this.v[x.n]!, was = x.run.amps(LOAD_V);
    x.run.set("arm", angle, this.t, volts);
    x.run.set("draw", amps ?? NaN, this.t, volts);
    x.run.load = load;
    if (x.run.amps(LOAD_V) !== was && this.loads.includes(x)) this.changed();
  }
  /** Current a servo takes right now (A); undefined when nobody gave one. */
  servoAmps(i: number): number | undefined {
    const x = this.servos[i]!;
    return x.run.amps(this.v[x.p]! - this.v[x.n]!);
  }

  workables(): { ref: string; kind: "pot" | "button"; value: number }[] {
    return this.worked.map((p, i) => ({ ref: p.ref, kind: p.kind, value: this.positions[i]! }));
  }

  private changed(): void {
    // Nothing was reported while it stood still: the held voltages at this very moment, so the edge that comes is an edge.
    if (this.settled) this.onPoint?.(this.t, this.v);
    this.dirty = true;
    this.settled = false;
    this.h = H_FIRST;
  }

  /** Current out of a pin right now (A). */
  pinAmps(i: number): number {
    const n = this.pinNode[i]!;
    if (n < 0) return 0;
    const v = this.v[n]!, { io } = this, s = this.drive[i]!;
    return ((this.high[i] ? 1 / io.high[s]! : 0) + (this.pull[i] ? 1 / io.pull : 0)) * (io.volts - v) - (this.low[i] ? v / io.low[s]! : 0) - (this.pullDown[i] ? v / io.pullDown : 0);
  }

  volts(net: string): number | undefined {
    const i = this.nodes.indexOf(net);
    return i < 0 ? undefined : this.v[i];
  }

  /** A diode's current at `v` volts across it. */
  diodeAmps(i: number, v: number): number {
    return this.diode(i, v);
  }

  // ---- Time ----

  /** Whether a voltage may change by itself up to `t`: false when it stands still and nothing on it is due before. */
  movesBefore(t: number): boolean {
    return !this.settled || this.devices.some((x) => x.run.next() < t) || this.loads.some((x) => x.run.next() < t) || this.drivers.some((x) => x.run.next() < t) || (this.heat?.next() ?? Infinity) < t;
  }
  advance(dt: number): void {
    if (!this.servos.length && !this.sounds.length && !this.devices.length && !this.drivers.length) return this.solve(dt, this.t + dt);
    const end = this.t + dt;
    for (;;) {
      let at = Infinity;
      for (const x of this.servos) at = Math.min(at, x.run.next());
      for (const x of this.sounds) at = Math.min(at, x.run.next());
      for (const x of this.devices) at = Math.min(at, x.run.next());
      for (const x of this.drivers) at = Math.min(at, x.run.next());
      if (this.heat) at = Math.min(at, this.heat.next());
      const to = Math.min(at, end);
      if (to > this.t) {
        this.solve(to - this.t, to);
        // A device was asked something within it, and answers before `to`.
        if (this.t < to) continue;
      }
      if (!(at < end)) return;
      let drives = this.loads.length > 0;
      for (const x of this.servos) if (x.run.next() <= at) x.run.happen(at);
      for (const x of this.sounds) if (x.run.next() <= at) x.run.happen();
      for (const x of this.devices) if (x.run.next() <= at && x.run.happen(at)) drives = true;
      for (const x of this.drivers) if (x.run.next() <= at) (x.run.happen(at), (drives = true));
      if (this.heat && this.heat.next() <= at) {
        this.heat.happen();
        for (const x of this.devices) if (x.run.sourced?.(at)) drives = true;
      }
      if (drives) this.changed();
      this.onPoint?.(this.t, this.v);
    }
  }

  /** A solved step for the servos, buzzers and devices: from `v` to `v2`. */
  private follow(t0: number, t1: number): void {
    const { v, v2 } = this;
    let load = false;
    for (const x of this.servos) {
      const was = x.run.amps(LOAD_V);
      x.run.point(t0, v[x.s]! - v[x.n]!, v[x.p]! - v[x.n]!, t1, v2[x.s]! - v2[x.n]!, v2[x.p]! - v2[x.n]!);
      if (x.run.amps(LOAD_V) !== was && this.loads.includes(x)) load = true;
    }
    for (const x of this.sounds) x.run.point(t0, v[x.a]! - v[x.b]!, t1, v2[x.a]! - v2[x.b]!);
    for (const x of this.devices) if (x.run.point(t0, this.against(x, v, x.a), t1, this.against(x, v2, x.b))) load = true;
    for (const x of this.drivers) if (this.reads(x, t1, v2)) load = true;
    if (load) this.loaded = true;
  }
  /** A driver looks at its pins. True when an output changes. */
  private reads(x: QuickCircuit["drivers"][number], t: number, v: Float64Array): boolean {
    const g = v[x.gnd]!, of = (n: number) => (n < 0 ? 0 : v[n]! - g);
    return x.run.sees(t, of(x.vm), x.sleep === undefined ? undefined : of(x.sleep), (b, i) => of(x.bridges[b]!.in[i]));
  }
  /** A servo's current or what a device drives changed within the last step. */
  private loaded = false;

  private solve(dt: number, end: number): void {
    let left = dt;
    if (this.settled) {
      this.sum(dt, this.v, this.v);
      for (const x of this.turning) x.run.steady(dt);
      this.t = end;
      return;
    }
    while (left > 1e-12) {
      let h = Math.min(this.h, left);
      // A sliver at the end is taken along, not left for a step of its own.
      if (left - h < 0.1 * h) h = left;
      const err = this.step(h);
      if (err > TOL && h > 1e-7) {
        this.h = h * Math.max(0.2, 0.9 * Math.sqrt(TOL / err));
        continue;
      }
      this.steps++;
      let moved = 0;
      for (let i = 0; i < this.v.length; i++) moved = Math.max(moved, Math.abs(this.v2[i]! - this.v[i]!));
      for (const x of this.turning) moved = Math.max(moved, x.run.take(h));
      this.sum(h, this.v, this.v2);
      const from = end - left;
      left -= h;
      this.t = left > 1e-12 ? end - left : end;
      if (this.servos.length || this.sounds.length || this.devices.length || this.drivers.length) this.follow(from, this.t);
      this.v.set(this.v2);
      const grow = err > 0 ? Math.min(5, 0.9 * Math.sqrt(TOL / err)) : 5;
      // The last, cut step says nothing against the longer one planned before it.
      this.h = Math.min(H_MAX, Math.max(h * grow, h < this.h && grow >= 1 ? this.h : 0));
      this.onPoint?.(this.t, this.v);
      const loaded = this.loaded;
      if (loaded) {
        this.loaded = false;
        this.changed();
      }
      if (left > 1e-12 && (this.devices.some((x) => x.run.next() < end) || this.drivers.some((x) => x.run.next() < end))) return;
      if (loaded) continue;
      if (moved / h < 1e-6 && h >= 1e-6) {
        this.settled = true;
        if (left > 1e-12) {
          this.sum(left, this.v, this.v);
          for (const x of this.turning) x.run.steady(left);
        }
        this.t = end;
        return;
      }
    }
    this.t = end;
  }

  private sum(h: number, a: Float64Array, b: Float64Array): void {
    for (let i = 0; i < a.length; i++) this.int[i]! += (h * (a[i]! + b[i]!)) / 2;
    for (let i = 0; i < this.dn.length; i++) {
      const d = this.dn[i]!;
      this.intD[i]! += (h * (this.diode(i, a[d.a]! - a[d.b]!) + this.diode(i, b[d.a]! - b[d.b]!))) / 2;
    }
    this.heaters.forEach((x, i) => this.heat!.took(i, (h * (this.takes(x, a) + this.takes(x, b))) / 2));
    for (let i = 0; i < this.pinNode.length; i++) if (this.pinNode[i]! >= 0 && (this.high[i] || this.low[i])) (this.high[i] ? this.intHigh : this.intLow)[i]! += h * Math.abs(this.pinAmps(i));
  }

  /** What a heater takes at these voltages (W). */
  private takes(x: QuickCircuit["heaters"][number], v: Float64Array): number {
    if (x.kind === "D") { const d = this.dn[x.i]!, u = v[d.a]! - v[d.b]!; return u * this.diode(x.i, u); }
    if (x.kind === "R") return (v[x.a]! - v[x.b]!) ** 2 / x.ohms;
    const p = this.positions[x.at]!, u = v[x.a]! - v[x.w]!, w = v[x.w]! - v[x.b]!;
    return u ** 2 * potSiemens(x.ohms, p) + w ** 2 * potSiemens(x.ohms, 1 - p);
  }

  private assemble(): void {
    const { G, I, m, free } = this;
    G.fill(0);
    I.fill(0);
    const g = (a: number, b: number, s: number) => {
      const i = free[a]!, j = free[b]!;
      if (i >= 0) {
        G[i * m + i]! += s;
        if (j >= 0) G[i * m + j]! -= s;
        else I[i]! += s * this.v[b]!;
      }
      if (j >= 0) {
        G[j * m + j]! += s;
        if (i >= 0) G[j * m + i]! -= s;
        else I[j]! += s * this.v[a]!;
      }
    };
    /** A resistance from a node to a voltage. */
    const to = (n: number, volts: number, s: number) => {
      const i = free[n]!;
      if (i < 0) return;
      G[i * m + i]! += s;
      I[i]! += s * volts;
    };
    for (let i = 0; i < m; i++) G[i * m + i] = G_MIN;
    const node = (n: string) => this.nodes.indexOf(n);
    let w = 0;
    for (const p of this.net.parts) {
      if (p.kind === "R") g(node(p.a), node(p.b), 1 / p.ohms);
      else if (p.kind === "V") {
        const a = node(p.a), b = node(p.b), s = p.ohms ? 1 / p.ohms : G_SOURCE;
        g(a, b, s);
        if (free[a]! >= 0) I[free[a]!]! += s * p.volts;
        if (free[b]! >= 0) I[free[b]!]! -= s * p.volts;
      } else if (p.kind === "pot") {
        const x = this.positions[w++]!;
        g(node(p.a), node(p.w), potSiemens(p.ohms, x));
        g(node(p.w), node(p.b), potSiemens(p.ohms, 1 - x));
      } else if (p.kind === "button" && (this.positions[w++]! >= 0.5) !== !!p.closed) g(node(p.a), node(p.b), G_CLOSED);
    }
    for (let i = 0; i < this.pinNode.length; i++) {
      const n = this.pinNode[i]!;
      if (n < 0) continue;
      to(n, 0, 1 / FW_RAIN);
      const { io } = this, s = this.drive[i]!;
      if (this.high[i]) to(n, io.volts, 1 / io.high[s]!);
      if (this.low[i]) to(n, 0, 1 / io.low[s]!);
      if (this.pull[i]) to(n, io.volts, 1 / io.pull);
      if (this.pullDown[i]) to(n, 0, 1 / io.pullDown);
    }
    for (const x of this.devices) for (const d of x.run.drives()) {
      const a = x.at[d.pin]!, b = x.at[d.to]!;
      if (a < 0 || b < 0) continue;
      g(a, b, G_SOURCE);
      if (free[a]! >= 0) I[free[a]!]! += G_SOURCE * d.volts;
      if (free[b]! >= 0) I[free[b]!]! -= G_SOURCE * d.volts;
    }
    for (const x of this.drivers) {
      const s = x.run.sheet;
      if (x.sleep !== undefined && x.sleep >= 0) g(x.sleep, x.gnd, 1 / s.sleepPull);
      x.bridges.forEach((b, k) => {
        for (const i of b.in) if (i >= 0) g(i, x.gnd, 1 / s.pull);
        const does = x.run.does(k);
        SIDES[does].forEach((side, i) => {
          const o = b.out[i]!;
          if (o < 0) return;
          if (side > 0) g(x.vm, o, 1 / s.up);
          // While it drives, a limit makes the low side no plain resistance: that one is in `stage`.
          else if (side < 0 && b.low >= 0 && (b.limit === undefined || does === "brake")) g(o, b.low, 1 / s.down);
        });
      });
    }
    this.limited = this.drivers.flatMap((x) => x.bridges.flatMap((b, k) => {
      const does = x.run.does(k), o = does === "forward" ? b.out[1] : does === "reverse" ? b.out[0] : -1;
      return b.limit !== undefined && o >= 0 && b.low >= 0 ? [{ a: o, b: b.low, s: 1 / x.run.sheet.down, most: b.limit }] : [];
    }));
    this.dirty = false;
  }
  /** Low sides that let through no more than a limit, as they conduct now. */
  private limited: { a: number; b: number; s: number; most: number }[] = [];

  /** Diode current at `v` across it and its series resistance; the slope goes to `slope[i]`. */
  private diode(i: number, v: number): number {
    const { is, nvt, rs } = this.dn[i]!;
    if (v <= 0) {
      const e = Math.exp(v / nvt);
      this.slope[i] = (is * e) / nvt + 1e-12;
      return is * (e - 1);
    }
    // f(j) = j + rs·is·(e^(j/nVt) − 1) − v rises and curves up: from above the root Newton goes straight down to it.
    let j = Math.min(v, nvt * Math.log(v / (rs * is) + 1));
    for (let k = 0; k < 40; k++) {
      const e = is * Math.exp(j / nvt);
      const d = (j + rs * (e - is) - v) / (1 + (rs * e) / nvt);
      j -= d;
      if (Math.abs(d) < 1e-10) break;
    }
    const e = is * Math.exp(j / nvt);
    const gd = e / nvt;
    this.slope[i] = gd / (1 + gd * rs) + 1e-12;
    return e - is;
  }

  /** One stage: capacitors as C/(γh) towards `hist`. Starts from `from`, answers in `out`. */
  private stage(h: number, from: Float64Array, out: Float64Array): void {
    const { A, G, I, m, free, x } = this;
    const w = m + 1;
    out.set(from);
    // Whatever way it ends, the motors are left with the voltages found.
    const end = () => { for (const x of this.turning) x.run.amps(out[x.a]! - out[x.b]!, GAMMA * h); };
    if (!m) return end();
    for (let round = 0; round < 60; round++) {
      for (let i = 0; i < m; i++) {
        for (let j = 0; j < m; j++) A[i * w + j] = G[i * m + j]!;
        A[i * w + m] = I[i]!;
      }
      const branch = (a: number, b: number, s: number, amps: number) => {
        // Current a → b is s·(va − vb) + amps.
        const i = free[a]!, j = free[b]!;
        if (i >= 0) {
          A[i * w + i]! += s;
          if (j >= 0) A[i * w + j]! -= s;
          else A[i * w + m]! += s * out[b]!;
          A[i * w + m]! -= amps;
        }
        if (j >= 0) {
          A[j * w + j]! += s;
          if (i >= 0) A[j * w + i]! -= s;
          else A[j * w + m]! += s * out[a]!;
          A[j * w + m]! += amps;
        }
      };
      for (let k = 0; k < this.caps.length; k++) {
        const c = this.caps[k]!, s = c.c / (GAMMA * h);
        branch(c.a, c.b, s, -s * this.hist[k]!);
      }
      for (let k = 0; k < this.dn.length; k++) {
        const d = this.dn[k]!, v = out[d.a]! - out[d.b]!;
        const i = this.diode(k, v), s = this.slope[k]!;
        branch(d.a, d.b, s, i - s * v);
      }
      for (const x of this.loads) {
        const v = out[x.p]! - out[x.n]!, i = x.run.amps(v) ?? 0;
        const s = i === 0 ? 0 : x.run.slope(v);
        branch(x.p, x.n, s, i - s * v);
      }
      for (const x of this.turning) {
        const v = out[x.a]! - out[x.b]!, i = x.run.amps(v, GAMMA * h), s = x.run.slope;
        branch(x.a, x.b, s, i - s * v);
      }
      for (const x of this.limited) {
        const v = out[x.a]! - out[x.b]!, over = v * x.s > x.most;
        branch(x.a, x.b, over ? G_MIN : x.s, over ? x.most - G_MIN * v : 0);
      }
      // Gauss with pivoting on the diagonal's column.
      for (let c = 0; c < m; c++) {
        let p = c;
        for (let r = c + 1; r < m; r++) if (Math.abs(A[r * w + c]!) > Math.abs(A[p * w + c]!)) p = r;
        if (p !== c) for (let k = c; k <= m; k++) [A[c * w + k], A[p * w + k]] = [A[p * w + k]!, A[c * w + k]!];
        const d = A[c * w + c]!;
        for (let r = c + 1; r < m; r++) {
          const f = A[r * w + c]! / d;
          if (f !== 0) for (let k = c; k <= m; k++) A[r * w + k]! -= f * A[c * w + k]!;
        }
      }
      for (let r = m - 1; r >= 0; r--) {
        let s = A[r * w + m]!;
        for (let k = r + 1; k < m; k++) s -= A[r * w + k]! * x[k]!;
        x[r] = s / A[r * w + r]!;
      }
      let off = 0;
      for (let n = 0; n < free.length; n++) {
        const i = free[n]!;
        if (i < 0) continue;
        off = Math.max(off, Math.abs(x[i]! - out[n]!));
        out[n] = x[i]!;
      }
      if ((!this.dn.length && !this.loads.length && !this.turning.length && !this.limited.length) || off < 1e-7) return end();
    }
    end();
  }

  /** Try a step of `h`: the result is in `v2`, the answer is how far the stages differ (V). */
  private step(h: number): number {
    if (this.dirty) this.assemble();
    const { caps, hist, v, v1, v2, turning } = this;
    for (let k = 0; k < caps.length; k++) hist[k] = v[caps[k]!.a]! - v[caps[k]!.b]!;
    for (const x of turning) x.run.first();
    this.stage(h, v, v1);
    let err = 0;
    if (!caps.length && !turning.length) {
      v2.set(v1);
      return 0;
    }
    // hk = h·dv/dt of each stage.
    const hk1: number[] = [];
    for (let k = 0; k < caps.length; k++) {
      const c = caps[k]!, vn = v[c.a]! - v[c.b]!;
      hk1[k] = (v1[c.a]! - v1[c.b]! - vn) / GAMMA;
      hist[k] = vn + (1 - GAMMA) * hk1[k]!;
    }
    for (const x of turning) x.run.second(GAMMA);
    this.stage(h, v1, v2);
    for (const x of turning) err = Math.max(err, x.run.miss());
    for (let k = 0; k < caps.length; k++) {
      const c = caps[k]!;
      err = Math.max(err, Math.abs(v2[c.a]! - v2[c.b]! - hist[k]! - GAMMA * hk1[k]!));
    }
    return err;
  }

  // ---- Going back ----

  save(): QuickState {
    return { t: this.t, v: this.v.slice(), high: this.high.slice(), low: this.low.slice(), pull: this.pull.slice(), pullDown: this.pullDown.slice(), drive: this.drive.slice(), h: this.h, positions: this.positions.slice(), int: this.int.slice(), intD: this.intD.slice(), intHigh: this.intHigh.slice(), intLow: this.intLow.slice(), settled: this.settled, servos: this.servos.map((x) => x.run.s.slice()), sounds: this.sounds.map((x) => x.run.save()), devices: this.devices.map((x) => x.run.s.slice()), motors: this.turning.map((x) => x.run.s.slice()), drivers: this.drivers.map((x) => x.run.save()), ...(this.heat ? { heat: this.heat.s.slice() } : {}) };
  }
  load(s: QuickState): void {
    this.t = s.t;
    this.v.set(s.v);
    this.high.set(s.high);
    this.low.set(s.low);
    this.pull.set(s.pull);
    this.pullDown.set(s.pullDown);
    this.drive.set(s.drive);
    this.h = s.h;
    this.positions.set(s.positions);
    this.int.set(s.int);
    this.intD.set(s.intD);
    this.intHigh.set(s.intHigh);
    this.intLow.set(s.intLow);
    this.settled = s.settled;
    this.servos.forEach((x, i) => x.run.s.set(s.servos[i]!));
    this.sounds.forEach((x, i) => x.run.load(s.sounds[i]!));
    this.devices.forEach((x, i) => x.run.s.set(s.devices[i]!));
    this.turning.forEach((x, i) => x.run.s.set(s.motors[i]!));
    this.drivers.forEach((x, i) => x.run.load(s.drivers[i]!));
    if (s.heat) this.heat?.load(s.heat);
    this.dirty = true;
  }
}

/** How bright to draw an LED: full at 20 mA, and by the eye's roughly even steps below it (a drawing choice, not photometry). */
export const ledLight = (amps: number) => (amps <= 0 ? 0 : Math.min(1, (amps / 0.02) ** (1 / 2.2)));
/** Said at a pin's part when the pin gives more than the chip is rated for (datasheet §29.1). */
export const PIN_LIMIT_A = FW_PIN_MAX_A;
