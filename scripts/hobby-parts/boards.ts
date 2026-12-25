/**
 * Microcontroller boards for the shared library (batch 45): they stand on their own pins in a breadboard, so z = 0 is
 * the underside of the pin strips. Same rules as parts.ts: sizes with a source are in `sourced`, the rest in `chosen`.
 * Runs build.ts or share.ts with these parts added to theirs (name the parts to make):
 *   node scripts/hobby-parts/boards.ts build --port 5710 --kb <throwaway folder> nano
 *   node scripts/hobby-parts/boards.ts share --port 5710 --kb <throwaway folder> --library <working copy> nano
 */
import type { BodySpec, PartSpec, Point, Source, Step } from "./kit.ts";
import { PARTS } from "./parts.ts";
import { alongX, alongY, box, circle, type El, type P, poly, rect, round, text, textWidth, top, type V } from "./shapes.ts";

const PITCH = 2.54, DOWN: V = [0, 0, -1];
const range = (n: number, from = 0) => Array.from({ length: n }, (_, i) => i + from);
const METAL = "#c0cad5", TIN = "#cdd6e0", GOLD = "#cfa84e", BLACK = "#1d1e20", SILK = "#eaf6ff";
/** The pin strips' plastic below the board, the board's thickness, and how far the pins reach below the plastic and above the board. */
const STRIP = 2.5, T = 1.6, LEG = 6, TIP = 1.6, FLOOR = STRIP + T;

interface Pin { name: string[]; print: string; x: number; y: number }
/** A rectangle turned about its centre (degrees). */
function turned(id: string, cx: number, cy: number, w: number, h: number, deg: number): El[] {
  const c = Math.cos((deg * Math.PI) / 180), s = Math.sin((deg * Math.PI) / 180);
  return poly(id, ([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]] as P[]).map(([u, v]): P => [cx + u * c - v * s, cy + u * s + v * c]));
}
/** A flat chip's legs on four sides, `n` a side, its middle at (cx, cy). */
const quad = (id: string, cx: number, cy: number, n: number, pitch: number, from: number, to: number, w: number, deg: number): El[] => range(4).flatMap((k) => range(n).flatMap((i) => {
  const a = ((deg + 90 * k) * Math.PI) / 180, u = (from + to) / 2, v = (i - (n - 1) / 2) * pitch;
  return turned(`${id}${k}_${i}_`, cx + u * Math.cos(a) - v * Math.sin(a), cy + u * Math.sin(a) + v * Math.cos(a), to - from, w, deg + 90 * k);
}));
/** Letters the shared set doesn't have, on its 5 × 7 grid. */
const OWN: Record<string, P[]> = {
  K: [[0, 0], [1, 0], [1, 2.6], [1.9, 3.5], [3.7, 0], [5, 0], [2.6, 4.3], [5, 7], [3.7, 7], [1, 4], [1, 7], [0, 7]],
  Y: [[2, 0], [3, 0], [3, 3], [5, 7], [3.8, 7], [2.5, 4.2], [1.2, 7], [0, 7], [2, 3]],
};
/** Text that may have the letters above. */
function words(id: string, s: string, x: number, y: number, h: number, o: { turn?: number; align?: number } = {}): El[] {
  const p = h / 7, wide = [...s].map((c) => (OWN[c] ? 5 * p : textWidth(c, h)) + p), turn = o.turn ?? 0, a = (turn * Math.PI) / 180, c = Math.cos(a), n = Math.sin(a);
  let at = -(o.align ?? 0) * (wide.reduce((q, w) => q + w, 0) - p);
  return [...s].flatMap((ch, i) => {
    const put = (u: number, v: number): P => [x + (from + u) * c - v * n, y + (from + u) * n + v * c], from = at;
    at += wide[i]!;
    return OWN[ch] ? poly(`${id}_${i}_`, OWN[ch].map(([u, v]) => put(u * p, v * p))) : text(`${id}_${i}`, ch, ...put(0, 0), h, { turn });
  });
}

/** The parts of a board on pins: strips, pins, solder, and how to join pieces that stand apart (a thin sheet hidden inside the board). */
function onPins(pins: Pin[], strips: [number, number, number, number][], link: [number, number, number, number] | El[], thick = T) {
  const FLOOR = STRIP + thick, LINK = STRIP + 0.75, sheet = (): Step => ({ title: "Hidden link", pad: top(STRIP + 0.7), draw: typeof link[0] === "number" ? box("k", ...(link as [number, number, number, number])) : (link as El[]), h: 0.1 });
  const on = (title: string, colour: string, draw: El[], h: number, more: Step[] = []): BodySpec => ({ title, colour, steps: [sheet(), { title: `${title}, all`, pad: top(LINK), draw, h: FLOOR - LINK + h }, ...more] });
  return {
    LINK, sheet, on,
    bodies: [
      { title: "Pin strips", colour: BLACK, steps: [sheet(), { title: "Strips", pad: top(LINK), draw: strips.flatMap((s, i) => rect(`s${i}`, ...s)), h: LINK, down: true }] },
      { title: "Pins", colour: GOLD, steps: [sheet(), { title: "Pins up", pad: top(LINK), draw: pins.flatMap((p, i) => rect(`u${i}`, p.x, p.y, 0.64, 0.64)), h: FLOOR - LINK + TIP }, { title: "Pins down", pad: top(LINK), draw: pins.flatMap((p, i) => rect(`d${i}`, p.x, p.y, 0.64, 0.64)), h: LINK + LEG, down: true }] },
      on("Solder", TIN, pins.flatMap((p, i) => circle(`r${i}`, p.x, p.y, 1.6)), 0.12),
    ] as BodySpec[],
    points: Object.fromEntries(pins.flatMap((p) => p.name.map((n): [string, Point] => [n, { at: [+p.x.toFixed(3), +p.y.toFixed(3), 0], out: DOWN }]))),
  };
}
const PINS_NOTE = "Pins 0.64 square, as on common 2.54 mm pin strips";

// ---------- Nano ----------

const NANO: Record<"sheet" | "pinout", Source> = {
  sheet: { id: "nano", title: "Arduino Nano datasheet A000005", url: "https://docs.arduino.cc/resources/datasheets/A000005-datasheet.pdf", sha256: "e4af1800cbe321f6523c3649ad1b84f6841314ae28297b23f380e2ee75bcdf7f", revision: "modified 23/12/2026", pages: "9, 10, 11", for: "outline, holes, pin rows, heights, pin order" },
  pinout: { id: "nano-pinout", title: "Arduino Nano full pinout", url: "https://docs.arduino.cc/resources/pinouts/A000005-full-pinout.pdf", sha256: "2b9140b09cb66c788c1c4e01da33498a63e245fc133ac7d32697e140b00ea317", pages: "1", for: "pin order, which light is which" },
};
function nano(): PartSpec {
  const W = 43.2, D = 18, hx = (W - 40.64) / 2, lo = (D - 15.24) / 2, hi = lo + 15.24, x = (k: number) => hx + k * PITCH;
  // From the end away from the USB socket (k = 1) to the socket (k = 15).
  const up: [string[], string][] = [[["VIN"], "VIN"], [["GND"], "GND"], [["RESET", "RST"], "RST"], [["5V", "+5V"], "5V"], ...[7, 6, 5, 4, 3, 2, 1, 0].map((n): [string[], string] => [[`A${n}`], `A${n}`]), [["AREF", "REF"], "REF"], [["3V3", "+3V3", "3.3V"], "3V3"], [["D13"], "D13"]];
  const low: [string[], string][] = [[["D1", "TX", "TX1"], "TX1"], [["D0", "RX", "RX0"], "RX0"], [["RESET2", "RST2"], "RST"], [["GND2"], "GND"], ...range(11, 2).map((n): [string[], string] => [[`D${n}`], `D${n}`])];
  const pins: Pin[] = [...up.map(([name, print], i) => ({ name, print, x: x(i + 1), y: hi })), ...low.map(([name, print], i) => ({ name, print, x: x(i + 1), y: lo }))];
  const strip = (y: number): [number, number, number, number] => [x(8), y, 15 * PITCH, PITCH];
  const b = onPins(pins, [strip(hi), strip(lo)], [2.6, 0.4, 40.4, D - 0.4]);
  const holes: P[] = [hx, hx + 40.64].flatMap((u) => [lo, hi].map((v): P => [u, v]));
  const mx = 27.7, my = 9, H = 0.85, USB = 9.05, lights = [12.3, 10.1, 7.9, 5.7];
  const isp = range(2).flatMap((i) => range(3).map((j): P => [1.33 + i * PITCH, 9 + (j - 1) * PITCH]));
  const bodies: BodySpec[] = [
    { title: "Board", colour: "#0a7580", steps: [{ title: "Circuit board", pad: top(STRIP), draw: [...box("o", 0, 0, W, D), ...holes.flatMap(([u, v], i) => circle(`h${i}`, u, v, 1.8))], h: T }] },
    ...b.bodies,
    { title: "USB socket", colour: METAL, steps: [
      { title: "Shell", pad: alongX(35.7), draw: poly("u", [[USB - 3.1, FLOOR], [USB + 3.1, FLOOR], [USB + 3.1, FLOOR + 1.1], [USB + 3.85, FLOOR + 1.7], [USB + 3.85, FLOOR + 3.8], [USB - 3.85, FLOOR + 3.8], [USB - 3.85, FLOOR + 1.7], [USB - 3.1, FLOOR + 1.1]]), h: 9.3 },
      { title: "Opening", colour: "#8d9197", cut: alongX(45), draw: poly("o", [[USB - 2.75, FLOOR + 0.35], [USB + 2.75, FLOOR + 0.35], [USB + 2.75, FLOOR + 1.25], [USB + 3.5, FLOOR + 1.85], [USB + 3.5, FLOOR + 3.45], [USB - 3.5, FLOOR + 3.45], [USB - 3.5, FLOOR + 1.85], [USB - 2.75, FLOOR + 1.25]]), h: 6 },
    ] },
    { title: "USB tongue", colour: BLACK, steps: [{ title: "Tongue", pad: alongX(38.5), draw: rect("t", USB, FLOOR + 2, 4, 0.9), h: 5.4 }] },
    b.on("Chip legs", TIN, quad("q", mx, my, 8, 0.8, 3.3, 4.5, 0.37, 45), 0.3),
    { title: "Chip", colour: "#202124", steps: [{ title: "Chip body", pad: top(FLOOR + 0.1), draw: turned("c", mx, my, 7, 7, 45), h: 1 }, { title: "Pin 1 mark", colour: "#0c0d0e", cut: top(FLOOR + 1.1), draw: circle("d", mx - 3.6, my, 0.9), h: 0.12 }] },
    { title: "Reset button", colour: METAL, steps: [{ title: "Case", pad: top(FLOOR), draw: round("c", 19, 9.4, 2.9, 4, 0.2), h: 1.4 }, { title: "Cap", colour: "#f1f3f5", pad: top(FLOOR + 1.3), draw: circle("k", 19, 9.4, 1.8), h: 0.6 }] },
    b.on("Metal ends", TIN, [...lights.flatMap((y, i) => rect(`e${i}`, 14.2, y, 2, 1.1)), ...turned("rt", 22.2 + 0.8, 5.6 - 0.8, 1.6, 0.9, -45), ...turned("rl", 22.2 - 0.8, 5.6 + 0.8, 1.2, 2.4, -45)], 0.35),
    b.on("Regulator", "#1f2023", turned("r", 22.2, 5.6, 1.6, 2.9, -45), 1.1),
    b.on("Lights", "#f1e6a8", lights.flatMap((y, i) => rect(`l${i}`, 14.2, y, 1.2, 1.12)), 0.7),
    { title: "Programming header", colour: BLACK, steps: [{ title: "Base", pad: top(FLOOR), draw: rect("a", 2.6, 9, 5, 7.62), h: 2.5 }, { title: "Header pins", colour: GOLD, pad: top(FLOOR + 2.4), draw: isp.flatMap(([u, v], i) => rect(`i${i}`, u, v, 0.64, 0.64)), h: 6.1 }] },
    // The print is last: letters are the slow part.
    b.on("Pin names", SILK, [...pins.flatMap((p, i) => words(`d${i}`, p.print, p.x + H / 2, p.y > 9 ? hi - 0.95 : lo + 0.95, H, { turn: 90, align: p.y > 9 ? 1 : 0 })), ...["L", "PWR", "RX", "TX"].flatMap((w, i) => words(`w${i}`, w, 12.7, lights[i]! - H / 2, H, { align: 1 }))], 0.05),
  ];
  return {
    name: "Nano-board", kind: "module", description: "Microcontroller board on pins, Arduino Nano layout (ATmega328P), as a 3D part that plugs into a breadboard, with a connection point at every pin",
    keywords: ["arduino nano", "nano", "atmega328p", "microcontroller board", "hobby"], pins: pins.map((p) => ({ name: p.name[0]! })), bodies,
    connect: () => ({ schemaVersion: 1, points: b.points }),
    sources: [NANO.sheet, NANO.pinout],
    sourced: ["Board 43.2 × 18 × 1.6 (nano p11)", "Mounting holes 4 × Ø1.8 at 40.64 × 15.24, drawn centred on the board (nano p11)", "Two rows of 15 pins, 2.54 pitch, 15.24 apart, in line with the mounting holes (nano p11)", "Pin strips 2.5 high; 18.6 from the pins' ends to the top of the programming header (nano p11)", "Programming header 2 × 3, 2.54 pitch, 5 × 7.62 (nano p11)", "Pins 6 mm below the strip and 1.6 above the board, header 8.5 above the board, and the size and place of the USB socket, chip and reset button, read off the drawing's scale to about 0.3 mm (nano p11)", "Pin order (nano p9, nano-pinout p1)", "Which light is which (nano-pinout p1)"],
    chosen: [PINS_NOTE, "The lights' and the regulator's exact places: moved up to 1.7 mm from the drawing to make room for the print", "Shape of the USB opening, chip legs, reset button, regulator and lights", "Colours, letter shapes, where the print sits, and the short names RST and REF on it", "The parts on the underside (USB chip and others) are left out"],
    gaps: ["RESET2 and GND2 are the second RESET and GND pin, on the D0 to D12 side.", "The programming header and USB socket have no connection points.", "Not a maker's model: don't use it to check whether an enclosure fits."],
  };
}

// ---------- ESP32-DevKitC V4 ----------

const DEVKIT: Record<"dims" | "layout" | "module", Source> = {
  dims: { id: "devkitc-dimensions", title: "Espressif ESP32-DevKitC V4 dimensions", url: "https://dl.espressif.com/dl/schematics/esp32_devkitc_v4_dimensions.pdf", sha256: "93769872f5640475a25e6c367230b407606771e4bbee0aba56903263b17d8d30", pages: "1", for: "outline, pin rows, print, where parts sit" },
  layout: { id: "devkitc-layout", title: "Espressif ESP32-DevKitC V4 PCB layout", url: "https://dl.espressif.com/dl/schematics/esp32_devkitc_v4_pcb_layout.pdf", sha256: "ae7473227cb26713534e70f311ad33b6c7b0a3a250bc2d99d31328456a7c967c", pages: "1", for: "outline, checked against the dimension drawing" },
  module: { id: "wroom-32e", title: "Espressif ESP32-WROOM-32E and WROOM-32UE datasheet", url: "https://documentation.espressif.com/esp32-wroom-32e_esp32-wroom-32ue_datasheet_en.pdf", sha256: "4c7a345d1c1bfec34c38665639e39a7f43b79a35a12f6adcc2c7c0f83850f8b8", revision: "v2.1", pages: "40", for: "radio module" },
};
function devkitc(): PartSpec {
  const W = 27.94, D = 48.26, right = W - 1.3, left = right - 25.4, y = (i: number) => 1.29 + (18 - i) * PITCH, cx = W / 2;
  // From the antenna's end (pin 1) to the USB socket (pin 19), as printed; numbers get their IO name too.
  const J2 = ["3V3", "EN", "VP", "VN", "34", "35", "32", "33", "25", "26", "27", "14", "12", "GND", "13", "D2", "D3", "CMD", "5V"];
  const J3 = ["GND", "23", "22", "TX", "RX", "21", "GND", "19", "18", "5", "17", "16", "4", "0", "2", "15", "D1", "D0", "CLK"];
  let grounds = 0;
  const names = (p: string) => (/^\d+$/.test(p) ? [`IO${p}`, p] : p === "GND" ? [++grounds > 1 ? `GND${grounds}` : "GND"] : p === "3V3" ? ["3V3", "3.3V"] : p === "5V" ? ["5V", "+5V"] : [p]);
  const pins: Pin[] = [...J2.map((p, i) => ({ name: names(p), print: p, x: left, y: y(i) })), ...J3.map((p, i) => ({ name: names(p), print: p, x: right, y: y(i) }))];
  const strip = (x: number): [number, number, number, number] => [x, D / 2, 2.4, D - 0.4];
  const b = onPins(pins, [strip(left), strip(right)], [0.4, 0.4, W - 0.4, D - 0.4]);
  const end = D + 6.04, base = end - 25.5, can = base + 1.05, H = 0.9, M = FLOOR + 0.8;
  const pads = [...range(14).flatMap((i) => [-1, 1].flatMap((s) => rect(`m${i}${s > 0 ? "r" : "l"}`, cx + s * 8.72, base + 1.5 + i * 1.27, 0.6, 0.9))), ...range(10).flatMap((i) => rect(`n${i}`, cx + (i - 4.5) * 1.27, base + 0.28, 0.9, 0.6))];
  // The antenna's track: our own zigzag, one line of even width.
  const a0 = end - 0.7, a1 = end - 5.2, w = 0.6, turns = 5, step = 2.6, x0 = cx - (turns * step) / 2;
  const line: P[] = range(turns + 1).flatMap((i): P[] => { const u = x0 + i * step; return i % 2 ? [[u, a0], [u, a1]] : [[u, a1], [u, a0]]; });
  const side = (s: number): P[] => line.map(([u, v], i) => { const down = Math.floor(i / 2) % 2 === 1; return [u + s * (down ? 1 : -1) * w / 2, i === 0 ? v : i === line.length - 1 ? v : v + (s * w) / 2] as P; });
  const track = [...side(1), ...side(-1).reverse()];
  const buttons: [number, string][] = [[5.95, "EN"], [21.95, "BOOT"]];
  const small: [number, number, boolean][] = [[6.2, 20.8, true], [8.3, 20.8, true], [8.3, 17.5, true], [6.2, 10.3, true], [9.1, 13.8, false], [9.1, 12.2, false], [9.1, 10.6, false], [18.4, 14.4, false], [18.4, 9.9, false], [12.4, 7.9, true], [13.9, 7.9, true], [15.3, 7.9, true]];
  const fets: P[] = [[21.55, 19.4], [21.55, 11.5]];
  const bodies: BodySpec[] = [
    { title: "Board", colour: "#26292c", steps: [{ title: "Circuit board", pad: top(STRIP), draw: round("o", cx, D / 2, W, D, 0.9), h: T }] },
    ...b.bodies,
    { title: "Radio module", colour: "#101214", steps: [{ title: "Module board", pad: top(FLOOR), draw: box("m", cx - 9, base, cx + 9, end), h: 0.8 }] },
    { title: "Module pads", colour: GOLD, steps: [{ title: "Hidden link", pad: top(FLOOR + 0.3), draw: box("k", cx - 8.9, base + 0.1, cx + 8.9, end - 6.5), h: 0.1 }, { title: "Pads", pad: top(FLOOR + 0.35), draw: pads, h: 0.5 }] },
    { title: "Module lid", colour: METAL, steps: [{ title: "Lid", pad: top(M), draw: round("c", cx, can + 8.8, 15.8, 17.6, 0.5), h: 2.3 }] },
    { title: "Antenna", colour: GOLD, steps: [{ title: "Antenna track", pad: top(M - 0.05), draw: poly("t", track), h: 0.1 }] },
    { title: "USB socket", colour: METAL, steps: [
      { title: "Shell", pad: alongY(5), draw: poly("u", [[cx - 2.9, FLOOR], [cx + 2.9, FLOOR], [cx + 3.75, FLOOR + 1], [cx + 3.75, FLOOR + 2.6], [cx - 3.75, FLOOR + 2.6], [cx - 3.75, FLOOR + 1]]), h: 5.9 },
      { title: "Opening", colour: "#8d9197", cut: alongY(-0.9), draw: poly("o", [[cx - 2.75, FLOOR + 0.3], [cx + 2.75, FLOOR + 0.3], [cx + 3.45, FLOOR + 1.1], [cx + 3.45, FLOOR + 2.3], [cx - 3.45, FLOOR + 2.3], [cx - 3.45, FLOOR + 1.1]]), h: 4 },
    ] },
    { title: "USB tongue", colour: BLACK, steps: [{ title: "Tongue", pad: alongY(3), draw: rect("t", cx, FLOOR + 1.65, 4, 0.6), h: 3.2 }] },
    b.on("Metal ends", TIN, [...rect("tab", 17.2, 19.2, 2.6, 3.2), ...range(3).flatMap((i) => rect(`r${i}`, 10.8, 19.2 + (i - 1) * 2.3, 1.8, 0.8)), ...quad("q", cx, 12.25, 7, 0.5, 2, 2.56, 0.25, 0), ...buttons.flatMap(([u], i) => rect(`b${i}`, u, 3.85, 1.7, 7)), ...rect("led", 6.2, 13, 0.85, 2), ...small.flatMap(([u, v, up], i) => rect(`e${i}`, u, v, up ? 0.8 : 1.6, up ? 1.6 : 0.8)), ...fets.flatMap(([u, v], i) => rect(`f${i}`, u, v, 1.5, 2.6))], 0.3),
    b.on("Small chips", "#1f2023", [...rect("reg", 14, 19.2, 3.5, 6.5), ...fets.flatMap(([u, v], i) => rect(`f${i}`, u, v, 2.9, 1.3))], 1.3),
    { title: "USB chip", colour: "#1b1c1e", steps: [{ title: "Chip body", pad: top(FLOOR), draw: rect("c", cx, 12.25, 5, 5), h: 0.85 }, { title: "Pin 1 mark", colour: "#4a4c50", cut: top(FLOOR + 0.85), draw: circle("d", cx - 1.8, 14.05, 0.6), h: 0.08 }] },
    b.on("Chip capacitors", "#b99a72", small.flatMap(([u, v, up], i) => rect(`m${i}`, u, v, up ? 0.84 : 0.9, up ? 0.9 : 0.84)), 0.45),
    b.on("Buttons", "#e8ebee", buttons.flatMap(([u], i) => rect(`b${i}`, u, 3.85, 3, 4.2)), 1.6, [{ title: "Caps", colour: "#26282b", pad: top(FLOOR + 1.5), draw: buttons.flatMap(([u], i) => round(`c${i}`, u, 3.85, 1.5, 2.6, 0.5)), h: 0.6 }]),
    { title: "Power light", colour: "#d8493c", steps: [{ title: "Light", pad: top(FLOOR), draw: rect("l", 6.2, 13, 0.9, 1.2), h: 0.6 }] },
    // The print is last: letters are the slow part.
    b.on("Pin names", SILK, [...pins.flatMap((p, i) => words(`d${i}`, p.print, p.x + (p.x < cx ? 1.05 + H : -1.05), p.y, H, { turn: 90, align: 0.5 })), ...words("wen", "EN", 5.95, 7.9, H, { align: 0.5 }), ...words("wbt", "BOOT", 21.95, 7.9, H, { align: 0.5 })], 0.05),
  ];
  return {
    name: "ESP32-DevKitC-V4-board", kind: "module", description: "Microcontroller board on pins, ESP32-DevKitC V4 layout with an ESP32-WROOM-32E radio module, as a 3D part that plugs into a breadboard, with a connection point at every pin",
    keywords: ["esp32", "esp32-devkitc", "devkitc v4", "esp32-wroom-32e", "wifi", "microcontroller board", "hobby"], pins: pins.map((p) => ({ name: p.name[0]! })), bodies,
    connect: () => ({ schemaVersion: 1, points: b.points }),
    sources: [DEVKIT.dims, DEVKIT.layout, DEVKIT.module],
    sourced: ["Board 27.94 × 48.26 (devkitc-dimensions p1; the layout drawing says 27.9 × 48.2, devkitc-layout p1)", "Two rows of 19 pins, 2.54 pitch, 25.40 apart, 1.30 from the right edge and 1.29 from the USB end (devkitc-dimensions p1)", "Pin order and names, as printed (devkitc-dimensions p1)", "The module is 18.00 wide and reaches 6.04 past the board (devkitc-dimensions p1)", "Module 18 × 25.5 × 3.1 on a 0.8 board, lid 15.8 × 17.6, 1.05 from its end, 38 pads at 1.27 pitch (wroom-32e p40)", "Where the USB socket, buttons, light, regulator, USB chip and small parts sit, read off the drawing's scale to about 0.3 mm (devkitc-dimensions p1)"],
    chosen: ["Board thickness 1.6", "Pin strips 2.5 high, pins 6 mm below them and 1.6 above the board: no Espressif drawing gives these", PINS_NOTE, "Heights and shapes of the USB socket, buttons, light, regulator, chips and small parts", "The antenna's zigzag: our own, not the real track", "Colours, letter shapes, rounded corners, where the print sits", "Which small parts are shown (not all are)"],
    gaps: ["GND is the ground pin on the 3V3 side, GND2 and GND3 are on the other side, counted from the antenna.", "D0, D1, D2, D3, CMD and CLK go to the module's flash memory on the real board: leave them free.", "The USB socket has no connection points.", "Not a maker's model: don't use it to check whether an enclosure fits."],
  };
}

// ---------- NUCLEO-L432KC (STM32 Nucleo-32) ----------

const NUCLEO: Source = { id: "um1956", title: "ST UM1956, STM32 Nucleo-32 boards (MB1180)", url: "https://www.st.com/resource/en/user_manual/um1956-stm32-nucleo32-boards-mb1180-stmicroelectronics.pdf", sha256: "71264721637099173f0427097ce2981755e7eec23a86ddc37e6eae6a39be746e", revision: "Rev 6, 26-Mar-2025", pages: "14, 30", for: "outline, pin rows, print, where parts sit, pin order" };
function nucleo32(): PartSpec {
  const W = 18.54, D = 50.29, left = 1.65, right = left + 15.24, y = (i: number) => D - 8.89 - i * PITCH, cx = 9.3;
  // From the USB socket's end (pin 1) down, by the pin table; the printed names are added where they differ.
  const CN3: [string[], string][] = [[["D1", "TX", "D1/TX"], "D1"], [["D0", "RX", "D0/RX"], "D0"], [["RESET", "RST"], "RST"], [["GND"], "GND"], ...range(11, 2).map((n): [string[], string] => [[`D${n}`], `D${n}`])];
  const CN4: [string[], string][] = [[["VIN"], "VIN"], [["GND2"], "GND"], [["RESET2", "RST2"], "RST"], [["5V", "+5V"], "5V"], ...[7, 6, 5, 4, 3, 2, 1, 0].map((n): [string[], string] => [[`A${n}`], `A${n}`]), [["AREF", "REF"], "REF"], [["3V3", "+3V3", "3.3V"], "3V3"], [["D13"], "D13"]];
  const pins: Pin[] = [...CN3.map(([name, print], i) => ({ name, print, x: left, y: y(i) })), ...CN4.map(([name, print], i) => ({ name, print, x: right, y: y(i) }))];
  const strip = (x: number): [number, number, number, number] => [x, y(7), PITCH, 15 * PITCH];
  const b = onPins(pins, [strip(left), strip(right)], [0.4, 0.4, W - 0.4, D - 0.4]);
  const H = 0.75, my = 18.67, uy = 31.8, by = 2.05, cols = [3.86, 5.44, 6.95, 8.45, 9.95, 11.45, 13.2, 14.68];
  const small: [number, number, boolean][] = [...cols.map((x): [number, number, boolean] => [x, 37, true]), ...[0, 1, 6, 7].map((i): [number, number, boolean] => [cols[i]!, 33.3, true]), ...[0, 1, 3, 5, 6, 7].map((i): [number, number, boolean] => [cols[i]!, 26.7, true]), ...[5, 6, 7].map((i): [number, number, boolean] => [cols[i]!, 11.5, true]), [3.86, 8.1, true], [11.45, 8.1, true], [6.15, 7.2, false], [9.2, 7.2, false], [13.2, 40.5, true], [14.68, 40.5, true]];
  const diodes: P[] = [[5.55, 44.2], [5.55, 42.4]], user: number[] = [4.35, 14.4];
  const bodies: BodySpec[] = [
    { title: "Board", colour: "#f4f1e4", steps: [{ title: "Circuit board", pad: top(STRIP), draw: box("o", 0, 0, W, D), h: T }] },
    ...b.bodies,
    { title: "USB socket", colour: METAL, steps: [
      { title: "Shell", pad: alongY(D + 1.1), draw: poly("u", [[cx - 2.9, FLOOR], [cx + 2.9, FLOOR], [cx + 3.75, FLOOR + 1], [cx + 3.75, FLOOR + 2.6], [cx - 3.75, FLOOR + 2.6], [cx - 3.75, FLOOR + 1]]), h: 5.7 },
      { title: "Opening", colour: "#8d9197", cut: { origin: [0, D + 1.1, 0], normal: [0, 1, 0], xDir: [-1, 0, 0] }, draw: poly("o", [[-cx - 2.75, FLOOR + 0.3], [-cx + 2.75, FLOOR + 0.3], [-cx + 3.45, FLOOR + 1.1], [-cx + 3.45, FLOOR + 2.3], [-cx - 3.45, FLOOR + 2.3], [-cx - 3.45, FLOOR + 1.1]]), h: 4 },
    ] },
    { title: "USB tongue", colour: BLACK, steps: [{ title: "Tongue", pad: alongY(D + 0.5), draw: rect("t", cx, FLOOR + 1.65, 4, 0.6), h: 3.4 }] },
    b.on("Metal ends", TIN, [...quad("q", cx, my, 8, 0.5, 2, 2.56, 0.25, 0), ...range(4).flatMap((i) => rect(`u${i}`, cx + (i - 1.5) * 1.27, uy, 0.42, 6)), ...rect("btn", 9.4, by, 7.8, 1.6), ...rect("link", 1.95, 46.85, 2, 4.1), ...user.flatMap((x, i) => rect(`user${i}_`, x, by, 0.85, 1.9)), ...diodes.flatMap(([u, v], i) => rect(`d${i}`, u, v, 3.7, 0.5)), ...rect("t1", 10.8, 40.5, 2.6, 1.5), ...rect("x1", 7.6, 9, 3.4, 1.2), ...small.flatMap(([u, v, up], i) => rect(`e${i}`, u, v, up ? 0.8 : 1.6, up ? 1.6 : 0.8))], 0.3),
    b.on("Small chips", "#1f2023", [...rect("u1", cx, uy, 4.9, 3.9), ...diodes.flatMap(([u, v], i) => rect(`d${i}`, u, v, 2.7, 1.3)), ...rect("t1", 10.8, 40.5, 1.3, 2.9), ...rect("u3", 13.7, 8.2, 2, 2)], 1.1),
    { title: "Processor", colour: "#1b1c1e", steps: [{ title: "Chip body", pad: top(FLOOR), draw: rect("c", cx, my, 5, 5), h: 0.6 }, { title: "Pin 1 mark", colour: "#5a5d62", cut: top(FLOOR + 0.6), draw: circle("d", cx - 1.8, my - 1.8, 0.6), h: 0.08 }] },
    b.on("Chip capacitors", "#b99a72", small.flatMap(([u, v, up], i) => rect(`m${i}`, u, v, up ? 0.84 : 0.9, up ? 0.9 : 0.84)), 0.45),
    { title: "Crystal", colour: "#8f9aa5", steps: [{ title: "Can", pad: top(FLOOR), draw: rect("x", 7.6, 9, 2.4, 1.5), h: 0.8 }] },
    { title: "Reset button", colour: "#aeb8c2", steps: [{ title: "Case", pad: top(FLOOR), draw: round("c", 9.4, by, 5.2, 3.4, 0.3), h: 1.4 }, { title: "Cap", colour: BLACK, pad: top(FLOOR + 1.3), draw: round("k", 9.4, by, 2.6, 1.5, 0.7), h: 0.8 }] },
    { title: "Link light", colour: "#f6f2e0", steps: [{ title: "LD1", pad: top(FLOOR), draw: rect("l", 1.95, 46.85, 2.4, 3), h: 1.1 }] },
    { title: "Power light", colour: "#d8493c", steps: [{ title: "LD2", pad: top(FLOOR), draw: rect("l", user[0]!, by, 0.9, 1.1), h: 0.6 }] },
    { title: "User light", colour: "#58c06a", steps: [{ title: "LD3", pad: top(FLOOR), draw: rect("l", user[1]!, by, 0.9, 1.1), h: 0.6 }] },
    // The print is last: letters are the slow part.
    b.on("Pin names", "#23272b", [...pins.flatMap((p, i) => words(`d${i}`, p.print, p.x + (p.x < cx ? 0.92 + H : -0.92), p.y, H, { turn: 90, align: 0.5 })), ...words("w2", "LD2", 2.35, 1.7, H, { align: 0.5 }), ...words("w3", "LD3", 16.5, 1.7, H, { align: 0.5 })], 0.05),
  ];
  return {
    name: "NUCLEO-L432KC-board", kind: "module", description: "Microcontroller board on pins, ST Nucleo-32 layout (STM32L432KC), as a 3D part that plugs into a breadboard, with a connection point at every pin",
    keywords: ["stm32", "nucleo-32", "nucleo-l432kc", "stm32l432kc", "microcontroller board", "hobby"], pins: pins.map((p) => ({ name: p.name[0]! })), bodies,
    connect: () => ({ schemaVersion: 1, points: b.points }),
    sources: [NUCLEO],
    sourced: ["Board 18.54 × 50.29 (um1956 p14)", "Two rows of 15 pins, 2.54 pitch, 15.24 apart, 1.65 from the left edge (um1956 p14)", "Pin order (um1956 p30, table 16) and the names printed beside the pins (um1956 p14)", "How far the rows sit from the board's ends (first pins 8.89 from the USB end), and where the USB socket, chips, button, lights and small parts sit, read off the drawing's scale to about 0.2 mm (um1956 p14)", "LD1 is the link's light, LD2 the red power light, LD3 the green user light on D13 (um1956 section 7.5)"],
    chosen: ["Board thickness 1.6", "Pin strips 2.5 high, pins 6 mm below them and 1.6 above the board: ST's drawing doesn't give these", PINS_NOTE, "Heights and shapes of everything on the board; the processor drawn 5 × 5 from the drawing's scale", "Colours, letter shapes, where the print sits; D1/TX and D0/RX are shortened to D1 and D0 on it", "Which small parts are shown (not all are); the programmer chip and other parts on the underside are left out"],
    gaps: ["RESET2 and GND2 are the second RESET and GND pin, on the VIN side.", "The pin order from the USB socket is not a Nano's: D1 and VIN are at the socket's end here.", "The programmer's loose pads and the USB socket have no connection points.", "Not a maker's model: don't use it to check whether an enclosure fits."],
  };
}

// ---------- Raspberry Pi Pico ----------

const PICO: Record<"brief" | "pinout", Source> = {
  brief: { id: "pico-brief", title: "Raspberry Pi Pico product brief", url: "https://pip-assets.raspberrypi.com/categories/610-raspberry-pi-pico/documents/RP-008308-DS-1-pico-product-brief.pdf", sha256: "39ec4bf8bacf76d993bd1f6de9d1b32bf40ff3ebf972c76dce6235fc16d00b60", revision: "January 2021", pages: "4", for: "outline, holes, pin rows, where parts sit" },
  pinout: { id: "pico-pinout", title: "Raspberry Pi Pico pinout", url: "https://pip-assets.raspberrypi.com/categories/610-raspberry-pi-pico/documents/RP-008309-DS-1-Pico-R3-A4-Pinout.pdf", sha256: "e3166af0b2ec19aeb7c961a94ecc3766d88ddb247576d45e1e37f444d7e4c0ce", pages: "1", for: "pin order and names" },
};
function pico(): PartSpec {
  const W = 21, D = 51, THICK = 1, F = STRIP + THICK, left = 1.61, right = left + 17.78, y = (i: number) => (D + 48.26) / 2 - i * PITCH, cx = W / 2;
  // Pins 1 to 20 down the left side from the USB socket, 21 to 40 up the right side.
  const gp = (n: number): [string[], string] => [[`GP${n}`], `${n}`], gnd = (n: number): [string[], string] => [[n > 1 ? `GND${n}` : "GND"], "GND"];
  const names: [string[], string][] = [
    gp(0), gp(1), gnd(1), gp(2), gp(3), gp(4), gp(5), gnd(2), gp(6), gp(7), gp(8), gp(9), gnd(3), gp(10), gp(11), gp(12), gp(13), gnd(4), gp(14), gp(15),
    gp(16), gp(17), gnd(5), gp(18), gp(19), gp(20), gp(21), gnd(6), gp(22), [["RUN"], "RUN"], [["GP26", "ADC0"], "26"], [["GP27", "ADC1"], "27"], [["AGND"], "AGND"], [["GP28", "ADC2"], "28"], [["ADC_VREF"], "VREF"], [["3V3", "3V3_OUT", "3.3V"], "3V3"], [["3V3_EN"], "EN"], gnd(7), [["VSYS"], "VSYS"], [["VBUS"], "VBUS"],
  ];
  const pins: Pin[] = names.map(([name, print], i) => (i < 20 ? { name, print, x: left, y: y(i) } : { name, print, x: right, y: y(39 - i) }));
  const strip = (x: number): [number, number, number, number] => [x, D / 2, PITCH, 20 * PITCH];
  // The hidden sheet keeps clear of the four mounting holes and the half holes along the edges.
  const link = poly("k", [[0.7, 0.4], [3.4, 0.4], [3.4, 4], [6.9, 4], [6.9, 0.7], [14.1, 0.7], [14.1, 4], [17.6, 4], [17.6, 0.4], [20.3, 0.4], [20.3, 50.6], [17.6, 50.6], [17.6, 47], [3.4, 47], [3.4, 50.6], [0.7, 50.6]]);
  const b = onPins(pins, [strip(left), strip(right)], link, THICK);
  const holes: P[] = [[4.8, 2.4], [16.2, 2.4], [4.8, D - 2], [16.2, D - 2]], H = 0.72;
  const small: [number, number, boolean][] = [[13.3, 42.8, false], [13.3, 37.7, false], [7.8, 44.3, false], [7.8, 43.2, false], [14.9, 34.8, true], [12.5, 30.3, true], [13.4, 30.3, true], [15.1, 30.3, true], [16.6, 30.3, true], [16.6, 25.6, false], [5.8, 28.3, false], [8.8, 19.5, false], [10.9, 20.2, true]];
  const bodies: BodySpec[] = [
    { title: "Board", colour: "#1f7a45", steps: [{ title: "Circuit board", pad: top(STRIP), draw: [...round("o", cx, D / 2, W, D, 0.8), ...holes.flatMap(([u, v], i) => circle(`h${i}`, u, v, 2.1))], h: THICK }, { title: "Half holes", colour: GOLD, cut: top(F), draw: pins.flatMap((p, i) => circle(`c${i}`, p.x < cx ? 0 : W, p.y, 1)), h: THICK }] },
    ...b.bodies.slice(0, 2), // no solder: the gold pads show instead, and the library takes shapes up to 9 MB
    b.on("Gold pads", GOLD, [...pins.flatMap((p, i) => rect(`p${i}`, p.x < cx ? 1.45 : W - 1.45, p.y, 1.8, 1.6)), ...[-1, 0, 1].flatMap((i) => rect(`g${i + 1}_`, cx + i * PITCH, 1.7, 1.6, 1.8))], 0.04),
    { title: "Hole rings", colour: GOLD, steps: [{ title: "Hidden link", pad: top(STRIP + 0.4), draw: [...rect("k", cx, D / 2, 15, D - 0.6), ...holes.flatMap(([u, v], i) => circle(`h${i}`, u, v, 2.4))], h: 0.1 }, { title: "Rings", pad: top(STRIP + 0.45), draw: holes.flatMap(([u, v], i) => [...circle(`o${i}`, u, v, 3.8), ...circle(`i${i}`, u, v, 2.12)]), h: THICK - 0.45 + 0.03 }] },
    { title: "USB socket", colour: METAL, steps: [
      { title: "Shell", pad: alongY(D + 1.3), draw: poly("u", [[cx - 2.9, F], [cx + 2.9, F], [cx + 3.75, F + 1], [cx + 3.75, F + 2.6], [cx - 3.75, F + 2.6], [cx - 3.75, F + 1]]), h: 5.8 },
      { title: "Lip", pad: alongY(D + 1.3), draw: poly("l", [[cx - 3.05, F - 0.2], [cx + 3.05, F - 0.2], [cx + 4, F + 0.9], [cx + 4, F + 2.8], [cx - 4, F + 2.8], [cx - 4, F + 0.9]]), h: 0.5 },
      { title: "Opening", colour: "#8d9197", cut: { origin: [0, D + 1.3, 0], normal: [0, 1, 0], xDir: [-1, 0, 0] }, draw: poly("o", [[-cx - 2.75, F + 0.3], [-cx + 2.75, F + 0.3], [-cx + 3.45, F + 1.1], [-cx + 3.45, F + 2.3], [-cx - 3.45, F + 2.3], [-cx - 3.45, F + 1.1]]), h: 4 },
    ] },
    { title: "USB tongue", colour: BLACK, steps: [{ title: "Tongue", pad: alongY(D + 0.6), draw: rect("t", cx, F + 1.65, 4, 0.6), h: 3.4 }] },
    b.on("Metal ends", TIN, [...rect("btn", 7, 39, 3, 4.5), ...rect("led", 4.95, 46.2, 1.6, 0.75), ...rect("dio", 16.4, 44.6, 1.2, 3.4), ...rect("ind", 16.4, 40.2, 2.1, 2.6), ...rect("t1", 16.9, 32.7, 1.5, 2.2), ...small.flatMap(([u, v, up], i) => rect(`e${i}`, u, v, up ? 0.55 : 1.1, up ? 1.1 : 0.55))], 0.25),
    b.on("Small chips", "#1f2023", [...rect("fl", 6.6, 32, 2.1, 3), ...rect("pw", 13.3, 40.2, 2.5, 2.5), ...rect("dio", 16.4, 44.6, 2.1, 2.6), ...rect("ind", 16.4, 40.2, 2.15, 1.7), ...rect("t1", 16.9, 32.7, 2, 1)], 0.9),
    { title: "Processor", colour: "#1b1c1e", steps: [{ title: "Chip body", pad: top(F), draw: rect("c", cx, 25, 7, 7), h: 0.85 }, { title: "Pin 1 mark", colour: "#5a5d62", cut: top(F + 0.85), draw: circle("d", cx - 2.7, 27.7, 0.7), h: 0.08 }] },
    b.on("Chip capacitors", "#b99a72", small.flatMap(([u, v, up], i) => rect(`m${i}`, u, v, up ? 0.58 : 0.6, up ? 0.6 : 0.58)), 0.45),
    { title: "Crystal", colour: METAL, steps: [{ title: "Can", pad: top(F), draw: round("x", 8.2, 16.5, 3.2, 2.5, 0.3), h: 0.7 }] },
    { title: "BOOTSEL button", colour: METAL, steps: [{ title: "Case", pad: top(F), draw: round("c", 7, 39, 3.3, 4, 0.2), h: 1.4 }, { title: "Cap", colour: "#fbf7e6", pad: top(F + 1.3), draw: circle("k", 7, 39, 2.4), h: 0.6 }] },
    { title: "Light", colour: "#b9e08a", steps: [{ title: "LED on GP25", pad: top(F), draw: rect("l", 4.95, 46.2, 0.9, 0.8), h: 0.5 }] },
    // The print is last: letters are the slow part.
    b.on("Pin names", SILK, [...pins.flatMap((p, i) => { const h = p.print.length > 3 ? 0.62 : H; return words(`d${i}`, p.print, p.x < cx ? 2.5 + h : W - 2.5, p.y, h, { turn: 90, align: 0.5 }); }), ...words("wl", "LED", 4.95, 44.9, H, { align: 0.5 }), ...words("wb", "BOOTSEL", 7, 35.5, 0.8, { align: 0.5 }), ...words("wd", "DEBUG", cx, 3.3, 0.8, { align: 0.5 })], 0.05),
  ];
  return {
    name: "Pico-board", kind: "module", description: "Microcontroller board on pins, Raspberry Pi Pico layout (RP2040), as a 3D part that plugs into a breadboard, with a connection point at every pin",
    keywords: ["raspberry pi pico", "pico", "rp2040", "microcontroller board", "hobby"], pins: pins.map((p) => ({ name: p.name[0]! })), bodies,
    connect: () => ({ schemaVersion: 1, points: b.points }),
    sources: [PICO.brief, PICO.pinout],
    sourced: ["Board 21 × 51 (pico-brief p4)", "Two rows of 20 pins, 2.54 pitch, 48.26 long, 17.78 apart, 1.61 from the edge, drawn centred along the board (pico-brief p4)", "Mounting holes 4 × Ø2.1, 11.4 apart, 2 from the USB end and 2.4 from the other, with 3.8 rings (pico-brief p4)", "Pads 1.6 wide, half holes Ø1 at the edge, three debug pads 2.54 apart (pico-brief p4)", "USB socket 8 wide, reaching 1.3 past the board (pico-brief p4)", "Where the chips, button, light and small parts sit, read off the drawing's scale to about 0.3 mm (pico-brief p4)", "Pin order and names (pico-pinout p1)"],
    chosen: ["Board thickness 1: shops say so, Raspberry Pi's product brief doesn't give it", "The board is sold without pins: the strips 2.5 high, pins 6 mm below them and 1.6 above the board are ours", PINS_NOTE, "The pin names on the top (the real board has none there), shortened: 0 for GP0 and so on, VREF, EN", "Heights and shapes of everything on the board", "Colours, letter shapes, rounded corners, where the print sits", "Which small parts are shown (not all are); solder and the processor's flat legs are left out"],
    gaps: ["GND to GND7 are the ground pins, counted in the order of the pin numbers (3, 8, 13, 18, 23, 28, 38); pin 33 is AGND.", "The three debug pads and the USB socket have no connection points.", "Not a maker's model: don't use it to check whether an enclosure fits."],
  };
}

export const BOARDS: Record<string, () => PartSpec> = { nano, devkitc, nucleo32, pico };

if (process.argv[1]?.endsWith("boards.ts")) {
  const cmd = process.argv.splice(2, 1)[0];
  if (cmd !== "build" && cmd !== "share") throw new Error("boards.ts build|share …");
  if (!process.argv.slice(2).some((a) => a in BOARDS)) throw new Error(`Name the boards: ${Object.keys(BOARDS).join(", ")}`);
  Object.assign(PARTS, BOARDS);
  await import(`./${cmd}.ts`);
}
