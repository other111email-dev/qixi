/**
 * Firmware in a simulation (D0526): an Arduino Uno or Nano, or an ATmega328P runs its compiled code (`.hex`) with the circuit.
 *
 * This file is the portable half: reading a `.hex` file, finding the chip's pins on a part, and the chip's electrical side
 * as a SPICE subcircuit (pin drivers, pull-ups, input thresholds, the ADC). The other half is a program of Qixi's that
 * runs the code (packages/server/src/sim/firmware-child.ts, with avr8js); ngspice starts it through its own `d_process`
 * code model and the two exchange bits at agreed moments.
 *
 * How time is shared. Each exchange, the program answers with the pins' new states and **when it wants to be called
 * next** (a number of 62.5 ns clock cycles): ngspice then goes on to that moment by itself, with its own time steps, and
 * calls again with the inputs as they are there. The program runs its code up to the next thing the circuit could see (a
 * pin change, a read of a pin, a step of an ADC conversion), so nothing between two exchanges is missed.
 *
 * The wait is made of ngspice's own digital delays: the program toggles one of `WAKE_CYCLES`' lines, each a delay of that
 * many cycles; their XOR (`tt`) toggles that much later. `tt` and the same 20 ns later are also turned into voltages, only
 * so that ngspice puts a time point at both moments; the call follows 26 ns after the wait ended, minus the fixed delays,
 * which the lines already leave out (`WAKE_OVERHEAD_NS`). So exchanges are exactly whole cycles apart.
 *
 * Every signal from the program is a pair of lines whose XOR is the value: ngspice may take back a time step after the
 * program answered and ask again for the same moment, and `d_process` only passes on lines that changed since its last
 * answer. With a pair the program can always bring ngspice back in step (firmware-child.ts `encode`).
 *
 * Electrical values are the ATmega48A/PA/88A/PA/168A/PA/328/P datasheet's (Microchip DS40002061B, 2020), cited on each.
 * What it doesn't give is left out and said (`FIRMWARE_LIMITS`).
 *
 * Portable (D0019).
 */
import { fnv1a64 } from "./debug-sim.ts";

/** The part's field: the name of its `.hex` file, kept in the cell at `views/simulation/firmware/`. */
export const FIRMWARE_FIELD = "Zhinu.Sim.Firmware";
/** The folder in the simulation view the cell's `.hex` files are kept in. */
export const FIRMWARE_DIR = "firmware";
/** Biggest `.hex` text read. A full 32 KB of flash is about 90 KB of it. */
export const HEX_MAX_BYTES = 256 * 1024;
/** ATmega328P flash. */
export const FLASH_BYTES = 32 * 1024;
export const FIRMWARE_CLOCK_HZ = 16_000_000;

/** A `.hex` file's name: plain, no folders. */
export const firmwareNameOk = (n: string) => /^[A-Za-z0-9][\w.+-]{0,80}\.hex$/i.test(n) && !n.includes("..");

// ---------- Intel HEX ----------

export interface HexFile {
  /** Flash contents, `FLASH_BYTES` long; 0xFF where the file says nothing (as erased flash). */
  flash: Uint8Array;
  /** Bytes the file gives. */
  bytes: number;
  /** Lowest and one past the highest address written. */
  from: number;
  to: number;
}

/**
 * Read an Intel HEX file (Intel, "Hexadecimal Object File Format Specification", 1988): `:LLAAAATT<data>CC` records, types
 * 00 data, 01 end, 02 and 04 address bases, 03 and 05 start addresses (ignored: the chip starts at 0). Refuses anything
 * else, a wrong checksum, an address outside the chip's flash, two records for one address, and text over HEX_MAX_BYTES.
 */
export function parseIntelHex(text: string): HexFile {
  if (text.length > HEX_MAX_BYTES) throw new Error(`This .hex file is ${Math.round(text.length / 1024)} KB of text; an ATmega328P's whole flash is under ${HEX_MAX_BYTES / 1024} KB of it`);
  const flash = new Uint8Array(FLASH_BYTES).fill(0xff);
  const written = new Uint8Array(FLASH_BYTES);
  let base = 0, bytes = 0, from = FLASH_BYTES, to = 0, ended = false;
  const lines = text.split(/\r\n|\n|\r/);
  for (const [i, raw] of lines.entries()) {
    const l = raw.trim();
    if (!l) continue;
    const at = `line ${i + 1}`;
    if (ended) throw new Error(`Not a .hex file: ${at} comes after the end record`);
    if (!/^:(?:[0-9A-Fa-f]{2}){5,}$/.test(l)) throw new Error(`Not a .hex file: ${at} isn't an Intel HEX record (:LLAAAATT…CC). Choose the compiled .hex (in the Arduino IDE: Sketch → Export Compiled Binary), not the sketch.`);
    const b: number[] = [];
    let sum = 0;
    for (let k = 1; k < l.length; k += 2) {
      const v = parseInt(l.slice(k, k + 2), 16);
      b.push(v);
      sum = (sum + v) & 0xff;
    }
    const len = b[0]!;
    if (b.length !== len + 5) throw new Error(`Damaged .hex file: ${at} says ${len} data bytes and has ${b.length - 5}`);
    if (sum !== 0) throw new Error(`Damaged .hex file: ${at}'s checksum is wrong`);
    const addr = (b[1]! << 8) | b[2]!;
    const type = b[3]!;
    if (type === 0) {
      for (let k = 0; k < len; k++) {
        const a = base + addr + k;
        if (a >= FLASH_BYTES) throw new Error(`This .hex file writes address 0x${a.toString(16)} (${at}), past an ATmega328P's ${FLASH_BYTES / 1024} KB of flash: it was compiled for another chip`);
        if (written[a]) throw new Error(`Damaged .hex file: ${at} writes address 0x${a.toString(16)} again`);
        written[a] = 1;
        flash[a] = b[4 + k]!;
        from = Math.min(from, a);
        to = Math.max(to, a + 1);
        bytes++;
      }
    } else if (type === 1) ended = true;
    else if ((type === 2 || type === 4) && len === 2) base = ((b[4]! << 8) | b[5]!) * (type === 2 ? 16 : 65536);
    else if (type !== 3 && type !== 5) throw new Error(`Not a .hex file for this chip: ${at} has record type ${type}`);
  }
  if (!ended) throw new Error("Damaged .hex file: it has no end record (the file is cut short)");
  if (!bytes) throw new Error("This .hex file has no code in it");
  return { flash, bytes, from, to };
}

// ---------- The chip on a part ----------

export type FirmwareChip = "uno" | "nano" | "atmega328p";
export const FIRMWARE_CHIPS: Record<FirmwareChip, string> = { uno: "Arduino Uno (ATmega328P, 16 MHz)", nano: "Arduino Nano (ATmega328P, 16 MHz)", atmega328p: "ATmega328P (as with a 16 MHz crystal)" };

/** A pin of the chip by its port ("pd5"), an analog-only input ("adc6") or a supply. */
type Role = string;

export interface FirmwarePins {
  chip: FirmwareChip;
  /** Chip pin or supply → the part's pin numbers with that function. */
  roles: Map<Role, string[]>;
  /** The part's own names, for messages: "pd5" → "D5". */
  names: Map<Role, string>;
}

/** Arduino Uno pin → chip pin (the map of the Arduino core's variants/standard/pins_arduino.h). */
const unoRole = (n: string): Role | undefined => {
  const d = /^D(\d+)(\/|$)/.exec(n);
  if (d) {
    const k = Number(d[1]);
    return k <= 7 ? `pd${k}` : k <= 13 ? `pb${k - 8}` : undefined;
  }
  const a = /(?:^|\/)A([0-5])$/.exec(n);
  if (a) return `pc${a[1]}`;
  const s: Record<string, Role> = { "+5V": "vcc", "5V": "vcc", GND: "gnd", "3V3": "v3v3", "+3V3": "v3v3", "3.3V": "v3v3", IOREF: "ioref", AREF: "aref", VIN: "vin", RESET: "reset" };
  return s[n];
};
/** Arduino Nano: the Uno's map, and A6 and A7, which reach only the ADC (Arduino's variants/eightanaloginputs; its full pinout, 30/06/2021). */
const nanoRole = (n: string): Role | undefined => {
  const a = /^A([67])$/.exec(n);
  return a ? `adc${a[1]}` : unoRole(n);
};
/** The Nano with an ATmega328P: not the Every, 33, ESP32, RP2040 or R4 ones, whose pins have the same names on another chip, nor a 168. */
export const isNano = (names: string): boolean => /nano/i.test(names) && /arduino|nano[ _-]?(?:board|v?3)/i.test(names) && !/nano[ _-]?(?:33|every|esp|rp|r4|matter|motor)|esp32|rp2040|connect|\bble\b|sense|iot|atmega168/i.test(names);
const chipRole = (n: string): Role | undefined => {
  const p = /(?:^|\/)P([BCD])([0-7])(?:\/|$)/.exec(n);
  if (p) return `p${p[1]!.toLowerCase()}${p[2]}`;
  const a = /^ADC([67])$/.exec(n);
  if (a) return `adc${a[1]}`;
  const s: Record<string, Role> = { VCC: "vcc", GND: "gnd", AVCC: "avcc", AREF: "aref" };
  return s[n];
};

/**
 * Which of the known chips a part is, and its pins by function: from its name (symbol, Value) and its pins' names, as
 * KiCad's `MCU_Module:Arduino_UNO_R3`, `MCU_Module:Arduino_Nano_v3.x` and `MCU_Microchip_ATmega:ATmega328P-…` have them. Undefined for any other part.
 */
export function firmwarePins(names: (string | undefined)[], pins: { number: string; name: string }[]): FirmwarePins | undefined {
  const all = names.filter(Boolean).join(" ");
  // Not the Uno R4 or Uno Q, whose pins have the same names on another chip.
  const chip: FirmwareChip | undefined = /uno/i.test(all) && /arduino|uno[ _-]?r[23]/i.test(all) && !/uno[ _-]?(?:r[4-9]|q\b)|minima|wifi/i.test(all) ? "uno" : isNano(all) ? "nano" : /atmega328/i.test(all) && !/atmega328pb/i.test(all) ? "atmega328p" : undefined;
  if (!chip) return undefined;
  const roles = new Map<Role, string[]>();
  const said = new Map<Role, string>();
  for (const p of pins) {
    const n = p.name.replace(/~\{([^}]*)\}/g, "$1").trim();
    const r = chip === "uno" ? unoRole(n) : chip === "nano" ? nanoRole(n) : chipRole(n);
    if (!r) continue;
    roles.set(r, [...(roles.get(r) ?? []), p.number]);
    if (!said.has(r)) said.set(r, chip !== "atmega328p" ? n.replace(/^D([01])\/[RT]X$/, "D$1").replace(/^S(DA|CL)\//, "") : n);
  }
  // The pins every one of them has: a symbol with other names isn't known here.
  const need = [...Array.from({ length: 8 }, (_, i) => `pd${i}`), ...Array.from({ length: 6 }, (_, i) => `pb${i}`), ...Array.from({ length: 6 }, (_, i) => `pc${i}`), "vcc", "gnd"];
  return need.every((r) => roles.has(r)) ? { chip, roles, names: said } : undefined;
}

// ---------- Electrical values (DS40002061B) ----------

/**
 * Typical output strength at 25 °C and VCC 5 V, as a resistance, read off the datasheet's curves at 20 mA (so to a few
 * per cent): Figure 31-353 (output low, about 0.47 V) and Figure 31-355 (output high, about 4.48 V). Pull-up: Figure
 * 31-348, about 138 µA into a pin at 0 V. Guaranteed limits: Table 30-1, 0.9 V low and 4.2 V high at 20 mA and 85 °C; pull-up 20 to 50 kΩ.
 */
export const FW_R_LOW = 23.5;
export const FW_R_HIGH = 26;
export const FW_R_PULLUP = 36_000;
/** Table 30-1, VCC 2.4 to 5.5 V: an input at or below 0.3 VCC reads low, at or above 0.6 VCC reads high; between, the datasheet promises nothing. */
export const FW_VIL = 0.3;
export const FW_VIH = 0.6;
/** Absolute maximum ratings (§29.1): current per I/O pin, and how far a pin may go outside the supplies. */
export const FW_PIN_MAX_A = 0.04;
export const FW_PIN_TEST_A = 0.02;
export const FW_PIN_OVER_V = 0.5;
/** Supply (§29.1 and the speed grades): at most 5.5 V to work and 6.0 V at all; the clock may be 10 MHz at 2.7 V and 20 MHz at 4.5 V, a straight line between, so 16 MHz needs 3.78 V. */
export const FW_VCC_MAX = 5.5;
export const FW_VCC_ABS = 6;
export const FW_VCC_16MHZ = 2.7 + ((16 - 10) / (20 - 10)) * (4.5 - 2.7);
/** The analog input (Figure 24-8, Table 29-15): 14 pF sampled through 1 to 100 kΩ (the lower end is used here), 100 MΩ input resistance; internal reference 1.1 V typical (1.0 to 1.2 V). */
export const FW_ADC_R = 1000;
export const FW_ADC_C = 14e-12;
export const FW_RAIN = 100e6;
export const FW_VINT = 1.1;

/** What the model leaves out, for the card and the tools. */
export const FIRMWARE_LIMITS = [
  "Pin strength is the datasheet's typical curve at 25 °C and 5 V (about 24 Ω pulling low, 26 Ω pulling high at 20 mA), taken as a plain resistance; a real chip gets weaker beyond 20 mA and at a lower supply.",
  "Between 0.3 and 0.6 of the supply a digital input keeps its last value: the datasheet doesn't say what it reads there.",
  "The ADC has no error of its own (the datasheet gives 2 LSB typical), and its internal reference is exactly 1.1 V (1.0 to 1.2 V on real chips).",
  "Not simulated: SPI, I2C (Wire), serial input, analog comparator, sleep and its currents, brown-out, the reset pin, a changed clock divider, the pins' protection diodes, the chip's own supply current.",
  "As a pin changes between high and low, both sides of its driver conduct for a nanosecond or two: short spikes in the supply's current are the model's, not the chip's.",
  "The code starts as soon as the simulation does: no bootloader or start-up delay.",
];

/** Longest time a circuit with firmware is simulated for (s): this is for milliseconds, not for a sketch's whole life (D0526). */
export const FIRMWARE_MAX_S = 0.2;
/** Longest time step (s) with firmware: ngspice merges time points closer than 5e-5 of it, and exchanges are 20 ns apart. */
export const FIRMWARE_TMAX = 5e-5;

// ---------- The exchange ----------

/** The waits a single toggle can ask for, in clock cycles: 1 to 7 times 1, 8, 64 and 512 (any wait up to 4095 is at most four). */
export const WAKE_CYCLES: readonly number[] = [1, 8, 64, 512].flatMap((u) => [1, 2, 3, 4, 5, 6, 7].map((d) => d * u));
const CYCLE_NS = 1e9 / FIRMWARE_CLOCK_HZ;
/**
 * The fixed delays between ngspice's call and the next one, left out of every wait line: output 1 ns (clk_delay), pair XOR
 * 1, line XOR 1, the 20 ns to the second time point, 6 to the clock, edge detector 1, clock OR 1. Measured with ngspice 47:
 * exact to a picosecond.
 */
const WAKE_OVERHEAD_NS = 31;

/** Which line is what, for firmware-child.ts: signals by index (each a pair of `d_process` outputs), inputs by index. */
export interface FirmwareLayout {
  /** Outputs: waits (WAKE_CYCLES' order), from signal 0. */
  wake: number;
  pins: { /** "b", "c", "d" and the bit. */ port: "b" | "c" | "d"; bit: number; name: string; /** Signals. */ high: number; low: number; pull: number; /** Inputs: 1 when the pin is at or below VIL / at or above VIH. */ isLow: number; isHigh: number }[];
  adc: {
    /** Connect channel n to the sampling capacitor. */
    channels: { channel: number; name: string; signal: number }[];
    bandgap: number;
    /** Reference: the AREF pin (−1: not wired), AVCC, the internal 1.1 V. */
    refAref: number;
    refAvcc: number;
    refInt: number;
    /** Ten trial bits, lowest first. */
    bits: number;
    /** Input: 1 when the sampled voltage is at or above the trial. */
    compare: number;
  };
  signals: number;
  inputs: number;
}

/** A part that runs firmware in this netlist (`SpiceNetlist.firmware`): what the host needs to start its program. */
export interface FirmwareUse {
  ref: string;
  symbol: string;
  chip: FirmwareChip;
  /** The `.hex` file's name and its hash (fnv1a64 of its text). */
  file: string;
  hash: string;
  /** Lower-case name for its files in the run folder (`firmware-<key>.…`) and its `d_process` model. */
  key: string;
  layout: FirmwareLayout;
  /** Pin ammeters in the results: vector `i(<vector>)`, positive out of the chip's pin, and the net's node. */
  meters: { name: string; vector: string; node: string; net: string }[];
  /** Supply and ground nodes (pin voltages are checked against them after a run). */
  vcc: string;
  gnd: string;
}

export const firmwareKey = (ref: string) => ref.toLowerCase().replace(/[^a-z0-9]/g, "_");
/** The `d_process` model's name: its `.model` line is added only when Qixi itself runs the deck (`firmwareModelLine`). */
export const firmwareModel = (key: string) => `zhinu_fw_proc_${key}`;
/** The small file in the run folder ngspice starts Node with (lower-case: ngspice lower-cases `process_params`). */
export const FIRMWARE_START = "qixi-firmware.mjs";

/**
 * The line that lets ngspice start the emulator. It never comes from a design, a model or a test: `d_process` there is
 * refused (XSPICE_REFUSED), since it can start any program. Only the host adds this one, to a deck it has checked, with
 * its own program (sim/handlers.ts runTest). `node` keeps its case and spaces (ngspice's inp_casefix leaves `file="…"`).
 */
export function firmwareModelLine(key: string, node: string): string {
  if (/["\r\n`]/.test(node)) throw new Error(`The path of Node (${node}) has a character ngspice can't take`);
  return `.model ${firmwareModel(key)} d_process(process_file="${node.replace(/\\/g, "/")}" process_params=["${FIRMWARE_START}" "${key}"] clk_delay=1n)`;
}

export interface FirmwareSubckt {
  name: string;
  text: string;
  layout: FirmwareLayout;
  /** Its ports in order: supplies then chip pins. */
  ports: Role[];
  /** Chip pins with an ammeter: port → element name inside. */
  meters: { role: Role; element: string }[];
}

const n6 = (x: number) => Number(x.toPrecision(9)).toString();

/**
 * The chip's electrical side for the pins that are wired. Pins are given by role ("pd5"); `avcc` and `aref` say whether
 * those are ports of their own. `note` goes in a comment (the file and its hash, so a changed file changes the circuit).
 */
export function firmwareSubckt(key: string, wired: { role: Role; name: string }[], has: { avcc: boolean; aref: boolean }, note: string): FirmwareSubckt {
  const name = `zhinu_fw_${key}`;
  const io = wired.filter((w) => /^p[bcd]\d$/.test(w.role));
  const analog = wired.filter((w) => /^pc[0-5]$|^adc[67]$/.test(w.role));
  const ports = ["vcc", "gnd", ...(has.avcc ? ["avcc"] : []), ...(has.aref ? ["aref"] : []), ...wired.map((w) => w.role)];
  const avcc = has.avcc ? "avcc" : "vcc";
  let sig = 0, inp = 0;
  const wake = sig;
  sig += WAKE_CYCLES.length;
  const layout: FirmwareLayout = {
    wake,
    pins: io.map((w) => ({ port: w.role[1] as "b", bit: Number(w.role[2]), name: w.name, high: sig++, low: sig++, pull: sig++, isLow: inp++, isHigh: inp++ })),
    adc: {
      channels: analog.map((w) => ({ channel: Number(w.role.slice(-1)), name: w.name, signal: sig++ })),
      bandgap: sig++, refAref: has.aref ? sig++ : -1, refAvcc: sig++, refInt: sig++,
      bits: (sig += 10) - 10,
      compare: inp++,
    },
    signals: 0, inputs: 0,
  };
  layout.signals = sig;
  layout.inputs = inp;
  const each = (n: number, f: (i: number) => string) => Array.from({ length: n }, (_, i) => f(i));
  const L: string[] = [];
  L.push(`.subckt ${name} ${ports.join(" ")}`);
  L.push(`* ${note}`);
  L.push("* The program that runs the code is started by Qixi only (its .model line is added when Qixi runs this; D0526)");
  // Inputs: each wired pin against 0.3 and 0.6 of the supply, and the ADC's comparator. Equal thresholds: never unknown.
  layout.pins.forEach((p, k) => {
    const r = io[k]!.role;
    L.push(`Bl${r} al${r} 0 V=${FW_VIL}*V(vcc,gnd)-V(${r},gnd)`, `Bh${r} ah${r} 0 V=V(${r},gnd)-${FW_VIH}*V(vcc,gnd)`);
  });
  const a = layout.adc;
  L.push(`Bcmp acmp 0 V=1024*V(sh,gnd)-V(vref,gnd)*(${each(10, (i) => `${2 ** i}*V(s${a.bits + i})`).join("+")})`);
  const ain: string[] = [];
  layout.pins.forEach((p, k) => {
    ain[p.isLow] = `al${io[k]!.role}`;
    ain[p.isHigh] = `ah${io[k]!.role}`;
  });
  ain[a.compare] = "acmp";
  L.push(`Aadc [${ain.join(" ")}] [${ain.map((_, i) => `i${i}`).join(" ")}] fwadc`);
  L.push(".model fwadc adc_bridge(in_low=0 in_high=0 rise_delay=1p fall_delay=1p)");
  // The program, its lines (a small pull-down makes them 0 before the first exchange) and each signal, a pair's XOR.
  L.push("Vkick kick 0 PULSE(0 1 100n 1n 1n 5n 1)", "Akick [kick] [dkick] fwkick", ".model fwkick adc_bridge(in_low=0.5 in_high=0.5 rise_delay=1n fall_delay=1n)");
  L.push(`Afw [${ain.map((_, i) => `i${i}`).join(" ")}] clk null [${each(2 * sig, (i) => `o${i}`).join(" ")}] ${firmwareModel(key)}`);
  L.push(...each(2 * sig, (i) => `Apd${i} o${i} fwpd`), ".model fwpd d_pulldown(load=1p)");
  L.push(...each(sig, (i) => `Ax${i} [o${2 * i} o${2 * i + 1}] x${i} fwxor`), ".model fwxor d_xor(rise_delay=1n fall_delay=1n)");
  // The wait: one toggled line, its delay, the clock edge that calls the program again.
  WAKE_CYCLES.forEach((c, i) => {
    const d = n6(c * CYCLE_NS - WAKE_OVERHEAD_NS);
    L.push(`Aw${i} x${wake + i} w${i} fww${i}`, `.model fww${i} d_buffer(rise_delay=${d}n fall_delay=${d}n)`);
  });
  L.push(`Att [${WAKE_CYCLES.map((_, i) => `w${i}`).join(" ")}] tt fwxor`, "Attd tt ttd fwd20", ".model fwd20 d_buffer(rise_delay=20n fall_delay=20n)");
  L.push("Atp [tt ttd] [att attd] fwdac", "Rtp1 att 0 1k", "Rtp2 attd 0 1k", ".model fwdac dac_bridge(out_low=0 out_high=1 out_undef=0 t_rise=1n t_fall=1n)");
  L.push("Atg ttd tg fwd6", ".model fwd6 d_buffer(rise_delay=6n fall_delay=6n)", "Atgd tg tgd fwd3", ".model fwd3 d_buffer(rise_delay=3n fall_delay=3n)");
  L.push("Aed [tg tgd] ed fwxor", "Aclk [ed dkick] clk fwor", ".model fwor d_or(rise_delay=1n fall_delay=1n)");
  L.push(`Adac [${each(sig - WAKE_CYCLES.length, (i) => `x${i + WAKE_CYCLES.length}`).join(" ")}] [${each(sig - WAKE_CYCLES.length, (i) => `s${i + WAKE_CYCLES.length}`).join(" ")}] fwdac`);
  // Pins: a resistance to a supply when driven, the pull-up, the input's own 100 Mohm; Vm measures the current out of the pin.
  const meters: FirmwareSubckt["meters"] = [];
  layout.pins.forEach((p, k) => {
    const r = io[k]!.role;
    L.push(`Vm${r} n${r} ${r} 0`);
    L.push(`Bo${r} vcc n${r} I=(V(s${p.high})/${FW_R_HIGH}+V(s${p.pull})/${FW_R_PULLUP})*V(vcc,n${r})`);
    L.push(`Bs${r} n${r} gnd I=V(s${p.low})/${FW_R_LOW}*V(n${r},gnd)`);
    meters.push({ role: r, element: `vm${r}` });
  });
  for (const w of wired) L.push(`Rin${w.role} ${w.role} gnd ${FW_RAIN / 1e6}Meg`);
  // The ADC: the chosen input charges the sampling capacitor while it is connected; the program tries the ten bits.
  for (const c of a.channels) L.push(`Bc${c.channel} ${analog.find((w) => w.name === c.name)!.role} sh I=V(s${c.signal})*V(${analog.find((w) => w.name === c.name)!.role},sh)/${FW_ADC_R}`);
  L.push(`Vbg bg gnd ${FW_VINT}`, `Bcbg bg sh I=V(s${a.bandgap})*V(bg,sh)/${FW_ADC_R}`, `Csh sh gnd ${FW_ADC_C}`, "Rsh sh gnd 1e12");
  L.push(`Bref vref gnd V=V(s${a.refAvcc})*V(${avcc},gnd)+V(s${a.refInt})*${FW_VINT}${has.aref ? `+V(s${a.refAref})*V(aref,gnd)` : ""}`);
  if (has.avcc) L.push(`Ravcc avcc gnd ${FW_RAIN / 1e6}Meg`);
  if (has.aref) L.push("Raref aref gnd 32k"); // RREF, Table 29-15
  L.push(`.ends ${name}`);
  return { name, text: L.join("\n"), layout, ports, meters };
}

export const firmwareHash = (hexText: string) => fnv1a64(hexText.replace(/\r/g, ""));

// ---------- What a run gives ----------

/** Serial text of one part in one analysis (`firmware.json` in a run's folder). */
export interface FirmwareSerial {
  ref: string;
  file: string;
  hash: string;
  /** Which transient of the run (0-based; a `.step` runs several). */
  analysis: number;
  /** Lines (or their start, when the run ended inside one) with the time (s) their first character was sent. */
  lines: { t: number; text: string }[];
  baud?: number;
  /** True when more than the kept text was sent. */
  cut?: boolean;
  /** Simulated time (s) and clock cycles the code ran for. */
  simulated: number;
  cycles: number;
  exchanges: number;
  /** What the code did that isn't simulated, in words. */
  notes: string[];
  error?: string;
}

/** `firmware.json` beside a run's `out.raw`: what the code sent and what was seen at its pins. */
export interface FirmwareRun {
  firmwareSchemaVersion: 1;
  parts: FirmwareSerial[];
  /** Pins over a datasheet limit, in words. */
  warnings: string[];
  /** Seconds it took, for "how slow". */
  seconds: number;
}
export const FIRMWARE_RESULT_FILE = "firmware.json";

/** Serial text as a person reads it: the time of each line in ms, then the line. */
export const serialText = (s: Pick<FirmwareSerial, "lines">) => s.lines.map((l) => `${(l.t * 1000).toFixed(3).padStart(9)} ms  ${l.text}`).join("\n");

/** Characters of one serial line shown or given to an agent: a sketch may send a megabyte without a line end. The file has them all. */
export const SERIAL_LINE_SHOWN = 500;
export const shortLine = (text: string) => (text.length > SERIAL_LINE_SHOWN ? `${text.slice(0, SERIAL_LINE_SHOWN)}… (${text.length} characters)` : text);

/** Read a `firmware.json`: undefined when it isn't one. It may come with someone else's cell, so its shape is checked. */
export function readFirmwareJson(text: string): FirmwareRun | undefined {
  let r: Partial<FirmwareRun> | null;
  try {
    r = JSON.parse(text) as Partial<FirmwareRun> | null;
  } catch {
    return undefined;
  }
  const strings = (x: unknown) => Array.isArray(x) && x.every((s) => typeof s === "string");
  const ok = r && r.firmwareSchemaVersion === 1 && Number.isFinite(r.seconds) && strings(r.warnings) && Array.isArray(r.parts) &&
    r.parts.every((p) => p && typeof p.ref === "string" && typeof p.file === "string" && Number.isFinite(p.simulated) && Number.isFinite(p.analysis) && strings(p.notes) && (p.error === undefined || typeof p.error === "string") && Array.isArray(p.lines) && p.lines.every((l) => l && Number.isFinite(l.t) && typeof l.text === "string"));
  return ok ? (r as FirmwareRun) : undefined;
}

/** "2.1 s for 20 ms: about 105 times slower than the real board". */
export function firmwareSpeed(seconds: number, simulated: number): string {
  const x = simulated > 0 ? seconds / simulated : 0;
  return `${seconds.toFixed(1)} s for ${n6(Number((simulated * 1000).toPrecision(3)))} ms simulated${x >= 1.5 ? `: about ${Number(x.toPrecision(2))} times slower than the real board` : ""}`;
}
