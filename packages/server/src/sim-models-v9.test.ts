/**
 * Batch 32 g8 (Qixi Q0020): a knowledge base with D0122's `common/sim-models/` and a library cell's
 * `views/spice/model.json` migrates to kbSchemaVersion 9, and a run gives the same results before and after; the run
 * says which entry each part used. Needs ngspice for the runs (skips without it).
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { type Actor, connectSession, voltageOf } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { initKb, migrateKbV9 } from "@zhinu/kb-host";
import { serve } from "./index.ts";
import { findNgspice } from "./sim/ngspice.ts";
import { simViewDir } from "./sim/view.ts";

const WS = mkdtempSync(join(tmpdir(), "zhinu-kb-v9-"));
initKb(WS, newKbFiles("v9 test"));
process.env.ZHINU_KB = WS;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "sim-models";
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
const FIX = join(import.meta.dirname, "../../../fixtures/kicad");
const ben: Actor = { kind: "human", id: "Ben" };
const ngspice = await findNgspice(true);
const put = (rel: string, text: string) => {
  mkdirSync(dirname(join(WS, rel)), { recursive: true });
  writeFileSync(join(WS, rel), text);
};

/** The old layout (batch 31): written after the server started (its own start migrates a base once). */
function oldLayout() {
  // D0122's library as batch 31 left it: one record for 1N4148, its checks (validated below, by the old path).
  const TEXT = ".subckt D1N4148Z a k\nD1 a k dz\n.model dz D(is=2.52n n=1.752 rs=0.568 bv=100 ibv=5u cjo=4p tt=4n)\n.ends\n";
  put("common/sim-models/1N4148/1N4148.lib", TEXT);
  put("common/sim-models/1N4148/1N4148.lib.json", JSON.stringify({
    id: "sim-model:1N4148", kind: "sim-model", title: "Simulation model: 1N4148", simModelSchemaVersion: 1,
    part: { mpn: "1N4148", aliases: [] }, form: "subckt", file: "1N4148.lib", name: "D1N4148Z", ports: ["a", "k"], pins: {},
    datasheet: { source: "test" }, method: "Shockley diode", numbers: [],
    checks: [{ id: "vf", quantity: "forward voltage", unit: "V", bench: "I1 0 a DC 10m\nXDUT a 0 {model}", analysis: "dc I1 1m 200m 1m", measure: { kind: "at", vector: "v(a)" }, points: [{ x: "10m", expect: 0.72, rel: 0.05, from: "datasheet" }] }],
    default: false,
  }, null, 2));
  // A library cell with KiCad Sim.* fields in views/spice/model.json (library format v5).
  put("libraries/parts/README.md", "---\nformat: zhinu-library\nschemaVersion: 5\nid: library-parts\nkind: library\nname: parts\ntitle: Parts\n---\n# Parts\n");
  put("libraries/parts/BAT54/README.md", "---\nid: parts-bat54\nkind: cell\nschemaVersion: 3\ntitle: BAT54\nlibrary: parts\nname: BAT54\npartKind: diode\nprovenance:\n  origin: human\n  createdBy:\n    kind: human\n    id: Ben\n  createdAt: \"2026-12-01T00:00:00Z\"\n  verification:\n    level: unverified\n    stale: false\n    history: []\n---\n# BAT54\n");
  put("libraries/parts/BAT54/views/symbol/symbol.json", JSON.stringify({ symbol: { libId: "Zhinu_Parts:BAT54", fields: {}, power: "none", unitCount: 1, pins: [], graphics: [], pinNames: { offset: 0.5, hidden: false }, pinNumbersHidden: false } }));
  put("libraries/parts/BAT54/views/spice/model.json", JSON.stringify({ fields: { "Sim.Device": "D", "Sim.Params": "is=2u" } }));
}

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: FIX });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

describe.skipIf(!ngspice.available)("kbSchemaVersion 9 (Q0020): the same results before and after the migration", () => {
  it("validates by the old path, migrates, and the run is the same, now naming the entry", async () => {
    oldLayout();
    const c = await connectSession(url, ben, WebSocket as never);
    // Before: the model is read from common/sim-models/ (one version), validated there.
    const v = await c.call("sim.model.validate", { id: "sim-model:1N4148" });
    expect(v.validation.pass).toBe(true);
    await c.call("cell.open", { id: "fixture/sim_clock" });
    const run = async () => {
      const r = await c.call("sim.run", { analysis: { kind: "op" } });
      const files = await c.call("sim.files", {});
      const rel = files.runs[0]!.dir.replace(/^sims\//, "").replace(/\/points\/.*$/, "");
      const rec = JSON.parse(readFileSync(join(simViewDir(files.dir!), rel, "run.json"), "utf8"));
      return { vd: voltageOf(r.run, "VD")!.volts, d1: rec.partModels.find((u: { ref: string }) => u.ref === "D1") };
    };
    const before = await run();
    expect(before.d1).toMatchObject({ source: "entry", id: "sim-model:1N4148", why: expect.stringMatching(/old common\/sim-models/) });

    // The knowledge base as batch 31 left it (the server started at 9 because initKb made it so): back to 8, then migrate.
    const cfgPath = join(WS, "_kb/kb.json");
    const { kbV9Steps: _s, ...cfg } = JSON.parse(readFileSync(cfgPath, "utf8"));
    writeFileSync(cfgPath, JSON.stringify({ ...cfg, kbSchemaVersion: 8 }));
    const m = migrateKbV9(WS);
    expect(m.to).toBe(9);
    expect(existsSync(join(WS, "common"))).toBe(false);
    expect(existsSync(join(WS, "libraries/parts/BAT54/views/models/kicad/entry.json"))).toBe(true);
    // No cell had 1N4148: a new cell in the own library holds it (its sidecar was last written by a person, Ben validated it: "datasheet").
    expect(existsSync(join(WS, "libraries/parts/1N4148/views/models/datasheet/entry.json"))).toBe(true);

    const after = await run();
    expect(after.vd).toBe(before.vd);
    expect(after.d1).toMatchObject({ source: "entry", id: "model:parts-1n4148:datasheet", cell: "parts-1n4148", entry: "datasheet" });
    expect(after.d1.hash).toBe(before.d1.hash);
    // The old id still finds it (a part's Zhinu.Sim.Model field written before keeps working).
    expect((await c.call("sim.model.list", { part: "sim-model:1N4148" })).models.map((x) => x.doc.id)).toEqual(["model:parts-1n4148:datasheet"]);
    // The KiCad entry is listed with its cell.
    expect((await c.call("sim.model.entries", { cell: "parts-bat54" })).entries.map((e) => e.entry)).toEqual(["kicad"]);
    c.close();
  });
});
