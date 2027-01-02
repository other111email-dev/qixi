/**
 * A 4-layer board's Gerbers and drill files against kicad-cli (batch 14 item 18, D0321–D0323, D0275, D0014).
 *
 * The op-amp test board (multilayer-fixtures.ts) turned into a JLC 4-layer board, GND on In1.Cu and +12V on
 * In2.Cu as planes, autorouted (the plane nets by fan-out), filled. Zhinü writes it as `.kicad_pcb`
 * (writeKicadPcb, with the JLC04161H-7628 stackup) and as Gerber X2 + Excellon (writeFabFiles); kicad-cli plots
 * the `.kicad_pcb`. All four copper layers (KiCad's FileFunction Copper,L2,Inr / L3,Inr for the inner ones,
 * pcbplot.cpp), the outline and the drill must match object for object within 1 µm (compareGerberImages,
 * compareDrills). kicad-cli also reads the stackup back: its board has 4 copper layers. Skips without kicad-cli.
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyPlaceOps, autoroute, fillZones, JLC_4LAYER, resolveRules } from "@zhinu/board";
import { compareDrills, compareGerberImages, parseExcellon, parseGerber, writeFabFiles } from "@zhinu/board/fab";
import { opampBoard, opampPlane } from "@zhinu/board/testing";
import { readStackup, writeKicadPcb } from "@zhinu/kicad-io";
import { describe, expect, it } from "vitest";
import { hasKicadCli, kicadCliSync } from "./kicad-cli.ts";

const prov = { by: "test", origin: "human" as const, at: "2026-11-27T00:00:00Z" };
const fileFunction = (t: string) => /%TF\.FileFunction,([^*]*)\*%/.exec(t)?.[1];

describe.skipIf(!hasKicadCli)("a 4-layer board's fab files vs kicad-cli (D0321–D0323)", () => {
  it("op-amp board, GND / +12V planes on In1 / In2: copper on all four layers, outline and drill equal", async () => {
    let db = applyPlaceOps(opampBoard(), [{ op: "command", command: { op: "set_technology", technology: JLC_4LAYER } }], prov).db;
    db = applyPlaceOps(db, [{ op: "add_zone", zone: opampPlane("GND", "In1.Cu") }, { op: "add_zone", zone: opampPlane("+12V", "In2.Cu") }], prov).db;
    const rs = resolveRules(db);
    const r = await autoroute(db, rs, { rounds: 2 });
    expect(r.failed).toEqual([]);
    db = fillZones(applyPlaceOps(db, r.ops, prov).db, rs).db;

    const dir = mkdtempSync(join(tmpdir(), "zhinu-multilayer-fab-"));
    mkdirSync(dir, { recursive: true });
    const pcb = join(dir, "opamp4.kicad_pcb");
    const w = writeKicadPcb(db, { title: "opamp 4-layer" });
    writeFileSync(pcb, w.text);
    expect(readStackup(w.text)?.dielectrics.length).toBe(3);
    const layers = ["F.Cu", "In1.Cu", "In2.Cu", "B.Cu", "Edge.Cuts"];
    kicadCliSync(["pcb", "export", "gerbers", "-o", `${dir}/`, "-l", layers.join(","), pcb]);
    kicadCliSync(["pcb", "export", "drill", "-o", `${dir}/`, "--excellon-separate-th", "--excellon-oval-format", "alternate", pcb]);
    const kicad = readdirSync(dir).filter((n) => /\.(g[a-z0-9]+|gbr|drl)$/i.test(n)).map((n) => ({ name: n, text: readFileSync(join(dir, n), "utf8") }));

    const ours = writeFabFiles(db, { name: "zhinu" });
    const problems: string[] = [];
    const compared: string[] = [];
    for (const f of ours.files.filter((x) => x.kind === "gerber")) {
      const fn = fileFunction(f.text!);
      if (!fn || !/^(Copper|Profile)/.test(fn)) continue;
      const k = kicad.find((x) => fileFunction(x.text) === fn);
      if (!k) {
        problems.push(`${f.what}: KiCad wrote no file with FileFunction ${fn}`);
        continue;
      }
      const c = compareGerberImages(parseGerber(k.text, k.name), parseGerber(f.text!, f.name));
      compared.push(`${f.what} (${fn}): ${c.matched}`);
      if (c.onlyReference.length || c.onlyCandidate.length) problems.push(`${f.what}: matched ${c.matched}, KiCad only ${c.onlyReference.length} (${c.onlyReference.slice(0, 3).map((o) => o.text).join("; ")}), Zhinü only ${c.onlyCandidate.length} (${c.onlyCandidate.slice(0, 3).map((o) => o.text).join("; ")})`);
      if (/Copper/.test(fn)) expect(c.matched, `${f.what} has copper`).toBeGreaterThan(0);
    }
    expect(compared.map((x) => x.split(" ")[0]).sort()).toEqual(["B.Cu", "Edge.Cuts", "F.Cu", "In1.Cu", "In2.Cu"]);
    const dc = compareDrills(kicad.filter((x) => x.name.endsWith(".drl")).map((x) => parseExcellon(x.text, x.name)), ours.files.filter((x) => x.kind === "drill").map((x) => parseExcellon(x.text!, x.name)));
    if (dc.onlyReference.length || dc.onlyCandidate.length) problems.push(`drill: matched ${dc.matched}, KiCad only ${dc.onlyReference.length}, Zhinü only ${dc.onlyCandidate.length}`);
    expect(dc.matched).toBeGreaterThan(0);
    expect(problems, problems.join("\n")).toEqual([]);
  }, 300_000);
});
