/**
 * Write a JLCPCB fab package from a routed board (D0180): Gerbers and Excellon drill files, zipped as JLC's
 * order page takes them, plus the assembly BOM and CPL in JLC's layout (@zhinu/board `jlcAssembly`). The zip
 * is read back with Zhinü's own fab reader (D0065) as a check before anything is reported done.
 *
 * Who plots (D0276): Zhinü's own Gerber X2 + Excellon writers from the layout database by default
 * (`writer: "zhinu"`, D0275; they equal kicad-cli's output on the oracle boards, texts aside), so a board
 * with no `.kicad_pcb` (the layout editor's own) gets a package too; `writer: "kicad"` plots through
 * `kicad-cli pcb export gerbers|drill` (KiCad plots its own board, D0002, D0014), the fallback and the
 * oracle. Texts (reference designators on the silk) are drawn in Zhinü's own stroke font (D0417), no stroke
 * thinner than the technology's silk minimum.
 *
 * kicad-cli options follow JLC's "How to generate Gerber and drill files in KiCad 8" (jlcpcb.com help,
 * read 2026-11-22): layers F/B.Cu, inner copper, F/B.Paste, F/B.Silkscreen, F/B.Mask, Edge.Cuts; Protel
 * extensions (kicad-cli's default); subtract soldermask from silkscreen; drill origin absolute, millimetres,
 * decimal zeros, alternate drill mode for ovals. Separate PTH / NPTH drill files are FITTED (the article
 * doesn't say; JLC reads both ways, and separate files say plainly which holes are plated).
 */
import { runKicadCli } from "./kicad-cli.ts";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { boardFromLayout, importFabPackage, jlcAssembly, jlcReportText, type JlcAssembly, type JlcFitting, type Layout, padlessNote, type Technology, TECHNOLOGIES, techChecked, widenSilk, writeFabFiles } from "@zhinu/board";
import { JLC_LIBRARY_LABEL, type JlcInfo } from "@zhinu/core";
import { importKicadLayout } from "@zhinu/kicad-io";
import { poursForFab, type PourStates } from "./pour-state.ts";
import { readZip, writeZip } from "./zip.ts";


export interface FabPackageOptions {
  /** Folder to write into (created). */
  outDir: string;
  /** Base name of the files (default: the board file's name). */
  name?: string;
  /** Leave the parts marked "do not populate" out of BOM and CPL (default: jlc.ts `JLC_ORDERS_UNFITTED`'s rule). */
  excludeDnp?: boolean;
  /** What the schematics say of each part (fab-fitting.ts); a part not in it goes by the board's own mark. */
  fittings?: ReadonlyMap<string, JlcFitting>;
  /** kicad-cli to run (default "kicad-cli" on PATH). */
  kicadCli?: string;
  /** JLC library type of an LCSC number (the imported JLC parts list, D0179), for the report. */
  jlcInfo?: (lcsc: string) => JlcInfo | undefined;
  /** Who plots the Gerbers and drill files (D0276): Zhinü's own writers (default) or kicad-cli. */
  writer?: "zhinu" | "kicad";
  /** The layout database to plot (the layout editor's own); default: the `.kicad_pcb` read into one. */
  layout?: Layout;
  /** How that layout's pours stand (pour-state.ts): old or missing copper is refused. */
  pours?: PourStates;
  /** Said first among the package's notes. */
  remark?: string;
  /** The technologies here (the workspace's files, D0410), for when the board's rules were last checked; default: the shipped ones. */
  technologies?: readonly Technology[];
  /** Today, YYYY-MM-DD (tests). */
  today?: string;
}

/**
 * The notes' line on how current the fab's rules are (D0412): "JLC rules last checked <date> (N days ago)", a refresh
 * suggested after 90 days (a warning, never a block). From the technology file with the board's id (the workspace's,
 * else Zhinü's), saying so when the board's own copy of the rules differs from it.
 */
export function rulesCheckedLine(db: Layout, technologies: readonly Technology[] = TECHNOLOGIES, today = new Date().toISOString().slice(0, 10)): string {
  const file = technologies.find((t) => t.id === db.technology.id);
  const t = file ?? db.technology;
  const c = techChecked(t, today);
  const bare = (x: Technology) => JSON.stringify(x.rules.map(({ cite: _c, reviews: _r, ...r }) => r));
  const differs = file && bare(file) !== bare(db.technology);
  return `${c.line}${differs ? ` The board's own copy of ${t.name}'s rules differs from the technology file: set the board's technology to ${t.id} again to bring it up to date, then check again.` : ""}`;
}

export interface FabCheck {
  ok: boolean;
  /** Layers the reader found in the zip (KiCad layer ids, e.g. "F.Cu"). */
  layers: string[];
  drillHits: number;
  expectedHoles: number;
  problems: string[];
}

export interface FabPackageResult {
  /** Absolute paths written. */
  gerberZip: string;
  bom: string;
  cpl: string;
  report: string;
  /** Files inside the Gerber zip. */
  zipped: string[];
  assembly: JlcAssembly;
  /** Parts by JLC library type, when the JLC parts list knows them (designators). */
  library?: { basic: string[]; preferred: string[]; extended: string[]; unknown: string[]; noStock: string[] };
  check: FabCheck;
  /** Who plotted, and texts our writers left out (D0276). */
  writer: "zhinu" | "kicad";
  textsLeftOut: number;
  /** Silk lines plotted wider than drawn, up to the technology's minimum (G48, D0409). */
  silkWidened: number;
  /** When the fab's rules were last checked against their source (D0412). */
  rulesChecked: string;
  text: string;
}

/** Layers to plot for a board with these copper layers. */
export function jlcLayers(copper: string[]): string[] {
  const inner = copper.filter((l) => /^In\d+\.Cu$/.test(l));
  return ["F.Cu", ...inner, "B.Cu", "F.Paste", "B.Paste", "F.Silkscreen", "B.Silkscreen", "F.Mask", "B.Mask", "Edge.Cuts"];
}

async function kicad(cli: string, args: string[]) {
  try {
    await runKicadCli(args, { timeout: 120_000, maxBuffer: 16 << 20 }, cli);
  } catch (e) {
    const err = e as NodeJS.ErrnoException & { stderr?: string };
    if (err.code === "ENOENT") throw new Error("kicad-cli not found: install KiCad 9 (it plots the Gerbers and drill files)");
    throw new Error(`kicad-cli ${args.slice(0, 3).join(" ")} failed: ${(err.stderr || err.message).trim().slice(0, 300)}`);
  }
}

/**
 * `pcbFile`: the routed `.kicad_pcb` (needed for `writer: "kicad"`), or with `options.layout` just the name
 * the package is called after.
 */
export async function writeJlcFabPackage(pcbFile: string, options: FabPackageOptions): Promise<FabPackageResult> {
  const cli = options.kicadCli ?? "kicad-cli";
  const writer = options.writer ?? "zhinu";
  const name = options.name ?? basename(pcbFile).replace(/\.(kicad_pcb|json)$/i, "");
  const db = options.layout ?? importKicadLayout(readFileSync(pcbFile, "utf8"), basename(pcbFile));
  // Before anything is written: a pour with old copper, or none, is refused.
  const pours = [...(options.remark ? [options.remark] : []), ...poursForFab(db, options.pours, { kicad: !options.layout })];
  const board = boardFromLayout(db);
  const copper = board.layers.filter((l) => l.kind === "copper").map((l) => l.id);
  const tmp = mkdtempSync(join(tmpdir(), "zhinu-fab-"));
  try {
    const plot = join(tmp, "gerbers");
    mkdirSync(plot);
    let textsLeftOut = 0;
    // G48 (D0409): silk thinner than the technology's minimum is plotted at the minimum, said in the notes.
    let silk: ReturnType<typeof widenSilk> = { db, count: 0, owners: [], texts: 0 };
    if (writer === "kicad") {
      if (options.layout) throw new Error("kicad-cli plots a .kicad_pcb: this layout has none (use Zhinü's writers, writer \"zhinu\")");
      await kicad(cli, ["pcb", "export", "gerbers", "--output", `${plot}/`, "--layers", jlcLayers(copper).join(","), "--subtract-soldermask", pcbFile]);
      await kicad(cli, ["pcb", "export", "drill", "--output", `${plot}/`, "--format", "excellon", "--drill-origin", "absolute", "--excellon-units", "mm", "--excellon-zeros-format", "decimal", "--excellon-oval-format", "alternate", "--excellon-separate-th", pcbFile]);
    } else {
      // The same layers as the kicad-cli route (jlcLayers); our writer uses KiCad's file names and extensions.
      silk = widenSilk(db);
      const out = writeFabFiles(silk.db, { name, date: new Date().toISOString(), layers: jlcLayers(copper), ...(silk.min !== undefined ? { silkMinPen: silk.min / 1e6 } : {}) });
      for (const f of out.files) writeFileSync(join(plot, f.name), f.bytes ?? f.text ?? "");
      textsLeftOut = out.files.reduce((n, f) => n + (Number(/(\d+) texts? not written/.exec(f.summary)?.[1]) || 0), 0);
      // FITTED: kicad-cli's --subtract-soldermask clips the silk by the mask openings; ours doesn't yet.
    }
    const files = readdirSync(plot).sort().map((f) => ({ name: f, data: readFileSync(join(plot, f)) }));
    const assembly = jlcAssembly(board, { ...(options.excludeDnp !== undefined ? { excludeDnp: options.excludeDnp } : {}), ...(options.fittings ? { fittings: options.fittings } : {}) });

    // Check: read the zip back as a fab package and compare with the board it came from.
    const zip = writeZip(files);
    const back = readZip(zip);
    const fab = importFabPackage(back.map((f) => ({ name: f.name, data: f.data })));
    const layers = fab.layers.map((l) => l.id);
    const problems: string[] = [];
    for (const l of [...copper, "F.Mask", "B.Mask"]) if (!layers.includes(l)) problems.push(`no ${l} layer in the zip`);
    if (!fab.outline.length) problems.push("no board outline (Edge.Cuts) in the zip");
    const holes = board.footprints.reduce((n, f) => n + f.pads.filter((p) => p.drill).length, 0) + board.vias.length;
    const drillHits = fab.vias.length + fab.footprints.reduce((n, f) => n + f.pads.filter((p) => p.drill).length, 0);
    const hasDrill = back.some((f) => /\.drl$/i.test(f.name));
    if (holes && !hasDrill) problems.push("no drill file in the zip");
    const check: FabCheck = { ok: !problems.length, layers, drillHits, expectedHoles: holes, problems };

    mkdirSync(options.outDir, { recursive: true });
    const gerberZip = join(options.outDir, `${name}-gerbers.zip`);
    const bom = join(options.outDir, `${name}-BOM-JLC.csv`);
    const cpl = join(options.outDir, `${name}-CPL-JLC.csv`);
    const reportFile = join(options.outDir, `${name}-JLC-README.txt`);
    writeFileSync(gerberZip, zip);
    writeFileSync(bom, assembly.bomCsv);
    writeFileSync(cpl, assembly.cplCsv);
    let library: FabPackageResult["library"];
    if (options.jlcInfo) {
      library = { basic: [], preferred: [], extended: [], unknown: [], noStock: [] };
      for (const l of assembly.bom) {
        const j = l.lcsc ? options.jlcInfo(l.lcsc) : undefined;
        (j ? library[j.library] : library.unknown).push(...l.designators);
        if (j?.stock !== undefined && j.stock < l.designators.length) library.noStock.push(...l.designators);
      }
    }
    const libraryText = library
      ? [
          `JLC library (from your JLC parts list): ${library.basic.length} ${JLC_LIBRARY_LABEL.basic}, ${library.preferred.length} ${JLC_LIBRARY_LABEL.preferred}, ${library.extended.length} ${JLC_LIBRARY_LABEL.extended}${library.unknown.length ? `, ${library.unknown.length} not in the list` : ""}.`,
          ...(new Set(assembly.bom.filter((l) => l.lcsc && options.jlcInfo!(l.lcsc)?.library === "extended").map((l) => l.lcsc)).size ? [`Extended parts are loaded for your order (JLC charges a fee per extended part number): ${library.extended.join(", ")}`] : []),
          ...(library.noStock.length ? [`Not enough at JLC when the list was made: ${library.noStock.join(", ")}`] : []),
        ].join("\n")
      : "";
    const rulesChecked = rulesCheckedLine(db, options.technologies, options.today);
    // Placeholder outlines with no pads (no KiCad footprint library when the layout was made): said, never a quiet
    // package with parts missing their copper (fixABV; the fab files already said so, the package didn't).
    const padless = padlessNote(board);
    const text = [
      `JLCPCB fab package for ${basename(pcbFile)}, written by Zhinü ${new Date().toISOString().slice(0, 10)}.`,
      "",
      `Upload ${basename(gerberZip)} on JLC's order page (Gerbers + drill, ${files.length} files).`,
      `For assembly, upload ${basename(bom)} as the BOM and ${basename(cpl)} as the CPL (pick and place).`,
      "",
      ...(padless ? [`NOTE: ${padless}`, ""] : []),
      ...pours.flatMap((p) => [`NOTE: ${p}`, ""]),
      jlcReportText(assembly),
      ...(libraryText ? [libraryText] : []),
      "",
      writer === "kicad" ? "Gerbers and drill files plotted by kicad-cli." : `Gerbers and drill files written by Zhinü's own writers (D0275); texts in Zhinü's stroke font (D0417).${textsLeftOut ? ` ${textsLeftOut} texts are NOT in the Gerbers.` : ""}`,
      silk.count || silk.texts ? `Silkscreen: ${[silk.count ? `${silk.count} line${silk.count === 1 ? "" : "s"}${silk.owners.length ? ` (${silk.owners.join(", ")})` : ""}` : "", silk.texts ? `${silk.texts} text${silk.texts === 1 ? "" : "s"}' strokes` : ""].filter(Boolean).join(" and ")} thinner than ${db.technology.name}'s ${silk.min! / 1e6} mm minimum plotted ${silk.min! / 1e6} mm wide, so they print; the board itself is unchanged.` : writer === "kicad" ? "Silkscreen as drawn (kicad-cli plots the .kicad_pcb; lines below the fab's minimum are not widened on this route)." : "",
      rulesChecked,
      check.ok ? `Check: the zip reads back with ${layers.length} layers and the drill file(s).` : `Check FAILED: ${problems.join("; ")}`,
    ].join("\n");
    writeFileSync(reportFile, `${text}\n`);
    return { gerberZip, bom, cpl, report: reportFile, zipped: files.map((f) => f.name), assembly, ...(library ? { library } : {}), check, writer, textsLeftOut, silkWidened: silk.count, rulesChecked, text };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** Fields the board keeps its own (placement, its footprint) or that come from elsewhere. */
const BOARD_OWN = new Set(["Reference", "Value", "Footprint", "Datasheet", "Description", "ki_keywords", "ki_fp_filters"]);

/** A JLC package's folder in exports/: one per config (`jlc-<config>`), side by side, as `kicad-<config>` (review of g10). */
export const jlcFolder = (row?: string) => (row ? `jlc-${row.replace(/[^\w.-]+/g, "_")}` : "jlc");

type FieldsProject = { sheets: Record<string, { symbols: { fields: Record<string, string>; annotations: { reference: string }[]; dnp?: boolean }[] }> };

/** The designators a schematic marks "do not populate" (any unit of a part marks the part). */
export const unfittedIn = (project: FieldsProject): Set<string> =>
  new Set(Object.values(project.sheets).flatMap((d) => d.symbols.filter((s) => s.dnp).flatMap((s) => [s.fields["Reference"] ?? "", ...s.annotations.map((a) => a.reference)])).filter(Boolean));

/**
 * The layout with each part's schematic fields and its "do not populate" mark on its footprint (dry run 2, D0409): MPN, LCSC, JLC rotation and
 * the like, by reference, the schematic's value winning; as KiCad's Update PCB from Schematic copies symbol
 * fields to footprints and sets or clears FP_DNP from the symbol's (pcbnew board_netlist_updater.cpp, 9.0.8, lines 730 to
 * 758). The layout itself isn't changed.
 *
 * `dropped`: designators a config takes off the schematic altogether (a "none" replacement, an option choosing none):
 * not fitted either.
 */
export function withSchematicFields(db: Layout, project: FieldsProject | undefined, opts: { dropped?: ReadonlySet<string> } = {}): Layout {
  if (!project) return db;
  const byRef = new Map<string, Record<string, string>>();
  const off = new Set<string>([...(opts.dropped ?? []), ...unfittedIn(project)]);
  for (const sheet of Object.values(project.sheets)) for (const s of sheet.symbols) for (const r of new Set([s.fields["Reference"], ...s.annotations.map((a) => a.reference)])) if (r) byRef.set(r, s.fields);
  const top = db.cells.find((c) => c.name === db.top);
  if (!top) return db;
  const instances = top.instances.map((i) => {
    // A cell's layout placed as a block (D0541) that isn't fitted: none of the parts in it are.
    if (i.block) {
      const { dnp: _d, ...block } = i.block;
      return { ...i, block: off.has(i.name) ? { ...block, dnp: true } : block };
    }
    const f = byRef.get(i.name);
    if (i.pcb && !f && off.has(i.name)) return { ...i, pcb: { ...i.pcb, dnp: true } };
    if (!i.pcb || !f) return i;
    const extra = Object.fromEntries(Object.entries(f).filter(([k, v]) => !BOARD_OWN.has(k) && !k.startsWith("Sim.") && v.trim() && v !== "~"));
    const dnp = off.has(i.name);
    return Object.keys(extra).length || dnp !== i.pcb.dnp ? { ...i, pcb: { ...i.pcb, dnp, fields: { ...(i.pcb.fields ?? {}), ...extra } } } : i;
  });
  return { ...db, cells: db.cells.map((c) => (c === top ? { ...c, instances } : c)) };
}
