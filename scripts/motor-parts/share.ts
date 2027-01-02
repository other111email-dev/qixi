/**
 * The first real motor and its driver chip for the shared parts library (Q0150):
 *   node scripts/motor-parts/share.ts --library <qixi-library working copy>
 * Writes the two parts' folders there and commits nothing. The library's own check then still asks for the checksum of each
 * source's file: the sources were read as web pages and no file was kept, so there is none to give. A person who has the
 * page or the data sheet saved adds it (`--sha256 <part>=<checksum>`); none is made up here.
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DATASHEET_RECORDS_SCHEMA_VERSION } from "../../packages/kb/src/index.ts";
import { DRV8833, genericLibrary, type LibGraphic, type Library, LibraryCell, type LibPin, MOTOR_FIGURES, MOTOR_SOURCE, type PinType, saveLibraryCell } from "../../packages/core/src/index.ts";

const LIB = "shared", AT = "2026-12-28T00:00:00.000Z", BY = "claude-opus-5-6";
const provenance = {
  origin: "ai" as const, createdBy: { kind: "agent" as const, id: BY, model: BY, provider: "anthropic", onBehalfOf: "Ben" }, createdAt: AT,
  verification: { level: "unverified" as const, stale: false, history: [] },
};
const pin = (number: string, name: string, type: PinType, x: number, y: number, angle: number): LibPin => ({ number, name, type, at: { x, y }, angle, length: 2.54, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 1, bodyStyle: 1 });
const box = (w: number, h: number): LibGraphic => ({ kind: "rect", a: { x: -w, y: h }, b: { x: w, y: -h }, unit: 1, bodyStyle: 1, width: 0.254, fill: "background" });

interface Source { id: string; title: string; url: string; where: string }
export interface SharedPart { cell: LibraryCell; partClass: string; source: Source; gaps: string[] }

const MOTOR_PAGE: Source = { id: "s1", title: "Pololu item 1098, 50:1 Micro Metal Gearmotor LP 6V, the maker's specification page", url: "https://www.pololu.com/product/1098/specs", where: "read as a web page 2026-12-28" };
/** As the page gives them; what isn't here isn't on it. In brackets what it says of a value: the speed is typical, ±20 %, the current turning free typical, ±50 % (it follows the friction inside, the page says, so the temperature and how long it has run), and both stall values are theoretical. */
const POLOLU_1098: Record<string, string> = { volts: "6 V", speed: "270 rpm (typical ±20 %)", idle: "0.04 A (typical ±50 %)", stall: "0.36 A (theoretical)", torque: "0.44 kg·cm (theoretical)", gear: "51.45:1" };

export function motorParts(): SharedPart[] {
  const blank = genericLibrary().cells["Motor"]!, motor = "Pololu-1098", chip = "DRV8833PWP";
  const pins: [string, string, PinType, number, number, number][] = [
    ["12", "VM", "power_in", -15.24, 12.7, 0], ["11", "VCP", "passive", -15.24, 10.16, 0], ["14", "VINT", "power_out", -15.24, 7.62, 0], ["1", "~{SLEEP}", "input", -15.24, 5.08, 0],
    ["16", "AIN1", "input", -15.24, 0, 0], ["15", "AIN2", "input", -15.24, -2.54, 0], ["9", "BIN1", "input", -15.24, -5.08, 0], ["10", "BIN2", "input", -15.24, -7.62, 0], ["13", "GND", "power_in", -15.24, -12.7, 0],
    ["8", "~{FAULT}", "open_collector", 15.24, 12.7, 180], ["2", "AOUT1", "output", 15.24, 7.62, 180], ["4", "AOUT2", "output", 15.24, 5.08, 180], ["3", "AISEN", "passive", 15.24, 2.54, 180],
    ["7", "BOUT1", "output", 15.24, -2.54, 180], ["5", "BOUT2", "output", 15.24, -5.08, 180], ["6", "BISEN", "passive", 15.24, -7.62, 180], ["17", "GND", "power_in", 15.24, -12.7, 180],
  ];
  return [
    {
      cell: LibraryCell.parse({
        name: motor, kind: "other", implements: [{ library: "generic", cell: "Motor" }], board: "off",
        description: "50:1 Micro Metal Gearmotor LP 6V: a small brushed DC motor with a gearbox, 270 rpm at 6 V", keywords: ["motor", "dc motor", "gearmotor", "wheel", "N20", "Pololu 1098"],
        symbol: { ...blank.symbol, libId: `${LIB}:${motor}`, fields: { Reference: "M", Value: "50:1 Micro Metal Gearmotor LP 6V", Footprint: "", Datasheet: MOTOR_PAGE.url, Description: "Brushed DC gear motor, 6 V, 270 rpm" } },
        parameters: {
          value: { type: "free", default: "50:1 Micro Metal Gearmotor LP 6V", field: "Value" },
          ...Object.fromEntries(MOTOR_FIGURES.map((f) => [f.key, { type: "free", default: POLOLU_1098[f.key] ?? "", field: f.field, ...(f.unit ? { unit: f.unit } : {}), description: POLOLU_1098[f.key] ? `${f.about}, from the maker's page` : `${f.about}. The page doesn't give it` }])),
          source: { type: "free", default: `the maker's specification page for Pololu item 1098, pololu.com/product/1098/specs, read 2026-12-28`, field: MOTOR_SOURCE },
        },
        datasheet: MOTOR_PAGE.url, sourcing: { manufacturer: "Pololu", mpn: "1098" }, provenance,
      }),
      partClass: "dc_motor",
      source: MOTOR_PAGE,
      gaps: [
        "The page gives the no-load speed as typical, ±20 %, and the no-load current as typical, ±50 %: a real one may differ that much from what is simulated.",
        "The page calls the stall current and the stall torque theoretical, and warns that stalling the motor can damage it or its gearbox.",
        "Rotor inertia and inductance aren't on the page and stay blank: how fast it starts and stops isn't known.",
        "No 3D shape. It isn't soldered to a board, so it has no footprint.",
      ],
    },
    {
      cell: LibraryCell.parse({
        name: chip, kind: "ic", description: "Dual H-bridge motor driver, 2.7 to 10.8 V: two brushed DC motors, either way round", keywords: ["motor driver", "h-bridge", "DRV8833", "dual"],
        symbol: { ...blank.symbol, libId: `${LIB}:${chip}`, pins: pins.map((p) => pin(...p)), graphics: [box(12.7, 15.24)], pinNumbersHidden: false, fields: { Reference: "U", Value: chip, Footprint: "", Datasheet: "https://www.ti.com/document-viewer/DRV8833/datasheet", Description: "Dual H-bridge motor driver" } },
        views: { footprint: { byPackage: { "HTSSOP-16": { footprint: "Package_SO:HTSSOP-16-1EP_4.4x5mm_P0.65mm_EP3.4x5mm" } } } },
        parameters: { package: { type: "choice", choices: ["HTSSOP-16"], default: "HTSSOP-16" } },
        datasheet: "https://www.ti.com/document-viewer/DRV8833/datasheet", sourcing: { manufacturer: "Texas Instruments", mpn: chip }, provenance,
      }),
      partClass: "motor_driver",
      source: { id: "s1", title: "DRV8833 Dual H-Bridge Motor Driver, SLVSAR1E, revised July 2015", url: "https://www.ti.com/document-viewer/DRV8833/datasheet", where: "sections 5, 6.3, 6.5 and 7.3, read as web pages 2026-12-28, which have no page numbers" },
      gaps: [
        `In a simulation it is Qixi's own model of this chip (typical resistances ${DRV8833.up} and ${DRV8833.down} ohm at 5 V and 25 °C); its warming, its protection and the supply current while it limits aren't followed.`,
        "The data sheet gives the lowest supply voltage in two places that differ a little: 2.6 V with 90 mV more to come back (section 6.5, used), and 2.5 V and 2.7 V (section 7.3.5.3).",
        "No 3D shape. The footprint is a name in KiCad's own library, not checked against the package drawing.",
      ],
    },
  ];
}

/** Each part's files, under its folder. */
export function partFiles(p: SharedPart, sha256?: string): Record<string, string> {
  const lib: Pick<Library, "name"> = { name: LIB }, files = saveLibraryCell(lib.name, p.cell), at = (rel: string) => `${p.cell.name}/${rel}`;
  const readme = files[at("README.md")], sheet = at("views/datasheet/datasheet.jsonl");
  if (!readme) throw new Error(`${p.cell.name}: the library's files are named ${Object.keys(files).join(", ")}`);
  files[at("README.md")] = `${readme.trimEnd()}\n\n## Known gaps\n\n${["Nobody has checked this part or measured one. An AI read its numbers from the source.", ...p.gaps].map((g) => `- ${g}`).join("\n")}\n`;
  const head = {
    kind: "datasheet", schemaVersion: DATASHEET_RECORDS_SCHEMA_VERSION, partClass: p.partClass, id: `datasheet:${p.cell.name}`, title: `Where the numbers of ${p.cell.name} come from`, part: { mpn: p.cell.sourcing?.mpn, manufacturer: p.cell.sourcing?.manufacturer, description: p.cell.description },
    provenance: { by: BY, date: AT, model: BY, on_behalf_of: "Ben", origin: "ai", provider: "anthropic", verification: { level: "unverified" } },
    sources: [{ id: p.source.id, name: p.source.title, url: p.source.url, note: p.source.where, ...(sha256 ? { sha256 } : {}) }],
  };
  const rows = (files[sheet] ?? "").split("\n").filter((l) => l.trim() && (JSON.parse(l) as { kind: string }).kind !== "datasheet");
  files[sheet] = `${[JSON.stringify(head), ...rows].join("\n")}\n`;
  return files;
}

if (import.meta.main) {
  const args = process.argv.slice(2), opt = (k: string) => args.flatMap((a, i) => (a === `--${k}` && args[i + 1] ? [args[i + 1]!] : []));
  const library = opt("library")[0], sums = Object.fromEntries(opt("sha256").map((x) => x.split("=") as [string, string]));
  if (!library || !existsSync(join(library, "parts", "README.md"))) throw new Error("--library: a working copy of the shared parts library");
  for (const p of motorParts()) {
    rmSync(join(library, "parts", p.cell.name), { recursive: true, force: true });
    for (const [f, text] of Object.entries(partFiles(p, sums[p.cell.name]))) {
      const to = join(library, "parts", f);
      mkdirSync(dirname(to), { recursive: true });
      writeFileSync(to, text);
    }
    console.log(`${p.cell.name}: written${sums[p.cell.name] ? "" : `; the library's check will ask for the checksum of the file behind ${p.source.url}`}`);
  }
}
