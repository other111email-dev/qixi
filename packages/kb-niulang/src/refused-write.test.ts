/**
 * A refused Niulang write writes nothing (batch 34 k1). In batch 33's p1 a feature added to a library cell under an
 * ownership file in `mode: block` was refused ("Not written …"), yet its feature, sketch, body header and derived STEP
 * and mesh had landed; only the named-refs were held back, and `niulang_undo` had to clean up.
 *
 * Here, through the session with the real engine, on a made-up part "ZT-01" in a throwaway knowledge base whose
 * ownership file is in block mode and gives Niulang's kinds homes in projects only (as Ben's had):
 * - `feature.add` on the library cell is refused, says why (block mode, the home, the owner), and nothing outside
 *   `_kb/` (the index and the write metrics) changes on disk; there is nothing to undo.
 * - With bodies, an assembly, a route and a drawing made while the rules were in warn mode, the other write paths
 *   refused in block mode (another feature, a route, a second drawing, a new assembly view) leave nothing either.
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { type NiulangSessionMethods, rectangleSketch } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";

const ben: Actor = { kind: "human", id: "Ben" };
type S = Methods & NiulangSessionMethods;
const sketch = (w: number, h: number) => (({ id: _i, ...s }) => s)(rectangleSketch({ id: "x", width: w, height: h }));

/** Ben's rules before 2026-12-12 (the v6 homes, batch 33 p1), plus drawings and routes so every path here meets one. */
const ownership = (mode: "warn" | "block") => `---
id: kb-ownership
kind: ownership
mode: ${mode}
rules:
  - kinds: [project]
    home: ["projects/*/README.md"]
    owner: whoever owns the project
  - kinds: [cell, item]
    home: ["projects/*/*/README.md", "libraries/*/*/README.md"]
    owner: whoever owns the cell
  - kinds: [mechanical-body, named-ref, assembly, mate, clash-settings, exploded-view, route, drawing]
    home: ["projects/**/views/3d/**", "projects/**/views/assembly/**", "projects/**/views/layout/derived/**"]
    owner: mechanical engineering
---
# Ownership (test)
`;

/** Every file outside `_kb/` (the engine's index and metrics live there), with its bytes. */
function snapshot(root: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const abs = join(d, e.name);
      const rel = relative(root, abs);
      if (rel === "_kb") continue;
      if (e.isDirectory()) {
        out.set(`${rel}/`, "");
        walk(abs);
      } else out.set(rel, readFileSync(abs).toString("base64"));
    }
  };
  walk(root);
  return out;
}

describe("a refused Niulang write writes nothing (batch 34 k1)", () => {
  let dir: string;
  let url: string;
  let http: Server;
  const setMode = (mode: "warn" | "block") => writeFileSync(join(dir, "_kb", "ownership.md"), ownership(mode));
  // The environment as it was, put back after (batch 35 r1, batch 34 review: k1's env): the next file in this worker
  // mustn't inherit all add-ons or these throwaway folders.
  const ENV = ["ZHINU_FEATURES", "ZHINU_CONFIG_DIR", "ZHINU_CACHE_DIR"] as const;
  const envBefore: Record<string, string | undefined> = {};
  const tmpDirs: string[] = [];
  beforeAll(async () => {
    for (const k of ENV) envBefore[k] = process.env[k];
    process.env.ZHINU_FEATURES = "all";
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "niulang-cache-"));
    tmpDirs.push(process.env.ZHINU_CONFIG_DIR, process.env.ZHINU_CACHE_DIR);
    dir = mkdtempSync(join(tmpdir(), "niulang-refused-"));
    for (const [p, t] of Object.entries(newKbFiles("Refused write test"))) {
      mkdirSync(join(dir, p, ".."), { recursive: true });
      writeFileSync(join(dir, p), t);
    }
    http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
    // After the server's start: its kbSchemaVersion 14 migration (Qixi Q0027) would give library cells their homes.
    // These are the rules as a person may keep them by hand after it (a home taken out stays out).
    setMode("block");
  }, 60_000);
  afterAll(() => {
    serverEngine().close();
    http?.close();
    for (const k of ENV) envBefore[k] === undefined ? delete process.env[k] : (process.env[k] = envBefore[k]);
    for (const d of [dir, ...tmpDirs.splice(0)]) rmSync(d, { recursive: true, force: true });
  });

  it("refuses a feature in a library cell whole: the answer says why, nothing on disk changes, nothing to undo", async () => {
    const b = await connectSession<S>(url, ben, WebSocket as never);
    try {
      await b.call("libraries.create", { name: "parts", title: "Parts" });
      const zt = (await b.call("libraries.addPart", { library: "parts", name: "ZT-01", description: "Made-up 5 V push solenoid (test part)", pins: [{ name: "1" }, { name: "2" }] })).cell;
      const before = snapshot(dir);
      const refused = b.call("niulang.feature.add", { item: zt.id!, feature: { feature: "pad", title: "Frame", sketch: sketch(20, 12), length: 16 } as never });
      await expect(refused).rejects.toThrow(/block mode/);
      await expect(refused).rejects.toThrow(/mechanical engineering/);
      expect(snapshot(dir)).toEqual(before);
      expect(await b.call("niulang.undo", {})).toBeNull();
      // Niulang's items don't list it (no bodies), and a second try is refused the same way (nothing half-made in the way).
      expect((await b.call("niulang.items.list", {})).some((i) => i.id === zt.id)).toBe(false);
      await expect(b.call("niulang.feature.add", { item: zt.id!, feature: { feature: "pad", title: "Frame", sketch: sketch(20, 12), length: 16 } as never })).rejects.toThrow(/block mode/);
      expect(snapshot(dir)).toEqual(before);
    } finally {
      b.close();
    }
  }, 120_000);

  it("the other write paths (feature, route, drawing, assembly) refused in block mode leave nothing", async () => {
    const b = await connectSession<S>(url, ben, WebSocket as never);
    try {
      // Made while the rules warn: a library cell with a body, its assembly view, a route and a drawing.
      setMode("warn");
      const zt = (await b.call("libraries.addPart", { library: "parts", name: "ZT-02", description: "Made-up solenoid (test part)", pins: [{ name: "1" }, { name: "2" }] })).cell;
      const id = zt.id!;
      await b.call("niulang.feature.add", { item: id, feature: { feature: "pad", title: "Frame", sketch: sketch(20, 12), length: 16 } as never });
      const drawing = await b.call("niulang.drawing.create", { item: id });
      const kit = (await b.call("libraries.addPart", { library: "parts", name: "ZT-KIT", description: "Made-up kit (test part)", pins: [{ name: "1" }] })).cell;
      const asm = kit.id!;
      await b.call("niulang.assembly.create", { title: "ZT-KIT", id: asm, parts: [{ item: id }] });
      await b.call("niulang.route.set", { assembly: asm, route: { title: "Leads", ends: [{ id: "J1" }, { id: "J2" }], points: [{ id: "p", at: [0, 0, 30] }], branches: [{ id: "a", path: ["J1", "p", "J2"] }] } as never });

      setMode("block");
      const before = snapshot(dir);
      const refusedBy = async (what: string, p: Promise<unknown>) => {
        await expect(p, what).rejects.toThrow(/block mode/);
        expect(snapshot(dir), what).toEqual(before);
      };
      await refusedBy("feature", b.call("niulang.feature.add", { item: id, feature: { feature: "pad", title: "Plunger", sketch: sketch(4, 4), length: 30 } as never }));
      await refusedBy("route", b.call("niulang.route.set", { assembly: asm, route: { title: "More leads", ends: [{ id: "J1" }, { id: "J2" }], points: [{ id: "q", at: [5, 0, 40] }], branches: [{ id: "a", path: ["J1", "q", "J2"] }] } as never }));
      await refusedBy("drawing", b.call("niulang.drawing.create", { item: id, id: "drawing-zt-02-second" }));
      // A drawing already out of its home isn't a new problem: its export goes through (block refuses only new ones).
      // Its half-write (the file before the node) is covered by undo-rollback.test.ts.
      await b.call("niulang.drawing.export", { drawing: drawing.drawing.id, format: "svg" });
      // A new assembly view in another library cell (none there yet: its folder must not be left behind either).
      const other = (await b.call("libraries.addPart", { library: "parts", name: "ZT-03", pins: [{ name: "1" }] })).cell;
      const before2 = snapshot(dir);
      await expect(b.call("niulang.assembly.create", { title: "ZT-03", id: other.id!, parts: [{ item: id }] })).rejects.toThrow(/block mode/);
      expect(snapshot(dir)).toEqual(before2);
    } finally {
      b.close();
    }
  }, 180_000);
});
