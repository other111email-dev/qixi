/** registers.jsonl and errata.jsonl (Qixi Q0594, Q0595), on made-up chips: a microcontroller's block, a sensor, a flash driven by commands. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { describeRegister, dimNames, erratumProblem, erratumText, errataFor, fieldBits, findRegister, migrateRegisters, parseErrata, parseRegisters, registerFindings, registersText, svdInt, svdNumber, type RegDoc } from "./index.ts";

const dir = join(import.meta.dirname, "../../../fixtures/registers"), read = (f: string) => readFileSync(join(dir, f), "utf8");
const text = read("registers.jsonl"), doc = parseRegisters(text);
const head = { kind: "registers", schemaVersion: 2, part: { mpn: "X" }, sources: [{ id: "s1", name: "Made up" }] };
const file = (...lines: object[]): RegDoc => parseRegisters([head, ...lines].map((l) => JSON.stringify(l)).join("\n"));
const from = { source: "s1", page: 1 };
const reg = (fields: object[], more: object = {}) => file({ kind: "peripheral", id: "P", from }, { kind: "register", id: "P.R", size: "8", fields, from, ...more });

describe("registers.jsonl", () => {
  it("is read and written back byte for byte, and everything in it holds together", () => {
    expect(doc.problems).toEqual([]);
    expect(registerFindings(doc)).toEqual([]);
    expect(registersText(doc)).toBe(text);
  });
  it("finds a name through a repeated field and a block derived from another", () => {
    expect(findRegister(doc, "TIM.CFG.MODE2")?.lsb).toBe(8);
    expect(findRegister(doc, "TIM2.CFG.MODE2")).toMatchObject({ via: "TIM.CFG", lsb: 8 });
    expect(findRegister(doc, "CFG.EN", "TIM.LOAD")?.field?.name).toBe("EN");
    for (const p of ["TIM.CFG.MODE9", "TIM.NONE", "toString", "TIM.CFG.constructor", ""]) expect(findRegister(doc, p), p).toBeUndefined();
  });
  it("says what a bit means, with its state, its way to be written and its page", () => {
    expect(describeRegister(doc, "TIM2.CFG.PIN1")).toMatch(/bits 7 to 6.*as TIM\.CFG.*MODE1 is 00: 00 analog, 01 floating.*MODE1 is 01 or 10 or 11: 00 push-pull, 01 open-drain.*Made-up manual rev 2, page 11/);
    expect(describeRegister(doc, "TIM.LOAD")).toContain("counts only after the update event, when CFG.EN is 1");
    expect(describeRegister(doc, "TIM.LOAD")).toContain("written only while CFG.LOCK is 0");
    expect(describeRegister(doc, "FLASH.SR.QE")).toMatch(/right after cmd:write-enable: kept.*right after cmd:volatile: until power-off.*delivered as 1/);
    expect(describeRegister(doc, "FLASH.SR.LB")).toContain("a written 1 stays for ever");
    expect(describeRegister(doc, "TIM.NOPE")).toBeUndefined();
  });
  it("names what doesn't hold together", () => {
    const found = (d: RegDoc) => registerFindings(d).join("\n");
    expect(found(reg([{ name: "A", bitOffset: "0", bitWidth: "4" }, { name: "B", bitOffset: "3", bitWidth: "1" }]))).toContain("P.R.B: shares bits with A");
    expect(found(reg([{ name: "A", bitOffset: "7", bitWidth: "2" }]))).toContain("outside 8 bits");
    expect(found(reg([{ name: "A", bitOffset: "0", bitWidth: "1", enumeratedValues: [{ enumeratedValue: [{ value: "2" }] }] }]))).toContain("needs more than 1 bits");
    expect(found(reg([{ name: "A", bitOffset: "0", bitWidth: "2", enumeratedValues: [{ enumeratedValue: [{ value: "#1x" }, { value: "3" }] }] }]))).toContain("3 is said twice");
    expect(found(reg([{ name: "A", bitOffset: "0", bitWidth: "1", writable: { GONE: "1" } }]))).toContain("P.R.A: GONE isn't here");
    expect(found(reg([{ name: "A", bitOffset: "0", bitWidth: "1", enumeratedValues: [{ when: { GONE: "1" }, enumeratedValue: [] }] }]))).toContain("GONE isn't here");
    expect(found(reg([], { worksAfter: { write: "GONE" } }))).toContain("P.R: GONE isn't here");
    expect(found(reg([], { writeBy: [{ command: "cmd:gone" }] }))).toContain("cmd:gone isn't here");
    expect(found(reg([], { by: "r9" }))).toContain("reader r9 isn't in the header");
    expect(found(reg([{ name: "RO", bitOffset: "0", bitWidth: "1", access: "read-only" }, { name: "WO", bitOffset: "0", bitWidth: "1", access: "write-only" }]))).toBe("");
  });
  it("keeps a line it can't read, and refuses a file from a newer Qixi", () => {
    const d = parseRegisters(`${text}{"kind":"register"}\nnot json\n`);
    expect(d.problems).toHaveLength(2);
    expect(registersText(d)).toBe(`${text}{"kind":"register"}\nnot json\n`);
    expect(() => parseRegisters(JSON.stringify({ ...head, schemaVersion: 99 }))).toThrow(/newer than this Qixi/);
    expect(parseRegisters("").lines).toEqual([]);
    expect(file({ kind: "register", id: "P", writeBy: "cmd:a" }).problems[0]!.message).toContain("writeBy is a list");
    expect(file({ kind: "register", id: "P", by: { kind: "agent" } }).problems[0]!.message).toContain("one of the header's readers");
  });
  it("brings format 1 over: each reader once in the header, the writing command in a list, nothing else touched", () => {
    const by = { kind: "agent", id: "m", at: "2027-01-01" };
    const old = [{ ...head, schemaVersion: 1 }, { kind: "register", id: "A", writeBy: "cmd:w", note: "kept", from, by }, { kind: "command", id: "cmd:w", code: "0x01", from, by }, { kind: "register", id: "B", from, by: { ...by, id: "n" } }].map((l) => JSON.stringify(l)).join("\n") + "\nnot json\n";
    const d = parseRegisters(old);
    expect(d.header).toMatchObject({ schemaVersion: 2, readers: { r1: by, r2: { ...by, id: "n" } } });
    expect(d.lines.map((l) => l.by)).toEqual(["r1", "r1", "r2"]);
    expect(d.lines[0]).toMatchObject({ writeBy: [{ command: "cmd:w" }], note: "kept" });
    expect(d.kept.map((k) => k.text)).toEqual(["not json"]);
    expect(migrateRegisters(migrateRegisters(old))).toBe(migrateRegisters(old));
    expect(migrateRegisters(text)).toBe(text);
  });
  it("reads SVD's numbers, bit places and lists", () => {
    expect([svdInt("0x1F"), svdInt("#101"), svdInt("0b11"), svdInt("+7"), svdInt(5), svdInt("x"), svdInt("")]).toEqual([31, 5, 3, 7, 5, undefined, undefined]);
    expect(svdNumber("#1x")).toEqual({ value: 2n, care: ~1n });
    expect([fieldBits({ bitRange: "[7:4]" }), fieldBits({ lsb: "4", msb: "7" }), fieldBits({ bitOffset: "4", bitWidth: "4" })]).toEqual(Array(3).fill({ lsb: 4, width: 4 }));
    expect(fieldBits({})).toBeUndefined();
    expect([dimNames({ dim: "2", dimIndex: "A-B" }, "R%s"), dimNames({ dim: "2", dimIndex: "3-4" }, "R%s"), dimNames({ dim: "2" }, "R[%s]")]).toEqual([["RA", "RB"], ["R3", "R4"], ["R[0]", "R[1]"]]);
  });
});

describe("errata.jsonl", () => {
  const { errata, problems } = parseErrata(read("errata.jsonl"));
  it("gives what a bit or a pin is hit by, and keeps what holds for its whole block apart", () => {
    expect(problems).toEqual([]);
    const ids = (s: string) => { const e = errataFor(errata, s); return [e.here.map((x) => x.id), e.around.map((x) => x.id)]; };
    expect(ids("reg:TIM.CFG.EN")).toEqual([["e1"], ["e2"]]);
    expect(ids("reg:TIM")).toEqual([["e1", "e2"], []]);
    expect(ids("reg:TIM2")).toEqual([[], []]);
    expect(ids("pin:PA4")).toEqual([["e3"], []]);
    expect(ids("part")).toEqual([["e4"], []]);
    expect(erratumText(errata[0]!)).toBe("The bit reads 0 for one clock after it was set. When: EN is read at once. Way around it: Wait one clock. (revision A, B; Made-up errata sheet rev 3, page 4, 2.1)");
    expect(erratumText(errata[3]!)).toContain("it isn't known which chips; found by Ben: 3.1 mA on board 2");
  });
  it("refuses one without a source, a chip or a word on the way round", () => {
    const ok = errata[0]!;
    expect(erratumProblem(ok)).toBeUndefined();
    for (const bad of [{ source: [] }, { holdsFor: {} }, { holdsFor: "some" }, { about: ["TIM"] }, { workaround: { helps: "yes" } }, { workaround: { helps: "perhaps", text: "x" } }, { text: "" }, { source: [{ document: "no page" }] }]) expect(erratumProblem({ ...ok, ...bad }), JSON.stringify(bad)).toBeDefined();
    expect(parseErrata('{"kind":"knowledge"}\nnope\n').problems).toHaveLength(1);
  });
});
