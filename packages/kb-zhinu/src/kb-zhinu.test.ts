/**
 * Zhinü's plugin for the knowledge base engine (D0109 §2, Phase 8 step 3a):
 * a real design (a KiCad fixture imported into Zhinü's format) inside a
 * knowledge base, its facts and groups mapped onto parts, pins and nets.
 */
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { computeNetlist, type Project, saveProject } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { initKb } from "@zhinu/kb-host";
import { importKicadSchematic } from "@zhinu/kicad-io";
import { beforeAll, describe, expect, it } from "vitest";
import { createUnit, findDesigns, loadUnits, logUnitEvent, openZhinuKb } from "./index.ts";

const FIXTURE = join(import.meta.dirname, "../../../fixtures/kicad/rc_filter");
let project: Project;
let r1 = "", c1 = "", netName = "";

beforeAll(async () => {
  process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
  project = await importKicadSchematic("rc_filter.kicad_sch", async (f) => readFileSync(join(FIXTURE, f), "utf8"));
  const symbols = Object.values(project.sheets).flatMap((s) => s.symbols);
  r1 = symbols.find((s) => s.annotations[0]?.reference === "R1")!.uuid;
  c1 = symbols.find((s) => s.annotations[0]?.reference === "C1")!.uuid;
  netName = computeNetlist(project).nets.find((n) => n.nodes.some((x) => x.ref === "R1") && n.nodes.some((x) => x.ref === "C1"))!.name;
});

function write(root: string, base: string, files: Record<string, string>) {
  for (const [p, t] of Object.entries(files)) {
    mkdirSync(join(root, base, p, ".."), { recursive: true });
    writeFileSync(join(root, base, p), t);
  }
}

const fact = (uuid: string, target: unknown, extra: Record<string, unknown> = {}) => ({ uuid, target, kind: "note", text: `fact ${uuid}`, sources: [], basis: "x", because: [], reconfirmed: [], ...extra });
const expected = (nominal: number) => ({ quantity: "DC voltage", unit: "V", nominal, method: "calculated" });

function knowledge(): Record<string, string> {
  return {
    "facts.json": JSON.stringify({
      fa: fact("fa", { type: "symbol", id: r1 }, { kind: "role", text: "R1 sets the corner with C1" }),
      fb: fact("fb", { type: "net", name: netName }, { kind: "expected", expected: expected(2.5) }),
      fc: fact("fc", { type: "net", name: netName }, { kind: "expected", expected: expected(3.3) }),
      fd: fact("fd", { type: "pin", id: c1, pin: "1" }, { kind: "failure", text: "Shorted: the output sits at 0 V" }),
      fe: fact("fe", { type: "net", name: netName }, { kind: "expected", expected: expected(9), retired: { by: "Ben", at: "2026-11-01" } }),
    }),
    "groups.json": JSON.stringify({ g1: { uuid: "g1", name: "RC low-pass", kind: "filter", members: [{ type: "symbol", id: r1 }, { type: "symbol", id: c1 }], basis: "x", reconfirmed: [] } }),
  };
}

describe("a design in the D0108 layout (knowledge beside hardware/)", () => {
  let root = "";
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "zhinu-kbz-"));
    initKb(root, newKbFiles("T"));
    const p = { ...project, knowledge: {}, groups: {} };
    write(root, "products/rc/hardware", saveProject(p));
    write(root, "products/rc/knowledge", knowledge());
  });

  it("finds designs by content, not by path", () => {
    expect(findDesigns(root)).toEqual(["products/rc/hardware"]);
  });

  it("maps facts to parts, pins and nets, named by designator and net name", async () => {
    const { index } = await openZhinuKb(root);
    const about = (id: string) => index.nodes[id]!.about.map((a) => `${a.subject}${a.alias ? `(${a.alias})` : ""}${a.context ? "*" : ""}`);
    expect(about("fa")).toEqual([`part:${r1}(R1)`, "design:products/rc(rc_filter)*"]);
    expect(about("fd")).toEqual([`pin:${c1}.1(C1.1)`, `part:${c1}(C1)`, "design:products/rc(rc_filter)*"]);
    expect(index.nodes["fb"]!.claims).toEqual({ "DC voltage": { unit: "V", nominal: 2.5 } });
    expect(index.nodes["g1"]).toMatchObject({ kind: "group", is: ["group:g1"], aliases: ["RC low-pass"] });
    expect(index.subjects[`part:${r1}`]!.aliases).toEqual(["R1"]);
    expect(index.subjects[`net:products/rc/${netName}`]!.homes).toEqual(["path:products/rc/hardware/schematic.jsonl"]);
    expect(index.nodes["path:products/rc/hardware/schematic.jsonl"]).toMatchObject({ kind: "design", is: ["design:products/rc"] });
  });

  it("sees two facts expecting different values on one net as a contradiction (not the retired one, not across the design)", async () => {
    const { index } = await openZhinuKb(root);
    const c = index.findings.filter((f) => f.code === "contradiction");
    expect(c).toHaveLength(1);
    expect(c[0]!.others!.sort()).toEqual(["fb", "fc"]);
  });

  it("answers 'everything about R1' by name, and finds R1 named in another fact's text", async () => {
    const { index } = await openZhinuKb(root);
    const { aboutGrouped, incoming } = await import("@zhinu/kb");
    const grouped = aboutGrouped(index, `part:${r1}`);
    expect(Object.keys(grouped).sort()).toEqual(["group", "role"]);
    expect(incoming(index, `part:${c1}`).some((e) => e.via === "mention" && e.from === "fa" && e.text === "C1")).toBe(true);
  });
});

it("reads a design that still keeps its knowledge inside (before the D0108 migration)", async () => {
  const root = mkdtempSync(join(tmpdir(), "zhinu-kbz-old-"));
  write(root, "rc", saveProject({ ...project, knowledge: {}, groups: {} }));
  write(root, "rc/knowledge", knowledge());
  const { index } = await openZhinuKb(root);
  expect(index.nodes["fa"]!.about[0]!.alias).toBe("R1");
  expect(index.subjects[`net:rc/${netName}`]).toBeDefined();
});

it("a design that doesn't load is reported once per open, not once more at every open (batch 37 fixBCD: openKb keeps a plain open)", async () => {
  process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
  const root = mkdtempSync(join(tmpdir(), "zhinu-kbz-broken-"));
  for (const [p, t] of Object.entries(newKbFiles("Broken"))) {
    mkdirSync(join(root, p, ".."), { recursive: true });
    writeFileSync(join(root, p), t);
  }
  write(root, "projects/p/bad/views/schematic", { "schematic.jsonl": `{"kind":"schematic"}\n{ not json\n` });
  const count = async () => (await openZhinuKb(root)).index.findings.filter((f) => f.message.startsWith("design doesn't load")).length;
  const first = await count();
  expect(first).toBe(1);
  expect(await count()).toBe(first);
  expect(await count()).toBe(first);
});

describe("a unit's log", () => {
  it("events written at the same moment each get their own number and all stay (batch 46 item 1)", async () => {
    const root = join(mkdtempSync(join(tmpdir(), "zhinu-units-")), "kb"), ben = { kind: "human" as const, id: "Ben" };
    initKb(root, newKbFiles("T"));
    await createUnit(root, { serial: "B-1", type: "board" }, ben);
    const rs = await Promise.all(["one", "two", "three"].map((text) => logUnitEvent(root, "B-1", { kind: "note", text }, ben)));
    expect(new Set(rs.map((r) => r.id)).size).toBe(3);
    expect(loadUnits(root).logs.get("B-1")!.flatMap((e) => (e.kind === "note" ? [e.text] : []))).toEqual(["one", "two", "three"]);
  });

  it("also when the folder is spelled in several ways: the number is counted again when it is taken", async () => {
    const top = mkdtempSync(join(tmpdir(), "zhinu-units-")), root = join(top, "kb"), link = join(top, "link"), ben = { kind: "human" as const, id: "Ben" };
    initKb(root, newKbFiles("T"));
    symlinkSync(root, link, "junction");
    await createUnit(root, { serial: "B-1", type: "board" }, ben);
    const rs = await Promise.all([root, link, `${root}/`, link, root].map((r, i) => logUnitEvent(r, "B-1", { kind: "note", text: `n${i}` }, ben)));
    expect(rs.map((r) => r.written)).toEqual([true, true, true, true, true]);
    expect(loadUnits(root).logs.get("B-1")!.filter((e) => e.kind === "note")).toHaveLength(5);
  });
});
