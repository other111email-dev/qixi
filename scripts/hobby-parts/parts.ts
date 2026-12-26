/**
 * The hobby parts of batch 45 (H): their shapes in our own words, for the shared library (CC0). Sizes with a source are
 * listed in each part's `sourced`; the rest were chosen for looks and are listed in `chosen`. mm, z up.
 * Everything that plugs in has z = 0 at the surface it plugs into, its legs going down from there.
 */
import type { BodySpec, Connect, PartSpec, Point, Source, Step } from "./kit.ts";
import { alongX, alongY, box, circle, type El, type P, poly, rect, round, text, textWidth, top, type V } from "./shapes.ts";

const PITCH = 2.54;
const UP: V = [0, 0, 1], DOWN: V = [0, 0, -1];
const range = (n: number, from = 0) => Array.from({ length: n }, (_, i) => i + from);
// Niulang draws light greys and golds as mirror-like metal, which looks nearly black without a room to reflect: these are tinted enough to stay light.
const METAL = "#c0cad5", TIN = "#cdd6e0", BLACK = "#1d1e20", SILK = "#eaf6ff";

const SRC = {
  uno: { id: "uno-r3", title: "Arduino UNO R3 datasheet A000066", url: "https://docs.arduino.cc/resources/datasheets/A000066-datasheet.pdf", sha256: "a620bda89b55b5e074c72744c26e44ca6faf30483fa96ba981ea204c1fda6632", revision: "modified 23/12/2026", pages: "5, 9, 10", for: "outline, mounting holes, connector places, pin order" },
  unoCad: { id: "uno-r3-cad", title: "Arduino UNO R3 published board file, UNO-TH_Rev3e.brd (read for positions only)", url: "https://docs.arduino.cc/static/6bb7a3ca51ebee82a252f60c0b418787/A000066-cad-files.zip", sha256: "532b306cb153846eafc0ca9fe991d7a4dfa0c52dcefafa2efeaebf4b845ec820", for: "where each connector, chip and light sits" },
  dip: { id: "atmega328p", title: "Microchip ATmega48A/PA/88A/PA/168A/PA/328/P datasheet", url: "https://ww1.microchip.com/downloads/en/DeviceDoc/ATmega48A-PA-88A-PA-168A-PA-328-P-DS-DS40002061B.pdf", sha256: "b9b9d83cda56a95d999ea8d54fe5a540748ae9020e5e7ae19b913d384ba9320e", revision: "DS40002061B", pages: "644", for: "28P3 package" },
  usb: { id: "usb-b", title: "Würth Elektronik 61400416121, USB 2.0 type B, horizontal", url: "https://www.we-online.com/components/products/datasheet/61400416121.pdf", sha256: "96ec7cb7f88493f80db50ccdad9b3ad3d5b354830e2a129fdf554903106e6898", revision: "001.003, 2024-01-30", pages: "1", for: "a USB B socket's shell" },
  header: { id: "socket-header", title: "Würth Elektronik 61300811821, 2.54 mm socket header", url: "https://www.we-online.com/components/products/datasheet/61300811821.pdf", sha256: "89f56f941e13061701076dcbe2f3d6b6adcb568ff55407d16572e085c13d91a9", revision: "002.001, 2024-04-10", pages: "1", for: "header sockets" },
  led5: { id: "led-5mm", title: "Kingbright WP7113SRD/D, T-1 3/4 (5 mm) lamp", url: "https://cdn-shop.adafruit.com/datasheets/WP7113SRD-D.pdf", sha256: "7525e8cb382d93e11eeed563e2aedcd42e17823b852fe5139663e18f39426e80", revision: "V.2, 2007-05-11", pages: "1", for: "package drawing" },
  led3: { id: "led-3mm", title: "Vishay TLHR440., 3 mm lamp, document 83006", url: "https://www.vishay.com/docs/83006/tlhg440.pdf", sha256: "d190590f2fa3d07642f07fb08c20ac8a1f5ee35d3dd9c54f666dec0ed53f853e", revision: "3.8, 2023-03-21", pages: "9", for: "package drawing" },
  bb: { id: "bb400", title: "BusBoard BB400 solderless breadboard datasheet", url: "https://www.busboard.com/documents/datasheets/BPS-DAT-(BB400)-Datasheet.pdf", sha256: "b1d753b8b9f4f088d9f28a7e5f8a94cc9d3e0795a9311ecd73d2a559c1a95758", revision: "7", pages: "2", for: "size, hole pitch, rows, rails" },
  res: { id: "cmf55", title: "Vishay CMF industrial metal film resistors, document 31018", url: "https://www.vishay.com/docs/31018/cmfind.pdf", sha256: "8c335ef98d32d1e6065efb51364af08662809ecc70cfd9695c257dea8e8fbd16", revision: "21-Feb-2025", pages: "2", for: "CMF55 body and leads" },
  pot: { id: "ptv09", title: "Bourns PTV09 series 9 mm potentiometer", url: "https://www.bourns.com/docs/product-datasheets/ptv09.pdf", sha256: "411cdb6a62e61f9c5bc2df76ed64ee21d7bcfbee035c1ba36beff08c43f28558", revision: "REV.70 01/25", pages: "1", for: "PTV09A-4 style body, pins and turning angle" },
  button: { id: "b3f", title: "Omron B3F tactile switch", url: "https://omronfs.omron.com/en_US/ecb/products/pdf/en-b3f.pdf", sha256: "be9cf69e5f43fb7689448a2097c19858e5643c0e2e49cd77d018881543e27a1f", pages: "3, 4", for: "B3F-1000 body, plunger, terminals, pretravel" },
  cap: { id: "uvr", title: "Nichicon UVR aluminium electrolytic capacitors", url: "https://www.nichicon.co.jp/english/series_items/catalog_pdf/e-uvr.pdf", sha256: "77ade7b9c76bb6e81b6233502327d29e0f8500ef624494000079148ec407db76", pages: "1", for: "lead pitch and diameter" },
  servo: { id: "servo-standard", title: "Parallax Standard Servo (#900-00005) guide", url: "https://mm.digikey.com/Volume0/opasdata/d220001/medias/docus/5728/900-00005_Guide.pdf", sha256: "ca6e18daac5ada58c7f49a173341826011895c92a19f4216ce166b3c41791866", revision: "v3.0, 2022-08-10", pages: "1, 2, 3, 4", for: "overall size, lead order, which way the angle rises" },
} satisfies Record<string, Source>;

// ---------- The Uno ----------

const unoPins = (): { name: string[]; label?: string; x: number; y: number }[] => {
  const D = 50.8, A = 2.54;
  const dig = (n: number) => (n <= 7 ? 63.5 - n * PITCH : 41.656 - (n - 8) * PITCH);
  const pwm = new Set([3, 5, 6, 9, 10, 11]);
  return [
    ...range(14).map((n) => ({ name: [`D${n}`], label: `${pwm.has(n) ? "~" : ""}${n}`, x: dig(n), y: D })),
    { name: ["GND"], label: "GND", x: 26.416, y: D }, { name: ["AREF"], label: "AREF", x: 23.876, y: D },
    { name: ["SDA"], x: 21.336, y: D }, { name: ["SCL"], x: 18.796, y: D },
    { name: ["NC"], x: 27.94, y: A }, { name: ["IOREF"], label: "IOREF", x: 30.48, y: A }, { name: ["RESET"], label: "RESET", x: 33.02, y: A },
    { name: ["3V3", "3.3V"], label: "3V3", x: 35.56, y: A }, { name: ["5V", "+5V"], label: "5V", x: 38.1, y: A },
    { name: ["GND2"], label: "GND", x: 40.64, y: A }, { name: ["GND3"], label: "GND", x: 43.18, y: A }, { name: ["VIN"], label: "VIN", x: 45.72, y: A },
    ...range(6).map((n) => ({ name: [`A${n}`], label: `A${n}`, x: 50.8 + n * PITCH, y: A })),
  ];
};
function uno(): PartSpec {
  const T = 1.6, HEAD = T + 8.5, pins = unoPins();
  const headers: [number, number, number][] = [[54.61, 50.8, 8], [30.226, 50.8, 10], [57.15, 2.54, 6], [36.83, 2.54, 8]];
  const outline = (): El[] => {
    const a = (id: string, from: P, to: P, center: P): El => ({ id, type: "arc", from, to, center, ccw: true });
    const l = (id: string, from: P, to: P): El => ({ id, type: "line", from, to });
    return [l("b", [1, 0], [65.04, 0]), a("c1", [65.04, 0], [66.04, 1], [65.04, 1]), l("r1", [66.04, 1], [66.04, 2.54]), l("r2", [66.04, 2.54], [68.58, 5.08]), l("r3", [68.58, 5.08], [68.58, 37.846]),
      l("r4", [68.58, 37.846], [66.04, 40.386]), l("r5", [66.04, 40.386], [66.04, 51.816]), l("r6", [66.04, 51.816], [64.516, 53.34]), l("t", [64.516, 53.34], [1, 53.34]), a("c2", [1, 53.34], [0, 52.34], [1, 52.34]), l("lf", [0, 52.34], [0, 1]), a("c3", [0, 1], [1, 0], [1, 1])];
  };
  // A body is one solid, so pieces that stand apart are joined by a thin sheet hidden inside the board (z 0.9 to 1.0).
  const LINK = 0.95, sheet = (): Step => ({ title: "Hidden link", pad: top(0.9), draw: poly("k", [[18, 2], [64, 2], [64, 51.3], [18, 51.3], [18, 48.5], [1, 48.5], [1, 4.7], [18, 4.7]]), h: 0.1 });
  const tall = (h: number) => T - LINK + h;
  const holes: P[] = [[15.24, 50.8], [66.04, 35.56], [66.04, 7.62], [13.97, 2.54]];
  // The chip in its socket, turned so that pin 1 is at the right (the board file has it turned by 180°).
  const cx = 46.355, cy = 16.383, SOCK = T + 4.2, CHIP = SOCK + 0.4, MID = CHIP + 1.72;
  const legX = range(14).map((i) => cx + (i - 6.5) * PITCH);
  const leg = (id: string, s: number): El[] => poly(id, (s > 0 ? (q: P[]) => q : (q: P[]) => q.reverse())([[cy + s * 3.5, MID - 0.13], [cy + s * 3.56, MID - 0.13], [cy + s * 3.56, SOCK - 0.6], [cy + s * 3.82, SOCK - 0.6], [cy + s * 3.82, MID + 0.13], [cy + s * 3.5, MID + 0.13]]));
  const legs: Step[] = [{ title: "Hidden link", pad: top(MID - 0.05), draw: rect("k", cx, cy, 34, 7.05), h: 0.1 }, { title: "Chip legs", pad: alongX(legX[0]! - 0.6), draw: [...leg("a", 1), ...leg("b", -1)], h: 1.2 }, { title: "Chip legs, all", repeat: 1, step: [1, 0, 0], times: 14, span: 13 * PITCH }];
  const chips: [number, number, boolean][] = [[12.065, 29.845, false], [27.94, 44.45, false], [27.94, 31.496, false], [18.415, 15.367, true], [27.94, 29.845, false], [12.7, 41.91, false], [25.527, 15.367, true], [41.275, 22.733, false], [44.323, 10.541, false], [12.7, 39.37, false]];
  const icsp = [...range(2).flatMap((i) => range(3).map((j): P => [64.897 + (i - 0.5) * PITCH, 27.94 + (j - 1) * PITCH])), ...range(3).flatMap((i) => range(2).map((j): P => [18.288 + (i - 1) * PITCH, 46.228 + (j - 0.5) * PITCH]))];
  const H = 1.2;
  const words = pins.filter((p) => p.label).flatMap((p, i) => (p.y > 25 ? text(`d${i}`, p.label!, p.x + H / 2, 48.95, H, { turn: 90, align: 1 }) : text(`d${i}`, p.label!, p.x + H / 2, 4.35, H, { turn: 90 })));
  const usbY = 38.1, jackY = 8.382 - 0.75;
  const bodies: BodySpec[] = [
    { title: "Board", colour: "#0a7580", steps: [{ title: "Circuit board", pad: top(0), draw: [...outline(), ...holes.flatMap(([x, y], i) => circle(`h${i}`, x, y, 3.2))], h: T }] },
    { title: "Header sockets", colour: BLACK, steps: [
      sheet(),
      { title: "Socket strips", pad: top(LINK), draw: headers.flatMap(([x, y, n], i) => rect(`s${i}`, x, y, n * PITCH + 0.5, 2.5)), h: tall(8.5) },
      { title: "Funnels", colour: "#4b4e53", cut: top(HEAD), draw: pins.flatMap((p, i) => rect(`f${i}`, p.x, p.y, 1.75, 1.75)), h: 0.5, taper: -40 },
      { title: "Contacts", colour: "#07080a", cut: top(HEAD - 0.5), draw: pins.flatMap((p, i) => rect(`c${i}`, p.x, p.y, 0.9, 0.9)), h: 3 },
    ] },
    { title: "Solder side", colour: TIN, steps: [sheet(), { title: "Pin ends", pad: top(LINK), draw: pins.flatMap((p, i) => circle(`p${i}`, p.x, p.y, 1.1)), h: LINK + 1.2, down: true }] },
    { title: "USB socket", colour: METAL, steps: [
      { title: "Shell", pad: alongX(-6.35), draw: poly("u", [[usbY - 6.02, T], [usbY + 6.02, T], [usbY + 6.02, T + 10.1], [usbY + 5.5, T + 10.62], [usbY - 5.5, T + 10.62], [usbY - 6.02, T + 10.1]]), h: 16.5 },
      { title: "Opening", colour: "#8d9197", cut: { origin: [-6.35, 0, 0], normal: [-1, 0, 0], xDir: [0, -1, 0] }, draw: poly("o", [[-usbY - 4.22, T + 1.4], [-usbY + 4.22, T + 1.4], [-usbY + 4.22, T + 7.4], [-usbY + 2.5, T + 9.18], [-usbY - 2.5, T + 9.18], [-usbY - 4.22, T + 7.4]]), h: 9 },
    ] },
    { title: "USB tongue", colour: "#f6f2e0", steps: [{ title: "Tongue", pad: alongX(-5.4), draw: rect("t", usbY, T + 5.2, 5.6, 3.1), h: 9 }] },
    { title: "Power socket", colour: "#17181a", steps: [
      { title: "Front", pad: alongX(-1.8), draw: poly("f", [[jackY - 4.5, T], [jackY + 4.5, T], [jackY + 4.5, T + 9], [jackY + 3, T + 10.9], [jackY - 3, T + 10.9], [jackY - 4.5, T + 9]]), h: 3.4 },
      { title: "Barrel", pad: alongX(1.6), draw: circle("b", jackY, T + 6.4, 8.4), h: 9.4 },
      { title: "Foot", pad: alongX(1.6), draw: box("g", jackY - 4.5, T, jackY + 4.5, T + 5), h: 11.2 },
      { title: "Hole", colour: "#050506", cut: { origin: [-1.8, 0, 0], normal: [-1, 0, 0], xDir: [0, -1, 0] }, draw: circle("h", -jackY, T + 6.4, 6.2), h: 10 },
    ] },
    { title: "Power pin", colour: METAL, steps: [{ title: "Centre pin", pad: alongX(-0.8), draw: circle("p", jackY, T + 6.4, 2.1), h: 10 }] },
    { title: "Chip socket", colour: "#26282b", steps: [{ title: "Socket", pad: top(T), draw: [...rect("s", cx, cy, 35.6, 10.1), ...rect("w", cx, cy, 30, 4.6)], h: 4.2 }] },
    { title: "Chip", colour: "#202124", steps: [
      { title: "Lower half", pad: top(MID), draw: rect("a", cx, cy, 34.67, 7.24), h: 1.72, taper: -6, down: true },
      { title: "Upper half", pad: top(MID), draw: rect("b", cx, cy, 34.67, 7.24), h: 1.71, taper: -6 },
      { title: "Notch", colour: "#101113", cut: top(MID + 1.71), draw: circle("n", cx + 17.1, cy, 2.6), h: 0.8 },
      { title: "Pin 1 mark", colour: "#101113", cut: top(MID + 1.71), draw: circle("d", cx + 15, cy + 2.2, 1), h: 0.15 },
    ] },
    { title: "Chip legs", colour: TIN, steps: legs },
    { title: "Reset button", colour: METAL, steps: [{ title: "Case", pad: top(T), draw: round("c", 6.35, 49.403, 6, 6, 0.5), h: 1.8 }, { title: "Cap", colour: "#c8472f", pad: top(T + 1.7), draw: circle("k", 6.35, 49.403, 3), h: 1.1 }] },
    { title: "Crystal", colour: "#cbd5e0", steps: [{ title: "Foot", pad: top(T), draw: round("f", 18.923, 26.162, 11.4, 4.7, 2.34), h: 0.5 }, { title: "Can", pad: top(T + 0.5), draw: round("c", 18.923, 26.162, 10.6, 3.9, 1.94), h: 3 }] },
    { title: "Capacitors", colour: "#d0dae5", steps: [
      sheet(),
      { title: "Bases", colour: BLACK, pad: top(LINK), draw: [round("a", 25.527, 9.144, 6.6, 6.6, 0.8), round("b", 18.415, 9.144, 6.6, 6.6, 0.8)].flat(), h: tall(1) },
      { title: "Cans", pad: top(T + 0.9), draw: [...circle("c", 25.527, 9.144, 6.3), ...circle("d", 18.415, 9.144, 6.3)], h: 4.9 },
      { title: "Minus marks", colour: "#2b2d30", pad: top(T + 5.75), draw: [25.527, 18.415].flatMap((x, i): El[] => [{ id: `m${i}a`, type: "arc", from: [x - 2.8, 9.144 - 1.2], to: [x + 2.8, 9.144 - 1.2], center: [x, 9.144], ccw: true }, { id: `m${i}l`, type: "line", from: [x + 2.8, 9.144 - 1.2], to: [x - 2.8, 9.144 - 1.2] }]), h: 0.08 },
    ] },
    { title: "Small chips", colour: "#1f2023", steps: [sheet(), { title: "Small chips", pad: top(LINK), draw: [...rect("reg", 8.4, 17.399, 3.5, 6.5), ...rect("usbc", 19.939, 34.671, 5, 5), ...rect("amp", 19.05, 20.32, 3, 3), ...rect("ldo", 21.971, 15.24, 1.6, 2.9), ...rect("fet", 8.128, 26.543, 1.3, 2.9), ...rect("d1", 21.59, 2.794, 4.3, 3.6), ...rect("n1", 27.94, 39.37, 1.6, 3.2), ...rect("n2", 27.94, 23.876, 1.6, 3.2), ...rect("n3", 12.827, 36.83, 1.6, 3.2), ...rect("n4", 58.42, 31.6, 1.6, 3.2)], h: tall(1.1) }] },
    { title: "Metal bits", colour: TIN, steps: [sheet(), { title: "Tabs and ends", pad: top(LINK), draw: [...rect("tab", 5.2, 17.399, 3, 3), ...range(3).flatMap((i) => rect(`rl${i}`, 10.7, 17.399 + (i - 1) * 2.3, 1.4, 0.8)), ...rect("d1", 21.59, 2.794, 5.6, 2), ...rect("am", 19.05, 20.32, 4.9, 2.2), ...rect("f1", 4.064, 26.543, 3.2, 4.5), ...chips.flatMap(([x, y, v], i) => rect(`e${i}`, x, y, v ? 0.8 : 1.6, v ? 1.6 : 0.8))], h: tall(0.42) }] },
    { title: "Chip capacitors", colour: "#b99a72", steps: [sheet(), { title: "Chip capacitors", pad: top(LINK), draw: [...rect("f1", 4.064, 26.543, 3.24, 3.2), ...chips.flatMap(([x, y, v], i) => rect(`m${i}`, x, y, v ? 0.84 : 0.95, v ? 0.95 : 0.84))], h: tall(0.46) }] },
    { title: "Yellow lights", colour: "#dfe46a", steps: [sheet(), { title: "L, TX and RX", pad: top(LINK), draw: [42.164, 36.576, 34.29].flatMap((y, i) => rect(`y${i}`, 27.94, y, 2, 1.25)), h: tall(0.8) }] },
    { title: "Power light", colour: "#7fd08a", steps: [{ title: "ON", pad: top(T), draw: rect("g", 58.42, 36.576, 2, 1.25), h: 0.8 }] },
    { title: "Programming headers", colour: BLACK, steps: [sheet(), { title: "Bases", pad: top(LINK), draw: [...rect("a", 64.897, 27.94, 5.08, 7.62), ...rect("b", 18.288, 46.228, 7.62, 5.08)], h: tall(2.5) }, { title: "Pins", colour: "#cfa84e", pad: top(T + 2.4), draw: icsp.flatMap(([x, y], i) => rect(`i${i}`, x, y, 0.64, 0.64)), h: 6.1 }] },
    // The print is last: every later step rebuilds what is there, and letters are the slow part.
    { title: "Pin names", colour: SILK, steps: [
      sheet(),
      { title: "Pin names", pad: top(LINK), draw: words, h: tall(0.05) },
    ] },
    { title: "Titles", colour: SILK, steps: [
      sheet(),
      { title: "Titles", pad: top(LINK), draw: [...text("t1", "DIGITAL PWM ~", 50.5, 42.7, 1.5, { align: 0.5 }), ...text("t2", "POWER", 37.6, 9.45, 1.2, { align: 0.5 }), ...text("t3", "ANALOG IN", 57.15, 7.1, 1.3, { align: 0.5 }), ...text("t4", "L", 25.2, 41.4, 1.4), ...text("t5", "TX", 24.2, 35.9, 1.4), ...text("t6", "RX", 24.2, 33.6, 1.4), ...text("t7", "ON", 59.7, 35.8, 1.4), ...text("t8", "RESET", 12, 43.75, 1.1, { turn: 90 })], h: tall(0.05) },
      { title: "Lines", pad: top(LINK), draw: [...box("l1", 28.2, 45, 42.6, 45.2), ...box("l2", 44.6, 45, 64.6, 45.2), ...box("l3", 50, 6.4, 64.3, 6.6), ...holes.flatMap(([x, y], i) => (i === 1 || i === 2 ? [] : [...circle(`o${i}`, x, y, 5), ...circle(`i${i}`, x, y, 4.6)]))], h: tall(0.05) },
    ] },
  ];
  const points: Record<string, Point> = {};
  for (const p of pins) for (const n of p.name) points[n] = { at: [p.x, p.y, HEAD], out: UP };
  return {
    name: "Uno-R3-board", kind: "module", description: "Microcontroller board, Arduino Uno R3 layout (ATmega328P), as a 3D part with a connection point at every header socket",
    keywords: ["arduino uno", "uno r3", "atmega328p", "microcontroller board", "hobby"], pins: pins.map((p) => ({ name: p.name[0]! })), bodies,
    connect: () => ({ schemaVersion: 1, points }),
    sources: [SRC.uno, SRC.unoCad, SRC.dip, SRC.usb, SRC.header],
    sourced: ["Mounting holes 4 × Ø3.2 and their places (uno-r3 p10)", "Board outline and where each header, chip, light, button and connector sits (uno-r3-cad; positions read, no drawing copied)", "How far the USB and power sockets stick out, read off the outline drawing to about 0.5 mm (uno-r3 p10)", "Pin order (uno-r3 p9)", "Header sockets 8.5 high, 2.5 wide, 2.54 pitch, n × 2.54 + 0.5 long (socket-header p1; the board file names 8.5 mm high strips)", "Chip body 34.67 × 7.24 × 3.43 mm, 2.54 pitch (atmega328p p644: 1.365, .285, .135, .100 in)", "USB shell 12.04 × 16.5 × 10.62, opening 8.45 × 7.78 (usb-b p1; a typical type B socket, not the one the board uses)"],
    chosen: ["Board thickness 1.6", "Heights and shapes of the power socket, chip socket, reset button, crystal, capacitors, small chips and programming headers", "Colours, letter shapes, where the print sits", "The funnel and depth of the header holes", "Which small parts are shown (not all are)"],
    gaps: ["No symbol for the USB, power or programming headers: only the pins of the four header strips.", "SDA and SCL are the same signals as A4 and A5 on the real board.", "Not a maker's model: don't use it to check whether an enclosure fits."],
  };
}

// ---------- LEDs ----------

function led(size: 5 | 3): PartSpec {
  // The dome: a cylinder and a half ball. The rim is flat on the cathode's side.
  const five = size === 5, d = five ? 5 : 2.9, rim = five ? 5.9 : 3.2, high = five ? 8.6 : 4.4, rimH = 1, up = five ? 3 : 2.5, r = five ? 2.5 : 1.4, w = 0.5, flat = five ? 2.5 : 1.55;
  const X = PITCH / 2, a = Math.asin(flat / (rim / 2)), y = (rim / 2) * Math.cos(a);
  const side = (id: string, from: P, to: P): El => ({ id, type: "line", from, to });
  const lens: Step[] = [
    { title: "Rim", pad: top(up), draw: [side("flat", [X + flat, -y], [X + flat, y]), { id: "rim", type: "arc", from: [X + flat, y], to: [X + flat, -y], center: [X, 0], ccw: true }], h: rimH },
    { title: "Dome", turn: [], plane: { origin: [X, 0, 0], normal: [0, -1, 0], xDir: [1, 0, 0] }, about: [[X, 0, 0], [X, 0, 1]], smooth: [side("b", [0, up + 0.5], [d / 2, up + 0.5]), side("s", [d / 2, up + 0.5], [five ? d / 2 : r, up + high - r]), { id: "ball", type: "arc", from: [five ? d / 2 : r, up + high - r], to: [0, up + high], center: [0, up + high - r], ccw: true }, side("ax", [0, up + high], [0, up + 0.5])] },
  ];
  const s: Source = five ? SRC.led5 : SRC.led3;
  return {
    name: `LED-${size}mm`, kind: "led", description: `Round LED, ${size} mm, through hole: the lens is a body of its own that can glow`, keywords: ["led", `${size} mm`, "through hole", "hobby"], pins: [{ name: "K" }, { name: "A" }],
    bodies: [
      { title: "Lens", colour: "#d8342a", steps: lens },
      { title: "Legs", colour: TIN, steps: [{ title: "Hidden link", pad: top(up + 0.2), draw: rect("k", X, 0, PITCH, 0.4), h: 0.3 }, { title: "Legs", pad: top(up + 0.3), draw: [...rect("a", 0, 0, w, w), ...rect("k", PITCH, 0, w, w)], h: up + 0.3 + 6, down: true }, ...(five ? [{ title: "Stops", pad: top(up - 1), draw: [...rect("sa", 0, 0, 0.7, w), ...rect("sk", PITCH, 0, 0.7, w)], h: 1 } as Step] : [])] },
    ],
    connect: (b): Connect => ({ schemaVersion: 1, points: { A: { at: [0, 0, 0], out: DOWN }, K: { at: [PITCH, 0, 0], out: DOWN } }, light: { body: b("Lens"), colour: "#ff3a22" } }),
    sources: [s],
    sourced: five ? ["Lens Ø5, rim Ø5.9 and 1 high, 8.6 high in all, legs 0.5 square at 2.54, up to 0.7 wide near the body, flat side at the cathode (led-5mm p1)"] : ["Lens Ø2.9, rim Ø3.2, 4.4 high in all, rim 1.0 (4.4 − 3.4), dome radius 1.4, legs 0.5 wide at 2.54 (led-3mm p9)"],
    chosen: [`How far it stands above the board (${up} mm)`, "Legs cut to 6 mm below the board (real ones are longer)", "Red: give the lens another colour for another LED", ...(five ? ["How far the legs' wide part reaches"] : ["The rim's flat, and legs as deep as wide (the datasheet says 0.4)"])],
    gaps: ["No electrical data here: use a diode's own model."],
  };
}

// ---------- Breadboard ----------

export function breadboard(rows = 30, rails = 2): PartSpec {
  const W = 54.3, MAIN = 34.54, RAIL = (W - MAIN) / 2, Z = 8.5, X0 = 5.17, L = (rows - 1) * PITCH + 2 * X0, HOLE = 1.3, DEEP = 4;
  const mid = W / 2, col = (i: number) => (i < 5 ? mid - 3.81 - (4 - i) * PITCH : mid + 3.81 + (i - 5) * PITCH);
  const groups = Math.floor(rows / 6), railX = X0 + ((rows - 1 - (6 * groups - 2)) * PITCH) / 2;
  const other = W - RAIL, plus = 3.1, minus = plus + PITCH;
  const dark = "#3b3d40";
  const numbers = [1, ...range(Math.floor(rows / 5), 1).map((k) => k * 5)];
  const letters = [..."ABCDEFGHIJ"];
  const LINK = 2.1;
  const sheet = (): Step => ({ title: "Hidden link", pad: top(2), draw: box("k", 1, rails ? 1 : RAIL + 1, L - 1, rails > 1 ? W - 1 : other - 1), h: 0.2 });
  const offs = rails > 1 ? [0, other] : rails ? [0] : [];
  const railBodies: BodySpec[] = rails ? [
    { title: "Power rails", colour: "#fbf7e6", steps: [
      ...(rails > 1 ? [{ title: "Hidden link", pad: top(1), draw: box("k", 1, 1, 20, W - 1), h: 0.2 } as Step] : []),
      { title: "Rails", pad: alongX(0), draw: offs.flatMap((o, i) => box(`r${i}_`, o + (o ? 0.08 : 0), 0, o + RAIL - (o ? 0 : 0.08), Z)), h: "(rows - 1) * 2.54 mm + 10.34 mm" },
      { title: "Rail holes", colour: dark, cut: top(Z), draw: offs.flatMap((o, i) => range(5).flatMap((k) => [plus, minus].flatMap((y, j) => rect(`h${i}${k}${j}_`, railX + k * PITCH, o + y, HOLE, HOLE)))), h: DEEP },
      { title: "Rail holes along", repeat: 1, step: [1, 0, 0], times: "floor(rows / 6)", span: "(floor(rows / 6) - 1) * 15.24 mm" },
    ] },
  ] : [];
  const bodies: BodySpec[] = [
    { title: "Block", colour: "#fdfaec", steps: [
      { title: "Block", pad: alongX(0), draw: poly("b", [[RAIL, 0], [other, 0], [other, Z], [mid + 1.4, Z], [mid + 1.4, Z - 3], [mid - 1.4, Z - 3], [mid - 1.4, Z], [RAIL, Z]]), h: "(rows - 1) * 2.54 mm + 10.34 mm" },
      { title: "Holes", colour: dark, cut: top(Z), draw: range(10).flatMap((i) => rect(`h${i}_`, X0, col(i), HOLE, HOLE)), h: DEEP },
      { title: "Holes along", repeat: 1, step: [1, 0, 0], times: "rows", span: "(rows - 1) * 2.54 mm" },
    ] },
    ...railBodies,
    { title: "Print", colour: "#3a3c3f", steps: [
      sheet(),
      { title: "Row numbers", pad: top(LINK), draw: numbers.flatMap((n) => [text(`a${n}`, String(n), X0 + (n - 1) * PITCH, col(0) - 2.75, 1.3, { align: 0.5 }), text(`j${n}`, String(n), X0 + (n - 1) * PITCH, col(9) + 1.45, 1.3, { align: 0.5 })]).flat(), h: Z + 0.04 - LINK },
      { title: "Column letters", pad: top(LINK), draw: letters.flatMap((c, i) => text(`c${i}`, c, 2.9, col(i) - 0.65, 1.3, { align: 0.5 })), h: Z + 0.04 - LINK },
    ] },
    ...(rails ? [
      { title: "Plus lines", colour: "#d6362f", steps: [sheet(), { title: "Plus", pad: top(LINK), draw: offs.flatMap((o, i) => [...box(`p${i}`, railX - 1, o + 1.2, railX + (6 * groups - 2) * PITCH + 1, o + 1.6), ...text(`ps${i}`, "+", 2.6, o + plus - 0.9, 1.9, { align: 0.5 })]), h: Z + 0.04 - LINK }] },
      { title: "Minus lines", colour: "#2857b8", steps: [sheet(), { title: "Minus", pad: top(LINK), draw: offs.flatMap((o, i) => [...box(`m${i}`, railX - 1, o + 7.2, railX + (6 * groups - 2) * PITCH + 1, o + 7.6), ...text(`ms${i}`, "-", 2.6, o + minus - 0.9, 1.9, { align: 0.5 })]), h: Z + 0.04 - LINK }] },
    ] : []),
  ];
  const points: Record<string, Point> = {};
  for (const r of range(rows)) letters.forEach((c, i) => (points[`${c.toLowerCase()}${r + 1}`] = { at: [+(X0 + r * PITCH).toFixed(3), +col(i).toFixed(3), Z], out: UP }));
  offs.forEach((o, s) => range(groups).forEach((g) => range(5).forEach((k) => {
    const x = +(railX + (g * 6 + k) * PITCH).toFixed(3), n = g * 5 + k + 1, pre = s ? "j" : "";
    points[`${pre}+${n}`] = { at: [x, +(o + plus).toFixed(3), Z], out: UP };
    points[`${pre}-${n}`] = { at: [x, +(o + minus).toFixed(3), Z], out: UP };
  })));
  return {
    kind: "other", name: rows === 30 && rails === 2 ? "Breadboard" : `Breadboard-${rows}-rows-${rails}-rails`, description: `Solderless breadboard, ${rows} rows (a parameter) and ${rails} pairs of power rails, with a connection point at every hole`, keywords: ["breadboard", "solderless", "tie points", "hobby"], pins: offs.flatMap((_, s) => ["+", "-"].map((q) => ({ name: `${s ? "j" : ""}${q}1` }))), params: { rows: { value: String(rows), note: "Rows of ten holes; the power rails have a group of five holes for every six rows" } }, bodies,
    connect: () => ({ schemaVersion: 1, points }), sources: [SRC.bb],
    sourced: ["84 × 54.3 × 8.5 mm, hole pitch 2.54, 30 rows of 2 × 5, 7.62 between columns e and f, middle part 34.54 wide, rails of 5 groups of 5 pairs (bb400 p2)"],
    chosen: ["Square holes 1.3 wide and 4 deep (the datasheet gives only the wires that fit, 0.4 to 0.7 mm)", "Where the rails' holes sit across the rail", "The groove's width and depth, print and colours"],
    gaps: ["The parameter `rows` changes the block, holes and rails; the printed numbers and lines are for the default. scripts/hobby-parts in Qixi makes one with other rows and rails, print and connection points included.", `Connection points: \`a1\` to \`j${rows}\`; the rail beside column a is \`+1\`, \`-1\`, …, the one beside column j \`j+1\`, \`j-1\`, ….`],
  };
}

// ---------- Resistor ----------

const BAND = ["#1b1b1b", "#7a4a22", "#cf2a27", "#e8772e", "#ecee3c", "#2f9e44", "#2458c5", "#8446b0", "#8b8f94", "#fffbec"];
/** Four bands of a value: two digits, the power of ten, 5 % gold. */
export function bands(ohm: number): string[] {
  let e = Math.floor(Math.log10(ohm)) - 1, two = Math.round(ohm / 10 ** e);
  if (two === 100) { two = 10; e++; }
  const mult = e >= 0 ? BAND[e]! : e === -1 ? "#c9a227" : "#c0c4c8";
  return [BAND[Math.floor(two / 10)]!, BAND[two % 10]!, mult, "#c9a227"];
}
function resistor(ohm = 220): PartSpec {
  const S = 4 * PITCH, m = S / 2, z = 1.25 + 0.2, R = 1.25, r = 1.05, L = 6.5, w = 0.6;
  const x0 = m - L / 2, x1 = m + L / 2, plane = { origin: [0, 0, z] as V, normal: [0, -1, 0] as V, xDir: [1, 0, 0] as V }, about: [V, V] = [[0, 0, z], [1, 0, z]];
  const half: P[] = [[x0, 0], [x0, 0.75], [x0 + 0.35, R], [x0 + 1.5, R], [x0 + 1.9, r], [x1 - 1.9, r], [x1 - 1.5, R], [x1 - 0.35, R], [x1, 0.75], [x1, 0]];
  const at: [number, number, number][] = [[x0 + 0.95, 0.7, R], [m - 0.75, 0.6, r], [m + 0.45, 0.6, r], [x1 - 0.95, 0.7, R]];
  const wire: P[] = [[-w / 2, -6], [w / 2, -6], [w / 2, z - w / 2], [S - w / 2, z - w / 2], [S - w / 2, -6], [S + w / 2, -6], [S + w / 2, z], [S, z + w / 2], [0, z + w / 2], [-w / 2, z]];
  return {
    name: "Resistor-axial", kind: "resistor", description: "Axial resistor, 1/4 W size, legs bent for 10.16 mm (four breadboard holes), its colour bands bodies of their own", keywords: ["resistor", "axial", "through hole", "1/4 W", "hobby"], pins: [{ name: "1" }, { name: "2" }],
    bodies: [
      { title: "Body", colour: "#c9a779", steps: [{ title: "Body", turn: half, plane, about }] },
      ...bands(ohm).map((c, i): BodySpec => ({ title: `Band ${i + 1}`, colour: c, steps: [{ title: `Band ${i + 1}`, turn: [[at[i]![0] - at[i]![1] / 2, at[i]![2] - 0.2], [at[i]![0] + at[i]![1] / 2, at[i]![2] - 0.2], [at[i]![0] + at[i]![1] / 2, at[i]![2] + 0.03], [at[i]![0] - at[i]![1] / 2, at[i]![2] + 0.03]], plane, about }] })),
      { title: "Legs", colour: TIN, steps: [{ title: "Legs", pad: alongY(w / 2), draw: poly("w", wire), h: w }] },
    ],
    connect: () => ({ schemaVersion: 1, points: { 1: { at: [0, 0, 0], out: DOWN }, 2: { at: [S, 0, 0], out: DOWN } } }),
    sources: [SRC.res], sourced: ["Body at its largest, 6.5 × Ø2.5, and lead Ø0.6 (cmf55 p2)"],
    chosen: ["The body's waist and ends", "Legs drawn square, bent at 10.16 mm and cut to 6 mm below the board", "The bands' places and colours (made for 220 ohm, 5 %)"],
    gaps: ["Colour the bodies `Band 1` to `Band 4` for another value: first digit, second digit, power of ten, tolerance (black, brown, red, orange, yellow, green, blue, violet, grey, white for 0 to 9; gold for 5 %)."],
  };
}

// ---------- Potentiometer ----------

function pot(): PartSpec {
  const cx = 2.5, cy = 7, Z = 0.2, H = 6.8, KZ = Z + H + 3.4;
  return {
    name: "Pot-9mm", kind: "potentiometer", description: "Potentiometer, 9 mm, upright shaft, with a knob that turns (a body of its own)", keywords: ["potentiometer", "pot", "knob", "9 mm", "hobby"], pins: [{ name: "1" }, { name: "2" }, { name: "3" }],
    bodies: [
      { title: "Case", colour: "#2a6fb0", steps: [{ title: "Case", pad: top(Z), draw: round("c", cx, cy, 10, 11, 0.6), h: 4.6 }] },
      { title: "Metal cover", colour: METAL, steps: [
        { title: "Cover", pad: top(Z + 4.6), draw: round("c", cx, cy, 10, 11, 0.6), h: 1 },
        { title: "Sides", pad: top(Z + 0.8), draw: [...rect("a", cx - 5.1, cy, 0.4, 5), ...rect("b", cx + 5.1, cy, 0.4, 5)], h: 4.8 },
        { title: "Collar", pad: top(Z + 5.6), draw: circle("o", cx, cy, 6.8), h: 1.2 },
      ] },
      { title: "Mounting tabs", colour: TIN, steps: [{ title: "Hidden link", pad: top(Z + 1.3), draw: rect("k", cx, cy, 10.4, 1), h: 0.2 }, { title: "Tabs", pad: top(Z + 1.5), draw: [...rect("a", cx - 5.3, cy, 0.6, 2), ...rect("b", cx + 5.3, cy, 0.6, 2)], h: 5.2, down: true }] },
      { title: "Legs", colour: TIN, steps: [{ title: "Hidden link", pad: top(Z + 0.4), draw: box("k", -0.4, 1.6, 5.4, 2.4), h: 0.2 }, { title: "Leg shoulders", pad: top(Z + 0.3), draw: [0, 2.5, 5].flatMap((x, i) => box(`s${i}`, x - 0.5, -0.25, x + 0.5, 1.8)), h: 0.4 }, { title: "Legs", pad: top(Z + 0.5), draw: [0, 2.5, 5].flatMap((x, i) => rect(`l${i}`, x, 0, 0.8, 0.5)), h: 6.5, down: true }] },
      { title: "Shaft", colour: "#efebd9", steps: [{ title: "Shaft", pad: top(Z + 5), draw: circle("s", cx, cy, 6), h: 8 }] },
      { title: "Knob", colour: "#2b2d31", steps: [
        { title: "Skirt", pad: top(KZ), draw: circle("k", cx, cy, 14), h: 2.2 },
        { title: "Grip", pad: top(KZ + 2), draw: range(24).map((i): P => { const a = (i * Math.PI) / 12, q = i % 2 ? 5.9 : 6.4; return [cx + q * Math.sin(-a), cy + q * Math.cos(a)]; }).map((p, i, all) => ({ id: `g${i}`, type: "line", from: p.map((v) => +v.toFixed(6)), to: all[(i + 1) % 24]!.map((v) => +v.toFixed(6)) })), h: 9.5, taper: -3 },
        { title: "Pointer", colour: "#fffbec", pad: top(KZ + 11.45), draw: rect("p", cx, cy + 3.1, 1, 4.6), h: 0.15 },
        { title: "Pointer on the skirt", colour: "#fffbec", pad: top(KZ + 2.15), draw: rect("q", cx, cy + 6.35, 1, 0.9), h: 0.12 },
      ] },
    ],
    connect: (b): Connect => ({ schemaVersion: 1, points: { 1: { at: [0, 0, 0], out: DOWN }, 2: { at: [2.5, 0, 0], out: DOWN }, 3: { at: [5, 0, 0], out: DOWN } }, moving: [{ body: b("Knob"), kind: "turn", origin: [cx, cy, KZ], axis: UP, from: 140, to: -140 }] }),
    sources: [SRC.pot], sourced: ["Case 10 wide, 5.5 from the shaft to its edge, pins 2.5 apart (5.0 over three) and 7.0 from the shaft's line, 6.8 to the collar's top, collar Ø6.8, tabs 10.6 apart, turns 280° (ptv09 p1)"],
    chosen: ["The knob: ours, for looks", "The shaft drawn round", "Case shown blue, cover, tabs and legs in simple shapes", "The case is as deep behind the shaft as in front"],
    gaps: ["Pins are 2.5 mm apart, breadboard holes 2.54.", "Modelled with the knob in the middle; position 0 is fully counter-clockwise (the wiper at pin 1's end)."],
  };
}

// ---------- Push button ----------

function button(): PartSpec {
  const lx = 3.25, ly = 2.25, H = 3.4, cx = lx, cy = ly;
  const leg = (id: string, s: number): El[] => poly(id, (s > 0 ? (q: P[]) => q : (q: P[]) => q.reverse())([[cx + s * 2.8, 1.2], [cx + s * 3.15, 1.2], [cx + s * 3.15, 0.2], [cx + s * 3.05, -3.5], [cx + s * 3.35, -3.5], [cx + s * 3.55, 0.3], [cx + s * 3.4, 1.5], [cx + s * 2.8, 1.5]]));
  return {
    name: "Button-6mm", kind: "switch", description: "Push button, 6 × 6 mm, through hole, with a cap that presses (a body of its own)", keywords: ["push button", "tactile switch", "6 mm", "hobby"], pins: [{ name: "1" }, { name: "2" }],
    bodies: [
      { title: "Case", colour: "#222326", steps: [{ title: "Case", pad: top(0.02), draw: round("c", cx, cy, 6, 6, 0.4), h: H - 0.5 }] },
      { title: "Cover", colour: METAL, steps: [{ title: "Cover", pad: top(H - 0.48), draw: [...round("c", cx, cy, 5.8, 5.8, 0.4), ...circle("h", cx, cy, 3.8)], h: 0.4 }] },
      { title: "Rivets", colour: "#17181a", steps: [{ title: "Hidden link", pad: top(H - 0.7), draw: [...rect("k", cx, cy, 5, 5), ...circle("o", cx, cy, 3.6)], h: 0.15 }, { title: "Rivets", pad: top(H - 0.6), draw: [[-1, -1], [1, -1], [1, 1], [-1, 1]].flatMap(([a, b], i) => circle(`r${i}`, cx + a! * 2.15, cy + b! * 2.15, 0.9)), h: 0.72 }] },
      { title: "Cap", colour: "#2f3136", steps: [{ title: "Cap", pad: top(H - 1), draw: circle("k", cx, cy, 3.5), h: 1.9 }] },
      { title: "Legs", colour: TIN, steps: [{ title: "Hidden link", pad: top(1.25), draw: rect("k", cx, cy, 5.8, 4.6), h: 0.2 } as Step].concat([ly - 2.25, ly + 2.25].map((y, i): Step => ({ title: `Legs ${i + 1}`, pad: alongY(y + 0.35), draw: [...leg("a", 1), ...leg("b", -1)], h: 0.7 }))) },
    ],
    connect: (b): Connect => ({ schemaVersion: 1, points: { 1: { at: [0, 0, 0], out: DOWN }, "1b": { at: [6.5, 0, 0], out: DOWN }, 2: { at: [0, 4.5, 0], out: DOWN }, "2b": { at: [6.5, 4.5, 0], out: DOWN } }, moving: [{ body: b("Cap"), kind: "slide", origin: [cx, cy, H], axis: DOWN, from: 0, to: 0.25 }] }),
    sources: [SRC.button], sourced: ["Case 6 × 6 and 3.4 high, 4.3 to the top of the plunger, plunger Ø3.5, legs 0.7 wide at 6.5 × 4.5 reaching 3.5 below, pretravel 0.25 (b3f p3, p4)", "Which legs are joined inside: the two facing each other across 6.5 mm (b3f p4, terminal arrangement)"],
    chosen: ["Cover, rivets and colours", "The legs' bend"],
    gaps: ["Contact 1 is the legs `1` and `1b`, contact 2 is `2` and `2b`; the datasheet numbers its four terminals differently."],
  };
}

// ---------- Capacitor ----------

function capacitor(): PartSpec {
  const cx = 1.25, z = 0.3, D = 6.3, L = 11;
  const sector = (id: string, r0: number, r1: number): El[] => {
    const a = 0.42, p = (r: number, s: number): P => [+(cx + r * Math.cos(a)).toFixed(6), +(s * r * Math.sin(a)).toFixed(6)];
    return [{ id: `${id}o`, type: "arc", from: p(r1, -1), to: p(r1, 1), center: [cx, 0], ccw: true }, { id: `${id}t`, type: "line", from: p(r1, 1), to: p(r0, 1) }, { id: `${id}i`, type: "arc", from: p(r0, 1), to: p(r0, -1), center: [cx, 0], ccw: false }, { id: `${id}b`, type: "line", from: p(r0, -1), to: p(r1, -1) }];
  };
  return {
    name: "Capacitor-radial-6mm", kind: "capacitor", description: "Electrolytic capacitor, radial, 6.3 mm, legs 2.5 mm apart", keywords: ["capacitor", "electrolytic", "radial", "through hole", "hobby"], pins: [{ name: "1" }, { name: "2" }],
    bodies: [
      { title: "Sleeve", colour: "#1f2f57", steps: [{ title: "Sleeve", turn: [[0, z + 0.4], [D / 2 - 0.4, z], [D / 2, z + 0.4], [D / 2, z + 1.2], [D / 2 - 0.25, z + 1.6], [D / 2, z + 2], [D / 2, z + L - 0.4], [D / 2 - 0.4, z + L], [0, z + L]], plane: { origin: [cx, 0, 0], normal: [0, -1, 0], xDir: [1, 0, 0] }, about: [[cx, 0, 0], [cx, 0, 1]] }] },
      { title: "Top", colour: "#c8d2de", steps: [{ title: "Top", pad: top(z + L - 0.05), draw: circle("t", cx, 0, D - 1.2), h: 0.12 }, { title: "Vent", colour: "#85898f", cut: top(z + L + 0.07), draw: [...rect("a", cx - 1.1, 0, 1.8, 0.25), ...rect("b", cx + 1.1, 0, 1.8, 0.25), ...rect("c", cx, 1.1, 0.25, 1.8), ...rect("d", cx, -1.1, 0.25, 1.8)], h: 0.1 }] },
      { title: "Minus stripe", colour: "#d6e1ee", steps: [{ title: "Stripe", pad: top(z + 2.2), draw: sector("s", D / 2 - 0.3, D / 2 + 0.04), h: L - 2.8 }] },
      { title: "Minus signs", colour: "#1f2f57", steps: [{ title: "Hidden link", pad: top(z + 3), draw: rect("k", cx + 2.45, 0, 0.5, 0.4), h: 6.6 } as Step].concat([3.8, 6.3, 8.8].map((h, i): Step => ({ title: `Sign ${i + 1}`, pad: alongX(cx + D / 2 - 0.5), draw: rect("m", 0, z + h, 0.4, 1.3), h: 0.58 }))) },
      { title: "Legs", colour: TIN, steps: [{ title: "Hidden link", pad: top(z + 0.45), draw: rect("k", 1.25, 0, 2.5, 0.4), h: 0.2 }, { title: "Legs", pad: top(z + 0.5), draw: [...circle("a", 0, 0, 0.5), ...circle("b", 2.5, 0, 0.5)], h: z + 0.5 + 6, down: true }] },
    ],
    connect: () => ({ schemaVersion: 1, points: { 1: { at: [0, 0, 0], out: DOWN }, "+": { at: [0, 0, 0], out: DOWN }, 2: { at: [2.5, 0, 0], out: DOWN }, "-": { at: [2.5, 0, 0], out: DOWN } } }),
    sources: [SRC.cap], sourced: ["Lead pitch 2.5 and lead Ø0.5 for a Ø6.3 can (uvr p1)"],
    chosen: ["Can 11 mm long", "Sleeve colour, stripe, crimp and vent", "Legs cut to 6 mm below the board"],
    gaps: ["One size only, for any value; a real capacitor's size follows its value and voltage."],
  };
}
// ---------- Servo and buzzer (batch 46, D0532, D0533) ----------

/** Stands on the table, its cable's plug beside it. The server's stand-in (packages/server/src/code/wiring.ts servoConnect) has the same frame. */
function servo(): PartSpec {
  const sx = 37.9, cy = 9.5, top0 = 36, arm = 40;
  const lead = (y: number, colour: string, title: string): BodySpec => ({ title, colour, steps: [{ title, pad: alongX(47.5), draw: circle("w", y, 1.3, 1.2), h: 8.6 }] });
  return {
    name: "Servo-standard", kind: "other", description: "Hobby servo, standard size, with an arm that turns (a body of its own) and its cable's plug", keywords: ["servo", "motor", "arm", "hobby"], pins: [{ name: "PWM" }, { name: "+" }, { name: "-" }],
    bodies: [
      { title: "Case", colour: "#26282c", steps: [
        { title: "Case", pad: top(0), draw: round("c", 27.9, cy, 40, 19, 0.8), h: top0 },
        { title: "Flange", pad: top(27), draw: round("f", 27.9, cy, 55.8, 18, 0.8), h: 2.6 },
        { title: "Mounting holes", cut: top(29.6), draw: [3.2, 52.6].flatMap((x, i) => [-5, 5].flatMap((y, j) => circle(`h${i}${j}`, x, cy + y, 4.2))), h: 2.6 },
        { title: "Gear cover", pad: top(top0), draw: circle("g", sx, cy, 14), h: 1.6 },
      ] },
      { title: "Shaft", colour: "#efebd9", steps: [{ title: "Shaft", pad: top(top0 + 1.6), draw: circle("s", sx, cy, 6), h: 3 }] },
      { title: "Arm", colour: "#fbeecb", steps: [
        { title: "Hub", pad: top(arm), draw: circle("o", sx, cy, 9), h: 2.8 },
        { title: "Arm", pad: top(arm + 0.6), draw: poly("a", [[sx, cy - 3.4], [sx + 22, cy - 2.1], [sx + 23.6, cy - 1], [sx + 23.6, cy + 1], [sx + 22, cy + 2.1], [sx, cy + 3.4]]), h: 1.8 },
        { title: "Holes", cut: top(arm + 2.4), draw: [11, 14.5, 18, 21].flatMap((x, i) => circle(`h${i}`, sx + x, cy, 1.3)), h: 1.8 },
        { title: "Screw", colour: "#8e959c", pad: top(arm + 2.8), draw: circle("w", sx, cy, 5), h: 0.8 },
      ] },
      lead(cy + PITCH / 2, "#e9e6da", "Signal lead"), lead(cy, "#c8402f", "Plus lead"), lead(cy - PITCH / 2, "#1b1c1f", "Minus lead"),
      { title: "Plug", colour: "#1b1c1f", steps: [{ title: "Plug", pad: top(0), draw: box("p", 56, cy - 3.9, 70, cy + 3.9), h: 2.6 },
        { title: "Contacts", cut: alongX(70), draw: [-1, 0, 1].flatMap((i) => rect(`c${i + 1}`, cy + i * PITCH, 1.3, 0.9, 0.9)), h: 4 }] },
    ],
    connect: (b): Connect => ({ schemaVersion: 1, points: { PWM: { at: [70, cy + PITCH, 1.3], out: [1, 0, 0] }, "+": { at: [70, cy, 1.3], out: [1, 0, 0] }, "-": { at: [70, cy - PITCH, 1.3], out: [1, 0, 0] } }, moving: [{ body: b("Arm"), kind: "turn", origin: [sx, cy, arm], axis: UP, from: 0, to: 180, source: "the servo guide, v3.0 page 1: 0 to 180°, rising counterclockwise" }] }),
    sources: [SRC.servo], sourced: ["55.8 × 19 × 40.6 mm over all without the arm (page 1)", "Leads: signal, plus, minus in that order; two holes in each flange (pages 1 to 3)", "The angle rises counterclockwise, 0 to 180° (page 1)"],
    chosen: ["Case 40 mm long, how high the flange sits and how thick it is, where the shaft and the mounting holes are", "The arm: ours, for looks, one-sided so its angle can be seen", "Cable cut short, plug lying beside it", "Colours"],
    gaps: ["The guide's drawing has no dimensions beyond the overall size.", "At 0° the arm points along the case, to the cable's end; on a real servo it is pressed on at any of the shaft's teeth.", "The part has no electrical figures: a schematic's servo has them in its own fields."],
  };
}

function buzzer(): PartSpec {
  const cx = 3.81, z = 0.3, H = 8.5, D = 12;
  return {
    name: "Buzzer-12mm", kind: "other", description: "Buzzer, round, 12 mm, legs 7.62 mm apart; shape for show", keywords: ["buzzer", "piezo", "sound", "hobby"], pins: [{ name: "+" }, { name: "-" }],
    bodies: [
      { title: "Case", colour: "#222326", steps: [
        { title: "Case", pad: top(z), draw: circle("c", cx, 0, D), h: H },
        { title: "Sound hole", colour: "#07080a", cut: top(z + H), draw: circle("h", cx, 0, 2.2), h: 3 },
      ] },
      { title: "Plus sign", colour: SILK, steps: [{ title: "Plus sign", pad: top(z + H - 0.05), draw: poly("p", [[-0.9, -0.25], [-0.25, -0.25], [-0.25, -0.9], [0.25, -0.9], [0.25, -0.25], [0.9, -0.25], [0.9, 0.25], [0.25, 0.25], [0.25, 0.9], [-0.25, 0.9], [-0.25, 0.25], [-0.9, 0.25]]), h: 0.12 }] },
      { title: "Legs", colour: TIN, steps: [{ title: "Hidden link", pad: top(z + 0.45), draw: rect("k", cx, 0, 7.62, 0.4), h: 0.2 }, { title: "Legs", pad: top(z + 0.5), draw: [...circle("a", 0, 0, 0.6), ...circle("b", 7.62, 0, 0.6)], h: z + 0.5 + 6, down: true }] },
    ],
    connect: () => ({ schemaVersion: 1, points: { 1: { at: [0, 0, 0], out: DOWN }, "+": { at: [0, 0, 0], out: DOWN }, 2: { at: [7.62, 0, 0], out: DOWN }, "-": { at: [7.62, 0, 0], out: DOWN } } }),
    sources: [], sourced: [],
    chosen: ["Everything: no data sheet was read for it (the makers' sites refused, 2026-12-24). 12 mm across, 8.5 mm high and legs three breadboard holes apart are for show"],
    gaps: ["Don't make a footprint or a housing from this shape: its sizes have no source."],
  };
}
void textWidth;

export const PARTS: Record<string, () => PartSpec> = { uno, led5: () => led(5), breadboard: () => breadboard(), resistor: () => resistor(), pot, button, led3: () => led(3), capacitor, servo, buzzer };
