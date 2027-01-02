/**
 * A made-up rover for the whole BOM's tests (Qixi Q0115, batch 54), made through the command API where there is a
 * command and as files for what Niulang draws. Every name, maker and number is made up.
 *
 *   rover         assembly: chassis, 4 wheel units, main board, camera, 6 screws
 *                 variants: Standard (no camera, main board "lite"), Explorer (based on it: camera, main board "full", wheel units "large")
 *   wheel-unit    assembly: motor, motor board, 4 screws; configs "small" (written as the default) and "large" (another motor)
 *   motor-board   board: U1, C1–C4, R1, R2, U3; its one config, the written default, leaves U3 empty
 *   main-board    board: U1, C1–C6, R1, J1, U4; configs "full" and "lite" (U4 not fitted), no default; a program on U1
 *   parts/CAP-22U a library part with three approved makers
 *
 * For 2 Standard and 1 Explorer that is, worked out by hand:
 *   wheel units 4 × 3 = 12, so 12 motor boards, motors 2 × 4 = 8 small and 1 × 4 = 4 large
 *   main boards 2 lite, 1 full; chassis 3; camera 1; screws 6 × 3 + 4 × 12 = 66
 *   soldered on: MCU-32 12 + 3 = 15; capacitors 4 × 12 + 6 × 3 = 66; 10k 2 × 12 + 3 = 27; USB 3; MAG-3 1; CS-1 none
 *   the program goes onto 3 main boards
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { genericLibrary, type Methods } from "@zhinu/core";
import { cellReadmeText } from "@zhinu/kb";

type Call = <M extends keyof Methods>(method: M, params: Methods[M]["params"]) => Promise<Methods[M]["result"]>;

const part = (ref: string, value: string, fp = "") => `[\n${ref}\n${fp}\n${value}\n\n\n\n]\n`;
const net = (name: string, ...pins: string[]) => `(\n${name}\n${pins.join("\n")}\n)\n`;
const PROJECT = "projects/rover";

export function writeCell(kb: string, id: string, title: string, o: { meta?: Record<string, unknown>; made?: "fdm" | "milling"; modelled?: boolean; instances?: [name: string, cell: string][]; dir?: string } = {}): void {
  const dir = join(kb, o.dir ?? `${PROJECT}/${id}.cell`), put = (rel: string, text: string) => (mkdirSync(dirname(join(dir, rel)), { recursive: true }), writeFileSync(join(dir, rel), text));
  put("README.md", cellReadmeText({ id, kind: "cell", schemaVersion: 3, title, ...o.meta }, `# ${title}\n`));
  if (o.instances) put("views/assembly/assembly.jsonl", `${[{ kind: "assembly", schemaVersion: 5, unit: "mm", assembly: `asm-${id}` }, ...o.instances.map(([name, cell], i) => ({ id: `asm-${id}.i${i + 1}`, kind: "instance", cell, name, ...(i ? { order: i } : {}) }))].map((l) => JSON.stringify(l)).join("\n")}\n`);
  if (o.modelled || o.made) put("views/3d/3d.jsonl", `${JSON.stringify({ kind: "3d", schemaVersion: 2, unit: "mm", ...(o.made ? { parameters: { id: `params-${id}`, item: id, schemaVersion: 3, about: [{ subject: `cell:${id}` }], making: { process: o.made } } } : {}), bodies: { [`${id}-body`]: { id: `tree-${id}-body`, schemaVersion: 22, about: [{ subject: `body:${id}-body` }, { subject: `cell:${id}` }], features: [`${id}-pad-1`] } } })}\n`);
}

/** `kb`: the server's knowledge base folder. Leaves main-board open. */
export async function buildRover(call: Call, kb: string): Promise<void> {
  const C = genericLibrary().cells["C"]!;
  await call("libraries.create", { name: "parts", title: "Parts (made up)" });
  await call("libraries.putCell", {
    library: "parts",
    cell: { ...C, name: "CAP-22U", role: "family", description: "Capacitor 22 µF (made up)", symbol: { ...C.symbol, libId: "Parts:CAP-22U" }, source: { kind: "datasheet", ref: "made up" }, revision: 1, revisions: [],
      sourcing: { manufacturer: "Maker A", mpn: "CP22-0805", alternates: [{ manufacturer: "Maker B", mpn: "C22-0805" }, { manufacturer: "Maker C", mpn: "MC22UF" }] } },
  });
  const board = async (name: string, text: string, caps: number, numbers: Record<string, [maker: string, mpn: string]>) => {
    await call("cell.importNetlist", { name, text });
    await call("cell.move", { cell: name, project: "rover" });
    for (let i = 1; i <= caps; i++) await call("libraries.place", { library: "parts", cell: "CAP-22U", parameters: { value: "22u" }, at: { x: 50.8 + 12.7 * i, y: 177.8 }, reference: `C${i}` });
    const symbols = Object.values((await call("state.get", {}))!.project.sheets).flatMap((s) => s.symbols);
    const uuid = (ref: string) => symbols.find((s) => s.annotations.some((a) => a.reference === ref))!.uuid;
    const why = "made-up numbers for the rover";
    for (const [ref, [maker, mpn]] of Object.entries(numbers)) for (const [field, value] of [["Manufacturer", maker], ["MPN", mpn]] as const) await call("dispatch", { commands: { type: "symbol.setField", args: { uuid: uuid(ref), name: field, value } } as never, why });
    await call("layout.start", { from: "blank", size: { w: 30, h: 20 } });
  };
  const R = "Resistor_SMD:R_0603_1608Metric";
  await board("motor-board", part("U1", "MCU-32") + part("R1", "10k", R) + part("R2", "10k", R) + part("U3", "CS-1") + net("A", "U1-1", "R1-1", "U3-1") + net("B", "U1-2", "R1-2", "R2-1", "U3-2") + net("C", "R2-2", "U1-3"), 4, { U1: ["Maker C", "MCU-32"], U3: ["Maker E", "CS-1"] });
  await call("cell.setRow", { cell: "motor-board", row: { row: "standard", title: "Motor board", notFitted: ["U3"] }, default: true });
  await board("main-board", part("U1", "MCU-32") + part("R1", "10k", R) + part("J1", "USB-C") + part("U4", "MAG-3") + net("A", "U1-1", "R1-1", "J1-1", "U4-1") + net("B", "U1-2", "R1-2", "J1-2", "U4-2"), 6, { U1: ["Maker C", "MCU-32"], U4: ["Maker E", "MAG-3"] });
  await call("cell.setRow", { cell: "main-board", row: { row: "full" } });
  await call("cell.setRow", { cell: "main-board", row: { row: "lite", notFitted: ["U4"] } });
  // As a file: `code.write` knows only the boards that Qixi can build for.
  const u1 = Object.values((await call("state.get", {}))!.project.sheets).flatMap((s) => s.symbols).find((s) => s.fields["MPN"] === "MCU-32")!, code = join(kb, PROJECT, "main-board.cell/views/code/drive");
  mkdirSync(code, { recursive: true });
  writeFileSync(join(code, "code.json"), JSON.stringify({ schemaVersion: 2, title: "Drive program", target: "uno", part: u1.uuid, main: "drive.ino" }));
  writeFileSync(join(code, "drive.ino"), "void setup() {}\nvoid loop() {}\n");

  writeCell(kb, "rover-chassis", "Chassis", { made: "fdm", meta: { partNumber: "RV-01" } });
  writeCell(kb, "motor-small", "Motor", { meta: { partNumber: "MOT-S", sourcing: { manufacturer: "Maker D", mpn: "D-100" } } });
  writeCell(kb, "motor-large", "Motor, large", { meta: { partNumber: "MOT-L", sourcing: { manufacturer: "Maker D", mpn: "D-200" } } });
  writeCell(kb, "rover-camera", "Camera", { meta: { sourcing: { manufacturer: "Maker E", mpn: "CAM-1" } } });
  writeCell(kb, "rover-screw", "Screw M3 × 8", { meta: { partNumber: "M3X8" } });
  writeCell(kb, "wheel-unit", "Wheel unit", { instances: [["Motor", "motor-small"], ["Motor board", "motor-board"], ...[1, 2, 3, 4].map((i) => [`Screw ${i}`, "rover-screw"] as [string, string])] });
  await call("cell.setRow", { cell: "wheel-unit", row: { row: "small" }, default: true });
  await call("cell.setRow", { cell: "wheel-unit", row: { row: "large", changes: { Motor: { replace: "motor-large" } } } });
  writeCell(kb, "rover", "Rover", { instances: [["Chassis", "rover-chassis"], ...[1, 2, 3, 4].map((i) => [`Wheel unit ${i}`, "wheel-unit"] as [string, string]), ["Main board", "main-board"], ["Camera", "rover-camera"], ...[1, 2, 3, 4, 5, 6].map((i) => [`Screw ${i}`, "rover-screw"] as [string, string])] });
  await call("cell.setRow", { cell: "rover", row: { row: "Standard", changes: { Camera: { replace: null }, "Main board": { config: "lite" } } } });
  await call("cell.setRow", { cell: "rover", row: { row: "Explorer", basedOn: "Standard", changes: { Camera: { replace: "rover-camera" }, "Main board": { config: "full" }, ...Object.fromEntries([1, 2, 3, 4].map((i) => [`Wheel unit ${i}`, { config: "large" }])) } } });
}
