/** The permission table (Q0058): complete over the live handlers, and what its parameter guards let through. */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Session } from "../session.ts";
import { checkDeck, checkEditorParams, type GuardContext, GUARDS, METHOD_ACCESS, sharedKbPath } from "./methods.ts";

process.env.ZHINU_FEATURES = "all";
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
const REPO = join(import.meta.dirname, "../../../..");

describe("the permission table", () => {
  it("says who may call every method the session has, and names none it hasn't", () => {
    const s = new Session({ fixtures: join(REPO, "fixtures/kicad") }, { workspace: mkdtempSync(join(tmpdir(), "zhinu-ws-")), kbWatch: false });
    const live = s as unknown as { handlers: object; addon: object };
    const names = [...Object.keys(live.handlers), ...Object.keys(live.addon)];
    expect(names.length).toBeGreaterThan(300);
    // A new method: add its line to access/methods.ts. Until then only the owner may call it.
    expect(names.filter((m) => !(m in METHOD_ACCESS))).toEqual([]);
    expect(Object.keys(METHOD_ACCESS).filter((m) => !names.includes(m))).toEqual([]);
    s.close();
  });

  it("AI, terminals, Python, the lab, settings, folders and file import are the owner's (Ben's list)", () => {
    const owners = Object.entries(METHOD_ACCESS).filter(([m]) => /^(chat|python|lab|folder|explorer|voice|cloud|agents)\./.test(m) || /^(features\.(set|decide)|files\.(browse|reveal|openPlaces|openInKicad)|cell\.import(Project|Altium|Pads|Orcad)|cell\.reimport)$/.test(m));
    expect(owners.length).toBeGreaterThan(60);
    expect(owners.filter(([, l]) => l !== "owner")).toEqual([]);
  });
});

describe("what a non-owner's parameters may reach", () => {
  it("knowledge base files: projects and libraries, never the chats, records or hidden folders", () => {
    for (const ok of ["projects/p/cells/c/README.md", "libraries/basic/r.json", "technologies/x.json"]) expect(sharedKbPath(ok), ok).toBe(true);
    for (const no of ["", "_kb/kb.json", "AGENTS.md", "projects/p/chat/x.md", "projects/p/Chat/x.md", "projects/.git/config", "projects/../_kb/kb.json", "../x", "/etc/passwd", "projects/p/_kb/x", "projects\\..\\_kb\\kb.json"]) expect(sharedKbPath(no), no).toBe(false);
  });

  const c: GuardContext = { person: "Mei", kbPath: (_r, p) => (p.startsWith("out") ? undefined : p), jobBy: (id) => (id === "hers" ? "Mei" : "Ben") };
  const lets = (m: keyof typeof GUARDS, p: Record<string, unknown>) => {
    try {
      GUARDS[m]!(p, c);
      return true;
    } catch (e) {
      expect((e as Error).message).toMatch(/owner/);
      return false;
    }
  };
  it("paths, folders and others' jobs are refused", () => {
    expect(lets("files.read", { root: "kb", path: "projects/a.md" })).toBe(true);
    expect(lets("files.read", { root: "kb", path: "_kb/kb.json" })).toBe(false);
    expect(lets("files.read", { root: "kb", path: "outside" })).toBe(false);
    expect(lets("plot.big.open", { fileId: "disk:kb:projects/a.raw" })).toBe(true);
    expect(lets("plot.big.open", { fileId: "folder:/etc/passwd" })).toBe(false);
    expect(lets("cell.importNetlist", { text: "x" })).toBe(true);
    expect(lets("cell.importNetlist", { path: "/etc/passwd" })).toBe(false);
    expect(lets("layout.fab.write", { dir: "/tmp" })).toBe(false);
    expect(lets("sim.firmware.set", { symbol: "x", text: ":00000001FF" })).toBe(true);
    expect(lets("sim.firmware.set", { symbol: "x", path: "projects/p/build/a.hex" })).toBe(true);
    for (const path of ["projects/p/chat/files/a.hex", "_kb/a.hex", "projects/.git/a.hex", "outside.hex"]) expect(lets("sim.firmware.set", { symbol: "x", path }), path).toBe(false);
    expect(lets("footprint.model", { path: "${KICAD9_3DMODEL_DIR}/R.3dshapes/R_0603.step" })).toBe(true);
    for (const path of ["/etc/passwd", "${KIPRJMOD}/../../x.step", "${HOME}/x.step", "${KIPRJMOD}/x.json"]) expect(lets("footprint.model", { path }), path).toBe(false);
    expect(lets("jobs.cancel", { id: "hers" })).toBe(true);
    expect(lets("jobs.cancel", { id: "his" })).toBe(false);
  });

  it("a simulation an editor writes can't reach the shell or files, however it is carried", () => {
    expect(() => checkDeck("V1 in 0 1\nR1 in 0 1k\n.tran 1u 1m\n.end")).not.toThrow();
    const shell = ".control\nshell rm -rf x\n.endc";
    expect(() => checkDeck(shell)).toThrow(/reaches outside/);
    for (const hidden of ["t\n*#shell id", "t\n##shell id", "*ng_script\nshell id", "t\nR1 a 0 `id`", "t\n.controlled\nshell id\n.endc", "t\n.control\n\v.endc\nshell id\n.endc"]) expect(() => checkDeck(hidden), hidden).toThrow(/reaches outside/);
    const write = { type: "sim.file.write", args: { path: "a.cir", text: shell } };
    const bad: unknown[] = [
      { command: write }, { commands: [write] }, { proposal: { commands: [{ x: [write] }] } },
      { command: { type: "sim.file.approve", args: {} } }, { command: { type: "kicad.reimport", args: {} } },
      { fields: { "Sim.Library": "/etc/passwd" } }, { fields: { "Sim.Library": "../../x.lib" } }, { args: { name: "Sim.Library", value: "/etc/passwd" } },
      { text: '.include "/etc/passwd"' }, { text: "R1 a b 1\n.lib ../../x.lib tt" },
      { text: ".incpslt /etc/passwd" }, { text: ".inc\rlude /etc/passwd" },
    ];
    for (const b of bad) expect(() => checkEditorParams(b), JSON.stringify(b)).toThrow(/owner/);
    for (const ok of [{ command: { type: "sim.file.write", args: { text: "R1 a 0 1k" } } }, { fields: { "Sim.Library": "models/x.lib" } }, { fields: { "Sim.Library": "${ZHINU_GENERIC}/opamp.lib" } }, { text: ".include models/x.lib" }]) expect(() => checkEditorParams(ok), JSON.stringify(ok)).not.toThrow();
  });
});
