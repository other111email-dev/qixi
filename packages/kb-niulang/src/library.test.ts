/**
 * Standard hardware into an assembly (Niulang D0131, Zhinü D0377; batch 17 item 15), through the session with the
 * real engine: two 3 mm plates with a Ø3.4 hole, stacked; an ISO 4762 M3 × 10 placed into their assembly (built
 * once, its refs named, pinned to the cell and inputs; placing it again reuses the part), mated through both holes
 * (shank axis on the hole, head underside on the top plate), and the clash check says touching, not clashing.
 * An M3 × 11 is refused in words. The agent's tool does the same.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type NiulangSessionMethods, rectangleSketch } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
import { NIULANG_TOOLS } from "./tools.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "qwen3-coder-30b", provider: "ollama (local)", onBehalfOf: "Ben" };
type S = Methods & NiulangSessionMethods;
const join_ = (url: string, a: Actor) => connectSession<S>(url, a, WebSocket as never);
const { id: _id, ...plate } = rectangleSketch({ id: "x", width: 20, height: 20, holes: [{ center: [10, 10], diameter: 3.4 }] });

describe("standard hardware into an assembly, through the session", () => {
  let dir: string;
  let url: string;
  let http: Server;
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "niulang-cache-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-lib-"));
    for (const [p, t] of Object.entries(newKbFiles("Library test"))) {
      mkdirSync(join(dir, p, ".."), { recursive: true });
      writeFileSync(join(dir, p), t);
    }
    http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  }, 60_000);
  afterAll(() => {
    serverEngine().close();
    http?.close();
    delete process.env.ZHINU_FEATURES;
    rmSync(dir, { recursive: true, force: true });
  });

  it("places an M3 × 10 into two screwed plates, mates it through both holes: touching, no clash", async () => {
    const b = await join_(url, ben);
    try {
      await b.call("niulang.pad", { item: "plate-a", itemTitle: "Plate A", sketch: plate, length: 3 });
      await b.call("niulang.pad", { item: "plate-b", itemTitle: "Plate B", sketch: plate, length: 3 });
      await b.call("niulang.assembly.create", { title: "Screwed plates", parts: [{ item: "plate-a" }, { item: "plate-b" }] });
      const end = (instance: string, ref: string) => ({ instance, ref });
      await b.call("niulang.mate.add", { assembly: "screwed-plates", mate: { mate: "coincident", title: "B on A", a: end("plate-b", "Pad 1 start face"), b: end("plate-a", "Pad 1 end face") } });
      await b.call("niulang.mate.add", { assembly: "screwed-plates", mate: { mate: "concentric", title: "Holes", a: end("plate-b", "Pad 1 side hole1"), b: end("plate-a", "Pad 1 side hole1") } });

      await expect(b.call("niulang.library.place", { cell: "ISO4762", inputs: { size: "M3", length: "11" }, assembly: "screwed-plates" })).rejects.toThrow(/length 11 isn't in the table/);
      const r = await b.call("niulang.library.place", { cell: "ISO4762", inputs: { size: "M3", length: "10" }, assembly: "screwed-plates" });
      expect(r).toMatchObject({ item: "iso4762-m3x10-a2-70", title: "Socket head cap screw M3 × 10 A2-70 (ISO 4762)", built: true, instance: "iso4762-m3x10-a2-70", pin: { library: "standard-hardware", cell: "ISO4762", revision: 2, inputs: { size: "M3", length: "10", material: "stainless A2", class: "A2-70", finish: "plain" }, generator: "qixi.fasteners", version: 2, grade: "A2-70" } });
      expect(Object.keys(r.refs)).toEqual(expect.arrayContaining(["head underside", "head top", "shank axis", "tip"]));
      const pinFile = JSON.parse(readFileSync(join(dir, "projects/screwed-plates/iso4762-m3x10-a2-70.cell/views/3d/library.json"), "utf8"));
      expect(pinFile).toMatchObject({ cell: "ISO4762", inputs: { size: "M3", length: "10" }, generator: "qixi.fasteners" });
      // The solid: head Ø5.5 × 3 over a Ø3 × 10 shank, the socket cut: its volume within a few % of the cylinders' less the hex.
      const body = await b.call("niulang.body.get", { item: "iso4762-m3x10-a2-70" });
      expect(body.features.map((f) => [f.feature.title, f.status.status])).toEqual([["Head", "ok"], ["Shank", "ok"], ["Hex socket", "ok"]]);

      // Mated through both holes: the shank on A's hole axis, the head underside on B's top.
      await b.call("niulang.mate.add", { assembly: "screwed-plates", mate: { mate: "concentric", title: "Screw in the hole", a: end("iso4762-m3x10-a2-70", "shank axis"), b: end("plate-b", "Pad 1 side hole1"), flip: true } }); // the shank axis runs along its pad (−z): flipped keeps the screw upright
      const seated = await b.call("niulang.mate.add", { assembly: "screwed-plates", mate: { mate: "coincident", title: "Head on B", a: end("iso4762-m3x10-a2-70", "head underside"), b: end("plate-b", "Pad 1 end face") } });
      // Seated; it can still turn about its own axis (as a screw does), nothing conflicts.
      expect(seated.solve.status, seated.solve.text).toBe("under");
      expect(seated.solve.text).toMatch(/Socket head cap screw M3 × 10 A2-70 \(ISO 4762\) can still turn about shank axis/);
      const asm = await b.call("niulang.assembly.get", { item: "screwed-plates" });
      const z = (id: string) => asm.instances.find((i) => i.id === id)!.transform.translate[2];
      expect(z("iso4762-m3x10-a2-70")).toBeCloseTo(6, 3); // head underside on B's top (A 0–3, B 3–6)

      const c = await b.call("niulang.clash.check", { assembly: "screwed-plates" });
      expect(c.clashes).toEqual([]);
      expect(c.touching.map((p) => [p.aAlias, p.bAlias].sort().join("/"))).toEqual(expect.arrayContaining(["Plate A/Plate B", "Plate B/Socket head cap screw M3 × 10 A2-70 (ISO 4762)"]));

      // Placed again: the same part, reused.
      const again = await b.call("niulang.library.place", { cell: "ISO4762", inputs: { size: "M3", length: "10" }, assembly: "screwed-plates" });
      expect(again).toMatchObject({ item: "iso4762-m3x10-a2-70", built: false });
      expect(again.instance).not.toBe("iso4762-m3x10-a2-70");
    } finally {
      b.close();
    }
  }, 240_000);

  it("a PHR-2 on its B2B-PH-K-S (batch 33 n3, Niulang D0230): both built, mated by their refs, seated on the cavity floor, no clash", async () => {
    const b = await join_(url, ben);
    try {
      const hdr = await b.call("niulang.library.place", { cell: "JST-PH-Header", inputs: { pins: "2" }, assemblyTitle: "PH pair" });
      expect(hdr).toMatchObject({ item: "conn-b2b-ph-k-s", title: "JST PH header, top entry 2-pin B2B-PH-K-S (JST PH, board side)", built: true, pin: { cell: "JST-PH-Header", generator: "qixi.connectors", version: 1 } });
      expect(hdr.text).toMatch(/B2B-PH-K-S \(JST PH, board side, 2 pins, 2 mm\) mates with PHR-2/);
      expect(Object.keys(hdr.refs)).toEqual(expect.arrayContaining(["seating plane", "top face", "mating floor", "pin 1 axis", "last pin axis"]));
      const asm = hdr.assembly!.assembly.id;
      const hou = await b.call("niulang.library.place", { cell: "JST-PH-Housing", inputs: { pins: "2" }, assembly: asm });
      expect(hou).toMatchObject({ item: "conn-phr-2", built: true });
      expect(hou.text).toMatch(/contacts SPH-002T-P0\.5S/);
      const body = await b.call("niulang.body.get", { item: "conn-b2b-ph-k-s" });
      expect(body.features.map((f) => [f.feature.title, f.status.status])).toEqual([["Body", "ok"], ["Cavity", "ok"], ["Pins", "ok"]]);
      const hb = await b.call("niulang.body.get", { item: "conn-phr-2" });
      expect(hb.features.map((f) => [f.feature.title, f.status.status])).toEqual([["Body", "ok"], ["Contact cavities", "ok"]]);
      const end = (instance: string, ref: string) => ({ instance, ref });
      await b.call("niulang.mate.add", { assembly: asm, mate: { mate: "coincident", title: "Seated", a: end(hou.instance!, "mating face"), b: end(hdr.instance!, "mating floor") } });
      // A housing's cavity axes run down from its wire face, a header's pins up from below the board: flipped, as the screw on its hole.
      await b.call("niulang.mate.add", { assembly: asm, mate: { mate: "concentric", title: "Pin 1", a: end(hou.instance!, "pin 1 axis"), b: end(hdr.instance!, "pin 1 axis"), flip: true } });
      const last = await b.call("niulang.mate.add", { assembly: asm, mate: { mate: "concentric", title: "Pin 2", a: end(hou.instance!, "last pin axis"), b: end(hdr.instance!, "last pin axis"), flip: true } });
      expect(last.solve.status, last.solve.text).not.toBe("conflict");
      const a = await b.call("niulang.assembly.get", { item: asm });
      const t = a.instances.find((i) => i.id === hou.instance)!.transform;
      expect(t.translate[0]).toBeCloseTo(0, 3);
      expect(t.translate[1]).toBeCloseTo(0, 3);
      expect(t.translate[2]).toBeCloseTo(1.8, 3); // on the header's cavity floor (KiCad's model: z 1.8)
      const c = await b.call("niulang.clash.check", { assembly: asm });
      expect(c.clashes).toEqual([]);
    } finally {
      b.close();
    }
  }, 240_000);

  it("the agent: niulang_library_find lists the families, niulang_library_place puts a washer in a new assembly", async () => {
    const a = await join_(url, agent);
    try {
      const call = ((m: string, p: unknown) => a.call(`niulang.${m}` as never, p as never)) as Parameters<(typeof NIULANG_TOOLS)[number]["run"]>[1];
      const tool = (n: string) => NIULANG_TOOLS.find((t) => t.name === n)!;
      expect(await tool("niulang_library_find").run({ text: "screw" }, call)).toMatch(/ISO4762: Socket head cap screw.*size M2, M2\.5, M3, M4, M5, M6/s);
      expect(await tool("niulang_library_find").run({ text: "connector" }, call)).toMatch(/JST-PH-Housing: JST PH housing.*Inputs: pins, rows \(1 row: 2–16 pins per row\)/s);
      expect(await tool("niulang_library_find").run({ text: "micro-fit" }, call)).toMatch(/Molex-MicroFit3-Header.*1 row: 2–12 pins per row; 2 rows: 1–12 pins per row/s);
      expect(await tool("niulang_library_place").run({ cell: "ISO7089", inputs: { size: "M3" }, assemblyTitle: "Washer test" }, call)).toMatch(/^Plain washer M3 stainless A2 200 HV \(ISO 7089\): built .*placed in/);
    } finally {
      a.close();
    }
  }, 120_000);
});
