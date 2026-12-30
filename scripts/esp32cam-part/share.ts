/**
 * The AI-Thinker ESP32-CAM for the shared parts library (Q0160):
 *   node scripts/esp32cam-part/share.ts --library <qixi-library working copy>
 * Writes its folder there and commits nothing. No footprint and no 3D shape: the distance between its two rows of pins is in
 * no source read so far. The library's own check will still ask for the checksum of each source's file: they were read as web
 * pages and none was kept.
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ESP32CAM_PINS, LibraryCell, type LibPin, type PinType, saveLibraryCell } from "../../packages/core/src/index.ts";

const LIB = "shared", NAME = "ESP32-CAM", AT = "2026-12-28T00:00:00.000Z", BY = "claude-opus-5-6";
const ABOUT = "AI-Thinker ESP32-CAM: an ESP32 with Wi-Fi, a camera (OV2640), PSRAM and a slot for a microSD card, on 16 pins";
const GUIDE = "https://jlcpcb.com/blog/esp32-cam-guide";
const SOURCES = [
  { id: "s1", title: "JLCPCB's guide to the ESP32-CAM", url: GUIDE, note: "the header's pins and their order, VCC's two resistors, the SD card's pins, GPIO 16, the red LED, loading a program; read as a web page 2026-12-28" },
  { id: "s2", title: "SunFounder, ESP32 CAM (GalaxyRVR documentation)", url: "https://docs.sunfounder.com/projects/galaxy-rvr/en/latest/hardware/cpn_esp_32_cam.html", note: "size, supply voltage and current; read as a web page 2026-12-28" },
  { id: "s3", title: "espboards.dev, ESP32-CAM", url: "https://www.espboards.dev/esp32/esp32cam/", note: "2.54 mm between pins, and what GPIO 12 does at the start; read as a web page 2026-12-28" },
  { id: "s4", title: "Espressif's Arduino core 3.3.8: CameraWebServer/camera_pins.h, SD_MMC/README.md", url: "https://github.com/espressif/arduino-esp32/tree/3.3.8", note: "the camera's and the SD card's pins; read in the installed core" },
];
const GAPS = [
  "Nobody has checked this part or measured one. An AI read its pins from the sources.",
  "No footprint, no 3D shape and no place on the breadboard: the distance between the two rows of pins isn't in the sources. The board is 27 × 40.5 × 4.5 mm (± 0.2, SunFounder), with 2.54 mm between pins (espboards.dev).",
  "The board has no pin numbers. 1 to 16 are our choice: along one side from 5V, then along the other from 3V3.",
  "Which end of the header is the camera's, the antenna's or the card's isn't in the sources' text: look at the print on the board.",
  "The size of the PSRAM differs between sources, 4 or 8 MB. A program can use 4 MB of it directly.",
];
const PIN_NOTES = [
  "5V is where the board is fed, with 4.75 to 5.25 V and at least 2 A (SunFounder, JLCPCB). Four 1.5 V batteries in a row give 6 V, too much for it.",
  "3V3 comes from the board's own regulator. VCC is an output, 3.3 V or 5 V by which of two resistors is on the board: measure it before using it.",
  "IO12, IO13, IO14, IO15 and IO2 are free while no SD card is used. IO12 has to be low while the board starts.",
  "IO4 also switches the bright LED. IO16 goes to the PSRAM: leave it free. The small red LED is on GPIO 33, which is on no pin, and lights when that is low.",
  "IO0 is the camera's clock. Joined to GND while the board starts, it makes the board wait for a new program.",
  "RX (printed U0R) and TX (printed U0T) are the serial port, which also loads the program: the board has no USB socket.",
];

const type = (p: (typeof ESP32CAM_PINS)[number]): PinType => (p.name === "GND" || p.name === "5V" ? "power_in" : p.role ? "power_out" : "bidirectional");
export function esp32camCell(): LibraryCell {
  const pins = ESP32CAM_PINS.map((p, i): LibPin => {
    const right = i >= 8;
    return { number: String(i + 1), name: p.name, type: type(p), at: { x: right ? 12.7 : -12.7, y: 8.89 - (i % 8) * 2.54 }, angle: right ? 180 : 0, length: 2.54, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 1, bodyStyle: 1 };
  });
  return LibraryCell.parse({
    name: NAME, kind: "other", description: ABOUT, keywords: ["esp32", "esp32-cam", "ai-thinker", "camera", "ov2640", "wifi", "microcontroller board", "hobby"],
    symbol: {
      libId: `${LIB}:${NAME}`, pins, graphics: [{ kind: "rect", a: { x: -10.16, y: 11.43 }, b: { x: 10.16, y: -11.43 }, unit: 1, bodyStyle: 1, width: 0.254, fill: "background" }],
      fields: { Reference: "A", Value: NAME, Footprint: "", Datasheet: GUIDE, Description: ABOUT }, pinNumbersHidden: true, pinNamesHidden: false, pinNamesOffset: 0.508, power: "none", unitCount: 1,
    },
    datasheet: GUIDE, sourcing: { manufacturer: "AI-Thinker", mpn: NAME },
    provenance: { origin: "ai", createdBy: { kind: "agent", id: BY, model: BY, provider: "anthropic", onBehalfOf: "Ben" }, createdAt: AT, verification: { level: "unverified", stale: false, history: [] } },
  });
}
/** Its files, under its folder. */
export function esp32camFiles(): Record<string, string> {
  const files = saveLibraryCell(LIB, esp32camCell()), readme = `${NAME}/README.md`, sheet = `${NAME}/views/datasheet/datasheet.jsonl`, list = (xs: string[]) => xs.map((x) => `- ${x}`).join("\n");
  if (!files[readme]) throw new Error(`the library's files are named ${Object.keys(files).join(", ")}`);
  files[readme] = `${files[readme].trimEnd()}\n\n## Its pins\n\n${list(PIN_NOTES)}\n\n## Known gaps\n\n${list(GAPS)}\n`;
  const head = {
    kind: "datasheet", schemaVersion: 4, id: `datasheet:${NAME}`, title: `Where the pins of the ${NAME} come from`, part: { mpn: NAME, manufacturer: "AI-Thinker", description: ABOUT },
    provenance: { by: BY, date: AT, model: BY, on_behalf_of: "Ben", origin: "ai", provider: "anthropic", verification: { level: "unverified" } }, sources: SOURCES,
  };
  files[sheet] = `${[JSON.stringify(head), ...(files[sheet] ?? "").split("\n").filter((l) => l.trim() && (JSON.parse(l) as { kind: string }).kind !== "datasheet")].join("\n")}\n`;
  return files;
}

if (import.meta.main) {
  const at = process.argv.indexOf("--library"), library = at < 0 ? undefined : process.argv[at + 1];
  if (!library || !existsSync(join(library, "parts", "README.md"))) throw new Error("--library: a working copy of the shared parts library");
  rmSync(join(library, "parts", NAME), { recursive: true, force: true });
  for (const [f, text] of Object.entries(esp32camFiles())) {
    const to = join(library, "parts", f);
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, text);
  }
  console.log(`${NAME}: written; the library's check will ask for the checksum of each source's file`);
}
