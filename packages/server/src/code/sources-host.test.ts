/** `sources.*` over schematics no test design has: a sheet used twice, a file changed by hand, and plain parts named after a sensor. */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, boardsOf, computeNetlist, type Project, quickNetlist, type SourcesFile } from "@zhinu/core";
import { importKicadSchematic } from "@zhinu/kicad-io";
import { describe, expect, it } from "vitest";
import { simViewDir } from "../sim/view.ts";
import type { ResultAt } from "../host-addon.ts";
import { sourcesHost } from "./sources-host.ts";
import { wiringParts } from "./wiring.ts";

const REPO = join(import.meta.dirname, "../../../.."), actor: Actor = { kind: "human", id: "Ben" };
const read = (name: string) => importKicadSchematic(`${name}.kicad_sch`, async (f) => readFileSync(join(REPO, "fixtures/kicad", name, f), "utf8"));
const symbol = (p: Project, ref: string) => Object.values(p.sheets).flatMap((d) => d.symbols).find((s) => s.annotations.some((a) => a.reference === ref))!;
function host(project: Project, resultAt?: ResultAt) {
  const dir = join(mkdtempSync(join(tmpdir(), "zhinu-sources-")), "cell", "views", "schematic");
  mkdirSync(dir, { recursive: true });
  const h = sourcesHost({ project: () => project, dir: () => dir, make: () => dir, resultAt: () => resultAt, resultPlaces: () => (resultAt ? async () => [] : undefined), circuit: () => quickNetlist(project, boardsOf(project)[0]!.symbol), changed: () => undefined });
  const file = join(simViewDir(dir), "sources", "sources.json");
  return { ...h, file, set: (ref: string, p: object) => h.handlers["sources.set"]({ ref, ...p } as never, { actor }), kept: () => JSON.parse(readFileSync(file, "utf8")) as SourcesFile };
}
const fixed = (value: number) => ({ kind: "fixed", value });

describe("the sources of a cell's sensors", () => {
  it("are apart for the two sensors of a sheet that is used twice", async () => {
    const p = await read("uno_tmp36"), u1 = symbol(p, "U1");
    u1.annotations.push({ ...u1.annotations[0]!, path: "/second", reference: "U2" });
    const h = host(p);
    await h.set("U1", { source: fixed(30) });
    const v = await h.set("U2", { source: fixed(80) });
    expect(v.sensors.map((s) => [s.ref, s.senses[0]!.text])).toEqual([["U1", "Temperature at U1: fixed at 30 °C"], ["U2", "Temperature at U2: fixed at 80 °C"]]);
    expect(h.kept().uses.map((u) => [u.part, u.path])).toEqual([[u1.uuid, u1.annotations[0]!.path], [u1.uuid, "/second"]]);
    // One can sense the same as the other.
    expect((await h.set("U2", { same: "U1" })).sensors.map((s) => s.senses[0]!.quantity)).toEqual(["temperature-1", "temperature-1"]);
    expect(h.kept().quantities).toHaveLength(1);
  });

  it("are all kept when several are set at once", async () => {
    const h = host(await read("uno_dht22"));
    await Promise.all([h.set("U1", { quantity: "temperature", source: fixed(30) }), h.set("U1", { quantity: "humidity", source: fixed(55) })]);
    expect(h.kept().quantities.map((q) => [q.kind, q.source])).toEqual([["temperature", fixed(30)], ["humidity", fixed(55)]]);
  });

  it("aren't used for another kind of quantity, and a source set then is a new one", async () => {
    const p = await read("uno_tmp36"), h = host(p);
    await h.set("U1", { source: fixed(30) });
    const f = h.kept();
    writeFileSync(h.file, JSON.stringify({ ...f, quantities: [{ ...f.quantities[0]!, kind: "distance", source: fixed(300) }] }));
    expect((await h.handlers["sources.get"]({}, { actor })).sensors[0]!.senses[0]!.wrong).toMatch(/is a distance, not a temperature/);
    await expect(h.forRun(quickNetlist(p, boardsOf(p)[0]!.symbol))).rejects.toThrow(/is a distance, not a temperature/);
    expect((await h.set("U1", { source: fixed(31) })).quantities).toMatchObject([{ kind: "temperature", source: fixed(31) }]);
  });
});

describe("a sources.json that names no sheet", () => {
  it("is read where the symbol has one place, and says what to do where it has two", async () => {
    const p = await read("uno_tmp36"), h = host(p), u1 = symbol(p, "U1");
    await h.set("U1", { source: fixed(30) });
    const { path: _, ...use } = h.kept().uses[0]!;
    writeFileSync(h.file, JSON.stringify({ ...h.kept(), uses: [use] }));
    expect((await h.handlers["sources.get"]({}, { actor })).sensors[0]!.senses[0]!.text).toMatch(/fixed at 30/);
    u1.annotations.push({ ...u1.annotations[0]!, path: "/second", reference: "U2" });
    await expect(h.handlers["sources.get"]({}, { actor })).rejects.toThrow(/which of U1 and U2 .* choose the sources again/);
  });
});

describe("a plain part named after a sensor", () => {
  it.each(["DHT22 pull-up 10k", "TMP36 warning", "HC-SR04"])("a resistor or LED valued %s stays what it is, in the run and on the breadboard", async (value) => {
    // The same circuit twice: its R and D named after the sensor, and after nothing.
    const named = async (text: string) => {
      const p = await read("knob_dimmer"), plain = Object.values(p.sheets).flatMap((d) => d.symbols).filter((x) => /:(R|LED)$/.test(x.libId));
      expect(new Set(plain.map((x) => x.libId.split(":")[1]))).toEqual(new Set(["R", "LED"]));
      for (const x of plain) x.fields["Value"] = x.libId.endsWith("R") ? `10k ${text}` : text;
      const of = (parts: readonly { ref: string; kind: string }[]) => parts.map((x) => [x.ref, x.kind]);
      return { run: of(quickNetlist(p, boardsOf(p)[0]!.symbol).parts), board: of(wiringParts(p, computeNetlist(p)).parts) };
    };
    const it = await named(value);
    expect(it).toEqual(await named("XYZ"));
    expect(it.board.map((x) => x[1])).toEqual(expect.arrayContaining(["led", "resistor"]));
  });
});

describe("a simulation over time, heated by the circuit itself (batch 49 item 5)", () => {
  const heats = [{ id: "heat-1", words: "at its top", watts: 2, tau: [20], k: [30] }, { id: "heat-2", words: "at its end", watts: 1, tau: [20], k: [5] }, { id: "rest", words: "", watts: 1, tau: [20], k: [-4] }];
  const at: ResultAt = async (s) => ({ t: [0], y: [25], words: "the plate", ...(s.time ? { time: { start: 25, heats } } : {}) });
  const over = (from: object[]) => ({ source: { kind: "result", of: "heat", cell: "plate", at: [0, 0, 0], time: { from } } });

  it("knows which parts' heat it can tell, and gives a run the part's own; the rest as given, and it says both", async () => {
    const p = await read("uno_thermostat"), h = host(p, at), net = quickNetlist(p, boardsOf(p)[0]!.symbol);
    const { heaters } = await h.handlers["sources.results"]({}, { actor });
    expect(heaters!.map((x) => x.ref)).toEqual(["R1"]);
    const r1 = { heat: "heat-1", ...heaters![0]! };
    await h.set("U1", over([r1]));
    expect(h.kept()).toMatchObject({ schemaVersion: 2, quantities: [{ source: { time: { from: [r1] } } }] });
    const run = await h.forRun(net), g = run.signals!["U1"]!.temperature!;
    expect(g.heat).toEqual([{ ref: "R1", tau: [20], k: [30] }]);
    // 1 W at its end all the time, and the part going from its start to what cools it: 5 − 4 K, once settled.
    expect(g.y.at(-1)).toBeCloseTo(26, 1);
    expect(g.from).toMatch(/R1 gives off its heat at its top; 1 W at its end all the time, as given there/);
    expect(run.notes.join("\n")).toMatch(/U1 is warmed by R1 .*radiation change isn't counted, and the air, .* stays at its temperature/);
    // Another name for the same part is still that part.
    symbol(p, "R1").annotations[0]!.reference = "R7";
    expect((await h.forRun(quickNetlist(p, boardsOf(p)[0]!.symbol))).signals!["U1"]!.temperature!.heat![0]!.ref).toBe("R7");
  });

  it("says what is wrong: a part that is gone, one whose heat isn't known, a heat that isn't there any more, one heat twice", async () => {
    const p = await read("uno_thermostat"), h = host(p, at);
    const [r1] = (await h.handlers["sources.results"]({}, { actor })).heaters!, u1 = symbol(p, "U1");
    const refused = async (from: object[], why: RegExp) => { await expect(h.set("U1", over(from))).rejects.toThrow(why); };
    await refused([{ heat: "heat-1", ...r1!, part: "gone" }], /R1, which was said to heat it, isn't in the schematic any more/);
    await refused([{ heat: "heat-1", part: u1.uuid, path: u1.annotations[0]!.path, ref: "U1" }], /what U1 gives off as heat isn't known/);
    await refused([{ heat: "heat-9", ...r1! }], /isn't in that simulation any more \(heat-1 at its top, heat-2 at its end\)/);
    // The part cooling down by itself is no heat a resistor could make.
    await refused([{ heat: "rest", ...r1! }], /isn't in that simulation any more/);
    await refused([{ heat: "heat-1", ...r1! }, { heat: "heat-1", ...r1! }], /said to come from R1 and R1: choose one/);
  });

  it("reads a file of version 1 as it is", async () => {
    const p = await read("uno_tmp36"), h = host(p);
    await h.set("U1", { source: fixed(30) });
    writeFileSync(h.file, JSON.stringify({ ...h.kept(), schemaVersion: 1 }));
    expect((await h.handlers["sources.get"]({}, { actor })).quantities).toMatchObject([{ source: fixed(30) }]);
    await h.set("U1", { source: fixed(31) });
    expect(h.kept().schemaVersion).toBe(2);
  });
});
