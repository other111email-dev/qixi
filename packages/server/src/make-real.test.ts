/** Make it real (D0540) through the command API: the steps follow the cell's files, and nothing is written by asking. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fillZones, resolveRules, topCell } from "@zhinu/board";
import { type Actor, connectSession, REAL_ID } from "@zhinu/core";
import { importKicadLayout } from "@zhinu/kicad-io";
import { afterAll, beforeAll, expect, it } from "vitest";
import { layoutDirOf } from "./cell-views.ts";
import { serve } from "./index.ts";
import { hasLayout, writeLayoutView } from "./layout-store.ts";
import { realFacts } from "./make-real.ts";

const tmp = [mkdtempSync(join(tmpdir(), "zhinu-ws-")), mkdtempSync(join(tmpdir(), "zhinu-cfg-")), mkdtempSync(join(tmpdir(), "zhinu-cache-"))];
const WS = tmp[0]!;
process.env.ZHINU_KB = WS;
process.env.ZHINU_CONFIG_DIR = tmp[1];
process.env.ZHINU_CACHE_DIR = tmp[2];
process.env.ZHINU_FEATURES = "layout";
process.env.ARDUINO_PACKAGES = join(WS, "none");
const ben: Actor = { kind: "human", id: "Ben" };

let url = "", close: () => void;
beforeAll(async () => {
  const http = await serve(0, {});
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => {
  close();
  for (const d of tmp) rmSync(d, { recursive: true, force: true });
});

it("follows the cell from its breadboard to the case", { timeout: 120_000 }, async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  try {
    const { designId } = await s.call("examples.add", { id: "blink" });
    await s.call("cell.open", { id: designId });
    const views = join(WS, "projects/blink.cell/views");
    const now = async () => Object.fromEntries((await s.call("real.get", {})).steps.map((x) => [x.key, x]));

    let r = await now();
    expect(r).toMatchObject({ breadboard: { state: "next", says: "Not laid out yet" }, board: { state: "later", open: "startBoard" }, case: { state: "later" } });
    const w = await s.call("wiring.get", {});
    expect(w.kept).toBe(false); // asking laid nothing out
    await s.call("wiring.write", { wiring: w.wiring });
    r = await now();
    expect(r).toMatchObject({ breadboard: { state: "done" }, footprints: { state: "next", open: "part" } });
    expect(r["footprints"]!.says).toMatch(/^No footprint: A1, D1, R1/);

    // A board with what can go on it; the parts without a footprint are said to be missing from it.
    await s.call("layout.start", { from: "schematic" });
    r = await now();
    expect(r).toMatchObject({ footprints: { state: "next" }, board: { state: "later" }, check: { says: "Not run since Qixi started" } });
    expect(r["board"]!.says).toMatch(/^Not on the board: .*D1/); // placeholders without pads aren't the parts
    expect(r["tracks"]!.state).toBe("later");
    await s.call("layout.drc.run", {});
    expect((await now())["check"]!.says).not.toMatch(/Not run|changed since/);

    // Files older than the board, then newer.
    const jlc = join(views, "schematic/derived/exports/jlc"), zip = join(jlc, "blink-gerbers.zip");
    mkdirSync(jlc, { recursive: true });
    writeFileSync(zip, "");
    utimesSync(zip, 1, 1);
    expect((await now())["files"]!.says).toMatch(/^Older than the board/);
    const later = Date.now() / 1000 + 60;
    utimesSync(zip, later, later);
    expect((await now())["files"]).toMatchObject({ state: "done" });

    // An assembly that holds only this cell is no case; one with another part is.
    const box = join(WS, "projects/blink/box.cell");
    mkdirSync(join(box, "views/assembly"), { recursive: true });
    writeFileSync(join(box, "README.md"), "---\nid: box\nkind: cell\nschemaVersion: 3\ntitle: Box\n---\n\nA box.\n");
    const line = (cell: string) => JSON.stringify({ id: `asm-box.${cell}`, kind: "instance", cell, name: cell });
    const asm = join(box, "views/assembly/assembly.jsonl");
    writeFileSync(asm, `${line("blink")}\nnot json\n`);
    expect((await now())["case"]!.state).toBe("later");
    writeFileSync(asm, `${line("blink")}\n${line("lid")}\n`);
    expect((await now())["case"]).toMatchObject({ state: "done", item: "box", says: "In Box with 1 other part" });

    expect(await s.call("view.play", { walkthrough: REAL_ID, step: 99 })).toBeTruthy();
    expect((await s.call("real.get", {})).text).toMatch(/2\. Footprints: next/);
  } finally {
    s.close();
  }
});

it("tracks are judged by the copper against the schematic as it is now, and half a check isn't one", async () => {
  const dir = join(WS, "wired");
  mkdirSync(dir, { recursive: true });
  const r = (ref: string, y: number) => `(footprint "x:R" (layer "F.Cu") (at 5 ${y}) (property "Reference" "${ref}" (at 0 0) (layer "F.SilkS"))
    (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu") (net 1 "A")) (pad "2" smd rect (at 5 0) (size 1 1) (layers "F.Cu") (net 2 "B")))`;
  const track = (x: number, net: number) => `(segment (start ${x} 5) (end ${x} 10) (width 0.3) (layer "F.Cu") (net ${net}))`;
  writeFileSync(join(dir, "w.kicad_pcb"), `(kicad_pcb (version 20241229) (generator "test") (general (thickness 1.6)) (layers (0 "F.Cu" signal) (2 "B.Cu" signal) (25 "Edge.Cuts" user))
    (net 0 "") (net 1 "A") (net 2 "B") ${r("R1", 5)} ${r("R2", 10)} ${track(5, 1)} ${track(10, 2)}
    (gr_rect (start 0 0) (end 20 20) (stroke (width 0.1) (type solid)) (fill none) (layer "Edge.Cuts")))`);
  const nets = (...of: [string, string[]][]) => ({ nets: of.map(([name, pins]) => ({ name, nodes: pins.map((x) => ({ ref: x.split(".")[0]!, pin: x.split(".")[1]! })) })) }) as never;
  const facts = (netlist: never, drc?: never) => realFacts({ env: { designId: "w", where: { dir, names: ["w.kicad_pcb"] } as never, netlist }, ...(drc ? { drc } : {}) });
  const same = nets(["A", ["R1.1", "R2.1"]], ["B", ["R1.2", "R2.2"]]);
  expect((await facts(same)).layout).toMatchObject({ unrouted: [], shorts: [] });
  // Rewired in the schematic: the board's own names say it is whole, the copper joins the wrong pads.
  const l = (await facts(nets(["A", ["R1.1", "R2.2"]], ["B", ["R1.2", "R2.1"]]))).layout!;
  expect(l.unrouted).toEqual(["A", "B"]);
  expect(l.shorts!.length).toBeGreaterThan(0);

  // A bridge a person said is fine counts as in Check; one only proposed doesn't.
  const folder = join(WS, "waived"), rewired = nets(["A", ["R1.1", "R2.2"]], ["B", ["R1.2", "R2.1"]]);
  mkdirSync(layoutDirOf(folder), { recursive: true });
  const waive = async (status: string) => {
    writeFileSync(join(layoutDirOf(folder), "waivers.json"), JSON.stringify({ schemaVersion: 1, waivers: [{ finding: "lvs_short:A|B", check: "lvs_short", reason: "bridged", by: "x", origin: "ai", at: "t", status }] }));
    return (await realFacts({ env: { designId: "w", folder, where: { dir, names: ["w.kicad_pcb"] } as never, netlist: rewired } })).layout!;
  };
  expect((await waive("proposed")).shorts).toEqual(["A and B"]);
  expect(await waive("kept")).toMatchObject({ shorts: [], unrouted: ["A", "B"] });
  expect((await facts(same)).layout).toMatchObject({ unrouted: [], shorts: [] }); // not the last answer for another schematic

  // A net joined only by a pour: a refill changes the fills alone, and is seen at the next look, both ways.
  const poured = join(WS, "poured"), view = layoutDirOf(poured), db = importKicadLayout(readFileSync(join(dir, "w.kicad_pcb"), "utf8").replace(track(5, 1), ""), "w.kicad_pcb");
  const mm = (x: number, y: number) => ({ x: x * 1e6, y: y * 1e6 });
  topCell(db).zones = [{ net: "A", layers: ["F.Cu"], fills: [], outline: [mm(3, 3), mm(7, 3), mm(7, 12), mm(3, 12)] }];
  writeLayoutView(view, fillZones(db, resolveRules(db)).db);
  expect(hasLayout(view)).toBe(true);
  const open = async () => (await realFacts({ env: { designId: "p", folder: poured, netlist: same } })).layout!.unrouted;
  const fills = join(view, "derived/fills.json"), full = readFileSync(fills, "utf8"), was = statSync(join(view, "layout.jsonl")).mtimeMs;
  const none = JSON.stringify(JSON.parse(full), (k, v: unknown) => (k === "points" && Array.isArray(v) ? v.slice(0, 3) : v));
  expect(none.length).toBeLessThan(full.length);
  expect(await open()).toEqual([]);
  writeFileSync(fills, none);
  expect(await open()).toEqual(["A"]);
  writeFileSync(fills, full);
  expect(await open()).toEqual([]);
  expect(statSync(join(view, "layout.jsonl")).mtimeMs).toBe(was);

  const drc = { report: { errors: 0, warnings: 0 }, ranAt: "2999-01-01T00:00:00Z", lvs: {} };
  expect((await facts(same, drc as never)).check).toEqual({ errors: 0, warnings: 0, old: false });
  expect((await facts(same, { ...drc, partial: true } as never)).check).toMatchObject({ partial: true });
  expect((await facts(same, { ...drc, lvs: undefined } as never)).check).toMatchObject({ partial: true });
});
