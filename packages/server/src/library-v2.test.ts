/**
 * Library format v2 on the host (D0368, D0369): library folders migrated on disk (once; again changes
 * nothing), a v1 folder opening through the session, cells revised when changed, a generated n-port's
 * binding naming its generator, and the IPC-7351B footprint byte for byte the same through the
 * generator and its disk cache.
 */
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, generateLandPattern, genericLibrary, IPC_FOOTPRINT_GENERATOR, type LandInput, LIBRARY_SCHEMA_VERSION, loadLibrary, readLibraryReadme, runGenerator } from "@zhinu/core";
import { readLibraryFolderFiles } from "@zhinu/kb-host";
import { writeFootprint } from "@zhinu/kicad-io";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DiskGeneratorCache } from "./generator-cache.ts";
import { migrateLibraryFolders } from "./library-migrate.ts";
import { serve } from "./index.ts";

const WS = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_KB = WS;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "core";
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const R = genericLibrary().cells["R"]!;
const prov = { origin: "human", createdBy: { kind: "human", id: "Ben" }, createdAt: "2026-11-26T00:00:00.000Z", verification: { level: "unverified", stale: false, history: [] } };

/** A library folder as format v1 wrote it. */
function writeV1(ws: string, name: string) {
  const dir = join(ws, "libraries", name);
  mkdirSync(join(dir, "cells"), { recursive: true });
  writeFileSync(join(dir, "library.json"), `${JSON.stringify({ description: "", format: "zhinu-library", name, schemaVersion: 1, title: "v1 parts" }, null, 2)}\n`);
  writeFileSync(join(dir, "cells", "R330.json"), `${JSON.stringify({
    name: "R330", kind: "resistor", description: "330 Ω", keywords: [], symbol: { ...R.symbol, libId: `${name}:R330` },
    parameters: { value: { default: "330", fixed: true, field: "Value" } },
    packages: { "0603": { footprint: "Resistor_SMD:R_0603_1608Metric" } }, defaultPackage: "0603",
    sourcing: { mpn: "R330-0603", alternates: [], distributors: {} }, provenance: prov,
  }, null, 2)}\n`);
  return dir;
}

const snapshot = (dir: string) => readLibraryFolderFiles(dir);

describe("library folders on disk (D0368)", () => {
  it("migrates v1 folders once; again changes nothing", () => {
    const ws = mkdtempSync(join(tmpdir(), "zhinu-libmig-"));
    const dir = writeV1(ws, "old");
    expect(migrateLibraryFolders(ws, { check: true })).toEqual([{ library: "old", from: 1, to: LIBRARY_SCHEMA_VERSION, cells: 1, written: false }]);
    expect(JSON.parse(readFileSync(join(dir, "library.json"), "utf8")).schemaVersion).toBe(1); // check wrote nothing
    expect(migrateLibraryFolders(ws)).toEqual([{ library: "old", from: 1, to: LIBRARY_SCHEMA_VERSION, cells: 1, written: true, backup: expect.stringMatching(/^_kb\/local\/backups\/libraries-v4\/old-/) }]);
    const after = snapshot(dir);
    // v5 (Qixi Q0009): the README and a folder per cell; the v1 files kept with the backups.
    expect(after["library.json"]).toBeUndefined();
    expect(readLibraryReadme(after["README.md"]!)?.schemaVersion).toBe(LIBRARY_SCHEMA_VERSION);
    const cell = JSON.parse(JSON.stringify(loadLibrary(after).cells["R330"]));
    expect(cell).toMatchObject({ revision: 1, role: "family", parameters: { package: { type: "choice", choices: ["0603"], default: "0603" } }, views: { footprint: { byPackage: { "0603": { footprint: "Resistor_SMD:R_0603_1608Metric" } } } } });
    expect(cell.packages).toBeUndefined();
    expect(migrateLibraryFolders(ws)).toEqual([{ library: "old", from: LIBRARY_SCHEMA_VERSION, to: LIBRARY_SCHEMA_VERSION, cells: 0, written: false }]);
    expect(snapshot(dir)).toEqual(after);
  });
});

describe("IPC-7351B footprints through the generator (D0369)", () => {
  const inputs: LandInput[] = [
    { package: "SOT-23-5", mpn: "ZL3301", dims: [{ symbol: "A", min: 0.9, max: 1.45 }, { symbol: "b", min: 0.3, max: 0.5 }, { symbol: "D", min: 2.8, nom: 2.9, max: 3.0 }, { symbol: "E", min: 2.6, nom: 2.8, max: 3.0 }, { symbol: "E1", min: 1.5, nom: 1.6, max: 1.7 }, { symbol: "e", nom: 0.95 }, { symbol: "L", min: 0.3, nom: 0.45, max: 0.6 }] },
    { package: "QFN-24", mpn: "ZQ2404", dims: [{ symbol: "D", min: 3.9, nom: 4, max: 4.1 }, { symbol: "E", min: 3.9, nom: 4, max: 4.1 }, { symbol: "D2", min: 2.5, nom: 2.6, max: 2.7 }, { symbol: "E2", min: 2.5, nom: 2.6, max: 2.7 }, { symbol: "b", min: 0.18, nom: 0.25, max: 0.3 }, { symbol: "e", nom: 0.5 }, { symbol: "L", min: 0.3, nom: 0.4, max: 0.5 }] },
    { package: "0603", dims: [{ symbol: "L", min: 1.5, nom: 1.6, max: 1.7 }, { symbol: "W", min: 0.7, nom: 0.8, max: 0.9 }, { symbol: "T", min: 0.2, max: 0.5 }] },
  ];
  it("writes the same .kicad_mod bytes as the generator called directly, fresh and from the disk cache", () => {
    const dir = mkdtempSync(join(tmpdir(), "zhinu-gen-"));
    for (const input of inputs) {
      const direct = writeFootprint(generateLandPattern(input));
      const fresh = runGenerator(IPC_FOOTPRINT_GENERATOR, input, { cache: new DiskGeneratorCache(dir) });
      expect(fresh.provenance).toMatchObject({ generator: "zhinu.ipc7351b", version: 1, cached: false });
      expect(writeFootprint(fresh.output)).toBe(direct);
      // Another process (a new cache on the same folder) reads it from disk.
      const cached = runGenerator(IPC_FOOTPRINT_GENERATOR, input, { cache: new DiskGeneratorCache(dir) });
      expect(cached.provenance.cached).toBe(true);
      expect(writeFootprint(cached.output)).toBe(direct);
    }
    expect(readdirSync(join(dir, "zhinu.ipc7351b@1"))).toHaveLength(inputs.length);
  });
});

describe("through the session (D0368, D0369)", () => {
  let url = "";
  let close: () => void;
  beforeAll(async () => {
    writeV1(WS, "old");
    const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
    close = () => http.close();
  });
  afterAll(() => close());

  it("opens a v1 library as v2, revises a changed cell, and records a generated n-port's generator", async () => {
    const s = await connectSession(url, ben, WebSocket as never);
    try {
      await s.call("cell.create", { name: "v2" });
      // The server migrated the folder when it started.
      expect(readLibraryReadme(readFileSync(join(WS, "libraries", "old", "README.md"), "utf8"))?.schemaVersion).toBe(LIBRARY_SCHEMA_VERSION);
      const sum = (await s.call("libraries.cells", { library: "old" })).cells[0]!;
      expect(sum).toMatchObject({ name: "R330", packages: { "0603": { footprint: "Resistor_SMD:R_0603_1608Metric" } }, defaultPackage: "0603", role: "family", revision: 1 });
      expect(sum.domain!.parameters.map((p) => [p.name, p.type])).toEqual([["package", "choice"], ["value", "free"]]);
      const { cell } = await s.call("libraries.cell", { library: "old", cell: "R330" });
      const again = await s.call("libraries.putCell", { library: "old", cell });
      expect(again.cell.revision).toBe(1);
      const changed = await s.call("libraries.putCell", { library: "old", cell: { ...cell, description: "330 Ω thick film", why: "say what it is" } });
      expect(changed.cell).toMatchObject({ revision: 2, revisions: [{ revision: 2, by: "Ben", note: "say what it is" }] });

      const placed = await s.call("libraries.place", { library: "generic", cell: "NPort", parameters: { ports: "left: IN; right: OUT; bottom: GND", value: "LDO" }, at: { x: 50.8, y: 50.8 } });
      const b = (await s.call("libraries.stack", {})).bindings[placed.uuid!]!;
      expect(b).toMatchObject({ cell: "NPort", revision: 1, generated: { view: "symbol", generator: "zhinu.nport", version: 1 } });
      expect(b.generated!.inputs).toMatch(/^[0-9a-f]{16}$/);
      const r = await s.call("libraries.place", { library: "generic", cell: "R", package: "0805", parameters: { value: "1k" }, at: { x: 76.2, y: 50.8 } });
      expect((await s.call("libraries.stack", {})).bindings[r.uuid!]).toMatchObject({ cell: "R", package: "0805", revision: 1 });
    } finally {
      s.close();
    }
  });
});
