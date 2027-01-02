/** Examples (Q0062) through the command API: added whole, once, and never over what a person changed. */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, type CodeJson, connectSession, FIRMWARE_FIELD, runErc } from "@zhinu/core";
import { importKicadSchematic } from "@zhinu/kicad-io";
import { afterAll, beforeAll, expect, it } from "vitest";
import { readCellReadme } from "@zhinu/kb";
import { addExample, exampleContents, putWiring, shippedHash } from "./examples.ts";
import { says } from "./example-versions.ts";
import { serve } from "./index.ts";

const tmp = [mkdtempSync(join(tmpdir(), "zhinu-ws-")), mkdtempSync(join(tmpdir(), "zhinu-cfg-")), mkdtempSync(join(tmpdir(), "zhinu-cache-"))];
const WS = tmp[0]!;
process.env.ZHINU_KB = WS;
process.env.ZHINU_CONFIG_DIR = tmp[1];
process.env.ZHINU_CACHE_DIR = tmp[2];
process.env.ZHINU_FEATURES = "core";
process.env.ARDUINO_PACKAGES = join(WS, "none"); // no Arduino core here
const FIXTURES = join(import.meta.dirname, "../../../fixtures");
const ben: Actor = { kind: "human", id: "Ben" };

let url = "";
let close: () => void;
beforeAll(async () => {
  // No test designs and no demos: an installed copy.
  const http = await serve(0, {});
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => {
  close();
  for (const d of tmp) rmSync(d, { recursive: true, force: true });
});

it("an example's kept breadboard goes into the breadboard view, which doesn't make the cell an assembly", () => {
  const views = join(WS, "putting-wiring");
  writeFileSync(join(WS, "an-example.json"), "{}");
  putWiring(join(WS, "none.json"), views);
  expect(existsSync(views)).toBe(false);
  putWiring(join(WS, "an-example.json"), views);
  expect(readdirSync(views, { recursive: true })).toEqual(["breadboard", join("breadboard", "wiring.json")]);
});

it("two additions at once make one cell (review 14)", { timeout: 60_000 }, async () => {
  const a = await connectSession(url, ben, WebSocket as never), b = await connectSession(url, { kind: "human", id: "Mei" }, WebSocket as never);
  try {
    const both = await Promise.all([a.call("examples.add", { id: "knob-servo" }), a.call("examples.add", { id: "knob-servo" }), b.call("examples.add", { id: "knob-servo" })]);
    expect(both.map((x) => x.designId)).toEqual(Array(3).fill("knob-servo"));
    expect(both.filter((x) => x.made)).toHaveLength(1);
    expect(existsSync(join(WS, "projects/knob-servo-2"))).toBe(false);
  } finally {
    a.close();
    b.close();
  }
});

it("the knob dimmer is added whole, opens, and a second time gives back the same cell with the person's changes", { timeout: 60_000 }, async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  try {
    expect((await s.call("examples.list", {})).examples).toMatchObject([{ id: "blink", title: "Blink", from: "fixture/blink" }, { id: "knob-dimmer", title: "Knob dimmer", from: "fixture/knob_dimmer" }, { id: "knob-servo", title: "Knob servo", from: "fixture/knob_servo" }, { id: "knob-arm", title: "Knob arm", from: "fixture/knob_arm" }, { id: "knob-motor", title: "Knob motor", from: "fixture/knob_motor" }, { id: "thermometer", from: "fixture/uno_tmp36" }, { id: "distance-meter", from: "fixture/uno_hcsr04" }, { id: "room-climate", from: "fixture/uno_dht22" }, { id: "display", title: "Display", from: "fixture/uno_lcd" }, { id: "oled", title: "OLED", from: "fixture/uno_oled" }, { id: "pico-button", title: "Pico button", from: "fixture/pico_button" }]);
    const r = await s.call("examples.add", { id: "knob-dimmer" });
    expect(r).toEqual({ designId: "knob-dimmer", made: true });
    const cell = join(WS, "projects/knob-dimmer.cell");
    const at = (p: string) => join(cell, p);
    expect(readFileSync(at("README.md"), "utf8")).toMatch(/example: knob-dimmer[\s\S]*A knob dims an LED/);

    // The program, with the part it runs on.
    expect(readFileSync(at("views/code/knob-dimmer/knob-dimmer.ino"), "utf8")).toBe(readFileSync(join(FIXTURES, "firmware/knob-dimmer.ino"), "utf8"));
    const code = JSON.parse(readFileSync(at("views/code/knob-dimmer/code.json"), "utf8")) as CodeJson;
    expect(code).toMatchObject({ schemaVersion: 3, target: "uno", main: "knob-dimmer.ino" });
    expect(existsSync(at("views/simulation/firmware/knob-dimmer.hex"))).toBe(true);

    // It opens from the knowledge base alone, and the firmware is on A1.
    await s.call("cell.open", { id: r.designId });
    const p = (await s.call("state.get", {}))!.project;
    const a1 = Object.values(p.sheets).flatMap((d) => d.symbols).find((x) => x.annotations[0]?.reference === "A1")!;
    expect(a1.uuid).toBe(code.part);
    expect(a1.fields[FIRMWARE_FIELD]).toBe("knob-dimmer.hex");
    expect((await s.call("sim.part", { symbol: a1.uuid })).firmware).toMatchObject({ file: "knob-dimmer.hex" });
    expect((await s.call("sim.part", { symbol: a1.uuid })).firmware!.error).toBeUndefined();

    // It ships built: the build and the summary are of this source, and it runs with no compiler on the computer.
    const prog = (await s.call("code.list", {})).programs[0]!;
    expect(prog).toMatchObject({ name: "knob-dimmer", ref: "A1", buildState: "current" });
    expect(prog.code.summary).toMatchObject({ sourceHash: prog.sourceHash, by: { kind: "agent" } });
    expect(prog.pins.find((x) => x.pin === "D7")).toMatchObject({ verdict: "check" });
    expect(readFileSync(at("views/simulation/firmware/knob-dimmer.hex"), "utf8")).toBe(readFileSync(at("views/code/knob-dimmer/build/knob-dimmer.hex"), "utf8"));
    expect(readFileSync(at("views/code/knob-dimmer/build/knob-dimmer.elf"), "latin1")).not.toContain(homedir());
    const live = await s.call("live.start", { program: "knob-dimmer", paused: true });
    expect(live).toMatchObject({ status: "paused", at: { file: "knob-dimmer.ino" } });
    await s.call("live.do", { do: "stop" });

    writeFileSync(at("views/code/knob-dimmer/knob-dimmer.ino"), "// mine\n");
    expect(await s.call("examples.add", { id: "knob-dimmer" })).toEqual({ designId: "knob-dimmer", made: false });
    expect(readFileSync(at("views/code/knob-dimmer/knob-dimmer.ino"), "utf8")).toBe("// mine\n");
    expect((await s.call("examples.list", {})).examples.find((x) => x.id === "knob-dimmer")!.cell).toBe("knob-dimmer");
    // Zhinü also offers what opens in Niulang, but not where Niulang is off, as here (on: kb-niulang/src/servo-arms.test.ts).
    expect((await s.call("examples.list", { app: "zhinu" })).examples.filter((x) => x.kind)).toEqual([]);
    await expect(s.call("examples.add", { id: "../firmware" })).rejects.toThrow(/No example/);
  } finally {
    s.close();
  }
});

it("the display comes built, and its text is on the glass while it runs", { timeout: 60_000 }, async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  try {
    const { designId } = await s.call("examples.add", { id: "display" });
    await s.call("cell.open", { id: designId });
    const p = (await s.call("code.list", {})).programs[0]!;
    expect(p).toMatchObject({ name: "display", ref: "A1", buildState: "current", code: { summary: { sourceHash: p.sourceHash } } });
    // The source names each pin plainly, so the pin table finds all six.
    expect(p.pins.filter((x) => /^D\d/.test(x.pin)).map((x) => [x.pin, x.verdict]).sort()).toEqual(["D11", "D12", "D2", "D3", "D4", "D5"].map((x) => [x, "match"]));
    await s.call("live.start", { program: "display" });
    const lines = async () => (await s.call("live.state", {})).state?.parts["DS1"]?.device?.display?.lines ?? [];
    await expect.poll(async () => (await lines())[0], { timeout: 30_000 }).toMatch(/^Hello, Qixi/);
    await expect.poll(async () => (await lines())[1], { timeout: 30_000 }).toMatch(/^up 0[1-9] s$/);
    await s.call("live.do", { do: "stop" });
  } finally {
    s.close();
  }
});

it("the OLED comes built, and shows its picture (batch 49 item 3)", { timeout: 60_000 }, async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  try {
    const { designId } = await s.call("examples.add", { id: "oled" });
    await s.call("cell.open", { id: designId });
    const p = (await s.call("code.list", {})).programs[0]!;
    expect(p).toMatchObject({ name: "oled", ref: "A1", buildState: "current", code: { summary: { sourceHash: p.sourceHash } } });
    expect(p.pins.filter((x) => /^A[45]$/.test(x.pin)).map((x) => [x.pin, x.verdict]).sort()).toEqual([["A4", "match"], ["A5", "match"]]);
    await s.call("live.start", { program: "oled" });
    // Its frame: the first row is all dots.
    await expect.poll(async () => (await s.call("live.state", {})).state?.parts["DS1"]?.device?.display?.dots.slice(0, 32), { timeout: 30_000 }).toBe("f".repeat(32));
    await s.call("live.do", { do: "stop" });
  } finally { s.close(); }
});

it("the Pico's button example comes built for a Pico, and plays with no Arduino tools: held down, the LED is on (batch 49 item 3)", { timeout: 60_000 }, async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  try {
    const { designId } = await s.call("examples.add", { id: "pico-button" });
    await s.call("cell.open", { id: designId });
    const p = (await s.call("code.list", {})).programs[0]!, views = join(WS, "projects/pico-button.cell/views");
    expect(p).toMatchObject({ name: "pico-button", ref: "A1", buildState: "current", code: { target: "pico", summary: { sourceHash: p.sourceHash } } });
    expect(p.pins.filter((x) => ["GP2", "GP16"].includes(x.pin)).map((x) => [x.pin, x.verdict]).sort()).toEqual([["GP16", "match"], ["GP2", "match"]]);
    expect(readFileSync(join(views, "code/pico-button/build/pico-button.elf"), "latin1")).not.toContain(homedir());
    expect(existsSync(join(views, "simulation/firmware"))).toBe(false); // an Uno's in full SPICE
    await s.call("live.start", { program: "pico-button" });
    await expect.poll(async () => (await s.call("live.state", {})).state?.status, { timeout: 30_000 }).toBe("playing");
    const amps = async () => (await s.call("live.state", {})).state?.parts["D1"]?.amps ?? 0;
    expect(await amps()).toBeLessThan(1e-5);
    await s.call("live.input", { ref: "SW1", input: { kind: "pressed", value: true } });
    await expect.poll(amps, { timeout: 20_000 }).toBeGreaterThan(0.002);
    await s.call("live.input", { ref: "SW1", input: { kind: "pressed", value: false } });
    await expect.poll(amps, { timeout: 20_000 }).toBeLessThan(1e-5);
    await s.call("live.do", { do: "stop" });
  } finally { s.close(); }
});

it("each example's number belongs to what it is now (batch 49 item 4)", () => {
  const noted = JSON.parse(readFileSync(join(FIXTURES, "examples/versions.json"), "utf8")) as Record<string, { version: number; content: string }>;
  // An example changed: node fixtures/examples/versions.ts gives it its next number, so older copies can say so.
  expect(Object.fromEntries(Object.entries(noted).map(([id, x]) => [id, x.content]))).toEqual(exampleContents());
});

it("what an example ships built is what its record is about: the bytes, and the source they were made from", () => {
  let seen = 0;
  for (const id of readdirSync(join(FIXTURES, "examples"))) {
    const dir = join(FIXTURES, "examples", id), file = join(dir, "program.json");
    if (!existsSync(file)) continue;
    const { build, built, summary } = JSON.parse(readFileSync(file, "utf8")) as { build?: { sourceHash: string }; built?: Record<string, string>; summary: { sourceHash: string } };
    // Another build's file, or one built by hand: node fixtures/examples/build.ts <id> writes both.
    const here = existsSync(join(dir, "built")) ? Object.fromEntries(readdirSync(join(dir, "built")).sort().map((f) => [f, createHash("sha256").update(readFileSync(join(dir, "built", f))).digest("hex")])) : undefined;
    expect(built, id).toEqual(here);
    if (here) expect(build!.sourceHash, id).toBe(shippedHash(id));
    expect(summary.sourceHash, id).toBe(shippedHash(id));
    if (here) seen++;
  }
  expect(seen).toBeGreaterThan(6);
});

it("a copy without a number that a migration wrote again is as it was: not \"you changed it\"", { timeout: 60_000 }, async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  try {
    const { item } = await s.call("examples.add", { id: "swing-arm" }), project = join(WS, "projects/swing-arm"), readme = join(project, "swing-arm.cell/README.md");
    writeFileSync(readme, readFileSync(readme, "utf8").replace(/^exampleVersion: .*\n/m, ""));
    // As a format's next step leaves files: another schemaVersion, keys and lines in another order, other spaces.
    const turned = (v: unknown): unknown => Array.isArray(v) ? v.map(turned) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, k === "schemaVersion" ? 99 : turned(x)])) : v;
    const files = readdirSync(project, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && /\.jsonl?$/.test(e.name)).map((e) => join(e.parentPath, e.name));
    expect(files.length).toBeGreaterThan(2);
    for (const f of files) {
      const text = readFileSync(f, "utf8");
      writeFileSync(f, f.endsWith("l") ? `${text.trim().split("\n").reverse().map((l) => JSON.stringify(turned(JSON.parse(l)))).join("\n")}\n` : JSON.stringify(turned(JSON.parse(text))));
    }
    expect(await s.call("examples.newer", { cell: item! })).toEqual({});
    // Niulang's list names the cells to ask that of; the others are never asked about.
    const listed = (await s.call("examples.list", { app: "niulang" })).examples;
    expect(listed.filter((x) => x.cells?.includes(item!))).toHaveLength(1);
    expect((await s.call("examples.list", { app: "zhinu" })).examples.some((x) => x.cells)).toBe(false);
    // One number changed is a change.
    const motion = join(project, "swing-arm.cell/views/assembly/motion.json");
    writeFileSync(motion, readFileSync(motion, "utf8").replace('"limit":200', '"limit":201'));
    expect((await s.call("examples.newer", { cell: item! })).newer).toMatchObject({ text: expect.stringContaining("it was changed here, or the example was updated") as string });
    rmSync(project, { recursive: true });
  } finally { s.close(); }
});

it("a breadboard or a pin moved in the assembly is a change; the day a file was written is none", { timeout: 60_000 }, async () => {
  const place = JSON.parse(readFileSync(join(FIXTURES, "examples/knob-arm/place.json"), "utf8")) as { at: number[] };
  expect(place.at).toHaveLength(3);
  expect(says("place.json", JSON.stringify(place))).not.toBe(says("place.json", JSON.stringify({ ...place, at: [place.at[0]! + 1, ...place.at.slice(1)] })));
  for (const f of ["a.json", "a.jsonl"]) {
    const of = (o: object) => says(f, JSON.stringify({ x: 1, prov: o }));
    expect(of({ at: "2026-12-25T11:19:41.173Z" })).toBe(of({ at: "2027-01-02T00:00:00Z" }));
    expect(of({ at: "left" })).not.toBe(of({ at: "right" }));
  }
  const s = await connectSession(url, ben, WebSocket as never);
  try {
    for (const p of readdirSync(join(WS, "projects")).filter((x) => x.startsWith("knob-arm"))) rmSync(join(WS, "projects", p), { recursive: true });
    const { designId } = await s.call("examples.add", { id: "knob-arm" }), project = join(WS, "projects/knob-arm"), readme = join(project, "knob-arm.cell/README.md");
    writeFileSync(readme, readFileSync(readme, "utf8").replace(/^exampleVersion: .*\n/m, ""));
    await s.call("cell.open", { id: designId });
    expect(await s.call("examples.newer", {})).toEqual({});
    for (const f of ["knob-arm.cell/views/breadboard/place.json", "knob-arm-servo.cell/views/3d/connect.json"]) {
      const was = readFileSync(join(project, f), "utf8"), moved = was.replace(/("at":\s*\[\s*)(-?[\d.]+)/, (_, a: string, n: string) => `${a}${Number(n) + 1}`);
      expect(moved, f).not.toBe(was);
      writeFileSync(join(project, f), moved);
      expect((await s.call("examples.newer", {})).newer, f).toMatchObject({ id: "knob-arm" });
      writeFileSync(join(project, f), was);
    }
    expect(await s.call("examples.newer", {})).toEqual({});
  } finally {
    s.close();
    rmSync(join(WS, "projects/knob-arm"), { recursive: true, force: true });
  }
});

it("an older copy of an example says so, the new one comes beside it, and the old one keeps every byte (batch 49 item 4)", { timeout: 60_000 }, async () => {
  const s = await connectSession(url, ben, WebSocket as never), mei = await connectSession(url, { kind: "human", id: "Mei" }, WebSocket as never);
  const bytes = (dir: string) => Object.fromEntries(readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => [join(e.parentPath, e.name), readFileSync(join(e.parentPath, e.name), "base64")]).sort());
  try {
    const { designId: old } = await s.call("examples.add", { id: "distance-meter" });
    await s.call("cell.open", { id: old });
    const cell = join(WS, "projects/distance-meter.cell"), readme = join(cell, "README.md"), fresh = readFileSync(readme, "utf8");
    expect(fresh).toMatch(/^exampleVersion: \d+$/m);
    expect(await s.call("examples.newer", {})).toEqual({});
    // Added before a copy had a number, and as today's: nothing to say.
    writeFileSync(readme, fresh.replace(/^exampleVersion: .*\n/m, ""));
    expect(await s.call("examples.newer", {})).toEqual({});
    // Changed, by the person or in Qixi: which can't be known, so it isn't said.
    const ino = join(cell, "views/code/distance-meter/hc-sr04.ino");
    writeFileSync(ino, `${readFileSync(ino, "utf8")}// mine\n`);
    expect((await s.call("examples.newer", {})).newer).toMatchObject({ id: "distance-meter", key: expect.stringMatching(/^[0-9a-f]+\/distance-meter$/) as string, text: "This Distance meter is different from Qixi's example: it was changed here, or the example was updated." });
    // With a number below today's it is certain. (0.5: today's may be the first.)
    writeFileSync(readme, fresh.replace(/^exampleVersion: .*$/m, "exampleVersion: 0.5").replace("title: Distance meter", "title: Garage"));
    const { newer } = await s.call("examples.newer", {});
    expect(newer).toMatchObject({ text: "Qixi's example Distance meter was updated after this one was added." });
    expect(newer!.have).toBeUndefined();

    const before = bytes(join(WS, "projects/distance-meter.cell"));
    expect(await s.call("examples.add", { id: "distance-meter" })).toEqual({ designId: old, made: false }); // the menu opens what is there
    // A double click makes one.
    const two = await Promise.all([s.call("examples.add", { id: "distance-meter", another: true }), s.call("examples.add", { id: "distance-meter", another: true })]);
    expect(two.map((x) => x.designId)).toEqual(["distance-meter-2", "distance-meter-2"]);
    expect(two.filter((x) => x.made)).toHaveLength(1);
    expect(bytes(join(WS, "projects/distance-meter.cell"))).toEqual(before);
    expect(readCellReadme(readFileSync(join(WS, "projects/distance-meter-2.cell/README.md"), "utf8"))!.meta).toMatchObject({ id: "distance-meter-2", title: "Distance meter 2", example: "distance-meter", exampleVersion: expect.anything() as string });
    // The menu now opens the new one, and the old one's line leads there too.
    expect((await s.call("examples.add", { id: "distance-meter" })).designId).toBe("distance-meter-2");
    expect((await s.call("examples.add", { id: "distance-meter", another: true }))).toEqual({ designId: "distance-meter-2", made: false });
    expect((await s.call("examples.newer", {})).newer).toMatchObject({ have: true });
    await s.call("cell.open", { id: "my/distance-meter-2" });
    expect(await s.call("examples.newer", {})).toEqual({});

    // Put away: gone for this person, for this version.
    await s.call("cell.open", { id: old });
    await s.call("prefs.set", { prefs: { exampleNews: { [newer!.key]: newer!.version } } });
    expect(await s.call("examples.newer", {})).toEqual({});
    expect((await mei.call("examples.newer", { cell: "distance-meter" })).newer).toMatchObject({ id: "distance-meter" });
    expect(await mei.call("examples.newer", { cell: "no-such-cell" })).toEqual({});
  } finally { s.close(); mei.close(); }
});

it("the knob servo comes with its source and summary, unbuilt, and says so when it is started", { timeout: 60_000 }, async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  try {
    const { designId } = await s.call("examples.add", { id: "knob-servo" });
    await s.call("cell.open", { id: designId });
    const p = (await s.call("code.list", {})).programs[0]!;
    expect(p).toMatchObject({ name: "knob-servo", ref: "A1", buildState: "none", code: { summary: { sourceHash: p.sourceHash } } });
    // Its pins are read from the source, the servo's through attach().
    expect(p.pins.filter((x) => ["A0", "D8", "D9"].includes(x.pin)).map((x) => [x.pin, x.verdict, x.net?.replace(/^\//, "")]).sort()).toEqual([["A0", "match", "KNOB"], ["D8", "match", "TONE"], ["D9", "match", "SERVO"]]);
    const { noBuild } = await s.call("code.list", {});
    await expect(s.call("live.start", { program: "knob-servo" })).rejects.toThrow(`knob-servo isn't built yet${noBuild ? `. ${noBuild}` : ": build it first"}`);
    const { parts } = await s.call("wiring.get", {});
    expect(parts.map((x) => x.kind)).toEqual(expect.arrayContaining(["servo", "buzzer", "pot"]));
    // Nothing of the Servo library comes with it.
    expect(existsSync(join(WS, "projects/knob-servo.cell/views/code/knob-servo/build"))).toBe(false);
  } finally {
    s.close();
  }
});

it("the knob arm brings its assembly and the parts it is made of, says which servo turns it (Q0066), and never goes over another project or cell", { timeout: 60_000 }, async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  try {
    mkdirSync(join(WS, "projects/knob-arm"), { recursive: true });
    await expect(s.call("examples.add", { id: "knob-arm" })).rejects.toThrow(/already a project folder "knob-arm"/);
    rmSync(join(WS, "projects/knob-arm"), { recursive: true });
    // A cell of a person's with the id of one of its parts: refused by name, and nothing of the example is left.
    const other = join(WS, "projects/other/my-own-stand.cell");
    mkdirSync(other, { recursive: true });
    writeFileSync(join(other, "README.md"), "---\nid: knob-arm-stand\nkind: cell\nschemaVersion: 3\ntitle: Mine\n---\n");
    await expect(s.call("examples.add", { id: "knob-arm" })).rejects.toThrow(/already a cell "knob-arm-stand" \(projects\/other\/my-own-stand\.cell\)/);
    expect(existsSync(join(WS, "projects/knob-arm"))).toBe(false);
    rmSync(join(WS, "projects/other"), { recursive: true });
    const { designId } = await s.call("examples.add", { id: "knob-arm" }), views = join(WS, "projects/knob-arm/knob-arm.cell/views");
    expect(designId).toBe("knob-arm");
    await s.call("cell.open", { id: designId });
    const m1 = Object.values((await s.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols).find((x) => x.annotations[0]?.reference === "M1")!;
    const { arms } = JSON.parse(readFileSync(join(views, "code/servo-arms.json"), "utf8"));
    expect(arms).toMatchObject([{ servo: m1.uuid, ref: "M1", assembly: "knob-arm" }]);
    // Its breadboard stands in the assembly, and M1 is the servo that holds the arm (batch 47 item 3).
    const board = await s.call("wiring.get", {}), servo = board.parts.find((x) => x.ref === "M1")!;
    expect(readFileSync(join(views, "assembly/assembly.jsonl"), "utf8")).toContain(`.${board.place!.parts["M1"]!.instance}","kind":"instance"`);
    expect(servo.shape).toMatchObject({ cell: "knob-arm-servo" });
    expect(board.notes.join()).not.toMatch(/assembly/);
    expect(readFileSync(join(views, "assembly/assembly.jsonl"), "utf8")).toContain(arms[0].joint);
    // What is assembled is a cell each, in the same project; the assembling cell has no solids of its own.
    const project = join(WS, "projects/knob-arm"), PARTS = ["knob-arm-arm", "knob-arm-servo", "knob-arm-stand", "knob-arm-weight"];
    expect(existsSync(join(views, "3d"))).toBe(false);
    expect(readdirSync(project).sort()).toEqual(["README.md", ...PARTS.map((p) => `${p}.cell`), "knob-arm.cell"].sort());
    for (const p of PARTS) {
      expect(readFileSync(join(project, `${p}.cell`, "README.md"), "utf8")).toMatch(new RegExp(`id: ${p}\n[\\s\\S]*example Knob arm`));
      expect(existsSync(join(project, `${p}.cell`, "views/3d/3d.jsonl"))).toBe(true);
    }
    const placed = readFileSync(join(views, "assembly/assembly.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { kind: string; cell?: string; body?: string }).filter((x) => x.kind === "instance");
    expect(placed.map((x) => x.cell).sort()).toEqual(PARTS);
    expect(placed.every((x) => x.body === undefined)).toBe(true);
    expect((await s.call("code.list", {})).programs[0]).toMatchObject({ name: "knob-arm", buildState: "none", code: { summary: { sourceHash: expect.any(String) } } });

    // Again: the same one, a changed part left as it is.
    writeFileSync(join(project, "knob-arm-arm.cell/README.md"), "mine");
    expect(await s.call("examples.add", { id: "knob-arm" })).toEqual({ designId, made: false });
    expect(readFileSync(join(project, "knob-arm-arm.cell/README.md"), "utf8")).toBe("mine");
    // One added before the parts were cells has none beside it: given back too, and nothing is put there.
    for (const p of PARTS) rmSync(join(project, `${p}.cell`), { recursive: true });
    expect(await s.call("examples.add", { id: "knob-arm" })).toEqual({ designId, made: false });
    expect(readdirSync(project).sort()).toEqual(["README.md", "knob-arm.cell"]);
  } finally { s.close(); }
});

it.each(["knob_dimmer", "knob_servo", "knob_arm", "uno_lcd", "uno_oled", "pico_button"])("the example %s's schematic is clean: ERC finds nothing in a person's first example", async (name) => {
  const p = await importKicadSchematic(`${name}.kicad_sch`, async (f) => readFileSync(join(FIXTURES, "kicad", name, f), "utf8"));
  expect(runErc(p).map((x) => x.message)).toEqual([]);
});

it("the arm on a motor is offered in Niulang only, copied whole, once, and never over another project (Niulang 0258)", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  try {
    expect((await s.call("examples.list", {})).examples.map((x) => x.id)).not.toContain("swing-arm");
    expect((await s.call("examples.list", { app: "niulang" })).examples).toContainEqual(expect.objectContaining({ id: "swing-arm", kind: "assembly" }));
    // The one with a walkthrough (Niulang 0260).
    expect(await s.call("examples.add", { id: "box-with-pins" })).toEqual({ designId: "", made: true, item: "box-with-pins" });
    expect(readFileSync(join(WS, "projects/box-with-pins/box-with-pins.cell/knowledge/answers.jsonl"), "utf8")).toContain('"kind":"assembly-walkthrough"');
    // One that moves in another assembly brings that one with it (Niulang 0270).
    expect(await s.call("examples.add", { id: "toy-car" })).toEqual({ designId: "", made: true, item: "toy-car" });
    expect(JSON.parse(readFileSync(join(WS, "projects/toy-car/toy-car.cell/views/assembly/motion.json"), "utf8"))).toMatchObject({ "motion-toy-car": { world: { assembly: "toy-car-yard" } } });
    expect(existsSync(join(WS, "projects/toy-car/toy-car-yard.cell/views/assembly/assembly.jsonl"))).toBe(true);
    expect(await s.call("examples.add", { id: "swing-arm" })).toEqual({ designId: "", made: true, item: "swing-arm" });
    const cell = join(WS, "projects/swing-arm/swing-arm.cell"), motion = join(cell, "views/assembly/motion.json");
    expect(JSON.parse(readFileSync(motion, "utf8"))).toMatchObject({ "motion-swing-arm": { kind: "motion", motors: [{ limit: 200 }] } });
    expect(readFileSync(join(cell, "README.md"), "utf8")).toContain("not a real motor");
    writeFileSync(motion, "{}");
    expect(await s.call("examples.add", { id: "swing-arm" })).toMatchObject({ made: false, item: "swing-arm" });
    expect(readFileSync(motion, "utf8")).toBe("{}");
    expect((await s.call("examples.list", { app: "niulang" })).examples.find((x) => x.id === "swing-arm")!.cell).toBe("swing-arm");
    rmSync(join(WS, "projects/swing-arm"), { recursive: true });
    mkdirSync(join(WS, "projects/swing-arm"), { recursive: true });
    await expect(s.call("examples.add", { id: "swing-arm" })).rejects.toThrow(/already a project folder/);
    // A person's own cell of the same name, in another project: refused, not a second cell with that id.
    mkdirSync(join(WS, "projects/clock/pendulum.cell"), { recursive: true });
    writeFileSync(join(WS, "projects/clock/pendulum.cell/README.md"), "---\nid: pendulum\nkind: cell\nschemaVersion: 3\ntitle: My pendulum\n---\n");
    await expect(s.call("examples.add", { id: "pendulum" })).rejects.toThrow(/already a cell "pendulum" \(projects\/clock\/pendulum\.cell\)/);
    expect(existsSync(join(WS, "projects/pendulum"))).toBe(false);
    rmSync(join(WS, "projects/clock"), { recursive: true });
  } finally { s.close(); }
});

it("a knob arm that can't be added whole leaves nothing behind", async () => {
  const kb = mkdtempSync(join(tmpdir(), "zhinu-ws-")), told: string[][] = [];
  tmp.push(kb);
  const project = join(kb, "projects/knob-arm");
  await expect(addExample("knob-arm", {
    kb, actor: { kind: "human", id: "Ben" }, told: (c) => told.push(c),
    // The cell is made, but its views are a file, so nothing can be put in them.
    make: async () => {
      mkdirSync(join(project, "knob-arm"), { recursive: true });
      writeFileSync(join(project, "knob-arm/views"), "");
      return { designId: "knob-arm", dir: join(project, "knob-arm/views/schematic") };
    },
  })).rejects.toThrow();
  expect(existsSync(project)).toBe(false);
  expect(told).toEqual([]);
});

it("Blink ships built with its guide: the cell says which example it is, and the program's source is judged as shipped or changed", { timeout: 60_000 }, async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  try {
    const { designId } = await s.call("examples.add", { id: "blink" });
    await s.call("cell.open", { id: designId });
    const p = (await s.call("code.list", {})).programs[0]!;
    expect(p).toMatchObject({ name: "blink", ref: "A1", buildState: "current" });
    const of = await s.call("examples.of", {});
    expect(of).toMatchObject({ example: "blink" });
    expect(of.shipped).toBe(p.sourceHash);
    const v = await s.call("view.play", { walkthrough: "guide", step: 0 });
    expect(v).toBeTruthy();
    writeFileSync(join(WS, "projects/blink.cell/views/code/blink/blink.ino"), "// mine\n");
    expect((await s.call("examples.of", {})).shipped).not.toBe((await s.call("code.list", {})).programs[0]!.sourceHash);
  } finally {
    s.close();
  }
});
