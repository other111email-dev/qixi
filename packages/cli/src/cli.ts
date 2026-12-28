/**
 * zhinu: command-line tool (Node host for the portable core, D0019).
 *
 *   zhinu import <file.kicad_sch> <out-dir> [--actor NAME] [--force]
 *   zhinu nets   <project-dir | design.kicad_sch>
 *   zhinu netlist <cell> [--knowledge] [--json]   the plain netlist (derived/netlist.json, D0506); --knowledge joins the cell's knowledge in
 *   zhinu check  <file.kicad_sch>          compare with kicad-cli (D0014)
 *   zhinu log    <project-dir>               history and provenance summary
 *   zhinu export <project-dir> <out-dir> [--force] [--flatten] [--row R] [--flatten]   write a KiCad project (--flatten: symbols with a schematic behind them are flattened, not sheet boxes, D0166)
 *   zhinu board  <board.kicad_pcb>           board import summary (D0064)
 *   zhinu kb …                              knowledge base engine (D0108, D0109); see `zhinu kb`
 *   zhinu system | unit | lab …             system netlist, unit records, lab bench (D0114–D0116)
 *   zhinu bringup | diagnose …              bring-up checklists and differential diagnosis on units (D0121)
 *   zhinu fab jlc <board.kicad_pcb> [out]  JLCPCB Gerber zip, BOM and CPL (add-on fab, D0180)
 *   zhinu parts lookup|jlc-list …           LCSC numbers, JLC basic / extended (D0179)
 *   zhinu people [invite|remove|cancel|set] who may connect to this computer's Qixi (Q0058)
 *   zhinu features list|on|off <id>         which add-ons are on in a workspace (D0127); add-on commands are refused where theirs is off
 *   zhinu chat list|untangle …              folders of chats (D0315); move Niulang exchanges out of a design's chat (D0316)
 *   zhinu eval <model>                      the agent evals (fixtures/agent-evals, D0494): step cards, not probe places in text
 */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { Actor, EnrichedNetlist, FileMap, Host, PlainNetlist, Project } from "@zhinu/core";
// Each command's code is imported only when that command runs (Q0053, batch 41 s1): printing usage or making a
// netlist loads no agent, board, server or ELK. The usage texts are in usage.ts, with no imports.
import { CLASSIC, benchUsage, cellUsage, datasheetUsage, diagnoseUsage, evalUsage, fabUsage, faultsUsage, featuresUsage, kbUsage, modelsUsage, partsUsage, peopleUsage, techUsage } from "./usage.ts";

const host: Host = { now: () => new Date().toISOString(), newId: () => randomUUID() };

function fail(msg: string): never {
  console.error(`zhinu: ${msg}`);
  process.exit(1);
}

/** Who is running this command (D0016): --actor, else git user.name. */
function resolveActor(flag: string | undefined): Actor {
  if (flag) return { kind: "human", id: flag };
  try {
    const name = execFileSync("git", ["config", "user.name"], { encoding: "utf8" }).trim();
    if (name) return { kind: "human", id: name };
  } catch {}
  fail("can't tell who you are. Pass --actor <name> or set `git config user.name`.");
}

async function importKicad(file: string): Promise<Project> {
  const abs = resolve(file);
  const dir = dirname(abs);
  return importKicadSchematic(abs.slice(dir.length + 1), async (p) => readFileSync(join(dir, p), "utf8"));
}

/** KiCad project files kept alongside an imported design so it can be exported back intact. */
const KICAD_PROJECT_FILES = /\.(kicad_pro|kicad_sym|kicad_pcb|kicad_prl|kicad_dru)$|^(sym-lib-table|fp-lib-table)$/;

function copyTree(from: string, to: string, filter: (name: string) => boolean) {
  for (const name of readdirSync(from)) {
    const src = join(from, name);
    if (statSync(src).isDirectory()) {
      if (name.endsWith(".pretty")) copyTree(src, join(to, name), () => true);
      continue;
    }
    if (!filter(name)) continue;
    mkdirSync(to, { recursive: true });
    copyFileSync(src, join(to, name));
  }
}

function readProjectDir(dir: string): FileMap {
  const files: FileMap = {};
  const walk = (rel: string) => {
    for (const name of readdirSync(join(dir, rel))) {
      const r = rel ? `${rel}/${name}` : name;
      if (statSync(join(dir, r)).isDirectory()) {
        if (r !== "kicad") walk(r);
      }
      else files[r] = readFileSync(join(dir, r), "utf8");
    }
  };
  walk("");
  return files;
}

async function loadAny(path: string): Promise<Project> {
  if (path.endsWith(".kicad_sch")) return importKicad(path);
  // A cell folder (Qixi Q0008): its schematic view.
  if (existsSync(join(path, "views", "schematic", "schematic.jsonl")) || existsSync(join(path, "views", "schematic", "project.json"))) path = join(path, "views", "schematic");
  if (existsSync(join(path, "schematic.jsonl")) || existsSync(join(path, "project.json"))) return loadProject(readProjectDir(path)).project;
  fail(`${path} is neither a .kicad_sch file nor a Zhinü project folder`);
}

/** The plain netlist in words: parts with their pins' nets, then nets with their pins (D0506). */
function plainNetlistLines(nl: PlainNetlist): string {
  const L = [`${nl.cell}: ${nl.parts.length} part(s), ${nl.nets.length} net(s)`, "", "Parts:"];
  for (const p of nl.parts) {
    L.push(`  ${p.ref}  ${p.value}  ${p.libId}${p.footprint ? `  ${p.footprint}` : ""}`);
    for (const x of p.pins) L.push(`    ${x.pin}${x.name && x.name !== x.pin && x.name !== "~" ? ` (${x.name})` : ""}  ${x.net || "(no net)"}`);
  }
  L.push("", "Nets:");
  for (const n of nl.nets) L.push(`  ${n.name}${n.power ? " (power)" : ""}  ${n.pins.join(" ")}`);
  return L.join("\n");
}

/** The netlist joined with the cell's knowledge (`zhinu netlist --knowledge`, D0506): each part, pin and net with its facts. */
function joinedNetlistText(en: EnrichedNetlist): string {
  type F = EnrichedNetlist["parts"][number]["facts"][number];
  const fact = (f: F, pad: string) => `${pad}- [${f.kind}] ${f.text.replace(/\s+/g, " ")}${f.from ? ` (from ${f.from})` : ""}${f.stale ? ` (out of date${f.staleWhy ? `: ${f.staleWhy}` : ""})` : ""}${f.overriddenBy ? " (overridden)" : ""}${f.by ? ` · ${f.by}` : ""}${f.verification ? ` · ${f.verification}` : ""}`;
  const facts = (own: F[], inherited: F[], pad: string) => [...own, ...inherited].map((f) => fact(f, pad));
  const counted = en.parts.reduce((a, p) => a + p.facts.length + p.pins.reduce((b, x) => b + x.facts.length, 0), 0) + en.nets.reduce((a, n) => a + n.facts.length, 0) + en.groups.reduce((a, g) => a + g.facts.length, 0);
  const L = [`${en.design}: ${en.parts.length} part(s), ${en.nets.length} net(s), ${en.groups.length} group(s), ${counted} fact(s) of its own (joined now from the knowledge, D0506)`, "", "Parts:"];
  for (const p of en.parts) {
    L.push(`  ${p.ref}  ${p.value}  ${p.libId}${p.footprint ? `  ${p.footprint}` : ""}${p.groups.length ? `  groups: ${p.groups.join(", ")}` : ""}`);
    L.push(...facts(p.facts, p.inherited, "      "));
    for (const x of p.pins) {
      L.push(`    ${x.pin}${x.name && x.name !== x.pin && x.name !== "~" ? ` (${x.name})` : ""}  ${x.net || "(no net)"}`);
      L.push(...facts(x.facts, x.inherited, "        "));
    }
  }
  L.push("", "Nets:");
  for (const n of en.nets) {
    L.push(`  ${n.name}${n.power ? " (power)" : ""}  ${n.nodes.join(" ")}${n.groups.length ? `  groups: ${n.groups.join(", ")}` : ""}`);
    L.push(...facts(n.facts, n.inherited, "      "));
  }
  if (en.groups.length) {
    L.push("", "Groups:");
    for (const g of en.groups) {
      L.push(`  ${g.name} (${g.kind})${g.parent ? ` in ${g.parent}` : ""}${g.stale ? " (out of date)" : ""}: ${g.members.join(", ")}`);
      L.push(...facts(g.facts, [], "      "));
    }
  }
  return L.join("\n");
}

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { quantity: { type: "string" }, knowledge: { type: "boolean" }, md: { type: "boolean" }, take: { type: "string" }, actor: { type: "string" }, as: { type: "string" }, force: { type: "boolean" }, flatten: { type: "boolean" }, help: { type: "boolean", short: "h" }, json: { type: "boolean" }, all: { type: "boolean" }, name: { type: "string" }, node: { type: "string" }, body: { type: "string" }, "body-file": { type: "string" }, agent: { type: "string" }, apply: { type: "boolean" }, "dry-run": { type: "boolean" }, "fix-readmes": { type: "boolean" }, fix: { type: "boolean" }, type: { type: "string" }, item: { type: "string" }, cell: { type: "string" }, revision: { type: "string" }, row: { type: "string" }, project: { type: "string" }, event: { type: "string" }, target: { type: "string" }, unit: { type: "string" }, text: { type: "string" }, rework: { type: "string" }, id: { type: "string" }, port: { type: "string" }, design: { type: "string" }, create: { type: "string" }, csv: { type: "string" }, full: { type: "boolean" }, context: { type: "string" }, path: { type: "string" }, baud: { type: "string" }, serial: { type: "boolean" }, protocol: { type: "string" }, yes: { type: "boolean" }, "at-most": { type: "string" }, status: { type: "string" }, default: { type: "boolean" }, "keep-dnp": { type: "boolean" }, writer: { type: "string" }, offline: { type: "boolean" }, density: { type: "string" }, symbol: { type: "string" }, footprint: { type: "string" }, model: { type: "string" }, model3d: { type: "string" }, tag: { type: "string" }, reason: { type: "string" }, differs: { type: "string" }, mpn: { type: "string" }, from: { type: "string" }, kind: { type: "string" }, url: { type: "string" }, note: { type: "string" }, check: { type: "boolean" }, value: { type: "string" }, colour: { type: "string" }, height: { type: "string" }, provider: { type: "string" }, "base-url": { type: "string" }, case: { type: "string" }, out: { type: "string" } },
});
const [cmd, ...args] = positionals;
const { actorLabel, adaptPages, enrichedNetlist, plainNetlist, applyRow, parseCellTable, adaptSymbolViews, batchTransactions, boardSketches, computeNetlist, Engine, loadProject, saveProject } =
  CLASSIC.has(cmd ?? "") ? await import("@zhinu/core") : ({} as typeof import("@zhinu/core"));
const { importKicadPcb, layoutRuleFiles, starterBoardFromSketch, writeStarterPcb, diffNets, exportKicadSchematic, importKicadSchematic, parseKicadNetlist, toSimpleNets } =
  CLASSIC.has(cmd ?? "") || cmd === "board" ? await import("@zhinu/kicad-io") : ({} as typeof import("@zhinu/kicad-io"));
// --cell (D0472); --design and --item are its old names, still accepted, with a note.
for (const old of ["design", "item"] as const) if (values[old] !== undefined && values.cell === undefined) console.error(`(--${old} is now --cell; the old name still works for now.)`);
if (values.cell !== undefined) {
  values.design ??= values.cell;
  values.item ??= values.cell;
}

const usage = `usage:
  zhinu import <file.kicad_sch> <out-dir> [--actor NAME] [--force]
  zhinu nets   <project-dir | design.kicad_sch>
  zhinu netlist <cell-dir | project-dir | design.kicad_sch> [--knowledge] [--json]
               the plain netlist (what save writes to derived/netlist.json, D0506); --knowledge joins the facts in
  zhinu check  <file.kicad_sch>
  zhinu log    <project-dir>
  zhinu export <project-dir> <out-dir> [--force] [--flatten]
  zhinu board  <board.kicad_pcb>
${kbUsage.replace(/^usage:\n/, "")}
${benchUsage.replace(/^usage:\n/, "")}
${diagnoseUsage.replace(/^usage:\n/, "")}
${faultsUsage}
${evalUsage}
${fabUsage}
${partsUsage}
${datasheetUsage}
${techUsage}
${modelsUsage}
${featuresUsage}
${peopleUsage}
${cellUsage}
  zhinu library migrate <workspace> [--check]   library folders to library format v2 (D0368); --check only lists

Commands marked as add-ons (system, unit, lab, faults, bringup, diagnose, fit, fab) work where their add-on is on (D0127).`;

// A knowledge base newer than this Qixi is left alone (Q0111).
if (cmd && !values.help && !(cmd === "kb" && args[0] === "show" && values.md)) {
  const newer = await (await import("./newer.ts")).whyNewer(cmd, args);
  if (newer) fail(newer);
}

// Add-on subcommands (D0127): refused for a workspace where their add-on is off. The commands in this file are core
// (features.test.ts checks), so they skip the check and its modules.
if (cmd && !CLASSIC.has(cmd) && cmd !== "board") {
  const off = (await import("./features.ts")).requireAddon(cmd, args);
  if (off) fail(off);
}

switch (cmd) {
  case "import": {
    const [src, out] = args;
    if (!src || !out) fail(usage);
    if (existsSync(out) && readdirSync(out).length && !values.force) fail(`${out} is not empty (use --force to overwrite)`);
    const actor = resolveActor(values.actor);
    const project = await importKicad(src);
    const engine = Engine.fromImport(project, actor, host, src);
    for (const [rel, text] of Object.entries(saveProject(engine.state, batchTransactions(engine.unsaved, engine.state, 1)))) {
      mkdirSync(dirname(join(out, rel)), { recursive: true });
      writeFileSync(join(out, rel), text);
    }
    copyTree(dirname(resolve(src)), join(out, "kicad"), (name) => KICAD_PROJECT_FILES.test(name));
    const n = Object.values(project.sheets).reduce((a, s) => a + s.symbols.length, 0);
    console.log(`Imported ${src} → ${out}: ${Object.keys(project.sheets).length} sheet file(s), ${n} symbols, by ${actorLabel(actor)}`);
    for (const w of project.warnings) console.log(`  warning: ${w}`);
    break;
  }
  case "nets": {
    const [src] = args;
    if (!src) fail(usage);
    const { nets, warnings } = computeNetlist(await loadAny(src));
    for (const n of nets) console.log(`${n.name}\t${n.nodes.map((x) => `${x.ref}.${x.pin}`).join(" ")}`);
    for (const w of warnings) console.error(`warning: ${w}`);
    break;
  }
  case "netlist": {
    // The plain netlist, the same as save's derived/netlist.json; --knowledge: joined with the cell's knowledge on
    // demand (D0506: the file has no copy of the facts).
    const [src] = args;
    if (!src) fail(usage);
    const project = await loadAny(resolve(src));
    const netlist = computeNetlist(project);
    if (values.knowledge) {
      const en = enrichedNetlist(project, netlist);
      console.log(values.json ? JSON.stringify(en, null, 2) : joinedNetlistText(en));
    } else {
      const nl = plainNetlist(project, netlist);
      console.log(values.json ? JSON.stringify(nl, null, 2) : plainNetlistLines(nl));
    }
    for (const w of netlist.warnings) console.error(`warning: ${w}`);
    break;
  }
  case "check": {
    const [src] = args;
    if (!src?.endsWith(".kicad_sch")) fail(usage);
    // kicad-cli writes its netlist into a temp folder, removed again before anything else (batch 29 c2: one was left per run).
    const tmp = mkdtempSync(join(tmpdir(), "zhinu-check-"));
    const out = join(tmp, "ref.net");
    let text: string;
    try {
      // kicad-cli with a throwaway KiCad config (batch 41 f1): never Ben's own settings.
      const { runKicadCliSync } = await import("@zhinu/server/kicad-cli");
      runKicadCliSync(["sch", "export", "netlist", "--format", "kicadsexpr", "-o", out, src], { stdio: "pipe" });
      text = readFileSync(out, "utf8");
    } catch {
      rmSync(tmp, { recursive: true, force: true });
      fail("kicad-cli failed or is not installed");
    }
    rmSync(tmp, { recursive: true, force: true });
    const ref = parseKicadNetlist(text);
    const ours = toSimpleNets(computeNetlist(await importKicad(src)).nets);
    const d = diffNets(ref, ours);
    if (d.equal) {
      console.log(`✓ ${src}: ${ref.length} nets, identical to kicad-cli`);
    } else {
      console.log(`✗ ${src}: differs from kicad-cli`);
      for (const n of d.missing) console.log(`  only in KiCad: ${n.join(" ")}`);
      for (const n of d.extra) console.log(`  only in Zhinü: ${n.join(" ")}`);
      process.exitCode = 1;
    }
    break;
  }
  case "log": {
    const [dir] = args;
    if (!dir) fail(usage);
    const { project, history } = loadProject(readProjectDir(dir));
    console.log("History:");
    for (const b of history) {
      console.log(`  batch ${b.batch}  ${b.from} → ${b.to}  ${actorLabel(b.actor)}`);
      for (const c of b.changes) console.log(`    - ${c.text}${c.why ? `  (why: ${c.why})` : ""}`);
    }
    const by = (f: (p: (typeof project.provenance)[string]) => string) => {
      const m = new Map<string, number>();
      for (const p of Object.values(project.provenance)) m.set(f(p), (m.get(f(p)) ?? 0) + 1);
      return [...m].map(([k, v]) => `${k}: ${v}`).join(", ");
    };
    console.log(`Provenance (${Object.keys(project.provenance).length} objects):`);
    console.log(`  origin       ${by((p) => p.origin)}`);
    console.log(`  verification ${by((p) => p.verification.level + (p.verification.stale ? " (stale)" : ""))}`);
    break;
  }
  case "export": {
    const [dir, out] = args;
    if (!dir || !out) fail(usage);
    if (existsSync(out) && readdirSync(out).length && !values.force) fail(`${out} is not empty (use --force to overwrite)`);
    const { project: loaded } = loadProject(readProjectDir(dir));
    // `--row R` (Qixi Q0007, Q0021): a config of the cell (its config view `<cell>/views/config/config.jsonl`, or the
    // old `<cell>/table.jsonl`; the design folder being `<cell>/views/schematic`): its unfitted parts DNP, its changed
    // values written. KiCad 9.0.8 has no variants.
    let project = loaded;
    if (values.row) {
      const tablePath = [join(dir, "..", "config", "config.jsonl"), join(dir, "..", "..", "table.jsonl")].find((p) => existsSync(p));
      if (!tablePath) fail(`${dir} has no configs (${join(dir, "..", "config", "config.jsonl")}), so no config "${values.row}"`);
      const applied = applyRow(loaded, parseCellTable(readFileSync(tablePath!, "utf8")), values.row);
      if (applied.row?.kind === "simulation") fail(`${values.row} is Simulation only: nothing is built as it, so it isn't exported (Qixi Q0022)`);
      project = applied.project;
      console.log(`Row ${values.row}: ${applied.applied.join(", ") || "as drawn"}`);
      for (const w of applied.checks) console.log(`  warning: ${w}`);
    }
    // Symbols with a schematic behind them: KiCad sheet boxes, or flattened (D0166).
    // Multi-page cells: one KiCad sub-sheet per extra page (D0461); then symbols with a schematic behind them.
    const paged = adaptPages(project);
    const adapted = adaptSymbolViews(paged.project, values.flatten ? "flatten" : "sheet");
    const files = exportKicadSchematic(adapted.project);
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(dirname(join(out, rel)), { recursive: true });
      writeFileSync(join(out, rel), text);
    }
    // The original KiCad files; with a row, not its schematics (the row's are the ones just written).
    if (existsSync(join(dir, "kicad"))) copyTree(join(dir, "kicad"), out, (p: string) => !values.row || !p.endsWith(".kicad_sch"));
    console.log(`Exported ${dir} → ${out}: ${Object.keys(files).length} schematic file(s)`);
    for (const c of [...paged.changes, ...adapted.changes]) console.log(`  changed for KiCad: ${c.message}`);
    {
      // Layout rules from the design's knowledge (D0093), into the project file and the custom rules file.
      const base = project.rootFile.replace(/\.kicad_sch$/, "");
      const read = (ext: string) => (existsSync(join(out, `${base}.${ext}`)) ? readFileSync(join(out, `${base}.${ext}`), "utf8") : undefined);
      const pro = read("kicad_pro"), dru = read("kicad_dru");
      const r = layoutRuleFiles(project, { ...(pro !== undefined ? { pro } : {}), ...(dru !== undefined ? { dru } : {}) });
      writeFileSync(join(out, r.files.pro), r.pro);
      if (r.dru !== undefined) writeFileSync(join(out, r.files.dru), r.dru);
      const active = r.set.rules.filter((x) => x.active);
      if (active.length) console.log(`  ${active.length} layout rule(s) from knowledge → ${r.files.pro}${r.dru !== undefined ? `, ${r.files.dru}` : ""}`);
    }
    // No board yet: a starter board from the board sketch (D0085); an existing board is never overwritten.
    const sketch = boardSketches(project)[0];
    if (sketch) {
      const pcb = `${project.rootFile.replace(/\.kicad_sch$/, "")}.kicad_pcb`;
      const starter = starterBoardFromSketch(project, sketch);
      if (readdirSync(out).some((n) => n.endsWith(".kicad_pcb")) || existsSync(join(dir, "board"))) console.log(`  board sketch "${sketch.name}" not written: the design already has a board`);
      else if (!starter) console.log(`  board sketch "${sketch.name}" needs an outline and a scale before it can become a starter board`);
      else {
        const { kicadLibraryFolder } = await import("@zhinu/server/kicad-libraries");
        const lib = kicadLibraryFolder("footprints")?.dir;
        const footprint = (id: string) => {
          const f = lib && id.includes(":") ? join(lib, `${id.slice(0, id.indexOf(":"))}.pretty`, `${id.slice(id.indexOf(":") + 1)}.kicad_mod`) : undefined;
          return f && existsSync(f) ? readFileSync(f, "utf8") : undefined;
        };
        const { text, warnings } = writeStarterPcb(starter.board, lib ? { footprint } : {});
        writeFileSync(join(out, pcb), text);
        console.log(`  starter board ${pcb} from board sketch "${sketch.name}": open it in KiCad and run Update PCB from Schematic (F8)`);
        for (const w of [...starter.warnings, ...warnings]) console.log(`  warning: ${w}`);
      }
    }
    break;
  }
  case "board": {
    const [src] = args;
    if (!src) fail(usage);
    const board = importKicadPcb(readFileSync(src, "utf8"), src.slice(src.lastIndexOf("/") + 1));
    const pads = board.footprints.reduce((a, f) => a + f.pads.length, 0);
    const copper = board.layers.filter((l) => l.kind === "copper").length;
    const count = (pred: (f: (typeof board.footprints)[number]) => boolean) => board.footprints.filter(pred).length;
    console.log(`${src}: ${board.footprints.length} parts (${count((f) => f.side === "bottom")} bottom, ${count((f) => f.dnp)} DNP, ${count((f) => f.testPoint)} test points), ${pads} pads, ${(await import("@zhinu/board")).netPins(board).size} nets`);
    console.log(`  ${copper} copper layers, ${board.thickness} mm thick; ${board.tracks.length} tracks, ${board.vias.length} vias, ${board.zones.length} filled zone layers`);
    for (const w of board.warnings) console.log(`  warning: ${w}`);
    break;
  }
  case "features":
    try {
      process.exitCode = (await import("./features.ts")).runFeatures(args, values, () => resolveActor(values.actor).id);
    } catch (e) {
      fail((e as Error).message);
    }
    break;
  case "people":
    try {
      process.exitCode = await (await import("./people.ts")).runPeople(args, values, () => resolveActor(values.actor).id);
    } catch (e) {
      fail((e as Error).message);
    }
    break;
  case "kb":
    process.exitCode = await (await import("./kb.ts")).runKb(args, values);
    break;
  case "cell":
    try {
      process.exitCode = (await import("./cell.ts")).runCell(args, values);
    } catch (e) {
      fail((e as Error).message);
    }
    break;
  case "library": {
    // Library format v2 (D0368), v5 (Qixi Q0009: a README and a folder per cell): library folders rewritten at the new version; designs migrate when opened.
    const [sub, ws] = args;
    if (sub !== "migrate" || !ws) fail("usage: zhinu library migrate <kb> [--check]");
    const { migrateLibraryFolders, migrationLine } = await import("@zhinu/server");
    const ms = migrateLibraryFolders(resolve(ws!), { check: !!values.check });
    if (values.json) console.log(JSON.stringify(ms, null, 2));
    else console.log(ms.length ? ms.map(migrationLine).join("\n") : "No library folders (libraries/<name>/ with a README.md or library.json) in this knowledge base.");
    if (ms.some((m) => m.error)) process.exitCode = 1;
    break;
  }
  case "chat":
    try {
      process.exitCode = await (await import("./chat.ts")).runChat(args, values);
    } catch (e) {
      fail((e as Error).message);
    }
    break;
  case "system":
  case "unit":
  case "lab":
    try {
      const { runLab, runSystem, runUnit } = await import("./bench.ts");
      process.exitCode = await (cmd === "system" ? runSystem(args, values.row) : cmd === "unit" ? runUnit(args, values) : runLab(args, values));
    } catch (e) {
      fail((e as Error).message);
    }
    break;
  case "bringup":
  case "diagnose":
    try {
      process.exitCode = await (await import("./diagnose.ts")).runDiagnose(cmd, args, values);
    } catch (e) {
      fail((e as Error).message);
    }
    break;
  case "tech":
    try {
      process.exitCode = await (await import("./tech.ts")).runTech(args, values, () => resolveActor(values.actor));
    } catch (e) {
      fail((e as Error).message);
    }
    break;
  case "models":
    try {
      process.exitCode = await (await import("./models.ts")).runModels(args, values, () => resolveActor(values.actor));
    } catch (e) {
      fail((e as Error).message);
    }
    break;
  case "datasheet":
  case "fit":
    try {
      const { runDatasheet, runFit } = await import("./datasheet.ts");
      process.exitCode = await (cmd === "datasheet" ? runDatasheet(args, values, () => resolveActor(values.actor)) : runFit(args, values, () => resolveActor(values.actor)));
    } catch (e) {
      fail((e as Error).message);
    }
    break;
  case "fab":
  case "parts":
    try {
      const { runFab, runParts } = await import("./fab.ts");
      const { runPartsPolicy } = await import("./datasheet.ts");
      process.exitCode = await (cmd === "fab" ? runFab(args, values) : args[0] === "policy" ? runPartsPolicy(args.slice(1), values, () => resolveActor(values.actor)) : runParts(args, values));
    } catch (e) {
      fail((e as Error).message);
    }
    break;
  case "eval":
    try {
      process.exitCode = await (await import("./eval.ts")).runEval(args, values);
    } catch (e) {
      fail((e as Error).message);
    }
    break;
  case "faults":
    try {
      process.exitCode = await (await import("./faults.ts")).runFaults(args, values);
    } catch (e) {
      fail((e as Error).message);
    }
    break;
  default:
    console.log(usage);
    if (cmd && !values.help) process.exitCode = 1;
}
