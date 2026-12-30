/**
 * The microcontroller boards the breadboard knows (batch 46 item 5): which part of a schematic is one, where its pins
 * are, and which of them are joined on the board. The Uno lies beside the breadboard, its pins are in the server's
 * wiring.ts; the others stand on their own pins in it. Portable: no Node or browser API.
 *
 * Pin names, their order and what each is come from the makers' documents, read on 2026-12-25:
 *  - Nano: Arduino's datasheet A000005 (modified 23/12/2026, §5) and full pinout (30/06/2021);
 *  - ESP32-DevKitC V4: Espressif's user guide, header tables J2 and J3;
 *  - NUCLEO-L432KC: ST's UM1956 Rev 6, table 16 and table 8 (solder bridges);
 *  - Pico: Raspberry Pi's pinout RP-008309-DS-1.
 * Places (mm) are those of the shared library's boards (scripts/hobby-parts/boards.ts, which names the drawings); the
 * tests hold the two together.
 */
import { firmwarePins, isNano } from "./firmware.ts";

export type PluggedBoardId = "nano" | "esp32-devkitc-v4" | "nucleo-l432kc" | "pico";
export type BoardId = "uno" | PluggedBoardId;

export interface BoardPin { /** Its name on the breadboard, the first of `names`. */ point: string; names: string[]; at: [number, number]; /** Its place in the header order the usual symbols number it by. */ number: number }
export interface PluggedBoard {
  id: PluggedBoardId;
  title: string;
  /** Its cell's name in the shared library. */
  cell: string;
  pins: BoardPin[];
  /** What it covers of the breadboard, everything that sticks out included: x0, y0, x1, y1 (mm). */
  outline: [number, number, number, number];
  /** Its printed circuit board: width along x, depth along y (mm). */
  size: [number, number];
  /** Degrees about z that lay its rows along the breadboard with the USB socket to the left. */
  turn: 90 | 180 | 270;
  ground: string[];
  five: string[];
  three: string[];
  /** What its other pins are made for (V), from the documents named above and at each board. */
  io: number;
  /** Pins `io` isn't said of, and nothing else either: resets, enables. */
  notIo: string[];
  /** Pins that are one of the board's supplies or its ground beside `ground`, `five` and `three`, and their voltage. */
  also?: Record<string, number>;
  /** Inputs for a supply of unknown voltage. `with`: the board's own supply it may be tied to. */
  inputs: Record<string, { with?: string }>;
  /** The most a supply input takes (V). */
  takes?: Record<string, number>;
  /** Pins that are one piece of copper on the board, whatever a schematic says. */
  joined: string[][];
  /** What to say when this board is on the breadboard. */
  notes: string[];
  /** What to say when one of these pins is wired. */
  careful?: { points: string[]; text: string }[];
}

const PITCH = 2.54;
type Names = string[];
const row = (names: Names[], at: (i: number) => [number, number], from: number): BoardPin[] =>
  names.map((n, i) => ({ point: n[0]!, names: n, at: at(i).map((v) => +v.toFixed(3)) as [number, number], number: from + i }));
const d = (from: number, to: number): Names[] => Array.from({ length: to - from + 1 }, (_, i) => [`D${from + i}`]);
const aDown = (from: number): Names[] => Array.from({ length: from + 1 }, (_, i) => [`A${from - i}`]);
const io = (...n: number[]): Names[] => n.map((k) => [`IO${k}`, `GPIO${k}`]);
const gp = (...n: number[]): Names[] => n.map((k) => [`GP${k}`, `GPIO${k}`]);
const RESET = ["RESET", "RST", "NRST"], RESET2 = ["RESET2", "RST2"];
const V5 = ["5V", "+5V"], V3 = ["3V3", "+3V3", "3.3V", "+3.3V"];

const nano: PluggedBoard = {
  id: "nano", title: "Arduino Nano", cell: "Nano-board", size: [43.2, 18], outline: [0, 0, 45, 18], turn: 180,
  // Numbered from D1 up its side and back down the other, as KiCad's symbol and footprint do.
  pins: [
    ...row([["D1", "TX", "TX1"], ["D0", "RX", "RX0"], RESET2, ["GND2"], ...d(2, 12)], (i) => [1.28 + (i + 1) * PITCH, 1.38], 1),
    ...row([["D13"], V3, ["AREF", "REF"], ...aDown(7).reverse(), V5, RESET, ["GND"], ["VIN"]], (i) => [1.28 + (15 - i) * PITCH, 16.62], 16),
  ],
  ground: ["GND", "GND2"], five: ["5V"], three: ["3V3"], joined: [["GND", "GND2"], ["RESET", "RESET2"]], notes: [],
  // The datasheet: a 5 V board, VIN 7 to 15 V.
  io: 5, notIo: ["RESET", "RESET2"], inputs: { VIN: {} }, takes: { VIN: 15 },
  careful: [{ points: ["A6", "A7"], text: "A6 and A7 are analog inputs only" }],
};

const esp32: PluggedBoard = {
  id: "esp32-devkitc-v4", title: "ESP32-DevKitC V4", cell: "ESP32-DevKitC-V4-board", size: [27.94, 48.26], outline: [0, -0.9, 27.94, 54.3], turn: 270,
  pins: [
    ...row([V3, ["EN"], ["VP", "SENSOR_VP", "S_VP", "GPIO36", "IO36"], ["VN", "SENSOR_VN", "S_VN", "GPIO39", "IO39"], ...io(34, 35, 32, 33, 25, 26, 27, 14, 12), ["GND"], ...io(13), ["D2", "SD2", "GPIO9", "IO9"], ["D3", "SD3", "GPIO10", "IO10"], ["CMD", "GPIO11", "IO11"], V5], (i) => [1.24, 1.29 + (18 - i) * PITCH], 1),
    ...row([["GND2"], ...io(23, 22), ["TX", "TXD0", "U0TXD", "GPIO1", "IO1"], ["RX", "RXD0", "U0RXD", "GPIO3", "IO3"], ...io(21), ["GND3"], ...io(19, 18, 5, 17, 16, 4, 0, 2, 15), ["D1", "SD1", "GPIO8", "IO8"], ["D0", "SD0", "GPIO7", "IO7"], ["CLK", "GPIO6", "IO6"]], (i) => [26.64, 1.29 + (18 - i) * PITCH], 20),
  ],
  ground: ["GND", "GND2", "GND3"], five: ["5V"], three: ["3V3"], joined: [["GND", "GND2", "GND3"]], notes: [],
  // Inputs take the chip's supply + 0.3 V, its supply is 3.3 V (3.6 at most): ESP32 datasheet v5.3, tables 5-1 and 5-3.
  io: 3.3, notIo: [], inputs: {},
  careful: [
    { points: ["IO12"], text: "IO12 has to be low while the board starts: high, the chip gives its flash memory 1.8 V instead of 3.3 V (ESP32 datasheet, strapping pin MTDI)" },
    { points: ["D0", "D1", "D2", "D3", "CMD", "CLK"], text: "D0 to D3, CMD and CLK go to the module's flash memory: Espressif says to leave them free" },
    { points: ["VP", "VN", "IO34", "IO35"], text: "VP, VN, IO34 and IO35 are inputs only" },
  ],
};

const nucleo: PluggedBoard = {
  id: "nucleo-l432kc", title: "NUCLEO-L432KC", cell: "NUCLEO-L432KC-board", size: [18.54, 50.29], outline: [0, 0, 18.54, 51.4], turn: 90,
  pins: [
    ...row([["D1", "TX"], ["D0", "RX"], RESET, ["GND"], ...d(2, 12)], (i) => [1.65, 41.4 - i * PITCH], 1),
    ...row([["VIN"], ["GND2"], RESET2, V5, ...aDown(7), ["AREF", "REF"], V3, ["D13"]], (i) => [16.89, 41.4 - i * PITCH], 16),
  ],
  ground: ["GND", "GND2"], five: ["5V"], three: ["3V3"],
  // Solder bridges SB16 and SB18 are closed as the board is delivered (UM1956 table 8).
  joined: [["GND", "GND2"], ["RESET", "RESET2"], ["D4", "A4"], ["D5", "A5"]], notes: [],
  // "3.3 V compatible instead of 5 V" (UM1956 7.11); VIN 7 to 12 V (6.3).
  io: 3.3, notIo: [], inputs: { VIN: {} }, takes: { VIN: 12 },
  careful: [
    { points: ["D7", "D8"], text: "D7 and D8 aren't connected as the board is delivered: their chip pins go to the 32 kHz crystal. To use them, solder bridges SB6 and SB8 have to be closed and SB5 and SB7 opened (ST's UM1956, 7.8)" },
    { points: ["D4", "A4", "D5", "A5"], text: "as delivered, solder bridges join D4 to A4 and D5 to A5 (SB18, SB16; ST's UM1956)" },
    { points: ["A7"], text: "A7 is also the serial line to the board's USB (SB2; ST's UM1956)" },
  ],
};

const GND = (n: number): Names => [n > 1 ? `GND${n}` : "GND"];
const pico: PluggedBoard = {
  id: "pico", title: "Raspberry Pi Pico", cell: "Pico-board", size: [21, 51], outline: [0, 0, 21, 52.3], turn: 90,
  pins: [
    ...row([...gp(0, 1), GND(1), ...gp(2, 3, 4, 5), GND(2), ...gp(6, 7, 8, 9), GND(3), ...gp(10, 11, 12, 13), GND(4), ...gp(14, 15)], (i) => [1.61, 49.63 - i * PITCH], 1),
    ...row([...gp(16, 17), GND(5), ...gp(18, 19, 20, 21), GND(6), ...gp(22), ["RUN"], ["GP26", "GPIO26", "ADC0", "GPIO26_ADC0", "GP26_ADC0"], ["GP27", "GPIO27", "ADC1", "GPIO27_ADC1", "GP27_ADC1"], ["AGND"], ["GP28", "GPIO28", "ADC2", "GPIO28_ADC2", "GP28_ADC2"], ["ADC_VREF"], [...V3, "3V3_OUT", "3V3(OUT)"], ["3V3_EN"], GND(7), ["VSYS"], ["VBUS"]], (i) => [19.39, 1.37 + i * PITCH], 21),
  ],
  ground: ["GND", "GND2", "GND3", "GND4", "GND5", "GND6", "GND7"], five: ["VBUS"], three: ["3V3"],
  joined: [["GND", "GND2", "GND3", "GND4", "GND5", "GND6", "GND7"]],
  // The chip runs on the 3V3 pin's 3.3 V (the pinout); its pins take IOVDD + 0.5 V at most (RP2040 datasheet, build of
  // 17/12/2026, Table 643). VSYS 2 to 5 V: Raspberry Pi's Pico page. Read 2026-12-25.
  io: 3.3, notIo: ["3V3_EN"], also: { AGND: 0 }, inputs: { VSYS: { with: "VBUS" } }, takes: { VSYS: 5 },
  notes: ["the board's thickness (1 mm) is what shops say: Raspberry Pi's product brief doesn't give it. It is sold without pins; they have to be soldered on"],
};

export const PLUGGED_BOARDS: Record<PluggedBoardId, PluggedBoard> = { nano, "esp32-devkitc-v4": esp32, "nucleo-l432kc": nucleo, pico };
/** The Uno's supplies; its pins' places are in the server's wiring.ts. */
const UNO_FACTS: BoardFacts = { ground: ["GND", "GND2", "GND3"], five: ["5V"], three: ["3V3"], joined: [["GND", "GND2", "GND3"]], io: 5, notIo: ["RESET"], also: { IOREF: 5 }, inputs: { VIN: {} } };
export type BoardFacts = Pick<PluggedBoard, "ground" | "five" | "three" | "joined" | "io" | "notIo" | "also" | "inputs" | "takes">;
/** A board's supplies, what its pins take, and what is one piece of copper on it. */
export const boardFacts = (id: BoardId): BoardFacts => (id === "uno" ? UNO_FACTS : PLUGGED_BOARDS[id]);
/** The voltage a net's name says: "+5V", "3V3", "+3.3VA", "VCC_5V", "-12V"; undefined when it says none. */
export function netVolts(name: string): number | undefined {
  const m = /^(?:V(?:CC|DD)?_?)?([+-]?)(\d{1,3})(?:\.(\d+))?V(\d+)?[ADP]?$/i.exec(name.trim());
  return !m || (m[3] && m[4]) ? undefined : (m[1] === "-" ? -1 : 1) * Number(`${m[2]}.${m[3] ?? m[4] ?? 0}`);
}
export const boardTitle = (id: BoardId): string => (id === "uno" ? "Arduino Uno" : PLUGGED_BOARDS[id].title);
/** The boards a live run plays (D0528): two with the ATmega328P, the Pico with its RP2040 (D0538), and the ESP32-DevKitC (Q0114). */
export const RUNS_LIVE: readonly BoardId[] = ["uno", "nano", "pico", "esp32-devkitc-v4"];
/** Why Play can't run a program on this board, in words. */
export const wiringOnly = (id: BoardId): string | undefined =>
  RUNS_LIVE.includes(id) ? undefined : `Qixi can't run a program on ${boardTitle(id)} yet: it is here for wiring only. Programs run on an Arduino Uno or Nano, a Raspberry Pi Pico, an ESP32-DevKitC or an ESP32-CAM.`;

/** The outer edges of the usual names, and of others that look like them but are other boards. */
function pluggedId(all: string): PluggedBoardId | undefined {
  if (isNano(all)) return "nano";
  if (/pico/i.test(all) && /rasp|rpi|rp2040|pico[ _-]?board/i.test(all) && !/pico[ _-]?(?:wh?|2\w*)(?![a-z0-9])|rp2350/i.test(all)) return "pico";
  if (/esp32[ _-]?devkit[ _-]?c/i.test(all) && !/esp32[ _-]?[a-z]\d|wrover|devkit[ _-]?c[ _-]?v[eb12]/i.test(all)) return "esp32-devkitc-v4";
  if (/nucleo[ _-]?l432kc/i.test(all)) return "nucleo-l432kc";
  return undefined;
}

const clean = (n: string) => n.replace(/~\{([^}]*)\}/g, "$1").trim().toUpperCase();

export interface BoardFound {
  id: BoardId;
  /** For a plugged board: symbol pin number → the board's pin. The Uno's are firmwarePins' roles. */
  points: Map<string, string>;
  /** Pins of the symbol that this board doesn't have, or that can't be told apart. */
  unknown: { number: string; name: string }[];
}

/** Which known board a part is: from its names (symbol, Value) and its pins'. */
export function boardOfPart(names: (string | undefined)[], pins: readonly { number: string; name: string }[]): BoardFound | undefined {
  if (firmwarePins(names, [...pins])?.chip === "uno") return { id: "uno", points: new Map(), unknown: [] };
  const id = pluggedId(names.filter(Boolean).join(" "));
  if (!id) return undefined;
  const board = PLUGGED_BOARDS[id];
  const by = new Map(board.pins.flatMap((p) => p.names.map((n) => [n, p] as const)));
  /** The pin a name means; GND and RESET, which a symbol has several of, are told apart after. */
  const meant = (name: string): BoardPin | undefined => {
    const n = clean(name), whole = by.get(n);
    if (whole) return whole;
    const parts = [...new Set(n.split("/").flatMap((x) => by.get(x.trim()) ?? []))];
    return parts.length === 1 ? parts[0] : undefined;
  };
  const same = (p: BoardPin): string[] => (p.point === "GND" ? board.ground : p.point === "RESET" ? ["RESET", "RESET2"].filter((x) => by.has(x)) : [p.point]);
  const points = new Map<string, string>(), unknown: BoardFound["unknown"] = [], several: { number: string; name: string; of: string[] }[] = [];
  const taken = new Set<string>();
  const put = (p: { number: string; name: string }, point: string | undefined) => {
    if (point === undefined || taken.has(point)) return void unknown.push(p);
    taken.add(point);
    points.set(p.number, point);
  };
  for (const p of pins) {
    const m = meant(p.name), of = m ? same(m) : [];
    if (of.length > 1) several.push({ ...p, of });
    else put(p, m?.point);
  }
  // By the number, where every other pin's number is the board's own too; else in turn, since they are one piece of copper.
  const numberOf = new Map(board.pins.map((p) => [p.point, p.number])), asNumbered = points.size > 0 && [...points].every(([n, point]) => Number(n) === numberOf.get(point));
  for (const p of several) put(p, (asNumbered ? p.of.find((x) => numberOf.get(x) === Number(p.number) && !taken.has(x)) : undefined) ?? p.of.find((x) => !taken.has(x)));
  return { id, points, unknown };
}
