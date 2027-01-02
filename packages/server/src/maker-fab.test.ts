/**
 * The maker's pads on the way to JLCPCB (D0556): the Gerbers and the placement file of a board with them on both sides,
 * turned and not. Four checks:
 * - kicad-cli plots the same board: every copper, mask and paste opening is where ours is, within 1 µm;
 * - the pads of two parts at the back, worked out by hand here;
 * - KiCad's own position file: the same side, place and turn, before JLC's corrections;
 * - the same part with KiCad's footprint at the same place and turn gets the same line for JLC.
 * What JLC does with a turn can't be checked here: its rules are FITTED (fab/jlc.ts).
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compareGerberImages, objectKey, parseGerber } from "@zhinu/board/fab";
import { type Actor, connectSession, genericLibrary } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { initKb } from "@zhinu/kb-host";
import { afterAll, beforeAll, expect, it } from "vitest";
import { kicadFootprintDir } from "./export.ts";
import { serve } from "./index.ts";
import { readZip } from "./zip.ts";

const WS = mkdtempSync(join(tmpdir(), "zhinu-kb-"));
initKb(WS, newKbFiles("maker fab test"));
process.env.ZHINU_KB = WS;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "layout,fab";
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));

const ben: Actor = { kind: "human", id: "Ben" };
const kicadCli = (() => {
  try {
    execFileSync("kicad-cli", ["version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();
const D = genericLibrary().cells["D"]!;
/** Made-up parts (test data). SOT-23 and SOIC-8 are families JLC turns; CASE-A is a SOT-23 under a name of the maker's own; the last has a thermal pad with two paste openings, and its pads aren't KiCad's. */
const part = (name: string, pkg: string, kicad: string, pins: number, maker: object) => ({
  ...D, name, role: "family", description: "Made-up part (test data)", source: { kind: "datasheet", ref: "made-up datasheet" },
  symbol: { ...D.symbol, libId: `fam:${name}`, pins: Array.from({ length: pins }, (_, i) => ({ ...D.symbol.pins[0]!, number: String(i + 1), name: "~", at: { x: -5.08, y: 2.54 * i } })) },
  sourcing: { lcsc: "C1" }, parameters: { package: { type: "choice", choices: [pkg], default: pkg } },
  views: { footprint: { byPackage: { [pkg]: { footprint: kicad } }, generator: { id: "zhinu.ipc7351b", version: 1, settings: { packages: { [pkg]: { maker: { page: 1, ...maker } } } } } } },
  revision: 1, revisions: [],
});
const SOT = [{ number: "1", x: -1, y: -0.95, w: 1.2, h: 0.6 }, { number: "2", x: -1, y: 0.95, w: 1.2, h: 0.6 }, { number: "3", x: 1, y: 0, w: 1.2, h: 0.7 }];
const WINDOWS = [{ x: 0.2, y: -0.8, w: 2, h: 1.2 }, { x: 0.2, y: 0.8, w: 2, h: 1.2 }];
const PARTS = [
  part("TQ1", "SOT-23", "Package_TO_SOT_SMD:SOT-23", 3, { pads: SOT, body: { L: 1.3, W: 2.9 } }),
  part("TU_1", "SOIC-8", "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm", 8, { land: { C: 5.4, Y: 1.5, X: 0.6, P: 1.27 }, leads: { rows: 4 }, body: { L: 3.9, W: 4.9 } }),
  part("TC1", "CASE-A", "Package_TO_SOT_SMD:SOT-23", 3, { pads: SOT, body: { L: 1.3, W: 2.9 } }),
  part("TD2", "SMX", "Diode_SMD:D_SMA", 2, { land: { G: 2, Y: 2, X: 1.7 }, body: { L: 4.3, W: 2.6 } }),
  // The maker's drawing stands a quarter turn from KiCad's: JLC's turn for a SOT-23 isn't this one's.
  part("TQ9", "SOT-23", "Package_TO_SOT_SMD:SOT-23", 3, { pads: SOT.map((p) => ({ number: p.number, x: p.y, y: -p.x, w: p.h, h: p.w })), body: { L: 2.9, W: 1.3 } }),
  part("TP1", "POWER", "Package_TO_SOT_SMD:SOT-223-3_TabPin2", 3, { pads: [{ number: "1", x: -3, y: -1, w: 1, h: 0.8 }, { number: "2", x: -3, y: 1, w: 1, h: 0.8 }, { number: "3", x: 0.2, y: 0, w: 3.4, h: 3.4 }], paste: WINDOWS, body: { L: 5, W: 5 } }),
];

let url = "", close: () => void = () => {};
beforeAll(async () => {
  const http = await serve(0, {});
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

it("Gerbers and JLC's placement file from the maker's pads, both sides, as KiCad has them", { timeout: 120_000 }, async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  const mm = (v: number) => Math.round(v * 1e6);
  try {
    await s.call("cell.create", { name: "fabbed" });
    await s.call("libraries.create", { name: "fam", title: "Made-up (test data)" });
    for (const cell of PARTS) await s.call("libraries.putCell", { library: "fam", cell });
    // Each part four ways, with the maker's pads and with KiCad's: top and back, straight and turned.
    const WAYS = [{ back: false, rotation: 0 }, { back: false, rotation: 90 }, { back: true, rotation: 0 }, { back: true, rotation: 90 }];
    const placed: { ref: string; kicad: string; cell: string; back: boolean; rotation: number; at: { x: number; y: number } }[] = [];
    for (const [i, { name }] of PARTS.entries()) for (const [j, way] of WAYS.entries()) {
      const at = { x: 50.8 + j * 25.4, y: 50.8 + i * 25.4 };
      const a = await s.call("libraries.place", { library: "fam", cell: name, at }), b = await s.call("libraries.place", { library: "fam", cell: name, at: { x: at.x + 101.6, y: at.y }, footprint: "kicad" });
      expect([a.pads?.by, b.pads?.by]).toEqual(["maker", "kicad"]);
      placed.push({ ref: a.reference!, kicad: b.reference!, cell: name, ...way, at: { x: 10 + j * 12, y: 10 + i * 12 } });
    }
    // One of them lost its library (an old copy) and got another value: its number stayed (D0557).
    const old = Object.values((await s.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols).find((x) => x.fields["Reference"] === placed[0]!.ref)!;
    await s.call("dispatch", { commands: { type: "libraries.unbind", args: { uuid: old.uuid } } as never });
    for (const value of ["BAS16", "OTHER"]) await s.call("dispatch", { commands: { type: "symbol.setField", args: { uuid: old.uuid, name: "Value", value } } });
    await s.call("layout.start", { from: "schematic", size: { w: 110, h: 90 } });
    const ops = placed.flatMap((p) => [[p.ref, 0], [p.kicad, 50]].flatMap(([name, dx]) => [
      ...(p.back ? [{ op: "flip", names: [name] }] : []),
      { op: "move_to", name, at: { x: mm(p.at.x + Number(dx)), y: mm(p.at.y) }, rotation: p.rotation },
    ]));
    await s.call("layout.edit", { ops: ops as never });
    const file = await s.call("layout.exportKicad", {});
    const jlc = await s.call("fab.jlc", {});
    expect(jlc.text).toContain(`${placed[0]!.ref}'s LCSC number C1 was given for BAS16, and it is OTHER now`);
    const zip = readZip(readFileSync(join(jlc.dir, jlc.files.find((f) => f.endsWith(".zip"))!)));
    const layer = (files: { name: string; data: Uint8Array }[], id: string) => { const f = files.find((x) => x.name.includes(id.replace(".", "_")))!; return parseGerber(Buffer.from(f.data).toString("utf8"), f.name); };
    const LAYERS = ["F.Cu", "B.Cu", "F.Mask", "B.Mask", "F.Paste", "B.Paste"];

    // By hand: seen from above, a part at the back is mirrored top to bottom, then turned.
    const q = placed.find((p) => p.cell === "TQ1" && p.back && p.rotation === 0)!, qs = SOT.map((p) => [q.at.x + p.x, q.at.y - p.y]);
    const w = placed.find((p) => p.cell === "TP1" && p.back && p.rotation === 0)!, holes = WINDOWS.map((p) => [w.at.x + p.x, w.at.y - p.y]);
    const near = (id: string, at: { x: number; y: number }) => layer(zip, id).objects.map(objectKey).map((o) => [o.at.x + (o.kind === "flash" ? o.values[2]! : 0), o.at.y + (o.kind === "flash" ? o.values[3]! : 0)]).filter(([x, y]) => Math.hypot(x! - at.x, y! - at.y) < 4).map((p) => p.map((v) => Math.round(v * 1000) / 1000));
    const sorted = (l: number[][]) => l.map((p) => p.join(",")).sort();
    for (const id of ["B.Cu", "B.Mask", "B.Paste"]) expect(sorted(near(id, q.at)), id).toEqual(sorted(qs));
    for (const id of ["F.Cu", "F.Mask", "F.Paste"]) expect(near(id, q.at), id).toEqual([]);
    expect(sorted(near("B.Paste", w.at))).toEqual(sorted([...holes, [w.at.x - 3, w.at.y + 1], [w.at.x - 3, w.at.y - 1]]));

    // JLC's line: the maker's pads and KiCad's for the same part, the same turn and side.
    const rows = new Map(readFileSync(join(jlc.dir, jlc.files.find((f) => f.includes("CPL"))!), "utf8").trim().split(/\r?\n/).slice(1).map((l) => { const c = l.split(","); return [c[0]!, { x: parseFloat(c[1]!), y: parseFloat(c[2]!), side: c[3]!, rotation: Number(c[4]) }]; }));
    const turn = (p: (typeof placed)[number], ref: string) => `${p.cell} ${p.back ? "back" : "top"} ${p.rotation}: ${rows.get(ref)!.side} ${rows.get(ref)!.rotation}`;
    if (!kicadFootprintDir()) return; // without KiCad's footprints no turn is known, and that is said
    const turned = ["TQ9", "TP1"], alike = placed.filter((p) => !turned.includes(p.cell));
    expect(alike.map((p) => turn(p, p.ref))).toEqual(alike.map((p) => turn(p, p.kicad)));
    // Pads that don't stand as KiCad's: no turn of KiCad's is taken over, and the package says to look.
    expect(placed.filter((p) => turned.includes(p.cell)).map((p) => turn(p, p.ref))).toEqual(turned.flatMap((c) => [`${c} top 0: T 0`, `${c} top 90: T 90`, `${c} back 0: B 180`, `${c} back 90: B 90`]));
    for (const c of turned) expect(jlc.text).toMatch(new RegExp(`${placed.filter((p) => p.cell === c).map((p) => p.ref).join(".*")}: the maker's pads don't stand as KiCad's .*check how .* in JLC's placement preview`));
    expect((await s.call("libraries.output", { library: "fam", cell: "TQ9" })).pads!.notes!.join()).toMatch(/don't stand as KiCad's SOT-23/);
    expect((await s.call("libraries.output", { library: "fam", cell: "TQ1" })).pads!.notes).toBeUndefined();
    // SOT-23, turned by JLC's 180: 0 → 180 and 90 → 270 on top; at the back 180 − r + 180.
    expect(placed.filter((p) => p.cell === "TQ1").map((p) => turn(p, p.ref))).toEqual(["TQ1 top 0: T 180", "TQ1 top 90: T 270", "TQ1 back 0: B 0", "TQ1 back 90: B 270"]);

    if (!kicadCli) return;
    const dir = mkdtempSync(join(tmpdir(), "zhinu-fab-"));
    execFileSync("kicad-cli", ["pcb", "export", "gerbers", "-o", `${dir}/`, "--layers", LAYERS.join(","), file.file], { stdio: "pipe", timeout: 60_000 });
    const theirs = readdirSync(dir).map((name) => ({ name, data: new Uint8Array(readFileSync(join(dir, name))) }));
    for (const id of LAYERS) {
      const c = compareGerberImages(layer(theirs, id), layer(zip, id));
      expect({ id, kicad: c.onlyReference.map((o) => o.text), ours: c.onlyCandidate.map((o) => o.text) }).toEqual({ id, kicad: [], ours: [] });
      expect(c.matched, id).toBeGreaterThan(20);
    }
    const pos = join(dir, "pos.csv");
    execFileSync("kicad-cli", ["pcb", "export", "pos", "--format", "csv", "--units", "mm", "-o", pos, file.file], { stdio: "pipe", timeout: 60_000 });
    const said = new Map(readFileSync(pos, "utf8").trim().split(/\r?\n/).slice(1).map((l) => { const c = l.replaceAll('"', "").split(","); return [c[0]!, c.slice(-4)] as const; }));
    for (const p of placed) {
      const [x, y, rotation, side] = said.get(p.ref)!;
      expect([p.ref, Number(x), Number(y), (Number(rotation) + 360) % 360, side]).toEqual([p.ref, p.at.x, -p.at.y, p.rotation, p.back ? "bottom" : "top"]);
      const pads = p.cell === "TP1" ? undefined : rows.get(p.ref)!;
      if (pads) expect([pads.x, pads.y]).toEqual([p.at.x, -p.at.y]);
    }
  } finally {
    s.close();
  }
});
