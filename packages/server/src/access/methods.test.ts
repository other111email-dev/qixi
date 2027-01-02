/** The permission table (Q0058): complete over the live handlers, and what its parameter guards let through. */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newSimText } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { Session } from "../session.ts";
import { changesOpenCell, checkDeck, checkEditorParams, type GuardContext, GUARDS, METHOD_ACCESS, sharedKbPath } from "./methods.ts";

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

  it("the server's own AI settings, terminals, Python, the lab, settings, folders and file import are the owner's (Ben's list)", () => {
    const owners = Object.entries(METHOD_ACCESS).filter(([m]) => /^(chat|python|lab|folder|explorer|voice|cloud|agents)\./.test(m) || /^(features\.(set|decide)|files\.(browse|reveal|openPlaces|openInKicad)|cell\.import(Project|Altium|Pads|Orcad)|cell\.reimport)$/.test(m));
    expect(owners.length).toBeGreaterThan(60);
    // Batch 49 item 11 (Ben's): everybody has a chat, at their own level and about their own chats only (ai/ai.test.ts,
    // chat.ts). These and no others: a new method of the chat is the owner's until it is named here.
    const everyones = ["chat.status", "chat.send", "chat.note", "chat.attachment", "chat.history", "chat.now", "chat.list", "chat.open", "chat.rename", "chat.delete", "chat.stop", "chat.permission", "chat.agent", "chat.reset", "chat.windows", "chat.recent", "cloud.consent"];
    // Q0116: a scope on somebody's own desk, which is theirs and not this server's (lab-shared.test.ts). The server's bench, every other lab.*, stays the owner's.
    const ownDesk = ["lab.shared.list", "lab.shared.start", "lab.shared.answer", "lab.shared.access", "lab.shared.people", "lab.shared.stop", "lab.shared.frame", "lab.shared.settings", "lab.shared.setup", "lab.shared.fit", "lab.shared.capture"];
    // Q0520 (Ben, 2026-12-31: "I want all users be able have this feature"): speaking, where the server writes it down itself.
    // A cloud service stays the owner's, which session.ts checks; so does setting speech up (voice.configure).
    const speaking = ["voice.status", "voice.transcribe"];
    expect(owners.filter(([, l]) => l !== "owner").map(([m]) => m).sort()).toEqual([...everyones, ...ownDesk, ...speaking].sort());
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
      expect((e as Error).message).toMatch(/server admin/);
      return false;
    }
  };
  it("paths, folders and others' jobs are refused", () => {
    expect(lets("files.read", { root: "kb", path: "projects/a.md" })).toBe(true);
    expect(lets("files.read", { root: "kb", path: "_kb/kb.json" })).toBe(false);
    expect(lets("files.read", { root: "kb", path: "outside" })).toBe(false);
    expect(lets("plot.big.open", { fileId: "disk:kb:projects/a.raw" })).toBe(true);
    expect(lets("plot.big.open", { fileId: "folder:/etc/passwd" })).toBe(false);
    for (const m of ["plot.run.open", "plot.run.columns"] as const) expect([lets(m, { fileId: "disk:kb:projects/a.raw" }), lets(m, { fileId: "folder:/etc/passwd" })], m).toEqual([true, false]);
    expect(lets("cell.importNetlist", { text: "x" })).toBe(true);
    expect(lets("cell.importNetlist", { path: "/etc/passwd" })).toBe(false);
    expect(lets("layout.fab.write", { dir: "/tmp" })).toBe(false);
    expect(lets("sim.firmware.set", { symbol: "x", text: ":00000001FF" })).toBe(true);
    expect(lets("sim.firmware.set", { symbol: "x", path: "projects/p/build/a.hex" })).toBe(true);
    for (const path of ["projects/p/chat/files/a.hex", "_kb/a.hex", "projects/.git/a.hex", "outside.hex"]) expect(lets("sim.firmware.set", { symbol: "x", path }), path).toBe(false);
    expect(lets("footprint.model", { path: "${KICAD9_3DMODEL_DIR}/R.3dshapes/R_0603.step" })).toBe(true);
    for (const path of ["/etc/passwd", "${KIPRJMOD}/../../x.step", "${HOME}/x.step", "${KIPRJMOD}/x.json"]) expect(lets("footprint.model", { path }), path).toBe(false);
    expect(lets("footprint.model", { path: "libraries/smd-leds/red/views/3d/red.step" })).toBe(true);
    for (const path of ["libraries/../_kb/x.step", "libraries/a/chat/x.step", "libraries/a/x.json", "projects/p/x.step", "libraries/a/${HOME}/x.step"]) expect(lets("footprint.model", { path }), path).toBe(false);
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
    for (const b of bad) expect(() => checkEditorParams(b), JSON.stringify(b)).toThrow(/server admin/);
    for (const ok of [{ command: { type: "sim.file.write", args: { text: "R1 a 0 1k" } } }, { fields: { "Sim.Library": "models/x.lib" } }, { fields: { "Sim.Library": "${ZHINU_GENERIC}/opamp.lib" } }, { text: ".include models/x.lib" }]) expect(() => checkEditorParams(ok), JSON.stringify(ok)).not.toThrow();
  });

  it("a simulation may take in its cell's own circuit, by the one line Qixi writes, and nothing beside it", () => {
    const write = (text: string) => ({ commands: { type: "sim.file.write", args: { name: "a", text } } });
    const fine = newSimText("A test", { analysis: { kind: "tran", stop: "1m" } } as never);
    expect(fine).toContain("\n.include ../schematic/derived/circuit.cir\n");
    for (const ok of [fine, fine.replace(/\n/g, "\r\n"), `${fine}\n.model d1 d(is=1e-14\n+ rs=1)`, `${fine}\nR9 a 0 1k\n+ tc=1`]) expect(() => checkEditorParams(write(ok)), ok).not.toThrow();
    expect(() => checkEditorParams({ text: fine }, "sim.run")).not.toThrow();
    const line = ".include ../schematic/derived/circuit.cir";
    for (const bad of [
      ".include ../schematic/derived/devices.cir", ".include ../schematic/derived/../derived/circuit.cir", ".include ../../other/views/schematic/derived/circuit.cir", ".include /etc/circuit.cir",
      '.include "../schematic/derived/circuit.cir"', ".inc ../schematic/derived/circuit.cir", ".lib ../schematic/derived/circuit.cir tt", `${line} x`, `${line}/../../x`,
      `${line}\n.include ../../x.lib`, `.include ../../x.lib\n${line}`, `${line}\n.control\nshell id\n.endc`,
      // Going on from the circuit's last line: directly, and past what buildRunDeck takes out in between.
      `${line}\n+ input_file="/etc/passwd"`, `${line}\n\n* x\n.op\n.end\n + file=x`, `${line}\n.tran 1u 1m\n+ x`,
    ]) {
      expect(() => checkEditorParams(write(`t\n${bad}\n.end`)), bad).toThrow(/server admin/);
      // Both guards of a call, as the session asks them.
      expect(() => (GUARDS["sim.run"]!({ text: `t\n${bad}\n.end` }, {} as GuardContext), checkEditorParams({ text: `t\n${bad}\n.end` }, "sim.run")), bad).toThrow(/server admin/);
    }
    // Anywhere else it is a path outside the design's folder like any other: a sheet's text, a part's library, another method.
    for (const other of [{ text: line }, { text: fine }, { fields: { "Sim.Library": "../schematic/derived/circuit.cir" } }, { type: "text.set", args: { text: fine } }, { type: "sim.file.write", args: { name: line, text: fine } }]) expect(() => checkEditorParams(other), JSON.stringify(other)).toThrow(/server admin/);
    expect(() => checkEditorParams({ text: fine, more: line }, "sim.run")).toThrow(/server admin/);
  });
});

it("which calls change the open cell without naming it (Q0125)", () => {
  for (const [m, p] of [["dispatch", {}], ["undo", {}], ["layout.edit", {}], ["layout.setTechnology", {}], ["sim.run", {}], ["sim.netlist", { write: true }], ["cell.setRow", { row: {} }], ["cell.saveSymbol", {}], ["files.write", { root: "design" }], ["masks.set", { id: "x" }], ["bom.setLines", {}], ["libraries.place", { library: "l", cell: "c" }]] as const) expect(changesOpenCell(m, p), m).toBe(true);
  for (const [m, p] of [["cell.open", {}], ["cell.create", {}], ["state.get", {}], ["sim.netlist", {}], ["sim.circuit", {}], ["layout.get", {}], ["layout.route.plan", {}], ["layout.technology.save", {}], ["cell.setRow", { cell: "c", row: {} }], ["cell.saveSymbol", { id: "c" }], ["files.write", { root: "kb" }], ["files.write", { root: "design", cell: "c" }], ["libraries.putCell", {}], ["rooms.write", {}], ["tasks.say", {}], ["datasheet.read", {}]] as const) expect(changesOpenCell(m, p), m).toBe(false);
});
