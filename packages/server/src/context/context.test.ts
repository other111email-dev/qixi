import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { UnitContextConfig } from "@zhinu/core";
import { describe, expect, it, vi } from "vitest";
import { parseCsv } from "./csv.ts";
import { UnitContextHost } from "./index.ts";
import { lookupLocalFile } from "./local-file.ts";
import { mapMes, mesEnabled } from "./mes-http.ts";
import { lookupTestLogs } from "./test-logs.ts";

const FIX = join(import.meta.dirname, "../../../../fixtures/unit");
const ben = { kind: "human" as const, id: "Ben" };

/** The example config with absolute paths, in a fresh config folder. */
function config(extra: Partial<UnitContextConfig> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "zhinu-unit-"));
  const cfg = JSON.parse(readFileSync(join(FIX, "unit-context.json"), "utf8")) as UnitContextConfig;
  cfg.localFile = { path: join(FIX, "units.json") };
  cfg.testLogs = { ...cfg.testLogs!, dir: join(FIX, "test-logs") };
  writeFileSync(join(dir, "unit-context.json"), JSON.stringify({ ...cfg, ...extra }));
  return dir;
}
const designs = () => [
  { id: "fixture/rc_filter", label: "Test design: rc_filter", dir: "/nonexistent", root: "rc_filter.kicad_sch" },
  { id: "fixture/opamp_units", label: "Test design: opamp_units", dir: "/nonexistent", root: "opamp_units.kicad_sch" },
];

describe("csv", () => {
  it("quotes, semicolons, BOM", () => {
    expect(parseCsv('﻿a;b\n"x;1";"say ""hi"""\n')).toEqual([{ a: "x;1", b: 'say "hi"' }]);
  });
});

describe("local file adapter", () => {
  it("JSON: by traveler ID, unit serial or a board serial", () => {
    for (const id of ["TRV-1001", "U-1001", "b-1001-2"]) {
      const p = lookupLocalFile(join(FIX, "units.json"), id)!;
      expect(p.unit).toMatchObject({ serial: "U-1001", revision: "C" });
      expect(p.boards).toHaveLength(2);
      expect(p.productionStep).toEqual({ name: "ICT", index: 3, of: 7, station: "ICT-2" });
      expect(p.extra).toEqual({ order: "WO-4711" });
    }
    expect(lookupLocalFile(join(FIX, "units.json"), "TRV-2002")!.boards).toEqual([{ serial: "B-2002-1", design: "OPA-200", revision: "A", firmware: "2.0.1", position: "board 1" }]);
    expect(lookupLocalFile(join(FIX, "units.json"), "nope")).toBeNull();
  });

  it("CSV: one row per board", () => {
    const p = lookupLocalFile(join(FIX, "units.csv"), "U-1001")!;
    expect(p.unit).toMatchObject({ serial: "U-1001", product: "PSU-100 bench supply", revision: "C" });
    expect(p.boards!.map((b) => [b.serial, b.design, b.revision, b.variant, b.firmware])).toEqual([
      ["B-1001-1", "RCF-100", "C", undefined, "1.4.2"],
      ["B-1001-2", "OPA-200", "A", "LN", "0.9.0"],
    ]);
    expect(p.productionStep).toEqual({ name: "ICT", station: "ICT-2" });
  });
});

describe("test-log adapter", () => {
  it("newest logs for the unit and its boards, generic CSV and JSON", () => {
    const cfg = UnitContextConfig.parse({ testLogs: { dir: join(FIX, "test-logs") } }).testLogs!;
    const p = lookupTestLogs(cfg, ["U-1001", "B-1001-2"])!;
    const rail = p.latestTests!.find((t) => t.testId === "3V3 rail")!;
    expect(rail).toMatchObject({ result: "fail", measured: 2.91, limits: { low: 3.2, high: 3.4 }, unit: "V", station: "ICT-2", logFile: "ict/ICT-2_U-1001_20261114T0912.csv" });
    expect(p.latestTests!.find((t) => t.testId === "gain 1 kHz")).toMatchObject({ result: "pass", measured: 20.1, unit: "dB", station: "FCT-1", at: "2026-11-13T16:40:00Z" });
    expect(p.latestTests!.some((t) => t.measured === 3.31)).toBe(false); // U-2002's log
  });

  it("renamed columns through the config", () => {
    const dir = mkdtempSync(join(tmpdir(), "zhinu-logs-"));
    writeFileSync(join(dir, "run.csv"), "UUT,Step Name,Outcome,Reading\nX-1,VBAT,Failed,11.2\n");
    const cfg = UnitContextConfig.parse({ testLogs: { dir, columns: { serial: "UUT", testId: "Step Name", measured: "Reading" } } }).testLogs!;
    expect(lookupTestLogs(cfg, ["X-1"])!.latestTests).toMatchObject([{ testId: "VBAT", result: "fail", measured: 11.2 }]);
  });
});

describe("MES adapter (skeleton)", () => {
  it("is off unless enabled with a URL, and never fetches then", async () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    expect(mesEnabled(undefined)).toBe(false);
    expect(mesEnabled(UnitContextConfig.parse({ mes: { url: "http://x/{id}" } }).mes)).toBe(false);
    const host = new UnitContextHost(designs, config());
    await host.scan("Ben", "TRV-1001");
    expect(fetch).not.toHaveBeenCalled();
    fetch.mockRestore();
    host.close();
  });

  it("maps a response by dotted paths", () => {
    const mes = UnitContextConfig.parse({ mes: { enabled: true, url: "http://x/{id}", fields: { "unit.serial": "sn", "unit.product": "item.name", "productionStep.name": "routing.current", boards: "children" } } }).mes!;
    expect(mapMes({ sn: "U-5", item: { name: "PSU" }, routing: { current: "burn-in" }, children: [{ serial: "B-5", design: "RCF-100", rev: "B" }] }, mes)).toMatchObject({
      unit: { serial: "U-5", product: "PSU" }, productionStep: { name: "burn-in" }, boards: [{ serial: "B-5", design: "RCF-100", revision: "B" }], source: { adapter: "mes-http" },
    });
  });
});

describe("host", () => {
  it("scan → unit, boards with chosen designs and warnings, step, tests, person", async () => {
    const host = new UnitContextHost(designs, config());
    const seen: unknown[] = [];
    host.onChange = (_p, c) => seen.push(c);
    const ctx = await host.scan("Ben", "TRV-1001", { via: "wedge" });
    expect(ctx.unit).toMatchObject({ serial: "U-1001", product: "PSU-100 bench supply", source: { adapter: "local-file" } });
    expect(ctx.boards[0]!.match).toMatchObject({ designId: "fixture/rc_filter", revision: "B", exact: false, warning: "board B-1001-1 is rev C, newest design here is rev B" });
    expect(ctx.boards[1]!.match).toMatchObject({ designId: "fixture/opamp_units", exact: true }); // no variants declared here: the base design is it
    expect(ctx.productionStep).toMatchObject({ name: "ICT", index: 3, of: 7 });
    expect(ctx.latestTests[0]).toMatchObject({ testId: "5V rail" });
    expect(ctx.person).toMatchObject({ id: "Ben", role: "technician", level: "2" });
    expect(ctx.warnings).toContain("board B-1001-1 is rev C, newest design here is rev B");
    expect(host.prompt("Ben")).toContain("3V3 rail: FAIL, measured 2.91 V limits 3.2…3.4");

    // Corrections win and say who made them.
    const fixed = host.correct("Ben", { boards: [{ serial: "B-1001-1", revision: "B" }] }, ben);
    expect(fixed.boards[0]).toMatchObject({ revision: "B", source: { adapter: "manual", by: "Ben" }, match: { exact: true } });
    expect(seen).toHaveLength(2);
    host.clear("Ben");
    expect(seen.at(-1)).toBeNull();
    host.close();
  });

  it("data on the label works with no adapters at all", async () => {
    const host = new UnitContextHost(designs, mkdtempSync(join(tmpdir(), "zhinu-unit-")));
    const ctx = await host.scan("tech1", "SN=U-2002;PN=AMP-2;REV=A;STEP=FCT;board1.sn=B-2002-1;board1.design=opamp_units;board1.rev=A;board1.fw=2.0.1");
    expect(ctx).toMatchObject({ unit: { serial: "U-2002", product: "AMP-2" }, productionStep: { name: "FCT" }, person: { id: "tech1" } });
    expect(ctx.boards[0]).toMatchObject({ firmware: "2.0.1", match: { designId: "fixture/opamp_units", exact: false } }); // no revision known for the design
    host.close();
  });

  it("an unknown ID says so, and a new test log updates the unit on the bench", async () => {
    const logs = mkdtempSync(join(tmpdir(), "zhinu-logs-"));
    cpSync(join(FIX, "test-logs"), logs, { recursive: true });
    const host = new UnitContextHost(designs, config({ testLogs: { dir: logs, format: "auto", columns: {}, files: 5 } }));
    expect((await host.scan("Ben", "TRV-9999")).warnings[0]).toContain("isn't in");
    await host.scan("Ben", "TRV-1001");
    const updated = new Promise((r) => (host.onChange = (_p, c) => c?.latestTests.some((t) => t.testId === "retest 3V3") && r(c)));
    writeFileSync(join(logs, "retest_U-1001.csv"), "serial,test,result,measured,time\nU-1001,retest 3V3,PASS,3.30,2026-11-14T11:00:00Z\n");
    // The file watcher can take seconds on a busy machine: wait for the update (the test's timeout catches one that never comes).
    await expect(updated).resolves.toBeTruthy();
    host.close();
  });
});
