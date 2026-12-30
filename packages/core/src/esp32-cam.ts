/**
 * The AI-Thinker ESP32-CAM as a board a program runs on (Q0160): its header's pins, and what of the chip its own parts take.
 * Portable (D0019). Read on 2026-12-28:
 *  - the header's pins and their order: JLCPCB's guide to the board, https://jlcpcb.com/blog/esp32-cam-guide (AI-Thinker's
 *    own page has no text for it);
 *  - the camera's pins and the lights': Espressif's Arduino core 3.3.8, CameraWebServer/camera_pins.h, CAMERA_MODEL_AI_THINKER;
 *  - the SD card's: that core's SD_MMC/README.md, and JLCPCB's guide;
 *  - the PSRAM's: GPIO 16 from JLCPCB's guide, 16 and 17 from the sdkconfig of that core's libraries (CONFIG_D0WD_PSRAM_*);
 *  - the supply: SunFounder's page of the board (4.75 to 5.25 V), and JLCPCB's guide.
 * Its size is 27 × 40.5 × 4.5 mm, ± 0.2 (SunFounder), its pins 2.54 mm apart (espboards.dev). The distance between the two
 * rows is in none of them: so it has no place on the breadboard yet.
 */
export interface Esp32CamPin { name: string; gpio?: number; role?: "vcc" | "v3v3" | "gnd" | "out" }
const pin = (gpio: number): Esp32CamPin => ({ name: gpio === 1 ? "TX" : gpio === 3 ? "RX" : `IO${gpio}`, gpio });
/** Along one side from 5V, then along the other from 3V3. The numbers 1 to 16 of a symbol in this order are Qixi's own: the board has none. */
export const ESP32CAM_PINS: readonly Esp32CamPin[] = [
  { name: "5V", role: "vcc" }, { name: "GND", role: "gnd" }, ...[12, 13, 15, 14, 2, 4].map(pin),
  { name: "3V3", role: "v3v3" }, pin(16), pin(0), { name: "GND", role: "gnd" }, { name: "VCC", role: "out" }, pin(3), pin(1), { name: "GND", role: "gnd" },
];
const CAMERA = [0, 5, 18, 19, 21, 22, 23, 25, 26, 27, 32, 34, 35, 36, 39];
/** The most the 5V pin should get, and the least (V). */
export const ESP32CAM_SUPPLY = { least: 4.75, most: 5.25 } as const;

/** What a GPIO that isn't on the header is for on this board; undefined for the ones that are, and for GPIO 33, a light. */
export function esp32camInside(gpio: number): string | undefined {
  if (ESP32CAM_PINS.some((p) => p.gpio === gpio)) return undefined;
  return CAMERA.includes(gpio) ? "goes to the camera" : gpio === 17 ? "is the PSRAM's clock" : gpio >= 6 && gpio <= 11 ? "goes to the flash memory" : undefined;
}
/** Lights on the board, which need no wire. */
export const ESP32CAM_LIGHTS: Readonly<Record<number, string>> = { 4: "the bright LED", 33: "the small red LED" };

/** Whether a part is one, by its names: not its USB base (ESP32-CAM-MB), nor other makers' boards with other pins. */
const NAMED = /esp32[ _-]?cam(?![a-z0-9])(?![ _-]?mb)/i, OTHERS = /esp32[ _-]?[sch]\d|m5|ttgo|wrover|xiao|freenove/i;
/** A pin's function by its name: "gp4", "gnd", "vcc", "v3v3", "out". */
function roleOf(name: string): string | undefined {
  for (const n of name.replace(/~\{([^}]*)\}/g, "$1").toUpperCase().split(/[/\s]+/)) {
    if (/^\+?5V$/.test(n)) return "vcc";
    if (/^\+?3(V3|\.3V)$/.test(n)) return "v3v3";
    if (/^GND\d*$/.test(n)) return "gnd";
    if (/^VCC$/.test(n)) return "out";
    if (/^(U0T(XD)?|TXD?0?)$/.test(n)) return "gp1";
    if (/^(U0R(XD)?|RXD?0?)$/.test(n)) return "gp3";
    const g = /^(?:GPIO|IO)(\d{1,2})$/.exec(n);
    if (g) return `gp${Number(g[1])}`;
  }
  return undefined;
}
/** An ESP32-CAM's pins by function and the names they have here; undefined when the part isn't one. */
export function esp32camPins(names: (string | undefined)[], pins: readonly { number: string; name: string }[]): { roles: Map<string, string[]>; names: Map<string, string> } | undefined {
  const all = names.filter(Boolean).join(" ");
  if (!NAMED.test(all) || OTHERS.test(all)) return undefined;
  const roles = new Map<string, string[]>(), out = new Map<string, string>();
  for (const p of pins) {
    const role = roleOf(p.name), is = ESP32CAM_PINS.find((x) => role === (x.role ?? `gp${x.gpio}`));
    if (!is) continue;
    roles.set(role!, [...(roles.get(role!) ?? []), p.number]);
    out.set(role!, is.name);
  }
  // A drawing with only a few of its pins is one too, but a name alone isn't.
  return roles.has("gnd") && [...roles.keys()].filter((r) => r.startsWith("gp")).length >= 4 ? { roles, names: out } : undefined;
}

/** What to say of an ESP32-CAM's wired pins before a run; `wired` by function. */
export function esp32camNotes(ref: string, wired: (role: string) => boolean): string[] {
  const out: string[] = [];
  if (wired("vcc")) out.push(`${ref}'s 5V pin is held at exactly 5 V here, whatever feeds it. The real one takes ${ESP32CAM_SUPPLY.least} to ${ESP32CAM_SUPPLY.most} V: four 1.5 V batteries in a row give 6 V.`);
  if (wired("out")) out.push(`${ref}'s VCC pin gives 3.3 V or 5 V, by which of two resistors is on the board: Qixi can't know, so it is open here.`);
  if (wired("gp16")) out.push(`${ref}'s IO16 goes to the board's PSRAM: a program that uses the camera with PSRAM needs it left free.`);
  if (wired("gp0")) out.push(`${ref}'s IO0 is the camera's clock while the camera runs. Low at the start, it makes a real board wait for a new program.`);
  if (wired("gp12")) out.push(`${ref}'s IO12 has to be low while a real board starts: high, the chip gives its flash memory 1.8 V instead of 3.3 V, and the program doesn't start.`);
  if (wired("gp4")) out.push(`${ref}'s IO4 also switches the bright LED on the board: the light isn't shown here.`);
  return out;
}
/** What to say of a program for one before a run, by what its own files include. */
export function esp32camSays(sources: Record<string, string>): string[] {
  const text = Object.entries(sources).filter(([f]) => !/\.(md|txt)$/i.test(f)).map(([, t]) => t.slice(0, 256 * 1024)).join("\n");
  const uses = (h: string) => new RegExp(`^[ \\t]*#[ \\t]*include[ \\t]*[<"]${h}\\.h[>"]`, "im").test(text);
  return [
    ...(uses("esp_camera") ? ["The camera sees no real picture here: the program gets a test picture, colour bars with the word TEST."] : []),
    ...(uses("SD_MMC") || uses("SD") ? ["The board's SD card isn't simulated: the program finds none. On the real board the card uses IO14, IO15 and IO2, and with four data lines IO4, IO12 and IO13 too."] : []),
  ];
}
