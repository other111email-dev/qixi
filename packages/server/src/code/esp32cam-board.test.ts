/** The ESP32-CAM as a board in a schematic (Q0160), without a compiler: its pins, what is said of them, and its library cell. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { boardsOf, esp32camInside, esp32camNotes, esp32camPins, esp32camSays, quickNetlist } from "@zhinu/core";
import { importKicadSchematic } from "@zhinu/kicad-io";
import { expect, it } from "vitest";
import { esp32camCell, esp32camFiles } from "../../../../scripts/esp32cam-part/share.ts";
import { pinRows, pinsInSource } from "./pins.ts";

const DIR = join(import.meta.dirname, "../../../../fixtures/kicad/esp32cam_drive");
const project = await importKicadSchematic("esp32cam_drive.kicad_sch", async (f) => readFileSync(join(DIR, f), "utf8"));
const board = boardsOf(project)[0]!, net = quickNetlist(project, board.symbol);

it("it is a board of its own, with its pins and its camera", () => {
  expect(board).toMatchObject({ ref: "A1", pins: { chip: "esp32cam" } });
  expect(net).toMatchObject({ chip: "esp32", camera: true, fixed: { "+5V": 5, GND: 0 } });
  expect(net.pins.filter((p) => p.net).map((p) => [p.name, p.net])).toEqual([["IO12", "BIN2"], ["IO13", "BIN1"], ["IO14", "AIN1"], ["IO15", "AIN2"]]);
  expect(net.notes.join("\n")).toMatch(/4\.75 to 5\.25 V[\s\S]*IO12 has to be low while a real board starts/);
  expect(net.notes.join("\n")).not.toMatch(/over USB/);
});
it("a pin the board needs itself says what for, and its two lights need no wire", () => {
  const why = (code: string) => Object.fromEntries(pinRows(pinsInSource({ "a.ino": `void setup(){ ${code} }` }, "esp32"), net, () => []).map((r) => [r.pin, r.why ?? r.verdict]));
  const w = why("pinMode(14, OUTPUT); pinMode(4, OUTPUT); pinMode(33, OUTPUT); pinMode(18, OUTPUT); analogRead(36); pinMode(17, INPUT); pinMode(2, INPUT);");
  expect(w).toMatchObject({ IO14: "match", IO4: "match", IO33: "match", IO18: "IO18 goes to the camera on an ESP32-CAM, and isn't on its header.", IO17: "IO17 is the PSRAM's clock on an ESP32-CAM, and isn't on its header.", IO2: "Nothing is wired to IO2 in the schematic." });
  expect(w["VP"]).toMatch(/goes to the camera/);
  expect([0, 2, 4, 12, 13, 14, 15, 16, 33].map(esp32camInside)).toEqual(Array(9).fill(undefined));
});
it("other boards aren't taken for it, and the names people print are", () => {
  const pins = ["5V", "GND", "GPIO12", "IO13", "GPIO15", "IO14", "3.3V", "VCC", "U0R", "U0T"].map((name, i) => ({ number: String(i + 1), name }));
  for (const n of ["ESP32-CAM", "AI-Thinker ESP32_CAM", "ESP32CAM"]) expect([...esp32camPins([n], pins)!.names]).toContainEqual(["gp3", "RX"]);
  for (const n of ["ESP32-CAM-MB", "ESP32-S3-CAM", "ESP32-CAMERA", "M5Stack ESP32 CAM", "ESP32-DevKitC-V4"]) expect(esp32camPins([n], pins)).toBeUndefined();
  expect(esp32camPins(["ESP32-CAM"], pins.slice(0, 3))).toBeUndefined();
  expect(esp32camNotes("A1", () => true)).toHaveLength(6);
});
it("a program with a camera is told of the test picture, and one with a card that there is none", () => {
  expect(esp32camSays({ "a.ino": '#include "esp_camera.h"\n#include <WiFi.h>' })).toEqual([expect.stringMatching(/test picture, colour bars with the word TEST/)]);
  expect(esp32camSays({ "a.ino": "#include <SD_MMC.h>" })).toEqual([expect.stringMatching(/SD card isn't simulated/)]);
  expect(esp32camSays({ "a.ino": "// esp_camera", "n.md": "#include <SD.h>" })).toEqual([]);
});
it("the library cell is taken for the board, and says what isn't known", () => {
  const cell = esp32camCell(), files = esp32camFiles();
  expect([...esp32camPins([cell.name], cell.symbol.pins)!.roles.keys()].sort()).toEqual(["gnd", "gp0", "gp1", "gp12", "gp13", "gp14", "gp15", "gp16", "gp2", "gp3", "gp4", "out", "v3v3", "vcc"]);
  expect(files["ESP32-CAM/README.md"]).toMatch(/No footprint, no 3D shape[\s\S]*isn't in the sources/);
  expect(JSON.parse(files["ESP32-CAM/views/datasheet/datasheet.jsonl"]!.split("\n")[0]!).sources).toHaveLength(4);
});
