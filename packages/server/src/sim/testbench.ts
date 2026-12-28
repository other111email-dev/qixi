/**
 * Testbench cells (Qixi Q0016, batch 31 f7; Ben: "i think own cell, and that cell can go in project that groups the
 * cells together"): a cell whose README says `testbench_for: <cell id>`, holding the sources, loads and tests for a
 * device cell, which stays clean of stimulus. The device's testbenches are found from theirs (nothing is written into
 * the device's README, so making a testbench never edits the device).
 *
 * The device goes into the testbench's runs as a subcircuit Zhinü makes from the device's own schematic, every run
 * (so a run always simulates the device as it is now, and records its revision): `.subckt <name> <ports>` with the
 * device's named nets as ports, appended to the testbench's circuit; the testbench's test file places it with a SPICE
 * line, `X1 /IN /OUT preamp`, and its schematic draws what drives and loads those nets. Drawing the device as a part
 * in the testbench's schematic needs the netlister to expand a placed cell: a follow-up (Q0016 "Not done").
 */
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Actor, isUsable, type RunRecordV2, SIM_MODEL_KIND, SIM_MODEL_SCHEMA_VERSION, type SimModelEntry, type SimSetupMethods, type SpiceNetlist, type TestbenchListing, SIM_SETUP_FILE, setupText, emptySetup, applySetupOps, endsControl, startsControl } from "@zhinu/core";
import { benchFolderName, benchTakes, fitsMatch, formerPathsOf, hasTestbenchMeta, isTestbench, parseFits, readCellReadme, TESTBENCH_FOR, TESTBENCH_FITS, TESTBENCH_SLOT, TESTBENCH_TESTS, TESTBENCHES_DIR, testbenchFits, testbenchSlot, testbenchTests, type SlotCandidate, type TestbenchFits } from "@zhinu/kb";
import { cellIndexOnce, isLibraryPartId, writeTestbenchesReadmes } from "@zhinu/kb-host";
import { writeCellMeta } from "../workspace.ts";
import type { RunHost } from "./run-handlers.ts";

type Handlers = { [M in keyof SimSetupMethods]: (params: SimSetupMethods[M]["params"], client: { actor: Actor }) => Promise<SimSetupMethods[M]["result"]> | SimSetupMethods[M]["result"] };

/** The front matter field that makes a cell a testbench (its value: the device cell's id); one test, `isTestbench` (Q0023). */
export { TESTBENCH_FOR };

/** A SPICE subcircuit name for a cell ("Tube preamp" → tube_preamp). */
export const subcktName = (name: string) => (name.toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "") || "dut").replace(/^(\d)/, "x$1");

/** Nets a device shows to a testbench: the named ones (labels), not KiCad's automatic Net-(…) names, not ground. */
export function devicePorts(n: Pick<SpiceNetlist, "nodes">): { net: string; node: string }[] {
  return Object.entries(n.nodes)
    .filter(([net, node]) => node !== "0" && !/^(Net-\(|unconnected-)/i.test(net.replace(/^\//, "")) && !/^(gnd|0)$/i.test(net.replace(/^\//, "")))
    .map(([net, node]) => ({ net, node }))
    .sort((a, b) => a.net.localeCompare(b.net));
}

/** The device's circuit as a subcircuit: its element and model lines inside `.subckt name ports` (no analyses, no .end). */
export function deviceSubckt(n: Pick<SpiceNetlist, "nodes" | "circuit">, name: string): { text: string; ports: { net: string; node: string }[] } {
  const ports = devicePorts(n);
  const lines = n.circuit.replace(/\r/g, "").split("\n");
  const body: string[] = [];
  let control = false;
  lines.forEach((l, i) => {
    const t = l.trim();
    if (i === 0) return; // the title
    if (startsControl(l)) control = true;
    if (control) {
      if (endsControl(l)) control = false;
      return;
    }
    if (/^\.(end|op|tran|ac|dc|noise|tf|sens|pz|disto|step|temp|probe|save|print|plot|meas|measure)\b/i.test(t)) return;
    body.push(l);
  });
  return { text: [`* ---- the device ${name} (made by Zhinü from its schematic, Q0016) ----`, `.subckt ${name} ${ports.map((p) => p.node).join(" ")}`, ...body, `.ends ${name}`, ""].join("\n"), ports };
}

/**
 * Cells of the knowledge base (projects/<p>/<cell>, and libraries/<lib>/<cell>: a library part's benches sit beside
 * it, Qixi Q0023) with a readable cell README: folder and front matter.
 */
function kbCells(kb: string): { path: string; meta: Record<string, unknown> }[] {
  const out: { path: string; meta: Record<string, unknown> }[] = [];
  for (const top of ["projects", "libraries"]) {
    let projects: string[];
    try {
      projects = readdirSync(join(kb, top));
    } catch {
      continue;
    }
    for (const p of projects) {
      if (p.startsWith(".") || p.startsWith("_")) continue;
      let cells: string[];
      try {
        cells = readdirSync(join(kb, top, p));
      } catch {
        continue;
      }
      for (const c of cells) {
        const f = join(kb, top, p, c, "README.md");
        if (!existsSync(f)) {
          // A cell not saved with its README yet (just made): its folder name is its id until it is.
          if (top === "projects" && existsSync(join(kb, top, p, c, "views"))) out.push({ path: `${top}/${p}/${c}`, meta: { id: c, title: c } });
          continue;
        }
        try {
          const r = readCellReadme(readFileSync(f, "utf8"));
          if (r) out.push({ path: `${top}/${p}/${c}`, meta: r.meta as unknown as Record<string, unknown> });
        } catch {
          /* a README that can't be read */
        }
      }
    }
  }
  return out;
}

const readJson = <T>(p: string): T | undefined => {
  try {
    return JSON.parse(readFileSync(p, "utf8")) as T;
  } catch {
    return undefined;
  }
};
const dirs = (p: string) => {
  try {
    return readdirSync(p, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith(".")).map((e) => e.name).sort();
  } catch {
    return [];
  }
};

/** `fits:` in words, for lists ("2-pin resistor"). */
export const fitsWords = (f: TestbenchFits | undefined): string | undefined => (f ? f.text ?? [f.pins ? `${f.pins}-pin` : "", f.kind ?? "", f.family ? `family ${f.family}` : ""].filter(Boolean).join(" ") : undefined);

/** A library part's pin count from its symbol view (distinct pin numbers); undefined when it has none. */
function symbolPins(kb: string, cellPath: string): number | undefined {
  const sym = readJson<{ symbol?: { pins?: { number?: unknown }[] } }>(join(kb, cellPath, "views", "symbol", "symbol.json"));
  const pins = sym?.symbol?.pins;
  if (!Array.isArray(pins) || !pins.length) return undefined;
  return new Set(pins.map((p) => String(p.number ?? ""))).size;
}

/** What a cell is known by, for a bench's `fits:` (Q0045): keywords, the generic cell it implements, names, pins, family. */
export function slotCandidate(kb: string, c: { path: string; meta: Record<string, unknown> }, pins?: number): SlotCandidate {
  const m = c.meta;
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  const impl = Array.isArray(m.implements) ? (m.implements as unknown[]).map((x) => (x && typeof x === "object" ? String((x as Record<string, unknown>).cell ?? "") : typeof x === "string" ? x : "")).filter(Boolean) : [];
  const words = [...impl, ...[m.name, m.title, m.kind === "cell" ? undefined : m.kind, c.path.split("/").pop()].filter((x): x is string => typeof x === "string")];
  const n = pins ?? (typeof m.pins === "number" ? m.pins : symbolPins(kb, c.path));
  return { id: String(m.id ?? c.path.split("/").pop()), path: c.path, keywords: list(m.keywords), words, ...(n !== undefined ? { pins: n } : {}), ...(typeof m.family === "string" ? { family: m.family } : {}) };
}

/** A bench id as a folder name (a project cell's bench runs: views/simulation/benches/<this>/). */
export const benchRunsFolder = (benchId: string) => benchId.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[.-]+/, "") || "bench";
/** Where a project cell keeps its runs of a library bench (Q0045: "the run is saved in the project"). */
export const projectBenchView = (cellPath: string, benchId: string) => `${cellPath}/views/simulation/benches/${benchRunsFolder(benchId)}`;

/** Runs in a view's runs/ with the record each wrote. */
function runsIn(kb: string, view: string): { path: string; rec: RunRecordV2 }[] {
  const out: { path: string; rec: RunRecordV2 }[] = [];
  for (const d of dirs(join(kb, view, "runs"))) {
    const rec = readJson<RunRecordV2>(join(kb, view, "runs", d, "run.json"));
    if (rec && typeof rec === "object" && typeof rec.at === "string") out.push({ path: `${view}/runs/${d}`, rec });
  }
  return out;
}

/**
 * A part's runs on a bench (Q0045): the bench's own runs with the part in its slot (a run from before slots counts as
 * its first `tests:` entry's, the part drawn on it), and the part's own project runs of the bench (benches/<bench>/).
 */
export function benchResults(kb: string, bench: { path: string; meta: Record<string, unknown> }, part: { id: string; path: string }): NonNullable<TestbenchListing["results"]> {
  const first = testbenchTests(bench.meta)[0];
  const own = runsIn(kb, `${bench.path}/views/simulation`).filter(({ rec }) => (rec.slot ? rec.slot.cell === part.id : first === part.id));
  const kept = part.path.startsWith("projects/") ? runsIn(kb, projectBenchView(part.path, String(bench.meta.id ?? ""))) : [];
  return [...own, ...kept]
    .map(({ path, rec }) => ({ path, at: rec.at, ...(rec.name ? { name: rec.name } : {}), state: String(rec.state), points: rec.points, failed: rec.failed ?? 0, ...(rec.slot?.model ? { model: rec.slot.model } : {}) }))
    .sort((x, y) => y.at.localeCompare(x.at));
}

/**
 * The testbenches that may test a cell (Q0045): those naming it in `tests:` (or Q0016's `testbench_for`), and those whose
 * `fits:` it matches, wherever they live (`libraries/testbenches/`, a project), each with the cell's results on it.
 * The Library view's Benches, `libraries.view` and `sim.testbench.list` read this.
 */
export function testbenchesOf(kb: string, id: string, opts: { portsCount?: (cellPath: string) => number | undefined } = {}): TestbenchListing[] {
  const cells = kbCells(kb);
  const me = cells.find((c) => c.meta.id === id || c.path === id);
  // A designed cell's pins are its ports (its named nets), counted by the session when it can.
  const ports = me && me.path.startsWith("projects/") && existsSync(join(kb, me.path, "views", "schematic")) ? opts.portsCount?.(me.path) : undefined;
  const cand: SlotCandidate = me ? slotCandidate(kb, me, ports) : { id };
  const out: TestbenchListing[] = [];
  for (const c of cells) {
    if (!isTestbench(c.meta, c.path) || c.meta.id === cand.id) continue;
    const how = benchTakes(c.meta, cand);
    if (!how) continue;
    const fits = fitsWords(testbenchFits(c.meta));
    const slot = testbenchSlot(c.meta);
    out.push({
      id: String(c.meta.id), path: c.path, ...(c.meta.title ? { title: String(c.meta.title) } : {}), how, tests: testbenchTests(c.meta), ...(fits ? { fits } : {}), ...(slot.length ? { slot } : {}),
      results: benchResults(kb, c, { id: cand.id, path: me?.path ?? "" }),
    });
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

/** A bench's test name as a folder part: "R vs lux" → r-vs-lux (letters, digits, dots and dashes). */
export const benchSlug = (t: string) => t.trim().toLowerCase().replace(/[^a-z0-9.]+/g, "-").replace(/^-+|-+$/g, "").replace(/^\.+/, "");

/** README fields of a bench (Q0045): `tests:`, `fits:`, `slot:`; Q0016's `testbench_for` folded into `tests:`. */
function benchMeta(tests: string[], fits: TestbenchFits | undefined, slot: string[]): Record<string, unknown> {
  return {
    [TESTBENCH_FOR]: undefined,
    ...(tests.length ? { [TESTBENCH_TESTS]: tests } : {}),
    ...(fits ? { [TESTBENCH_FITS]: fits.text && !fits.kind && !fits.pins && !fits.family ? fits.text : { ...(fits.kind ? { kind: fits.kind } : {}), ...(fits.pins ? { pins: fits.pins } : {}), ...(fits.family ? { family: fits.family } : {}) } } : {}),
    ...(slot.length ? { [TESTBENCH_SLOT]: slot.length === 1 ? slot[0] : slot } : {}),
  };
}
const fitsOf = (f: SimSetupMethods["sim.testbench.create"]["params"]["fits"]): TestbenchFits | undefined => {
  if (f === undefined) return undefined;
  if (typeof f === "string") return f.trim() ? parseFits(f) : undefined;
  return testbenchFits({ fits: f });
};
const slotOf = (s: string | string[] | undefined) => testbenchSlot({ slot: s });

/**
 * A library bench (Qixi Q0045, supersedes Q0023 point 5 / D0514 point 4): made in `libraries/testbenches/<kind>-<test>`
 * (one reserved folder for the whole knowledge base, never placeable), its README saying `tests:` (library parts only),
 * `fits:` and `slot:`. A library part has no schematic, so nothing is bound as X1: its bench places the part itself
 * (place_library_part) and the part's designator is the slot. A designed cell kept in a library is bound as X1.
 */
async function libraryBench(kb: string, host: RunHost, device: { path: string; meta: Record<string, unknown> } | undefined, p: { name?: string; test?: string; why?: string; tests: string[]; fits?: TestbenchFits; slot: string[] }, actor: Actor): Promise<SimSetupMethods["sim.testbench.create"]["result"]> {
  const test = benchSlug(p.test ?? p.name ?? "bench");
  if (!test) throw new Error(`"${p.test ?? p.name}" can't be a bench's test name: use letters and digits ("r-vs-lux")`);
  const tests = [...new Set([...(device ? [String(device.meta.id)] : []), ...p.tests])];
  // A library never points into projects (Q0045): only library parts in tests:; project cells fit through fits:.
  const index = cellIndexOnce(kb), notParts = tests.filter((id) => !isLibraryPartId(kb, id, index()));
  if (notParts.length) throw new Error(`A bench in libraries/${TESTBENCHES_DIR}/ names only library parts in tests: (${notParts.join(", ")} ${notParts.length === 1 ? "isn't one" : "aren't"}). Give fits: for project cells, or make the bench in a project (project)`);
  const folder = device ? benchFolderName({ keywords: device.meta.keywords, name: device.meta.name, folder: device.path.split("/").pop() }, test) : `${benchSlug(p.fits?.kind ?? "part") || "part"}-${test}`;
  writeTestbenchesReadmes(kb);
  const designed = !!device && existsSync(join(kb, device.path, "views", "schematic"));
  const partName = device ? (typeof device.meta.name === "string" ? device.meta.name : device.path.split("/").pop()!) : undefined;
  const made = await host.makeCell!(actor, { library: TESTBENCHES_DIR, folder, name: folder, why: p.why ?? `a bench ${partName ? `for ${partName}` : `for ${fitsWords(p.fits) ?? "parts"}`}: ${test}` });
  writeCellMeta(join(kb, made.path), benchMeta(tests, p.fits, p.slot));
  const sim = join(kb, made.path, "views", "simulation");
  const setup = designed ? applySetupOps(emptySetup(), [{ op: "binding.set", binding: { path: "X1", view: "schematic", cell: device!.path } }]) : emptySetup();
  if (!existsSync(join(sim, SIM_SETUP_FILE))) {
    mkdirSync(sim, { recursive: true });
    writeFileSync(join(sim, SIM_SETUP_FILE), setupText(setup));
  }
  const dut = device ? String(device.meta.id) : "";
  if (designed) {
    const sub = subcktName(dut);
    let ports: string[] = [];
    try {
      ports = host.deviceSubckt?.(device!.path)?.ports.map((x) => x.node) ?? [];
    } catch {
      ports = [];
    }
    return { cell: made.cell, path: made.path, id: made.id, dut, subckt: sub, ports, line: `X1 ${ports.join(" ")} ${sub}` };
  }
  const [, library] = device ? (device.path.split("/") as [string, string, string]) : ["", ""];
  return { cell: made.cell, path: made.path, id: made.id, dut, subckt: "", ports: [], line: "", ...(device ? { part: { library, cell: partName! } } : {}) };
}

/** A cell by id or by its folder (knowledge-base-relative). */
export function findCell(kb: string, ref: string): { path: string; meta: Record<string, unknown> } | undefined {
  const r = ref.replace(/\\/g, "/").replace(/\/+$/, "").replace(/\/views\/schematic$/, "");
  const cells = kbCells(kb);
  return (
    // By id, then by folder, then by the end of its folder when only one cell's ends so (fixT review: an id never loses
    // to another cell whose folder happens to end in the same word; an ambiguous folder name finds none).
    cells.find((c) => c.meta.id === r) ??
    cells.find((c) => c.path === r) ??
    ((m) => (m.length === 1 ? m[0] : undefined))(cells.filter((c) => c.path.endsWith(`/${r}`))) ??
    // A folder it had before a move (Q0045: a bench moved into libraries/testbenches/ keeps its old path as an alias).
    // Only cell folders count (formerPathsOf), and only one cell may claim the old path (fixT review: an alias never
    // picks one of two cells, and never shadows a live cell, which the lookup above finds first).
    ((m) => (m.length === 1 ? m[0] : undefined))(cells.filter((c) => formerPathsOf(c.meta).includes(r)))
  );
}

/**
 * A run saved away from the bench (a project cell's `views/simulation/benches/<bench>/`) is written only through real
 * folders of the knowledge base: no part of the way may be a symbolic link (fixT review: a cell folder that is a link
 * would put the run, and the folders made for it, wherever the link points).
 */
function noLinkOnTheWay(kb: string, rel: string): void {
  let at = kb;
  for (const part of rel.split("/")) {
    if (!part || part === "." || part === "..") throw new Error(`${rel}: not a folder inside the knowledge base`);
    at = join(at, part);
    let st: ReturnType<typeof lstatSync>;
    try {
      st = lstatSync(at);
    } catch {
      return; // the rest is made fresh by the run
    }
    if (st.isSymbolicLink()) throw new Error(`${rel}: ${relativeTo(kb, at)} is a symbolic link; a run is never saved through one`);
    if (!st.isDirectory()) throw new Error(`${rel}: ${relativeTo(kb, at)} isn't a folder`);
  }
}
const relativeTo = (kb: string, abs: string) => abs.slice(kb.length).replace(/^[\\/]+/, "");

/** What fills a bench's slot for one run (Q0045): the model per slot designator, extra model entries, the run's record. */
export interface SlotFill {
  refs: string[];
  /** Designator → model entry id (the netlister's `entries`: they win over a part's own field). */
  entries: Record<string, string>;
  /** Entries not in the knowledge base's model library: a designed cell's schematic as a subcircuit. */
  models: SimModelEntry[];
  record: NonNullable<RunRecordV2["slot"]>;
  /** A run of a library bench with a project's cell in the slot: saved in that cell (knowledge-base-relative view folder). */
  saveIn?: string;
}

/**
 * Resolve a run's `fill` (Q0045): the bench must be a testbench with a slot (`slot:` in its README, else the parts on its
 * schematic using a model of a cell it `tests:`); the part must be named in `tests:` or match `fits:`; the slot then
 * takes the part's model entry (`entry`, else its usable default, else its default, else its only one), or, for a
 * designed cell with no entry, its schematic as a subcircuit (ports: its named nets; `pins` maps the slot's pins onto
 * them when names differ, else by name, then by position: FITTED, reported). A library bench with a project cell in the
 * slot saves the run in that cell, never in the library (Ben: "the run is saved in the project").
 */
export function resolveFill(kb: string, benchPath: string, p: { fill: string; entry?: string; pins?: Record<string, string> }, deps: { models: SimModelEntry[]; slotByModel: (cellIds: string[]) => string[]; deviceSubckt?: RunHost["deviceSubckt"]; portsCount?: (cellPath: string) => number | undefined }): SlotFill {
  const bench = findCell(kb, benchPath);
  if (!bench || !isTestbench(bench.meta, bench.path)) throw new Error(`${benchPath} isn't a testbench (its README says neither tests: nor fits:), so it has no slot to fill`);
  const part = findCell(kb, p.fill);
  if (!part) throw new Error(`No cell ${p.fill} in the knowledge base to fill the slot (give its id or folder)`);
  if (isTestbench(part.meta, part.path)) throw new Error(`${p.fill} is a testbench, not a part: it can't fill a slot`);
  const tests = testbenchTests(bench.meta);
  let refs = testbenchSlot(bench.meta);
  if (!refs.length) refs = deps.slotByModel(tests);
  if (!refs.length) throw new Error(`${bench.path} has no slot: say which part is under test with slot: <designator> in its README (or use a model of a cell it tests: on that part)`);
  const partId = String(part.meta.id);
  const own = deps.models.filter((m) => m.doc.cell === partId && m.doc.form !== "kicad");
  const designed = existsSync(join(kb, part.path, "views", "schematic"));
  const cand = slotCandidate(kb, part, own.length || !designed ? undefined : deps.portsCount?.(part.path));
  const how = benchTakes(bench.meta, cand);
  if (!how) {
    const f = testbenchFits(bench.meta);
    const why = f ? fitsMatch(f, cand).why : "the bench has no fits:";
    throw new Error(`${partId} doesn't fit ${bench.path}'s slot: it isn't in its tests: (${tests.join(", ") || "none"}) and ${why}`);
  }
  let model: string;
  let entries: Record<string, string> = {};
  const models: SimModelEntry[] = [];
  if (p.entry || own.length) {
    const pick = p.entry ? own.find((m) => m.doc.entry === p.entry || m.doc.id === p.entry) : own.find((m) => isUsable(m)) ?? own.find((m) => m.doc.default) ?? (own.length === 1 ? own[0] : undefined);
    if (!pick) throw new Error(p.entry ? `${partId} has no model entry ${p.entry} (it has ${own.map((m) => m.doc.entry ?? m.doc.id).join(", ") || "none"})` : `${partId} has ${own.length} model entries and none is its default: say which with entry (${own.map((m) => m.doc.entry ?? m.doc.id).join(", ")})`);
    model = pick.doc.id;
    entries = Object.fromEntries(refs.map((r) => [r, pick.doc.id]));
  } else if (designed && deps.deviceSubckt) {
    const sub = deps.deviceSubckt(part.path);
    const ports = sub.ports.map((x) => x.net.replace(/^\//, ""));
    const id = `bench-fill:${partId}`;
    models.push({
      doc: {
        id, kind: SIM_MODEL_KIND, title: `${partId} (its schematic)`, simModelSchemaVersion: SIM_MODEL_SCHEMA_VERSION, cell: partId, entry: "schematic", level: "structural",
        part: { mpn: partId, aliases: [] }, form: "subckt", file: "", name: sub.name, ports, pins: p.pins ?? {}, method: "Zhinü made it from the cell's schematic for this run (Q0045)", numbers: [], checks: [], default: false,
      } as SimModelEntry["doc"],
      // The subcircuit's ports are its nodes; its header line names them in the ports' order.
      text: sub.text,
      path: "",
      file: "",
    });
    model = id;
    entries = Object.fromEntries(refs.map((r) => [r, id]));
  } else throw new Error(`${partId} has no simulation model (no entry in its models view${designed ? "" : ", no schematic"}): add one (sim_model_write) before it can fill a slot`);
  const saveIn = bench.path.startsWith("libraries/") && part.path.startsWith("projects/") ? projectBenchView(part.path, String(bench.meta.id)) : undefined;
  if (saveIn) noLinkOnTheWay(kb, saveIn);
  return {
    refs, entries, models, ...(saveIn ? { saveIn } : {}),
    record: { refs, cell: partId, path: part.path, how: how, model, ...(saveIn ? { bench: { id: String(bench.meta.id), path: bench.path } } : {}) },
  };
}

export function testbenchHandlers(host: RunHost): Pick<Handlers, "sim.testbench.create" | "sim.testbench.list"> {
  const openCell = () => {
    const kb = host.kbRoot(), d = host.designFolder();
    if (!kb || !d) return undefined;
    const rel = d.slice(kb.length + 1).replace(/\\/g, "/").replace(/\/views\/schematic$/, "");
    return findCell(kb, rel);
  };
  return {
    "sim.testbench.list": ({ cell }) => {
      const kb = host.kbRoot();
      if (!kb) return { testbenches: [] };
      const me = cell ? findCell(kb, cell) : openCell();
      if (!me) throw new Error(cell ? `No cell ${cell} in the knowledge base` : "Open a cell in the knowledge base first");
      const portsCount = (cell: string) => {
        try {
          return host.deviceSubckt?.(cell).ports.length;
        } catch {
          return undefined;
        }
      };
      const testbenches = testbenchesOf(kb, String(me.meta.id), { portsCount });
      const tests = testbenchTests(me.meta);
      const bench = isTestbench(me.meta, me.path) ? { tests, ...(fitsWords(testbenchFits(me.meta)) ? { fits: fitsWords(testbenchFits(me.meta))! } : {}), slot: testbenchSlot(me.meta) } : undefined;
      return { testbenches, ...(tests[0] ? { testbenchFor: tests[0] } : {}), ...(bench ? { bench } : {}) };
    },
    "sim.testbench.create": async ({ dut, name, test, why, tests: testsIn, fits: fitsIn, slot: slotIn, project: projectIn }, client) => {
      const kb = host.kbRoot();
      if (!kb || !host.makeCell) throw new Error("Testbench cells live in the knowledge base: this server keeps none");
      const fits = fitsOf(fitsIn);
      const slot = slotOf(slotIn);
      const extra = (testsIn ?? []).map((t) => {
        const c = findCell(kb, t);
        if (!c) throw new Error(`No cell ${t} in the knowledge base (tests: takes cell ids)`);
        return String(c.meta.id);
      });
      if (!dut && !fits && !extra.length) throw new Error("Say what the bench tests: dut (a cell), tests (cell ids) or fits (e.g. \"2-pin resistor\")");
      const device = dut ? findCell(kb, dut) : undefined;
      if (dut && !device) throw new Error(`No cell ${dut} in the knowledge base (give its id or folder)`);
      if (device && hasTestbenchMeta(device.meta)) throw new Error(`${dut} is itself a testbench (it tests ${testbenchTests(device.meta).join(", ") || fitsWords(testbenchFits(device.meta))})`);
      const opts = { ...(name ? { name } : {}), ...(test ? { test } : {}), ...(why ? { why } : {}), tests: extra, ...(fits ? { fits } : {}), slot };
      // A library part (or a bench for whatever fits) goes into libraries/testbenches/ unless a project is asked for (Q0045).
      if (!projectIn && (!device || device.path.startsWith("libraries/"))) return libraryBench(kb, host, device, opts, client.actor);
      const project = projectIn?.trim() || device!.path.split("/")[1]!;
      const title = device ? String(device.meta.title ?? device.path.split("/").pop()) : fitsWords(fits) ?? "parts";
      const said = why ?? `a testbench for ${title}`;
      const made = await host.makeCell(client.actor, { project, name: name?.trim() || `${title} testbench`, ownName: !name?.trim(), why: said });
      const tests = [...new Set([...(device ? [String(device.meta.id)] : []), ...extra])];
      // The README says what it tests (the device's README isn't touched: its testbenches are found from theirs).
      writeCellMeta(join(kb, made.path), benchMeta(tests, fits, slot));
      const designed = !!device && existsSync(join(kb, device.path, "views", "schematic"));
      const setup = designed ? applySetupOps(emptySetup(), [{ op: "binding.set", binding: { path: "X1", view: "schematic", cell: device!.path } }]) : emptySetup();
      const sim = join(kb, made.path, "views", "simulation");
      if (!existsSync(join(sim, SIM_SETUP_FILE))) {
        // A new cell's own files: written as cell.create writes its schematic (no command can reach a cell no one has open).
        mkdirSync(sim, { recursive: true });
        writeFileSync(join(sim, SIM_SETUP_FILE), setupText(setup));
      }
      const dutId = device ? String(device.meta.id) : "";
      if (!designed) {
        const lib = device?.path.startsWith("libraries/") ? device.path.split("/")[1]! : undefined;
        return { cell: made.cell, path: made.path, id: made.id, dut: dutId, subckt: "", ports: [], line: "", ...(device && lib ? { part: { library: lib, cell: String(device.meta.name ?? device.path.split("/").pop()) } } : {}) };
      }
      const sub = subcktName(dutId);
      // The device's ports, so a test file can place it: `X1 <its nets> <name>` (the testbench's nets of the same names).
      let ports: string[] = [];
      try {
        ports = host.deviceSubckt?.(device!.path)?.ports.map((p) => p.node) ?? [];
      } catch {
        ports = [];
      }
      return { cell: made.cell, path: made.path, id: made.id, dut: dutId, subckt: sub, ports, line: `X1 ${ports.join(" ")} ${sub}` };
    },
  };
}
