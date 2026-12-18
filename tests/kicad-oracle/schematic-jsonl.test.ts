/**
 * Design format v25 (D0482, batch 27 e16): a KiCad schematic saved as `schematic.jsonl` (+ `kicad/` copies) and read
 * back is the same design, and exports to KiCad byte for byte as before it was saved. Every KiCad fixture and the
 * KiCad demos (when installed); the net check against kicad-cli for the exported files (D0014).
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { computeNetlist, liftSheetText, loadProject, onIuGrid, type Project, type Provenance, saveProject, saveProjectV24, SCHEMA_VERSION, SCHEMATIC_FILE } from "@zhinu/core";
import { diffNets, exportKicadSchematic, importKicadSchematic, parseKicadNetlist, toSimpleNets } from "@zhinu/kicad-io";
import { hasKicadCli, kicadCliSync } from "./kicad-cli.ts";

const REPO = join(import.meta.dirname, "../..");
const FIXTURES = join(REPO, "fixtures/kicad");
const DEMOS = process.env.KICAD_DEMOS_DIR ?? "/usr/share/kicad/demos";
const DEMO_PROJECTS = ["ecc83/ecc83-pp", "complex_hierarchy/complex_hierarchy", "multichannel/multichannel_mixer", "flat_hierarchy/flat_hierarchy", "pic_programmer/pic_programmer", "video/video", "interf_u/interf_u", "sonde xilinx/sonde xilinx", "kit-dev-coldfire-xilinx_5213/kit-dev-coldfire-xilinx_5213", "vme-wren/vme-wren"];

const designs: { name: string; root: string }[] = [
  ...readdirSync(FIXTURES, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => ({ name: `fixture ${d.name}`, root: join(FIXTURES, d.name, `${d.name}.kicad_sch`) })).filter((d) => existsSync(d.root)),
  ...DEMO_PROJECTS.map((p) => ({ name: `demo ${p}`, root: join(DEMOS, `${p}.kicad_sch`) })).filter((d) => existsSync(d.root)),
];

const tmp = mkdtempSync(join(tmpdir(), "zhinu-sch-jsonl-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

/** Provenance of a note lifted from sheet text in these tests (fixed, so saves compare). */
const LIFT_PROV: Provenance = { origin: "imported", createdBy: { kind: "human", id: "Ben" }, createdAt: "2026-12-12T00:00:00.000Z", source: { type: "import", ref: "test" }, verification: { level: "unverified", stale: false, history: [] } };

const load = (root: string) => importKicadSchematic(root.slice(dirname(root).length + 1), async (p) => readFileSync(join(dirname(root), p), "utf8"));
const roundTrip = (p: Project) => loadProject(saveProject(p)).project;

/** Every millimetre value of the model off KiCad's 100 nm grid (the file rounds those, as KiCad would). */
function offGrid(p: Project): number {
  let n = 0;
  const walk = (v: unknown, key = "") => {
    if (typeof v === "number") {
      if (["x", "y", "size"].includes(key) && !onIuGrid(v)) n++;
    } else if (Array.isArray(v)) v.forEach((x) => walk(x, key));
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) if (k !== "libSymbols" && k !== "kicad") walk(x, k);
  };
  walk(p.sheets);
  return n;
}

describe("schematic.jsonl round trips (D0482)", () => {
  it("finds the designs", () => expect(designs.length).toBeGreaterThan(5));

  for (const d of designs) {
    it(`${d.name}: same model, same KiCad export, no diff on a second save`, async () => {
      const p = await load(d.root);
      expect(offGrid(p)).toBe(0); // a KiCad file is on the 100 nm grid
      // Design v30 (Qixi Q0026): a page's text is `note` knowledge, ticked for KiCad. An import lifts it (markImported),
      // so the design that is saved is the lifted one; `p` stays as the importer read it, the KiCad export to match.
      const lifted = structuredClone(p);
      liftSheetText(lifted, () => LIFT_PROV);
      const files = saveProject(lifted);
      expect(Object.keys(files).filter((k) => /^(project\.json|sheets\/|provenance\.json)/.test(k))).toEqual([]);
      const back = loadProject(files).project;
      // The model: the same, except the KiCad order the first save remembers.
      const strip = (x: Project) => JSON.parse(JSON.stringify(x.sheets, (k, v) => (k === "order" ? undefined : v)));
      expect(strip(back)).toEqual(strip(lifted));
      expect(back.knowledgeNodes ?? {}).toEqual(lifted.knowledgeNodes ?? {});
      expect(back.provenance).toEqual(lifted.provenance);
      // KiCad export byte for byte, the page's text where it stood: as the importer's design, and as before lifting.
      expect(exportKicadSchematic(back)).toEqual(exportKicadSchematic(p));
      // Open → save without change → no diff.
      expect(saveProject(back)).toEqual(files);
      // A save from before v30 (text still on the page) reads as the lifted design: the same pages, notes and export.
      const old = loadProject(saveProject(p), { now: LIFT_PROV.createdAt }).project;
      expect(strip(old)).toEqual(strip(lifted));
      expect(old.knowledgeNodes ?? {}).toEqual(lifted.knowledgeNodes ?? {});
      expect(exportKicadSchematic(old)).toEqual(exportKicadSchematic(p));
      // One page: no object carries `page`; several: every object does.
      const lines = files[SCHEMATIC_FILE]!.trim().split("\n").slice(1).map((l) => JSON.parse(l) as { kind: string; page?: string });
      const objects = lines.filter((l) => l.kind !== "prov");
      if (Object.keys(p.sheets).length === 1) expect(objects.some((l) => l.page !== undefined)).toBe(false);
      else expect(objects.every((l) => l.page !== undefined)).toBe(true);
    }, 120_000);
  }

  it("a v24 save reads back as the same design and saves as v25", async () => {
    const p = await load(join(FIXTURES, "reused_sheet/reused_sheet.kicad_sch"));
    const v24 = saveProjectV24(p, [{ batch: 1, from: "2026-11-12T14:38:37.757Z", to: "2026-11-12T14:38:37.757Z", actor: { kind: "human", id: "Ben" }, changes: [{ text: "imported" }] }], 24);
    expect(v24["project.json"]).toContain('"schemaVersion": 24');
    const { project, history } = loadProject(v24);
    expect(project.schemaVersion).toBe(SCHEMA_VERSION);
    expect(exportKicadSchematic(project)).toEqual(exportKicadSchematic(p));
    const v25 = saveProject(project, history);
    expect(v25["history/2026-11.jsonl"]).toMatch(/^\{"id":"2026-11-12T14:38:37Z-[0-9a-z]{4}","at":"2026-11-12T14:38:37.757Z","by":\{"id":"Ben","kind":"human"\},"changes":\[\{"text":"imported"\}\]\}\n$/);
    expect(loadProject(v25).history.map((b) => b.changes)).toEqual(history.map((b) => b.changes));
  });

  // D0014: the nets kicad-cli reads from the export of a reopened design are kicad-cli's nets of the original.
  it.skipIf(!hasKicadCli)("kicad-cli reads the same nets from a reopened design's export", async () => {
    for (const d of designs.filter((x) => /rc_filter|reused_sheet|buses|ecc83|complex_hierarchy/.test(x.name))) {
      const p = await load(d.root);
      const back = roundTrip(p);
      const dir = join(tmp, d.name.replace(/\W+/g, "_"));
      mkdirSync(dir, { recursive: true });
      for (const [f, text] of Object.entries(exportKicadSchematic(back))) {
        mkdirSync(dirname(join(dir, f)), { recursive: true });
        writeFileSync(join(dir, f), text);
      }
      const net = join(dir, "out.net");
      kicadCliSync(["sch", "export", "netlist", "--format", "kicadsexpr", "-o", net, join(dir, back.rootFile)]);
      const ref = join(tmp, `${d.name.replace(/\W+/g, "_")}-ref.net`);
      kicadCliSync(["sch", "export", "netlist", "--format", "kicadsexpr", "-o", ref, d.root]);
      const diff = diffNets(parseKicadNetlist(readFileSync(ref, "utf8")), parseKicadNetlist(readFileSync(net, "utf8")));
      expect(diff.missing, d.name).toEqual([]);
      expect(diff.extra, d.name).toEqual([]);
      expect(toSimpleNets(computeNetlist(back).nets).length).toBeGreaterThan(0);
    }
  }, 600_000);

  // F4 review / F1 follow-up: in a sheet used more than once, a net property keyed by a pin names that instance's net.
  for (const root of [join(FIXTURES, "reused_sheet/reused_sheet.kicad_sch"), join(DEMOS, "multichannel/multichannel_mixer.kicad_sch")].filter(existsSync)) {
    it(`a net property on a repeated sheet's later instance stays on that instance's net (${root.split("/").pop()})`, async () => {
      const p = await load(root);
      const nl = computeNetlist(p);
      // A net whose first pin (in plain `<uuid>.<pin>` order, the old key) is a part of a repeated sheet, on an instance
      // other than the first: the old key named the first instance's net.
      const paths = new Map<string, Set<string>>();
      const pinsOf = new Map<string, string[]>();
      for (const [k, n] of nl.itemNets) {
        const parts = k.split("|");
        if (parts.length !== 3) continue;
        (paths.get(parts[1]!) ?? paths.set(parts[1]!, new Set()).get(parts[1]!)!).add(parts[0]!);
        (pinsOf.get(n) ?? pinsOf.set(n, []).get(n)!).push(`${parts[1]}.${parts[2]}`);
      }
      const firstNetOf = new Map<string, string>();
      for (const [k, n] of nl.itemNets) {
        const parts = k.split("|");
        if (parts.length === 3 && !firstNetOf.has(`${parts[1]}.${parts[2]}`)) firstNetOf.set(`${parts[1]}.${parts[2]}`, n);
      }
      const candidates = [...pinsOf].filter(([n, ps]) => {
        const first = [...new Set(ps)].sort()[0]!;
        return (paths.get(first.split(".")[0]!)?.size ?? 0) > 1 && firstNetOf.get(first) !== n;
      }).map(([n]) => n).sort();
      expect(candidates.length).toBeGreaterThan(0);
      const net = candidates[candidates.length - 1]!;
      p.nets = { [net]: { powered: { by: "Ben", at: "2026-12-07T00:00:00Z", why: "test" } } };
      const files = saveProject(p);
      const header = JSON.parse(files[SCHEMATIC_FILE]!.split("\n")[0]!) as { nets?: Record<string, { alias: string }> };
      const key = Object.keys(header.nets ?? {})[0];
      expect(header.nets?.[key!]?.alias).toBe(net);
      expect(Object.keys(loadProject(files).project.nets ?? {})).toEqual([net]);
      // Read back with the alias changed, as a rename on another branch would: the key alone still finds this instance's net.
      const renamed = files[SCHEMATIC_FILE]!.replace(`"alias":${JSON.stringify(net)}`, '"alias":"renamed elsewhere"');
      expect(Object.keys(loadProject({ ...files, [SCHEMATIC_FILE]: renamed }).project.nets ?? {})).toEqual([net]);
    }, 120_000);
  }
});

