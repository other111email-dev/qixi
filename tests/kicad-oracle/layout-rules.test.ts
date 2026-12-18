/**
 * Layout rules oracle (D0093, D0014): rules derived from knowledge facts,
 * written into a real KiCad project, must be the rules KiCad's DRC applies.
 * kicad-cli doesn't fail on a rules file it can't parse (it falls back to the
 * implicit rules), so each kind of rule has to be seen firing: KiCad's routed
 * pic_programmer demo gets facts that its tracks break (VCC carries more
 * current than its 0.8 mm tracks allow, VPP is high voltage, a net has a
 * length limit), and DRC must report exactly those, with our classes and
 * rule names, while the demo's own POWER class still applies.
 */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deriveLayoutRules, Engine, reviewLayout, sketchParts, type Actor, type Project } from "@zhinu/core";
import { exportKicadSchematic, importKicadPcb, importKicadSchematic, layoutRuleFiles } from "@zhinu/kicad-io";
import { afterAll, describe, expect, it } from "vitest";

const DEMOS = process.env.KICAD_DEMOS_DIR ?? "/usr/share/kicad/demos";
const hasKicadCli = (() => {
  try {
    execFileSync("kicad-cli", ["version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();
const demo = join(DEMOS, "pic_programmer");
const tmp: string[] = [];
afterAll(() => tmp.forEach((d) => rmSync(d, { recursive: true, force: true })));

const ben: Actor = { kind: "human", id: "Ben" };
let n = 0;
const host = { now: () => "2026-11-18T12:00:00Z", newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}` };
const fact = (net: string, quantity: string, unit: string, v: object, text: string) => ({ type: "knowledge.add", args: { target: { type: "net", name: net }, kind: "expected", text, expected: { quantity, unit, ...v, method: "calculated" } } });

interface Violation { type: string; description: string; items: { description: string }[] }
function drc(pcb: string): Violation[] {
  const out = join(pcb, "..", "drc.json");
  execFileSync("kicad-cli", ["pcb", "drc", "--format", "json", "--severity-all", "-o", out, pcb], { stdio: "pipe", timeout: 120_000 });
  return (JSON.parse(readFileSync(out, "utf8")) as { violations: Violation[] }).violations;
}
const on = (v: Violation[], type: string, net: string) => v.filter((x) => x.type === type && x.items.some((i) => i.description.includes(`[${net}]`)));

describe.skipIf(!hasKicadCli || !existsSync(demo))("layout rules in KiCad's DRC (kicad-cli)", () => {
  it("net classes and custom rules from facts are what DRC enforces on a routed board", async () => {
    const project: Project = await importKicadSchematic("pic_programmer.kicad_sch", async (p) => readFileSync(join(demo, p), "utf8"));
    const e = new Engine(project, host);
    e.dispatch(ben, [
      fact("VCC", "current", "A", { max: 3 }, "VCC feeds the target and the programmer: up to 3 A"),
      fact("VPP", "DC voltage", "V", { nominal: 200 }, "VPP is a 200 V test rail (for this test)"),
      fact("/VPP{slash}MCLR", "DC voltage", "V", { nominal: -200 }, "MCLR swings to −200 V (for this test)"),
      fact("/pic_sockets/VCC_PIC", "trace length", "mm", { max: 5 }, "keep VCC_PIC short"),
    ]);
    const set = deriveLayoutRules(e.state);
    expect(set.rules.filter((r) => r.active).map((r) => r.id).sort()).toEqual(["current:3 A", "length:/pic_sockets/VCC_PIC", "spacing:/VPP{slash}MCLR|VPP", "voltage:1.25"]);

    const dir = mkdtempSync(join(tmpdir(), "zhinu-rules-"));
    tmp.push(dir);
    cpSync(demo, dir, { recursive: true });
    const before = drc(join(dir, "pic_programmer.kicad_pcb"));
    for (const [rel, text] of Object.entries(exportKicadSchematic(e.state))) writeFileSync(join(dir, rel), text);
    const files = layoutRuleFiles(e.state, { pro: readFileSync(join(dir, "pic_programmer.kicad_pro"), "utf8") });
    writeFileSync(join(dir, files.files.pro), files.pro);
    writeFileSync(join(dir, files.files.dru), files.dru!);
    const after = drc(join(dir, "pic_programmer.kicad_pcb"));

    // Current: VCC's 0.8 mm tracks are under the 1.4 mm the rule asks for; nothing like it before.
    expect(on(before, "track_width", "VCC")).toHaveLength(0);
    const width = on(after, "track_width", "VCC");
    expect(width.length).toBeGreaterThan(0);
    expect(width[0]!.description).toMatch(/min width 1\.4000 mm; actual 0\.8000 mm/);
    // Voltage: VPP's class clearance applies to its neighbours.
    const hv = after.filter((x) => x.type === "clearance" && x.description.includes("netclass 'Zhinu-200V'"));
    expect(hv.length).toBeGreaterThan(0);
    expect(hv.every((x) => x.items.some((i) => /\[VPP\]|\[\/VPP\{slash\}MCLR\]/.test(i.description)))).toBe(true);
    // Length: the custom rule, by its name.
    const len = on(after, "length_out_of_range", "/pic_sockets/VCC_PIC");
    expect(len.length).toBeGreaterThan(0);
    expect(len[0]!.description).toContain("rule 'Zhinu: /pic_sockets/VCC_PIC: routed length ≤ 5.00 mm (length:/pic_sockets/VCC_PIC)'");
    // The demo's own POWER class (GND, VCC) is still in the project.
    const pro = JSON.parse(readFileSync(join(dir, "pic_programmer.kicad_pro"), "utf8"));
    expect(pro.net_settings.classes.map((c: { name: string }) => c.name)).toContain("POWER");
    // The layout review (D0095) on the same routed board agrees with KiCad's DRC: as many narrow VCC segments as DRC reports.
    const id = (ref: string) => sketchParts(e.state).find((p) => p.ref === ref)!.symbol.uuid;
    e.dispatch(ben, { type: "knowledge.group.create", args: { name: "PIC socket decoupling", kind: "decoupling", members: [{ type: "symbol", id: id("U5") }, { type: "symbol", id: id("C6") }, { type: "symbol", id: id("C7") }] } });
    const review = reviewLayout(e.state, importKicadPcb(readFileSync(join(dir, "pic_programmer.kicad_pcb"), "utf8"), "pic_programmer.kicad_pcb"));
    const w = review.findings.find((f) => f.id === "width:VCC")!;
    expect(w.severity).toBe("error");
    expect(w.title).toMatch(new RegExp(`^VCC: ${width.length} tracks? narrower than 1\\.4 mm`));
    // C6 and C7 sit where the demo's designer put them: the review measures them against U5's VCC_PIC pin.
    expect(review.findings.filter((f) => f.check === "decoupling").map((f) => f.id).sort()).toEqual(["decoupling:C6", "decoupling:C7"]);
    // The schematic still reads the same in KiCad (the export check, D0014).
    execFileSync("kicad-cli", ["sch", "export", "netlist", "-o", join(dir, "x.net"), join(dir, "pic_programmer.kicad_sch")], { stdio: "pipe" });
  }, 180_000);
});
