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
import { type Connect, draw, wrongOn } from "../../../scripts/hobby-parts/kit.ts";
import { alongX, box, circle, poly, rect as rectAt, top, type V } from "../../../scripts/hobby-parts/shapes.ts";

const ID = "knob-arm", here = import.meta.dirname;
/** The parts' cells: their titles and what their READMEs say. */
const PARTS = {
  "knob-arm-stand": { title: "Stand", about: "The post and the foot of the example Knob arm. The servo sits in the post's window, held by its two ears." },
  "knob-arm-arm": { title: "Arm", about: "What the servo turns in the example Knob arm. It carries the weight on its shelf." },
  "knob-arm-weight": { title: "Weight", about: "The weight on the arm of the example Knob arm. What it weighs there, 50 g, is said in Knob arm's Motion, not worked out from this shape." },
  "knob-arm-servo": { title: "Servo", about: `A small servo of the size of a Feetech FS90, for the example Knob arm: M1 of its schematic, on the breadboard and in the assembly. \`views/3d/connect.json\` says where its three wires go and what turns.

**From its data sheet** (Feetech FS90, specification V1.0): the case, 23.2 x 12.5 x 22 mm.

**Chosen for looks,** since the sheet's sizes say nothing of it: the ears and their holes, where the shaft is, the gear cover, the horn, the cable (cut short) and its plug, the colours of the three wires. Measure your own servo before you make a stand for it.` },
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
// The stand, the arm and the weight are modelled where they sit when put together, seen from the front; the servo as it lies
// on a table, its shaft up, as every part of a breadboard is.
const POST = 6, CY = 6.25, SX = 16, SHAFT = 88;
/** Heights on the post of what is along the servo's case. */
const up = (x: number) => SHAFT + SX - x;
const window_ = pts([[-6.45, up(23.4)], [6.45, up(23.4)], [6.45, up(-0.2)], [-6.45, up(-0.2)]]).map((e) => ({ ...e, id: `w${e.id}` }));
const EARS = [-2.4, 25.6], screws = EARS.map((x, i) => ({ id: `screw${i + 1}`, type: "circle", center: [0, up(x)], radius: 1 }));
const stand = (await pad("knob-arm-stand", "Post", [...rect(-14, 0, 14, 114), ...window_, ...screws], front(0), POST)).body;
await pad("knob-arm-stand", "Foot", rect(-40, -40, 100, 30), { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, 8, { body: stand.id });
await pad("knob-arm-arm", "Arm", [...pts([[-12, 80], [44, 80], [44, 72], [74, 72], [74, 76], [48, 76], [48, 96], [-12, 96]]), pin], front(-10), 8);
await pad("knob-arm-weight", "Weight", rect(48, 76, 72, 100), front(-10), 24);
const PITCH = 2.54, MOUTH = 70, UP: V = [0, 0, 1], HORN = 26.3;
const lead = (y: number, colour: string, title: string) => ({ title, colour, steps: [{ title, pad: alongX(23.2), draw: circle("w", y, 1.3, 1.2), h: 32.9 }] });
const servo = await draw((m, p) => s.call(m as never, p as never), "knob-arm-servo", {
  name: "Servo",
  bodies: [
    { title: "Case", colour: "#2f62b5", steps: [
      { title: "Case", pad: top(0), draw: box("c", 0, 0, 23.2, 12.5), h: 22 },
      { title: "Ears", pad: top(15.8), draw: box("e", -4.6, 0, 27.8, 12.5), h: 2.2 },
      { title: "Ear holes", cut: top(18), draw: EARS.flatMap((x, i) => circle(`h${i + 1}`, x, CY, 2)), h: 2.2 },
      { title: "Gear cover", pad: top(22), draw: circle("g", SX, CY, 11.6), h: 2 },
    ] },
    { title: "Shaft", colour: "#efebd9", steps: [{ title: "Shaft", pad: top(24), draw: circle("s", SX, CY, 4.6), h: HORN - 24 }] },
    // At 0 degrees it points the way the arm does.
    { title: "Horn", colour: "#fbeecb", steps: [
      { title: "Horn", pad: top(HORN), draw: poly("a", [[SX - 3.4, CY - 2.5], [SX + 3.4, CY - 2.5], [SX + 3.4, CY], [SX + 1.9, CY + 15], [SX + 1, CY + 16], [SX - 1, CY + 16], [SX - 1.9, CY + 15], [SX - 3.4, CY]]), h: 1.7 },
      { title: "Horn holes", cut: top(HORN + 1.7), draw: [7, 10, 13].flatMap((y, i) => circle(`h${i}`, SX, CY + y, 1)), h: 1.7 },
    ] },
    lead(CY + PITCH / 2, "#e0862a", "Signal lead"), lead(CY, "#c8402f", "Plus lead"), lead(CY - PITCH / 2, "#6b4430", "Minus lead"),
    { title: "Plug", colour: "#1b1c1f", steps: [
      { title: "Plug", pad: top(0), draw: box("p", 56, CY - 3.9, MOUTH, CY + 3.9), h: 2.6 },
      { title: "Contacts", cut: alongX(MOUTH), draw: [-1, 0, 1].flatMap((i) => rectAt(`k${i + 1}`, CY + i * PITCH, 1.3, 0.9, 0.9)), h: 4 },
    ] },
  ],
  connect: (b): Connect => ({
    schemaVersion: 1,
    points: Object.fromEntries([["PWM", 1], ["+", 0], ["-", -1]].map(([n, i]) => [n, { at: [MOUTH, +(CY + Number(i) * PITCH).toFixed(3), 1.3] as V, out: [1, 0, 0] as V }])),
    moving: [{ body: b("Horn"), kind: "turn", origin: [SX, CY, HORN], axis: UP, from: 0, to: 180 }],
  }),
}, { itemTitle: PARTS["knob-arm-servo"].title, project: ID });
const parts = Object.keys(PARTS) as PartId[];
for (const item of parts.filter((p) => p !== "knob-arm-servo")) await call("params.set", { item, material: "aluminium" });
await call("assembly.create", { title: "Knob arm", id: ID, project: ID, parts: parts.map((item) => ({ item })) });
const asm = await call("assembly.get", { item: ID }), [a, b, c, d] = asm.instances.map((i: { id: string }) => i.id);
console.log(asm.instances.map((i: { id: string; view: { bodies: { refs: { name: string }[] }[] } }) => `${i.id}: ${i.view.bodies.flatMap((x) => x.refs.map((r) => r.name)).join(", ")}`).join("\n"));
const add = async (mate: { title: string }) => { const r = await call("mate.add", { assembly: ID, mate }); console.log(`${mate.title}: ${String(r.text ?? "").split("\n")[0]}`); return r; };
await add({ mate: "ground", title: "Stand stays", a: { instance: a, ref: "Post start face" } });
// While the parts are put together the arm is held level, as the servo's 0° has it; then it is left free to turn.
await add({ mate: "distance", title: "Level", a: { instance: b, ref: "Arm side a" }, b: { instance: a, ref: "Foot end face" }, offset: 72 });
// The servo first: its ears on the post, a screw through each. The arm then sits on its horn.
await add({ mate: "coincident", title: "Servo's ears on the post", a: { instance: d, ref: "Ears end face" }, b: { instance: a, ref: "Post start face" } });
// The ears' holes are cut downwards, so their axes look the other way than the post's: flipped.
// Upright before the screws, or the solver stops with it lying across the post; taken away again, the screws hold it.
await add({ mate: "distance", title: "Upright", a: { instance: d, ref: "Case side c2" }, b: { instance: a, ref: "Foot end face" }, offset: +(up(23.2) - 8).toFixed(3), flip: false });
for (const [i, title] of [[1, "Upper screw"], [2, "Lower screw"]] as const) await add({ mate: "concentric", title, a: { instance: d, ref: `Ear holes side h${i}` }, b: { instance: a, ref: `Post side screw${i}` }, flip: true });
await add({ mate: "concentric", title: "Servo's shaft", a: { instance: b, ref: "Arm side pin" }, b: { instance: d, ref: "Shaft side s" } });
await add({ mate: "coincident", title: "Arm on the servo's horn", a: { instance: b, ref: "Arm start face" }, b: { instance: d, ref: "Horn end face" } });
await add({ mate: "coincident", title: "Weight on its shelf", a: { instance: c, ref: "Weight side a" }, b: { instance: b, ref: "Arm side e" } });
await add({ mate: "coincident", title: "Weight against the arm", a: { instance: c, ref: "Weight side d" }, b: { instance: b, ref: "Arm side f" } });
await add({ mate: "coincident", title: "Weight flush with the arm", a: { instance: c, ref: "Weight start face" }, b: { instance: b, ref: "Arm start face" }, flip: true });
for (const mate of ["Level", "Upright"]) await call("mate.remove", { assembly: ID, mate });
const placed = (await call("assembly.get", { item: ID })).instances;
console.log(JSON.stringify(placed.map((i: { id: string; transform: unknown }) => [i.id, i.transform])));
for (const { id, transform: { translate, rotate } } of placed) if (id !== d && Math.hypot(...translate, ...rotate.slice(0, 3)) > 1e-6) throw new Error(`${id} isn't where it was modelled: ${translate}; ${rotate}`);
const v = await call("motion.set", { item: ID, seconds: 4, mass: { part: c, grams: 50, from: "chosen for this example" } });
console.log(v.text);
if (v.blocked.length || v.joints.length !== 1) throw new Error("the example can't run, or has other joints than the servo's");
// The joint turns its plus way as the arm goes up, away from the foot; the servo's angle rises with it.
writeFileSync(join(here, "arm.json"), `${JSON.stringify({ servo: "M1", joint: v.joints[0].id, zero: 0, way: 1 }, null, 2)}\n`);
// M1 of the schematic is this servo, and the breadboard stands to the left of the foot, 15 mm clear of it.
writeFileSync(join(here, "place.json"), `${JSON.stringify({ schemaVersion: 1, at: [-230, -30, 0], turn: 0, parts: { M1: { instance: d } } }, null, 1)}\n`);
const project = join(tmp[0]!, "projects", ID), shape = join(project, "knob-arm-servo.cell", "views", "3d");
writeFileSync(join(shape, "connect.json"), `${JSON.stringify(servo.connect, null, 1).replace(/\[\s+([^\][]*?)\s+\]/g, (_, x: string) => `[${x.replace(/\s+/g, " ")}]`)}\n`);
const wrong = wrongOn(join(shape, "derived"), servo.connect);
if (wrong.length) throw new Error(`a wire can't go where the servo says: ${wrong.join("; ")}`);
for (const d of ["views", "parts"]) rmSync(join(here, d), { recursive: true, force: true });
cpSync(join(project, `${ID}.cell`, "views", "assembly"), join(here, "views", "assembly"), { recursive: true });
for (const p of parts) {
  cpSync(join(project, `${p}.cell`), join(here, "parts", p), { recursive: true });
  const readme = join(here, "parts", p, "README.md");
  writeFileSync(readme, cellReadmeText(readCellReadme(readFileSync(readme, "utf8"))!.meta, `# ${PARTS[p].title}\n\n${PARTS[p].about}\n`));
}
for (const f of readdirSync(here, { recursive: true, withFileTypes: true })) if (f.isFile() && readFileSync(join(f.parentPath, f.name), "latin1").includes(homedir())) throw new Error(`${f.name} names this computer's home folder: don't commit it`);
s.close();
serverEngine().close();
http.close();
for (const d of tmp) rmSync(d, { recursive: true, force: true });
process.exit(0);
