/** CMSIS-SVD in and out (Qixi Q0594), on a made-up chip that uses what the format allows (fixtures/registers/QX32-DEMO.svd). */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { findRegister, parseRegisters, registerFindings, registersText } from "@zhinu/kb";
import { expect, it } from "vitest";
import { exportSvd, importSvd, parseXml, svdDifferences } from "@zhinu/core/svd";

const dir = join(import.meta.dirname, "../../../fixtures/registers"), svd = readFileSync(join(dir, "QX32-DEMO.svd"), "utf8"), own = readFileSync(join(dir, "registers.jsonl"), "utf8");
const source = { id: "s1", name: "QX32-DEMO.svd" } as never;

it("an SVD file comes in, is kept as registers.jsonl, and goes out again with nothing lost or changed", () => {
  const { doc, lost } = importSvd(svd, { source });
  expect(lost).toEqual([]);
  const back = parseRegisters(registersText(doc));
  expect(back.problems).toEqual([]);
  expect(registerFindings(back)).toEqual([]);
  const out = exportSvd(back, { plain: true });
  expect(svdDifferences(parseXml(svd), parseXml(out.text))).toEqual([]);
  expect([out.onlyOurs, out.missing]).toEqual([[], []]);
  expect(findRegister(back, "TIMER1.CH[1].CFG.MODE")?.via).toBe("TIMER0.CH[%s].CFG");
  expect(findRegister(back, "TIMER0.CR2.PRESC")?.field?.bitWidth).toBe("3");
});
it("the comparison sees one changed number, one lost element and one lost attribute", () => {
  const a = parseXml(svd), diff = (from: string, to: string) => { expect(svd).toContain(from); return svdDifferences(a, parseXml(svd.replace(from, to))); };
  expect(diff("0x0000_0008", "0x00000008")).toHaveLength(1);
  expect(diff("<readAction>clear</readAction>", "")).not.toEqual([]);
  expect(diff(' protectionWhenDisabled="s"', "")).not.toEqual([]);
});
it("what only Qixi has travels in vendorExtensions and comes back byte for byte; without it, SVD gets what it can hold", () => {
  const doc = parseRegisters(own), full = exportSvd(doc);
  const again = importSvd(full.text);
  expect(again.lost).toEqual([]);
  expect(registersText(again.doc)).toBe(own);
  const plain = exportSvd(doc, { plain: true });
  expect(plain.text).not.toMatch(/qixi/i);
  expect(plain.onlyOurs).toEqual(expect.arrayContaining(["cmd:write-enable", "value:count", "seq:start", "bus:spi"]));
  expect(plain.missing).toEqual(expect.arrayContaining(["device: version", "device: description"]));
  // meanings that hold in one state only would read as always true there
  expect(plain.text).not.toContain("floating");
  expect(plain.text).toContain("runs");
  expect(importSvd(plain.text).lost).toEqual([]);
});
it("refuses what isn't an SVD file, or is dangerous to read", () => {
  const no = (t: string, why: RegExp) => expect(() => importSvd(t)).toThrow(why);
  no("<html/>", /starts with <device>/);
  no('<!DOCTYPE d [<!ENTITY a "b">]><device/>', /DOCTYPE/i);
  no("<device>&nope;</device>", /XML line 1/);
  no("<device><name>x</device>", /XML line 1/);
  no("<device>", /XML line 1/);
  no("", /./);
  no(`<device>${"<a>".repeat(200)}${"</a>".repeat(200)}</device>`, /inside each other/);
  no("<device><__proto__>x</__proto__></device>", /./);
  expect(({} as Record<string, unknown>).x).toBeUndefined();
});
