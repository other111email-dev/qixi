/**
 * The model library on disk (D0122): agent- or person-written simulation
 * models per part number in `<workspace>/common/sim-models/<slug>/`, each a
 * model file (`<slug>.lib` or `<slug>.va`) with a sidecar node beside it
 * (`<slug>.lib.json`): datasheet, method, checks, the last validation, the
 * human review. In a Zhinü knowledge base the sidecar is written through the
 * knowledge base engine (checked, provenance stamped, D0111); elsewhere it is
 * written directly with the same provenance.
 *
 * Validation runs each check's bench in ngspice (D0098) and compares with the
 * datasheet points (core sim-models.ts). Verilog-A models are compiled to OSDI
 * by the person's own OpenVAF (found like ngspice, never bundled or
 * downloaded; OpenVAF is GPL-3.0, so we only run it as a separate program,
 * PLAN §9) and loaded with `pre_osdi`.
 */
import { execFile } from "node:child_process";
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { promisify } from "node:util";
import type { z } from "zod";
import {
  type Actor, actorLabel, checkCommands, checkDeck, checksPass, docHash, entrySummary, evaluateCheck, fnv1a64, isEntryId, isUsable, lintModel, modelEntryDocId, type ModelEntrySummary, modelSlug, openvafMessages, readModelDoc, schematicEntry, uniqueEntryId, unsafeModel, unsafeVerilogA, SIM_MODEL_KIND, SIM_MODEL_SCHEMA_VERSION, SIM_MODELS_DIR, type SimCheckResult, type SimModelWrite, SimModelDoc, type SimModelEntry, type SimValidation,
} from "@zhinu/core";
import { isPlainName, MODEL_ENTRY_FILE, MODELS_VIEW, prepareNode, type Writer } from "@zhinu/kb";
import { cellByRef, cellFm, cellFolders, cellForPart, cellInfos, type ModelCellInfo, newModelCell, writeNode } from "@zhinu/kb-host";
import { JobError } from "../jobs.ts";
import { boxNeeded, startCompiler } from "./box.ts";
import { findNgspice, noNgspice, problems, runNgspice } from "./ngspice.ts";

const run = promisify(execFile);

// ---------- OpenVAF ----------

export interface OpenvafInfo {
  available: boolean;
  version?: string;
  path?: string;
  install?: string;
}

export function openvafHint(platform = process.platform): string {
  // D0132: the OSDI version OpenVAF writes must be one the person's ngspice loads.
  const where = "Download OpenVAF (or OpenVAF-reloaded) from https://github.com/OpenVAF/OpenVAF-Reloaded/releases or the builds its README links (for ngspice 43, as in KiCad 9, take an osdi_0.3 build or OpenVAF 23.5; ngspice 44 and newer load any)";
  return platform === "win32"
    ? `${where}, put openvaf.exe on your PATH (or set ZHINU_OPENVAF to it), then check again. Only Verilog-A models need it; subcircuit and behavioural models don't.`
    : `${where}, put the openvaf program on your PATH (or set ZHINU_OPENVAF to it), then check again. Only Verilog-A models need it; subcircuit and behavioural models don't.`;
}

let vafCache: { at: number; info: OpenvafInfo } | undefined;

/** Find OpenVAF: $ZHINU_OPENVAF ("none" turns it off), else openvaf / openvaf-r on the PATH. */
export async function findOpenvaf(fresh = false): Promise<OpenvafInfo> {
  if (!fresh && vafCache && Date.now() - vafCache.at < 60_000) return vafCache.info;
  const env = process.env["ZHINU_OPENVAF"];
  let info: OpenvafInfo = { available: false, install: openvafHint() };
  if (env !== "none") {
    for (const bin of env ? [env] : ["openvaf", "openvaf-r"]) {
      try {
        const { stdout, stderr } = await run(bin, ["--version"], { timeout: 10_000 });
        const v = `${stdout}\n${stderr}`.match(/(\d+\.\d+(?:\.\d+)?)/)?.[1];
        info = { available: true, path: bin, version: v ? `OpenVAF ${v}` : "OpenVAF" };
        break;
      } catch {
        // next
      }
    }
  }
  vafCache = { at: Date.now(), info };
  return info;
}

const cacheDir = () => process.env["ZHINU_CACHE_DIR"] ? join(process.env["ZHINU_CACHE_DIR"], "osdi") : join(homedir(), ".cache", "zhinu", "osdi");

/** The full path of a program on the PATH. */
const whereIs = (bin: string) => (process.env["PATH"] ?? "").split(delimiter).map((d) => join(d, bin)).find((p) => existsSync(p)) ?? bin;

/** Where a model's compiled OSDI file is cached: per part (slug), keyed by the text and the compiler (another OpenVAF can write another OSDI version). */
export const osdiPath = (text: string, compiler: string, slug = "model") => join(cacheDir(), modelSlug(slug), `${fnv1a64(`${compiler}\n${text}`)}.osdi`);

/**
 * Compile Verilog-A text to an OSDI file with the person's OpenVAF (D0122,
 * D0132). The result is a build product, cached outside the knowledge base
 * per part and keyed by the text and the OpenVAF version, so it's compiled
 * once, on demand (the first check or simulation that needs it). OpenVAF's
 * errors come back in plain lines naming `file` (the model's path in the
 * library).
 */
export async function compileVerilogA(text: string, opts: { slug?: string; file?: string } = {}): Promise<string> {
  const info = await findOpenvaf();
  if (!info.available) throw new OpenvafMissing(`OpenVAF isn't installed, so Verilog-A models can't be compiled. ${info.install ?? openvafHint()}`);
  // Again here, whatever wrote the file: a library part may have come from anywhere (Qixi Q0063).
  const unsafe = unsafeVerilogA(text);
  if (unsafe) throw new Error(`This Verilog-A isn't compiled: ${unsafe}`);
  const out = osdiPath(text, `${info.version ?? ""}|${info.path ?? ""}`, opts.slug);
  if (existsSync(out)) return out;
  mkdirSync(dirname(out), { recursive: true });
  const tmp = await mkdtemp(join(tmpdir(), "zhinu-openvaf-"));
  // Written beside the cache file and renamed there (same file system: /tmp and ~/.cache often aren't).
  const obj = `${out}.${process.pid}-${Date.now()}.tmp`;
  try {
    const src = join(tmp, "model.va");
    await writeFile(src, text);
    try {
      if (boxNeeded()) {
        // An editor may have written this text, and OpenVAF isn't made to be given a stranger's (Q0095).
        const r = await startCompiler({ argv: [info.path!.includes("/") ? info.path! : whereIs(info.path!), "model.va", "-o", "model.osdi"], own: [], dir: tmp, timeoutMs: 120_000, fileBytes: 50_000_000, job: { label: "compile a Verilog-A model" } });
        if (r.code !== 0) throw Object.assign(new Error(`it ended with code ${r.code}`), { stdout: r.stdout, stderr: r.stderr });
        if (existsSync(join(tmp, "model.osdi"))) copyFileSync(join(tmp, "model.osdi"), obj);
      } else await run(info.path!, [src, "-o", obj], { timeout: 120_000, cwd: tmp, maxBuffer: 8 << 20 });
    } catch (e) {
      const err = e as Error & { stdout?: string; stderr?: string; killed?: boolean };
      if (err.killed || (e instanceof JobError && e.reason === "timeout")) throw new Error("OpenVAF took longer than 2 minutes and was stopped");
      // Stopped for its memory, its files or a crash: that is what to say.
      if (e instanceof JobError) throw new Error(`OpenVAF couldn't compile the model: ${e.message}`);
      const said = openvafMessages(`${err.stderr ?? ""}\n${err.stdout ?? ""}`, opts.file ?? "model.va");
      throw new Error(`OpenVAF couldn't compile the model: ${said.join(" · ") || err.message}`);
    }
    if (!existsSync(obj)) throw new Error("OpenVAF ran but wrote no .osdi file");
    // Another run may have written it meanwhile: same input, same file.
    renameSync(obj, out);
    return out;
  } finally {
    await rm(tmp, { recursive: true, force: true });
    await rm(obj, { force: true });
  }
}

/** OpenVAF isn't there (as opposed to a model that doesn't compile). */
export class OpenvafMissing extends Error {}

// ---------- The library on disk ----------

const isKbRoot = (ws: string) => existsSync(join(ws, "_kb", "kb.json"));

/** A symbolic link (D0510 review): the model library reads none, since one may point outside the knowledge base. */
const isLink = (p: string) => {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
};
const warnedLinks = new Set<string>();
/** A link the library skipped: in `skipped` when asked for, and once in the server's log. */
function skipLink(path: string, skipped?: string[]) {
  skipped?.push(path);
  if (warnedLinks.has(path)) return;
  warnedLinks.add(path);
  console.warn(`zhinu: model library: ${path} is a symbolic link, not read (it may point outside the knowledge base)`);
}

/** One model sidecar and its file (or undefined when it doesn't parse, its file is missing, or either is a link). */
function readEntry(ws: string, rel: string, sidecar: string, skipped?: string[]): SimModelEntry | undefined {
  try {
    for (const p of [rel, `${rel}/${sidecar}`]) if (isLink(join(ws, p))) return void skipLink(p, skipped);
    const doc = readModelDoc(JSON.parse(readFileSync(join(ws, rel, sidecar), "utf8")));
    if (doc.file && !isPlainName(doc.file)) return undefined; // a model file is beside its sidecar, never a path out of it
    if (doc.file && isLink(join(ws, rel, doc.file))) return void skipLink(`${rel}/${doc.file}`, skipped);
    // In a cell's views/models/<entry>/, the entry is its folder's name, whatever the sidecar says (D0510 review: a
    // sidecar's "entry" of "../../x" would otherwise name where sim_model_write writes). A folder that isn't an entry id is skipped.
    const folder = rel.match(new RegExp(`/views/${MODELS_VIEW}/([^/]+)$`))?.[1];
    if (folder !== undefined) {
      if (!isEntryId(folder)) return undefined;
      doc.entry = folder;
    }
    if (doc.link) return { doc, text: "", path: `${rel}/${sidecar}`, file: "", cellDir: rel.replace(/\/views\/models\/[^/]+$/, "") };
    const file = doc.file ? join(ws, rel, doc.file) : undefined;
    if (file && !existsSync(file)) return undefined;
    return { doc, text: file ? readFileSync(file, "utf8") : "", path: `${rel}/${sidecar}`, file: doc.file ? `${rel}/${doc.file}` : "", ...(rel.includes(`/views/${MODELS_VIEW}/`) ? { cellDir: rel.replace(/\/views\/models\/[^/]+$/, "") } : {}) };
  } catch {
    return undefined; // not a model sidecar (or broken): `zhinu kb check` reports broken JSON
  }
}

/** One cell folder's model entries (`d`: from the knowledge base's top). */
export function modelsIn(ws: string, d: string, skipped?: string[]): SimModelEntry[] {
  const view = join(ws, d, "views", MODELS_VIEW);
  if (!existsSync(view)) return [];
  if (isLink(view) || isLink(join(ws, d, "views"))) {
    skipLink(`${d}/views${isLink(view) ? `/${MODELS_VIEW}` : ""}`, skipped);
    return [];
  }
  let names: string[];
  try {
    names = readdirSync(view).sort();
  } catch {
    return [];
  }
  return names.filter((e) => existsSync(join(view, e, MODEL_ENTRY_FILE))).flatMap((e) => readEntry(ws, `${d}/views/${MODELS_VIEW}/${e}`, MODEL_ENTRY_FILE, skipped) ?? []);
}

/**
 * Every model entry in the knowledge base (Qixi Q0020): each cell's `views/models/<entry>/entry.json` (libraries and
 * projects), then the old `common/sim-models/<slug>/` (D0122, read for one version). A `link` entry gets the model of
 * the entry it links to (its own id, part, pin map and default kept). `kicad` entries (a library cell's Sim.* fields)
 * are listed too; `netlistModels` leaves them out (a placed part carries those fields itself).
 */
export function loadModels(ws: string | undefined, skipped?: string[]): SimModelEntry[] {
  if (!ws) return [];
  const out: SimModelEntry[] = [];
  for (const d of cellFolders(ws)) out.push(...modelsIn(ws, d, skipped));
  const root = join(ws, SIM_MODELS_DIR);
  const rootLink = isLink(root) ? SIM_MODELS_DIR : isLink(dirname(root)) ? dirname(SIM_MODELS_DIR) : undefined;
  if (rootLink) skipLink(rootLink, skipped);
  else if (existsSync(root)) {
    for (const slug of readdirSync(root).sort()) {
      let names: string[];
      try {
        names = readdirSync(join(root, slug));
      } catch {
        continue;
      }
      for (const f of names) {
        if (!/\.(lib|va)\.json$/.test(f)) continue;
        const x = readEntry(ws, `${SIM_MODELS_DIR}/${slug}`, f, skipped);
        if (x) out.push(x);
      }
    }
  }
  // Links (Q0007: never a copy): the linked entry's model, with this entry's own id, part, pins (when it has any) and default.
  for (const [i, x] of out.entries()) {
    const l = x.doc.link;
    if (!l) continue;
    const to = out.find((y) => y !== x && !y.doc.link && y.doc.cell === l.cell && y.doc.entry === l.entry);
    if (!to) continue;
    const { link: _l, ...target } = to.doc;
    out[i] = { ...x, text: to.text, file: to.file, linked: to.path, doc: { ...target, id: x.doc.id, part: x.doc.part, entry: x.doc.entry, cell: x.doc.cell, link: l, default: x.doc.default, pins: Object.keys(x.doc.pins).length ? x.doc.pins : to.doc.pins, title: x.doc.title } };
  }
  return out;
}

/** The entries a netlist may use for a part (D0122): not `kicad` fields (on the part already), not an unresolved link. */
export const netlistModels = (all: SimModelEntry[]) => all.filter((m) => m.doc.form !== "kicad" && (!m.doc.link || !!m.linked));

/** A model by id (also its old ids, `<cell>:<entry>`), else the usable (else the first) model of a part number or alias. */
export const findModel = (ws: string | undefined, idOrMpn: string) => {
  const all = loadModels(ws);
  const k = idOrMpn.trim().toLowerCase();
  const byId = all.find((m) => m.doc.id.toLowerCase() === k || (m.doc.formerIds ?? []).some((f) => f.toLowerCase() === k) || (m.doc.cell && m.doc.entry && `${m.doc.cell}:${m.doc.entry}`.toLowerCase() === k));
  if (byId) return byId;
  const byPart = all.filter((m) => m.doc.form !== "kicad" && (m.doc.part.mpn.toLowerCase() === k || m.doc.part.aliases.some((a) => a.toLowerCase() === k)));
  return byPart.find((m) => isUsable(m)) ?? byPart.find((m) => m.doc.default) ?? byPart[0];
};

export const writerOf = (a: Actor): Writer =>
  a.kind === "human" ? { kind: "human", id: a.id } : { kind: "agent", id: a.model, model: a.model, ...(a.provider ? { provider: a.provider } : {}), ...(a.onBehalfOf ? { onBehalfOf: a.onBehalfOf } : {}) };

/** Write a sidecar: through the KB engine in a knowledge base, else directly (same provenance stamp). */
export async function writeSidecar(ws: string, path: string, doc: object, actor: Actor): Promise<string> {
  const node = { ...doc } as Record<string, unknown>;
  delete node["provenance"];
  if (isKbRoot(ws)) {
    const r = await writeNode(ws, { path, node }, writerOf(actor));
    if (!r.written) throw new Error(r.message);
    return r.message;
  }
  const stamped = prepareNode({ nodes: {} } as never, { path, node }, writerOf(actor), new Date().toISOString());
  const abs = join(ws, path);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(`${abs}.tmp`, JSON.stringify(stamped, null, 2) + "\n");
  renameSync(`${abs}.tmp`, abs);
  return `Wrote ${path}.`;
}

/** The other entries of the same cell (and part) that are the usable default (Q0020: one default per cell and part). */
function sameCellDefaults(ws: string, e: SimModelEntry): SimModelEntry[] {
  if (!e.cellDir) return [];
  return loadModels(ws).filter((o) => o.path !== e.path && o.cellDir === e.cellDir && o.doc.form !== "kicad" && o.doc.default && o.doc.part.mpn.toLowerCase() === e.doc.part.mpn.toLowerCase());
}

/** A sidecar as it is written back (a link entry keeps only its own fields, never the linked model's). */
function ownDoc(ws: string, e: SimModelEntry, doc: SimModelDoc): SimModelDoc {
  if (!e.doc.link || !e.path) return doc;
  try {
    const own = readModelDoc(JSON.parse(readFileSync(join(ws, e.path), "utf8")));
    return { ...own, ...(doc.default !== e.doc.default ? { default: doc.default } : {}), ...(doc.review !== e.doc.review && doc.review ? { review: doc.review } : {}) };
  } catch {
    return doc;
  }
}

export type WriteModelInput = z.output<typeof SimModelWrite>;

const normText = (t: string) => (t.endsWith("\n") ? t : `${t}\n`);

/** Where a written model goes (Q0020): the cell asked for, else the cell its part number belongs to, else a new cell in the own library. */
function targetCell(ws: string, input: WriteModelInput, actor: Actor): { cell: ModelCellInfo; made?: string } {
  const cells = cellInfos(ws);
  if (input.cell) {
    const c = cellByRef(cells, input.cell);
    if (!c) throw new Error(`No cell ${input.cell} in the knowledge base (give its id or folder, as list_cells says)`);
    return { cell: c };
  }
  const c = cellForPart(cells, input.part.mpn, input.part.aliases);
  if (c) return { cell: c };
  const now = new Date().toISOString();
  const made = newModelCell(ws, input.part, input.ports, { origin: actor.kind === "human" ? "human" : "ai", by: actorLabel(actor), ...(actor.kind === "agent" ? { model: actor.model, provider: actor.provider } : {}), date: now }, { now, by: actorLabel(actor), why: `sim.model.write by ${actorLabel(actor)}: a cell for the model of ${input.part.mpn}`, from: "sim.model.write" });
  for (const [p, t] of Object.entries(made.files)) {
    mkdirSync(dirname(join(ws, p)), { recursive: true });
    writeFileSync(`${join(ws, p)}.tmp`, t);
    renameSync(`${join(ws, p)}.tmp`, join(ws, p));
  }
  return { cell: { dir: made.dir, id: made.id, library: made.library, names: [input.part.mpn], taken: new Set() }, made: made.dir };
}

/**
 * Write (or replace) a model entry and its checks (Qixi Q0020: `<cell>/views/models/<entry>/`). The entry is the one
 * asked for (`entry`), else this cell's entry of the same source (an agent's write replaces the agent entry, a fit the
 * fitted one), else a new one. Not the default until validated.
 */
export async function writeModel(ws: string | undefined, input: WriteModelInput, actor: Actor): Promise<{ entry: SimModelEntry; message: string; lint: string[]; madeCell?: string }> {
  if (!ws) throw new Error("The model library needs a knowledge base; this server has none");
  const { cell, made } = targetCell(ws, input, actor);
  const sourceKind = input.source?.kind ?? (actor.kind === "agent" ? "agent" : "datasheet");
  const all = loadModels(ws);
  const mine = all.filter((m) => m.cellDir === cell.dir);
  if (input.entry && !isEntryId(input.entry)) throw new Error(`An entry id is lower case letters, digits, ".", "_" or "-" (not "schematic"): ${input.entry}`);
  const old = input.entry ? mine.find((m) => m.doc.entry === input.entry) : mine.find((m) => m.doc.form !== "kicad" && !m.doc.link && m.doc.source?.kind === sourceKind && m.doc.part.mpn.toLowerCase() === input.part.mpn.toLowerCase());
  if (old?.doc.form === "kicad") throw new Error(`${old.doc.entry} is the cell's KiCad Sim.* fields; change those in the library cell, or write another entry`);
  const entry = old?.doc.entry ?? input.entry ?? uniqueEntryId(sourceKind, [...cell.taken, ...mine.map((m) => m.doc.entry ?? "")]);
  // Never a path out of the cell (D0510 review): readEntry already makes an entry its folder's name; this is the guard.
  if (!isEntryId(entry)) throw new Error(`Not an entry id: ${JSON.stringify(entry)}`);
  const ext = input.form === "verilog-a" ? "va" : "lib";
  const file = `${entry}.${ext}`;
  const rel = `${cell.dir}/views/${MODELS_VIEW}/${entry}`;
  const doc = SimModelDoc.parse({
    ...(old ? { ...old.doc } : {}),
    id: modelEntryDocId(cell.id, entry),
    kind: SIM_MODEL_KIND,
    title: input.title ?? `Simulation model: ${input.part.mpn}`,
    simModelSchemaVersion: SIM_MODEL_SCHEMA_VERSION,
    entry,
    cell: cell.id,
    level: input.level ?? old?.doc.level ?? "electrical",
    // D0510: a model built on ngspice's XSPICE code models (A lines) is an xspice entry; its digital ports get bridges.
    language: input.form === "verilog-a" ? "verilog-a" : /^[^\S\r\n\u2028\u2029]*a\S*\s/im.test(input.text) ? "xspice" : "spice",
    source: { ...(old?.doc.source ?? {}), ...(input.source ?? {}), kind: sourceKind, ...(input.datasheet.source ? { datasheet: input.datasheet.source } : {}), ...(input.datasheet.revision ? { revision: input.datasheet.revision } : {}) },
    ...(input.corners ? { corners: input.corners } : {}),
    ...(input.sims ? { sims: input.sims } : {}),
    part: { mpn: input.part.mpn, ...(input.part.manufacturer ? { manufacturer: input.part.manufacturer } : {}), aliases: input.part.aliases },
    form: input.form,
    file,
    name: input.name,
    ports: input.ports,
    pins: input.pins,
    ...(input.vaParams ? { vaParams: input.vaParams } : {}),
    datasheet: input.datasheet,
    method: input.method,
    ...(input.whyThisForm ? { whyThisForm: input.whyThisForm } : {}),
    numbers: input.numbers,
    checks: input.checks,
    ...(input.limits ? { limits: input.limits } : {}),
    // An old validation and review stay on record; they only count for the model text and checks they were made on.
    ...(old?.doc.validation ? { validation: old.doc.validation } : {}),
    ...(old?.doc.review ? { review: old.doc.review } : {}),
    // Other names, so the knowledge base's index finds it by part number (D0108 aliases).
    aliases: [input.part.mpn, ...input.part.aliases],
    default: false,
  });
  if (!input.vaParams) delete (doc as Record<string, unknown>)["vaParams"];
  // Same model text and checks (only the description changed): it stays the default if it was.
  if (old?.doc.default && docHash({ doc, text: normText(input.text) }) === docHash(old)) doc.default = true;
  const blocking = unsafeModel(doc, input.text);
  if (blocking.length) throw new Error(`Not written: ${blocking.join("; ")}`);
  const lint = lintModel(doc, input.text);
  const dir = join(ws, rel);
  mkdirSync(dir, { recursive: true });
  if (old && old.doc.file && old.doc.file !== file && existsSync(join(ws, old.file))) {
    // Another form (a subcircuit becoming Verilog-A): the old model steps aside (kept as .old, not read).
    renameSync(join(ws, old.file), join(dir, `${old.doc.file}.old`));
  }
  writeFileSync(join(dir, file), normText(input.text));
  const message = await writeSidecar(ws, `${rel}/${MODEL_ENTRY_FILE}`, doc, actor);
  const e = findModel(ws, doc.id)!;
  return { entry: e, message: made ? `${message} No cell had the part number ${input.part.mpn}, so a new cell ${made}/ holds it (a box symbol with the model's ports; replace it with the real one).` : message, lint, ...(made ? { madeCell: made } : {}) };
}

/** Link a cell's entry to another cell's (Q0007: never a copy), e.g. MC14071B using CD4071B's model, with its own pin map. */
export async function linkModel(ws: string | undefined, o: { cell: string; entry?: string; to: string; pins?: Record<string, string>; title?: string }, actor: Actor): Promise<SimModelEntry> {
  if (!ws) throw new Error("The model library needs a knowledge base; this server has none");
  const cells = cellInfos(ws);
  const cell = cellByRef(cells, o.cell);
  if (!cell) throw new Error(`No cell ${o.cell} in the knowledge base`);
  const target = findModel(ws, o.to);
  if (!target || !target.doc.cell || !target.doc.entry) throw new Error(`No model entry ${o.to} (give its id, model:<cell>:<entry>)`);
  if (target.doc.link) throw new Error(`${o.to} is itself a link; link to the entry it links to (${target.doc.link.cell}:${target.doc.link.entry})`);
  if (target.doc.cell === cell.id) throw new Error("An entry links to another cell's entry");
  const entry = o.entry ?? uniqueEntryId(`${target.doc.entry}-of-${target.doc.part.mpn}`, cell.taken);
  if (!isEntryId(entry)) throw new Error(`An entry id is lower case letters, digits, ".", "_" or "-": ${entry}`);
  const fm = cellFm(ws, cell.dir) ?? {};
  const doc = SimModelDoc.parse({
    id: modelEntryDocId(cell.id, entry), kind: SIM_MODEL_KIND, title: o.title ?? `${target.doc.part.mpn}'s model (${target.doc.entry}), linked`, simModelSchemaVersion: SIM_MODEL_SCHEMA_VERSION,
    entry, cell: cell.id, link: { cell: target.doc.cell, entry: target.doc.entry }, level: target.doc.level ?? "electrical", language: target.doc.language ?? "spice",
    source: { kind: target.doc.source?.kind ?? "library", note: `linked to ${target.doc.cell}:${target.doc.entry}` },
    part: { mpn: String(fm.name ?? cell.names[0] ?? cell.id), aliases: [] }, form: target.doc.form, file: "", name: target.doc.name, ports: target.doc.ports, pins: o.pins ?? {},
    method: `Linked to ${target.doc.part.mpn}'s entry ${target.doc.entry} (Q0007: a link, never a copy)`, numbers: [], checks: [], default: false,
  });
  await writeSidecar(ws, `${cell.dir}/views/${MODELS_VIEW}/${entry}/${MODEL_ENTRY_FILE}`, doc, actor);
  return findModel(ws, doc.id)!;
}

/** A cell's entries, with its schematic as the structural entry when it has one (listed, never written). */
export function cellModelEntries(ws: string | undefined, cellRef: string): { cell: string; dir: string; entries: ModelEntrySummary[] } {
  if (!ws) throw new Error("No knowledge base");
  const cell = cellByRef(cellInfos(ws), cellRef);
  if (!cell) throw new Error(`No cell ${cellRef} in the knowledge base`);
  const list = loadModels(ws).filter((m) => m.cellDir === cell.dir).map((m) => entrySummary(m.doc as never, { validated: checksPass(m), path: m.path }));
  const schematic = existsSync(join(ws, cell.dir, "views", "schematic")) ? [schematicEntry(cell.id)] : [];
  return { cell: cell.id, dir: cell.dir, entries: [...list, ...schematic] };
}

/** Run a model's checks in ngspice; save the report; make it the default when they pass (unless `makeDefault` is false). */
export async function validateModel(ws: string | undefined, id: string, actor: Actor, opts: { makeDefault?: boolean } = {}): Promise<{ entry: SimModelEntry; validation: SimValidation }> {
  const e = findModel(ws, id);
  if (!e) throw new Error(`No model ${id} in the library`);
  if (!e.doc.checks.length) throw new Error(`${e.doc.part.mpn} has no checks: add datasheet points (sim.model.write with checks) first. A model with no checks never becomes a default.`);
  const ng = await findNgspice();
  if (!ng.available) throw new Error(`The checks can't run: ${noNgspice(ng)}`);
  const lint = lintModel(e.doc, e.text);
  // Verilog-A: compile on demand. Without OpenVAF nothing is recorded (the model may pass on a computer that has it);
  // a model that doesn't compile fails every check, with OpenVAF's messages, for this model text.
  let osdi: string[] = [];
  let compileError: string | undefined;
  if (e.doc.form === "verilog-a") {
    try {
      osdi = [await compileVerilogA(e.text, { slug: modelSlug(e.doc.part.mpn), file: e.file })];
    } catch (err) {
      if (err instanceof OpenvafMissing) throw err;
      compileError = (err as Error).message;
    }
  }
  const results: SimCheckResult[] = [];
  const logs: string[] = [];
  for (const c of e.doc.checks) {
    const bad = compileError ? [compileError] : lint.filter((l) => l.startsWith(`check ${c.id}:`) || l.startsWith("model:"));
    if (bad.length) {
      results.push(evaluateCheck(c, undefined, bad.join("; ")));
      continue;
    }
    try {
      const out = await runNgspice(checkDeck(e, c), [checkCommands(c)], { osdi, timeoutMs: 60_000, job: { label: "check a model" } });
      results.push(evaluateCheck(c, out.plots[0], problems(out.log)));
      logs.push(`${c.id}: ${problems(out.log) || "ok"}`);
    } catch (err) {
      results.push(evaluateCheck(c, undefined, (err as Error).message));
      logs.push(`${c.id}: ${(err as Error).message}`);
    }
  }
  const validation: SimValidation = {
    at: new Date().toISOString(),
    by: actorLabel(actor),
    simulator: `${ng.version ?? "ngspice"} (${ng.via})`,
    modelHash: docHash(e),
    pass: results.every((r) => r.pass),
    checks: results,
    log: logs.join("\n").slice(0, 4000),
  };
  // Q0020: several entries per cell. Passing checks make it the default unless another entry of its cell is the
  // usable default (then only an explicit makeDefault: true takes over, and the other stops being it).
  const others = sameCellDefaults(ws!, e);
  const want = validation.pass && (opts.makeDefault === true || (opts.makeDefault !== false && (e.doc.default || !others.length)));
  const doc: SimModelDoc = { ...e.doc, validation, default: want };
  if (want) for (const o of others) await writeSidecar(ws!, o.path, ownDoc(ws!, o, { ...o.doc, default: false }), actor);
  // A link's checks are the linked entry's: validating it validates that entry (its own sidecar keeps only its default).
  if (e.doc.link && e.linked) await writeSidecar(ws!, e.linked, { ...findModel(ws, `${e.doc.link.cell}:${e.doc.link.entry}`)!.doc, validation }, actor);
  await writeSidecar(ws!, e.path, ownDoc(ws!, e, doc), actor);
  return { entry: findModel(ws, e.doc.id)!, validation };
}

/** A human's verification (D0016: only people verify), for this model text and checks. */
export async function reviewModel(ws: string | undefined, id: string, actor: Actor, level: "acknowledged" | "verified" | "disputed", note?: string): Promise<SimModelEntry> {
  if (actor.kind !== "human" && level !== "disputed") throw new Error("Only a person can verify or acknowledge a model (D0016); an agent may dispute one, with a reason");
  const e = findModel(ws, id);
  if (!e) throw new Error(`No model ${id} in the library`);
  if (level !== "disputed" && !checksPass(e)) throw new Error(`${e.doc.part.mpn}'s checks haven't passed for this version of the model; validate it first`);
  const doc: SimModelDoc = { ...e.doc, review: { level, by: actorLabel(actor), date: new Date().toISOString(), modelHash: docHash(e), ...(note ? { note } : {}) }, ...(level === "disputed" ? { default: false } : {}) };
  await writeSidecar(ws!, e.path, ownDoc(ws!, e, doc), actor);
  return findModel(ws, e.doc.id)!;
}

/** Make a model the part's default (only when its checks pass), or stop using it. */
export async function setDefault(ws: string | undefined, id: string, actor: Actor, on: boolean): Promise<SimModelEntry> {
  const e = findModel(ws, id);
  if (!e) throw new Error(`No model ${id} in the library`);
  if (on && !checksPass(e)) throw new Error(`${e.doc.part.mpn}'s checks haven't passed for this version of the model, so it can't be the default`);
  if (on) for (const o of sameCellDefaults(ws!, e)) await writeSidecar(ws!, o.path, ownDoc(ws!, o, { ...o.doc, default: false }), actor);
  await writeSidecar(ws!, e.path, ownDoc(ws!, e, { ...e.doc, default: on }), actor);
  return findModel(ws, e.doc.id)!;
}

/**
 * OSDI files for the Verilog-A modules a design's deck needs, compiled on
 * demand. A module that can't be compiled (OpenVAF missing, or an error) is
 * reported in `failed` instead of stopping the run: the host leaves its parts
 * out and says why (D0132), and the rest of the design still simulates.
 */
export async function osdiFor(ws: string | undefined, modules: string[]): Promise<{ files: string[]; failed: { id: string; mpn: string; module: string; why: string }[] }> {
  const files: string[] = [];
  const failed: { id: string; mpn: string; module: string; why: string }[] = [];
  if (!modules.length) return { files, failed };
  const all = netlistModels(loadModels(ws));
  for (const m of modules) {
    // The model the netlist used: the usable one (another model may reuse the module name, e.g. a draft).
    const va = all.filter((x) => x.doc.form === "verilog-a" && x.doc.name === m);
    const e = va.find((x) => isUsable(x)) ?? va[0];
    if (!e) continue;
    try {
      files.push(await compileVerilogA(e.text, { slug: modelSlug(e.doc.part.mpn), file: e.file }));
    } catch (err) {
      failed.push({ id: e.doc.id, mpn: e.doc.part.mpn, module: m, why: (err as Error).message });
    }
  }
  return { files, failed };
}
