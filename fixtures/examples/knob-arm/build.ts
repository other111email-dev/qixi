/**
 * Builds the arm of the example "Knob arm" (Qixi Q0066) through the session's own commands in a throwaway knowledge base,
 * and keeps them here: each part is a cell of its own (parts/<id>/: stand, arm, weight, servo), and the cell knob-arm holds
 * only the assembly of them (views/assembly). What you would buy, make or count on its own is a cell. Which joint the servo
 * turns is arm.json. The schematic and program are fixtures/kicad/knob_arm and fixtures/firmware/knob-arm.ino.
 *
 *   node fixtures/examples/knob-arm/build.ts
 */
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { connectSession } from "../../../packages/core/src/index.ts";
import { cellReadmeText, newKbFiles, readCellReadme } from "../../../packages/kb/src/index.ts";
import { niulangAddon } from "../../../packages/kb-niulang/src/session-addon.ts";
import { serverEngine } from "../../../packages/niulang-engine/src/index.ts";
import { serve } from "../../../packages/server/src/index.ts";

const ID = "knob-arm", here = import.meta.dirname;
/** The parts' cells: their titles and what their READMEs say. */
const PARTS = {
  "knob-arm-stand": { title: "Stand", about: "The post, the foot and the seat for the servo of the example Knob arm. The arm's shaft goes through the 6 mm hole." },
  "knob-arm-arm": { title: "Arm", about: "What the servo turns in the example Knob arm. It carries the weight on its shelf." },
  "knob-arm-weight": { title: "Weight", about: "The weight on the arm of the example Knob arm. What it weighs there, 50 g, is said in Knob arm's Motion, not worked out from this shape." },
  "knob-arm-servo": { title: "Servo", about: "A box of the size of a Feetech FS90 servo (its data sheet's 23.2 x 12.5 x 22 mm), to show where it sits in the example Knob arm. It isn't a model of the servo: its shaft, horn and ears are left out." },
};
type PartId = keyof typeof PARTS;
const tmp = ["kb", "cfg", "cache"].map((n) => mkdtempSync(join(tmpdir(), `qixi-example-${n}-`)));
process.env["ZHINU_CONFIG_DIR"] = tmp[1];
process.env["ZHINU_CACHE_DIR"] = tmp[2];
process.env["ZHINU_FEATURES"] = "niulang,niulang-motion";
for (const [p, t] of Object.entries(newKbFiles("Example"))) { mkdirSync(join(tmp[0]!, p, ".."), { recursive: true }); writeFileSync(join(tmp[0]!, p), t); }
const http = await serve(0, {}, { workspace: tmp[0]!, addons: [niulangAddon()] });
const s = await connectSession(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, { kind: "agent", id: "examples-build", model: "claude-opus-5-6", provider: "anthropic (cloud)", onBehalfOf: "Ben" }, WebSocket as never);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const call = (m: string, p: unknown) => s.call(`niulang.${m}` as never, p as never) as Promise<any>;
const pts = (list: [number, number][]) => list.map((p, i) => ({ id: String.fromCharCode(97 + i), type: "line", from: p, to: list[(i + 1) % list.length] }));
const rect = (x0: number, y0: number, x1: number, y1: number) => pts([[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
/** Seen from the front: x to the right, z up. */
const front = (y: number) => ({ origin: [0, y, 0], normal: [0, -1, 0], xDir: [1, 0, 0] });
const pin = { id: "pin", type: "circle", center: [0, 88], radius: 3 };
const pad = (item: PartId, title: string, elements: unknown[], plane: unknown, length: number, more = {}) => call("feature.add", { item, itemTitle: PARTS[item].title, project: ID, feature: { feature: "pad", title, sketch: { title, plane, elements }, length }, ...more });
// Each is modelled where it sits when put together, seen from the front.
const stand = (await pad("knob-arm-stand", "Post", [...pts([[-14, 0], [14, 0], [12, 100], [-12, 100]]), pin], front(0), 10)).body;
await pad("knob-arm-stand", "Foot", rect(-40, -40, 100, 30), { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, 8, { body: stand.id });
await pad("knob-arm-stand", "Seat", pts([[-9, 69], [6.25, 69], [6.25, 72], [-6.25, 72], [-6.25, 95.2], [-9, 95.2]]), front(22), 22, { body: stand.id });
await pad("knob-arm-arm", "Arm", [...pts([[-12, 80], [44, 80], [44, 72], [74, 72], [74, 76], [48, 76], [48, 96], [-12, 96]]), pin], front(-10), 8);
await pad("knob-arm-weight", "Weight", rect(48, 76, 72, 100), front(-10), 24);
await pad("knob-arm-servo", "Servo", rect(-6.25, 72, 6.25, 95.2), front(22), 22);
const parts = Object.keys(PARTS) as PartId[];
for (const item of parts.filter((p) => p !== "knob-arm-servo")) await call("params.set", { item, material: "aluminium" });
await call("assembly.create", { title: "Knob arm", id: ID, project: ID, parts: parts.map((item) => ({ item })) });
const asm = await call("assembly.get", { item: ID }), [a, b, c, d] = asm.instances.map((i: { id: string }) => i.id);
console.log(asm.instances.map((i: { id: string; view: { bodies: { refs: { name: string }[] }[] } }) => `${i.id}: ${i.view.bodies.flatMap((x) => x.refs.map((r) => r.name)).join(", ")}`).join("\n"));
const add = (mate: unknown) => call("mate.add", { assembly: ID, mate });
await add({ mate: "ground", title: "Stand stays", a: { instance: a, ref: "Post start face" } });
// While the parts are put together the arm is held level, as the servo's 0° has it; then it is left free to turn.
await add({ mate: "distance", title: "Level", a: { instance: b, ref: "Arm side a" }, b: { instance: a, ref: "Foot end face" }, offset: 72 });
await add({ mate: "concentric", title: "Servo's shaft", a: { instance: b, ref: "Arm side pin" }, b: { instance: a, ref: "Post side pin" } });
await add({ mate: "coincident", title: "Arm on the post", a: { instance: b, ref: "Arm start face" }, b: { instance: a, ref: "Post end face" } });
await add({ mate: "coincident", title: "Weight on its shelf", a: { instance: c, ref: "Weight side a" }, b: { instance: b, ref: "Arm side e" } });
await add({ mate: "coincident", title: "Weight against the arm", a: { instance: c, ref: "Weight side d" }, b: { instance: b, ref: "Arm side f" } });
await add({ mate: "coincident", title: "Weight flush with the arm", a: { instance: c, ref: "Weight start face" }, b: { instance: b, ref: "Arm start face" }, flip: true });
await add({ mate: "coincident", title: "Servo behind the post", a: { instance: d, ref: "Servo end face" }, b: { instance: a, ref: "Post start face" } });
await add({ mate: "coincident", title: "Servo on its seat", a: { instance: d, ref: "Servo side a" }, b: { instance: a, ref: "Seat side c" } });
await add({ mate: "coincident", title: "Servo against the seat's side", a: { instance: d, ref: "Servo side d" }, b: { instance: a, ref: "Seat side d" } });
await call("mate.remove", { assembly: ID, mate: "Level" });
for (const { id, transform: { translate, rotate } } of (await call("assembly.get", { item: ID })).instances) if (Math.hypot(...translate, ...rotate.slice(0, 3)) > 1e-6) throw new Error(`${id} isn't where it was modelled: ${translate}; ${rotate}`);
const v = await call("motion.set", { item: ID, seconds: 4, mass: { part: c, grams: 50, from: "chosen for this example" } });
console.log(v.text);
if (v.blocked.length || v.joints.length !== 1) throw new Error("the example can't run, or has other joints than the servo's");
// The joint turns its plus way as the arm goes up, away from the foot; the servo's angle rises with it.
writeFileSync(join(here, "arm.json"), `${JSON.stringify({ servo: "M1", joint: v.joints[0].id, zero: 0, way: 1 }, null, 2)}\n`);
const project = join(tmp[0]!, "projects", ID);
for (const d of ["views", "parts"]) rmSync(join(here, d), { recursive: true, force: true });
cpSync(join(project, ID, "views", "assembly"), join(here, "views", "assembly"), { recursive: true });
for (const p of parts) {
  cpSync(join(project, p), join(here, "parts", p), { recursive: true });
  const readme = join(here, "parts", p, "README.md");
  writeFileSync(readme, cellReadmeText(readCellReadme(readFileSync(readme, "utf8"))!.meta, `# ${PARTS[p].title}\n\n${PARTS[p].about}\n`));
}
for (const f of readdirSync(here, { recursive: true, withFileTypes: true })) if (f.isFile() && readFileSync(join(f.parentPath, f.name), "latin1").includes(homedir())) throw new Error(`${f.name} names this computer's home folder: don't commit it`);
s.close();
serverEngine().close();
http.close();
for (const d of tmp) rmSync(d, { recursive: true, force: true });
process.exit(0);
