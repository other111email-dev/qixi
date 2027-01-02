/**
 * 3D model records on the host (D0425–D0428, batch 22 H1). Records per footprint in the workspace
 * (`common/models3d/<Lib>/<Name>.models.json`), model files under `common/models3d/files/`.
 *
 * - fetchKicad: KiCad's library model for a footprint, from KiCad's installed 3D models when they're here (no
 *   network), else fetched on demand from KiCad's library at a tag (default 9.0.8) into the workspace (D0426):
 *   not bundled with Zhinü, so offline use keeps working from the workspace copy (hard rule 1). The licence
 *   (CC-BY-SA 4.0 with KiCad's design exception) goes in the record. `ZHINU_KICAD_MODELS_URL` points at a mirror
 *   (an https base, or a file:// folder laid out <tag>/<Lib>.3dshapes/<name>.step).
 * - add: a model file brought in (a maker's STEP, EasyEDA's, a Zhinü generator's, batch 22 H2) with its source.
 * - check: code reads the STEP (@qixi/step) and checks it against the footprint (core checkModelGeometry); a model
 *   that fails is rejected with the reasons as its note (D0428).
 * - choose: which model a footprint or part uses and why, against the parts policy's `model3d` order (D0427).
 * - verify: people verify (D0016); anyone may dispute, with a reason.
 */
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, normalize, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type Actor,
  canonicalJson,
  checkChoice,
  checkModelGeometry,
  currentChoice,
  type Footprint,
  FootprintModels,
  generateModel,
  KICAD_MODELS,
  kicadModelFile,
  kicadModelRef,
  kicadModelUrl,
  type Methods,
  type Model3dCheck,
  Model3dDatasheet,
  type ChosenModel,
  Model3dRecord,
  Model3dSource,
  modelRecordLine,
  modelRecordsFile,
  MODEL_RECORDS_SCHEMA_VERSION,
  MODELS3D_DIR,
  parseFootprintModels,
  safeModelName,
  type Model3dChoice,
  LibraryCell,
  cellFolder as libraryCellFolder,
  libraryCellId,
  loadLibrary,
  saveLibrary,
  plainRelativePath,
  shapeFitText,
} from "@zhinu/core";
import { libraryCellNiulangStepFile, libraryCellStepFile } from "@zhinu/kb";
import { isInside, isLibraryFolder, libraryCellDir, libraryFilePath, relKey, keepMachinePathsLocal, readLibraryFolderFiles, writeLibraryCells, writeLibraryFolderFiles } from "@zhinu/kb-host";
import { FootprintLibraries } from "./footprints.ts";
import { kicad3dModelDir } from "./model3d.ts";
import { meshesOf, shapeOn, shapeRecord, shapeRecordFile, niulangsOwn, type PartShapeAnswer } from "./part-shapes.ts";
import { readPartsPolicy } from "./parts-policy.ts";
import { moveToTrash, whoOf } from "./trash.ts";

const MAX_FILE = 64 * 1024 * 1024;
const who = (a: Actor) => (a.kind === "human" ? a.id : a.model);
const origin = (a: Actor): "human" | "ai" => (a.kind === "human" ? "human" : "ai");

export interface ModelRecordsHost {
  workspace(): string | undefined;
  /** A footprint by library id, for the checks (the session's footprint libraries). */
  footprint(libId: string): Footprint | undefined;
  /** Records or files changed (the session drops its cached model lookups and tells the views). */
  changed(footprint: string): void;
  /** Download (tests pass their own); default: fetch with a time limit. */
  download?(url: string): Promise<Uint8Array>;
  /** KiCad's installed 3D model folder (default: model3d.ts kicad3dModelDir()). */
  installedDir?(): string | undefined;
  now?(): string;
  /** The open design's part numbers for a designator (its schematic fields), for per-part choices in the views. */
  partNumbers?(ref: string): string[];
  /** The STEP kept in the library cell a placed part is bound to: its path in the knowledge base. */
  cellModel?(ref: string): string | undefined;
  /** A library cell by name or id: its stored STEP (from the knowledge base's folder) and the footprint it stands on. */
  cellShape?(library: string, cell: string): { path?: string; footprint?: string } | undefined;
}

const needWs = (h: ModelRecordsHost) => {
  const ws = h.workspace();
  if (!ws) throw new Error("Model records are kept in the knowledge base; this server has none");
  return ws;
};

/**
 * A STEP as a library cell's 3D model (Niulang 0229; `add_model_file` with `cell`): the file goes into the cell, its
 * 3D view's imported sources, `<cell>/views/3d/imported/<cell>.step` (Niulang 0234, kbSchemaVersion 16: never the
 * library's shared `models/`); the cell's `views.model3d.stored` names it with its hash (its symbol, footprint, models
 * and datasheet kept; a 3D view a generator makes is never replaced), and where it came from is kept beside the view in
 * `views/3d/model3d-source.json` (the record: source, datasheet pages and dimensions, who, sha256; unverified). The
 * same bytes again change nothing; a different STEP there before goes to the Qixi trash (restorable), never overwritten.
 */
function storeCellModel(ws: string, cellId: string, bytes: Uint8Array, file: string, rec: Pick<Model3dRecord, "source" | "fetchedAt" | "fetchedBy" | "datasheet" | "placement"> & { by: Actor }): { record: Model3dRecord; reused: boolean; trashed?: string[] } {
  if (bytes.length > MAX_FILE) throw new Error("The model file is over 64 MB");
  if (!isStep(bytes)) throw new Error(`${file} isn't a STEP file (it doesn't start with ISO-10303-21); Zhinü's 3D views read STEP`);
  const libsDir = join(ws, "libraries");
  const names = existsSync(libsDir) ? readdirSync(libsDir, { withFileTypes: true }).filter((e) => e.isDirectory() && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(e.name) && isLibraryFolder(join(libsDir, e.name))).map((e) => e.name).sort() : [];
  for (const libName of names) {
    const dir = join(libsDir, libName);
    const lib = loadLibrary(readLibraryFolderFiles(dir));
    const c = Object.values(lib.cells).find((x) => (x.id ?? libraryCellId(libName, x.name)) === cellId);
    if (!c) continue;
    if (c.views.model3d?.generator) throw new Error(`${c.name}'s 3D view is made by ${c.views.model3d.generator.id}; a stored STEP doesn't replace it`);
    const hash = sha256(bytes), onDisk = (r: string) => relKey(ws, libraryFilePath(dir, r));
    const rel = libraryCellStepFile(libraryCellFolder(c.name));
    const record: Model3dRecord = {
      name: `${file}.step`, source: rec.source, fetchedAt: rec.fetchedAt, fetchedBy: rec.fetchedBy, ...(rec.datasheet ? { datasheet: rec.datasheet } : {}), ...(rec.placement ? { placement: rec.placement } : {}),
      id: `${rec.source.kind}-${hash.slice(0, 10)}`, file: onDisk(rel), sha256: hash, bytes: bytes.length, format: "step", status: "candidate",
      provenance: { origin: origin(rec.by), verification: { level: "unverified", by: null, date: null } },
    };
    const at0 = libraryFilePath(dir, rel);
    if (c.views.model3d?.stored?.file === rel && existsSync(at0) && sha256(readFileSync(at0)) === hash) {
      // The same file with a placement: the placement is the news.
      if (!rec.placement) return { record, reused: true };
      const placed: Model3dRecord = { ...(shapeRecord(ws, record.file) ?? record), placement: rec.placement, provenance: record.provenance };
      delete placed.check;
      writeFileSync(join(ws, shapeRecordFile(record.file)), canonicalJson(placed) + "\n");
      return { record: placed, reused: true };
    }
    mkdirSync(dirname(at0), { recursive: true });
    const tmp = join(dirname(at0), `.${basename(rel)}.tmp-${process.pid}`);
    writeFileSync(tmp, bytes);
    // The cell's earlier STEP (other bytes) is kept in the trash, not overwritten (nothing is deleted, D0327).
    if (existsSync(at0) && sha256(readFileSync(at0)) !== hash) moveToTrash(ws, [onDisk(rel)], { who: whoOf(rec.by), at: new Date().toISOString(), why: `${c.name}'s 3D model replaced by ${file}` });
    renameSync(tmp, at0);
    const actor = rec.by;
    const copyRel = libraryCellNiulangStepFile(libraryCellFolder(c.name));
    const at = new Date().toISOString();
    const next = LibraryCell.parse({
      ...c,
      views: { ...c.views, model3d: { stored: { file: rel, hash: hash.slice(0, 16) } } },
      provenance: { ...c.provenance, modifiedBy: actor, modifiedAt: at, verification: { ...c.provenance.verification, level: actor.kind === "agent" ? "unverified" : c.provenance.verification.level, stale: c.provenance.verification.level !== "unverified" } },
    });
    const cells = keepMachinePathsLocal(ws, { ...lib.cells, [c.name]: next }, (x) => x.id ?? libraryCellId(libName, x.name), [c.name]);
    const { "README.md": readme, ...rest } = saveLibrary({ ...lib, cells });
    writeLibraryCells(dir, rest, [libraryCellFolder(c.name)]);
    writeLibraryFolderFiles(dir, { "README.md": readme! });
    const src = join(libraryCellDir(dir, libraryCellFolder(c.name)), "views", "3d", "model3d-source.json");
    mkdirSync(dirname(src), { recursive: true });
    writeFileSync(src, canonicalJson(record) + "\n");
    // One STEP per cell (batch 37 s4, Niulang 0236): a STEP Niulang saved for the cell (`<cell>-3d.step`) isn't its model
    // any more once this one is; to the Qixi trash (restorable), after the cell names the new file.
    const trashed: string[] = [];
    if (existsSync(libraryFilePath(dir, copyRel))) {
      moveToTrash(ws, [onDisk(copyRel)], { who: whoOf(actor), at, why: `${c.name}'s 3D model is now ${file}; the STEP Niulang saved isn't needed` });
      trashed.push(onDisk(copyRel));
    }
    return { record, reused: false, ...(trashed.length ? { trashed } : {}) };
  }
  throw new Error(`no library cell ${cellId} in this knowledge base's libraries (${names.join(", ") || "none"})`);
}

/** Read a footprint's records (undefined when it has none). */
export function readRecords(ws: string, footprint: string): FootprintModels | undefined {
  const f = join(ws, modelRecordsFile(footprint));
  if (!existsSync(f)) return undefined;
  return parseFootprintModels(JSON.parse(readFileSync(f, "utf8")), modelRecordsFile(footprint));
}

function writeRecords(ws: string, r: FootprintModels): void {
  const f = join(ws, modelRecordsFile(r.footprint));
  mkdirSync(dirname(f), { recursive: true });
  const tmp = `${f}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(FootprintModels.parse(r), null, 2)}\n`);
  renameSync(tmp, f);
}

const empty = (footprint: string): FootprintModels => ({ modelRecordsSchemaVersion: MODEL_RECORDS_SCHEMA_VERSION, footprint, models: [], choices: [] });

/** Every footprint with records. */
export function listRecords(ws: string): FootprintModels[] {
  const root = join(ws, MODELS3D_DIR);
  if (!existsSync(root)) return [];
  const out: FootprintModels[] = [];
  for (const lib of readdirSync(root).filter((d) => d !== "files").sort()) {
    const dir = join(root, lib);
    if (!statSync(dir).isDirectory()) continue;
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".models.json")).sort()) {
      try {
        out.push(parseFootprintModels(JSON.parse(readFileSync(join(dir, f), "utf8")), `${MODELS3D_DIR}/${lib}/${f}`));
      } catch {
        // A broken records file is left out of the list, not fatal; models3d.get on it says what's wrong.
      }
    }
  }
  return out;
}

/** Folders standing in for KiCad's 3D model folder: what was fetched or copied into this workspace, newest tag first. */
export function fetchedKicadDirs(ws: string | undefined): string[] {
  if (!ws) return [];
  const root = join(ws, MODELS3D_DIR, "files", "kicad");
  if (!existsSync(root)) return [];
  const tags = readdirSync(root).filter((d) => statSync(join(root, d)).isDirectory());
  const first = tags.filter((t) => t === KICAD_MODELS.tag);
  return [...first, ...tags.filter((t) => t !== KICAD_MODELS.tag).sort().reverse()].map((t) => join(root, t));
}

/**
 * The record a resolved model file belongs to, if any: a file in the workspace's models folder by its path; a file
 * elsewhere (KiCad's installed models) by its bytes, among the records of the footprint its KiCad path names.
 */
export function recordForFile(ws: string | undefined, file: string, opts: { path?: string; bytes?: Uint8Array } = {}): { record: Model3dRecord; footprint: string } | undefined {
  if (!ws) return undefined;
  const rel = relative(ws, file).split(sep).join("/");
  if (!rel.startsWith("..") && rel.startsWith(`${MODELS3D_DIR}/files/`)) {
    for (const f of listRecords(ws)) {
      const r = f.models.find((m) => m.file === rel);
      if (r) return { record: r, footprint: f.footprint };
    }
    return undefined;
  }
  if (!opts.path || !opts.bytes) return undefined;
  let fp: string;
  try {
    const { library, name } = kicadModelRef({ path: opts.path });
    fp = `${library}:${name}`;
  } catch {
    return undefined;
  }
  const records = (() => {
    try {
      return readRecords(ws, fp);
    } catch {
      return undefined;
    }
  })();
  if (!records?.models.length) return undefined;
  const hash = sha256(opts.bytes);
  const r = records.models.find((m) => m.sha256 === hash);
  return r ? { record: r, footprint: fp } : undefined;
}

const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const isStep = (b: Uint8Array) => Buffer.from(b.subarray(0, 64)).toString("latin1").trimStart().startsWith("ISO-10303-21");

async function defaultDownload(url: string): Promise<Uint8Array> {
  if (url.startsWith("file:")) return new Uint8Array(readFileSync(fileURLToPath(url)));
  const r = await fetch(url, { signal: AbortSignal.timeout(60_000), redirect: "follow" });
  if (!r.ok) throw new Error(`${url}: ${r.status} ${r.statusText}`.trim());
  const len = Number(r.headers.get("content-length") ?? 0);
  if (len > MAX_FILE) throw new Error(`${url} is over 64 MB`);
  return new Uint8Array(await r.arrayBuffer());
}

/** Store bytes as a new record (or find the record with the same bytes). */
function store(ws: string, footprint: string, bytes: Uint8Array, rel: string, rec: Omit<Model3dRecord, "id" | "file" | "sha256" | "bytes" | "format" | "status" | "provenance"> & { by: Actor }): { record: Model3dRecord; reused: boolean; trashed?: string[] } {
  if (bytes.length > MAX_FILE) throw new Error("The model file is over 64 MB");
  if (!isStep(bytes)) throw new Error(`${rec.name} isn't a STEP file (it doesn't start with ISO-10303-21); Zhinü's 3D views read STEP`);
  const hash = sha256(bytes);
  const records = readRecords(ws, footprint) ?? empty(footprint);
  const same = records.models.find((m) => m.sha256 === hash && m.source.kind === rec.source.kind);
  if (same) return { record: same, reused: true };
  const full = join(ws, rel);
  if (!isInside(full, join(ws, MODELS3D_DIR, "files"))) throw new Error(`${rel} isn't under ${MODELS3D_DIR}/files`);
  mkdirSync(dirname(full), { recursive: true });
  if (existsSync(full) && sha256(new Uint8Array(readFileSync(full))) !== hash) throw new Error(`${rel} exists with other bytes; not overwritten`);
  writeFileSync(full, bytes);
  const { by, ...rest } = rec;
  const record: Model3dRecord = {
    ...rest,
    id: `${rec.source.kind}-${hash.slice(0, 10)}`,
    file: rel,
    sha256: hash,
    bytes: bytes.length,
    format: "step",
    status: "candidate",
    provenance: { origin: origin(by), verification: { level: "unverified", by: null, date: null } },
  };
  records.models.push(record);
  writeRecords(ws, records);
  return { record, reused: false };
}

/** The meshes of a STEP, for the checks. */
async function stepMeshes(bytes: Uint8Array) {
  const { readStep } = await import("@qixi/step");
  const r = await readStep(bytes);
  return r.meshes.map((m) => ({ positions: m.attributes.position.array, index: m.index.array }));
}

function checkText(r: Model3dRecord, c: Model3dCheck): string {
  return [`${r.name} on ${c.footprint} (placement: ${c.placement === "footprint" ? "the footprint's (model …) line" : c.placement === "record" ? "the record's own" : "none, as drawn"}): ${c.ok ? "checks pass" : "checks FAIL"}`, ...c.items.map((i) => `  ${i.ok ? "ok  " : "FAIL"} ${i.detail}`), ...(r.status === "rejected" ? [`Rejected: ${r.note}`] : [])].join("\n");
}

type MMethod = Extract<keyof Methods, `models3d.${string}`>;
type MHandlers = { [M in MMethod]: (params: Methods[M]["params"], client: { actor: Actor }) => Promise<Methods[M]["result"]> | Methods[M]["result"] };

/**
 * Which model each part shows (`models3d.chosenFor`; the exports and Niulang's assemblies ask the same). `wait`: how long
 * to wait for shapes read for the first time, ms (left out: until all are read); the views are told when the rest are in.
 */
export async function chosenFor(host: Pick<ModelRecordsHost, "workspace" | "footprint" | "partNumbers" | "cellModel" | "changed">, parts: Methods["models3d.chosenFor"]["params"]["parts"], wait?: number): Promise<Methods["models3d.chosenFor"]["result"]> {
  const ws = host.workspace();
  const cache = new Map<string, FootprintModels | undefined>();
  const recs = (fp: string) => {
    if (!cache.has(fp)) {
      try {
        cache.set(fp, ws ? readRecords(ws, fp) : undefined);
      } catch {
        cache.set(fp, undefined);
      }
    }
    return cache.get(fp);
  };
  const fps = new Map<string, Footprint | undefined>();
  const fpOf = (id: string) => (fps.has(id) ? fps.get(id) : (fps.set(id, host.footprint(id)), fps.get(id)));
  const unplaced: { ref: string; why: string }[] = [], late: Promise<PartShapeAnswer>[] = [];
  // Shapes seen for the first time are read in the mesh thread; a big board doesn't wait for the last of them.
  const until = new Promise<"late">((r) => void (wait !== undefined && setTimeout(() => r("late"), wait).unref?.()));
  // Who wins (Q0593): what was picked for this very part, or by a person for its footprint; then the part's own shape,
  // in its library; then what an agent picked for the footprint; then (null) the footprint's own model line, KiCad's.
  const chosen = await Promise.all(parts.map(async ({ footprint, mpns, ref }): Promise<ChosenModel | null> => {
    if (!footprint) return null;
    const f = recs(footprint), numbers = [...(mpns ?? []), ...(ref ? (host.partNumbers?.(ref) ?? []) : [])];
    const usable = (c: Model3dChoice | undefined) => {
      const m = c && f!.models.find((x) => x.id === c.model && x.status === "candidate");
      return m && { footprint: f!.footprint, model: m.id, path: m.file, line: modelRecordLine(m), hash: m.sha256.slice(0, 16), ...(m.placement ? { placement: m.placement } : {}), ...(c.mpn ? { mpn: c.mpn } : {}) };
    };
    const forPart = f && usable(numbers.map((n) => currentChoice(f, n)).find((c) => c?.mpn));
    if (forPart) return forPart;
    const all = f && currentChoice(f), forAll = usable(all);
    if (forAll && all!.origin !== "ai") return forAll;
    const path = ws && ref ? host.cellModel?.(ref) : undefined;
    if (!ws || !path) return forAll ?? null;
    const job = shapeOn(ws, path, footprint, fpOf(footprint)), own = await Promise.race([job, until]);
    if (own === "late") return late.push(job), forAll ?? null;
    if ("shape" in own) return { footprint, model: own.shape.model, path: own.shape.path, hash: own.shape.hash, line: own.shape.line, placement: own.shape.fit.placement, own: true };
    if (own.why) unplaced.push({ ref: ref!, why: own.why });
    return forAll ?? null;
  }));
  // The views ask again, when there is something to see: one that couldn't be read would have them ask for ever.
  if (late.length) void Promise.all(late).then((all) => void (all.some((a) => "shape" in a) && host.changed("")));
  return { chosen, ...(unplaced.length ? { unplaced } : {}), ...(late.length ? { reading: late.length } : {}) };
}

export function modelRecordHandlers(host: ModelRecordsHost): MHandlers {
  const now = () => host.now?.() ?? new Date().toISOString();
  const download = (u: string) => (host.download ?? defaultDownload)(u);
  const get = (ws: string, footprint: string) => {
    const r = readRecords(ws, footprint);
    if (!r) throw new Error(`No 3D model records for ${footprint} yet (models3d.fetchKicad or models3d.add)`);
    return r;
  };
  const model = (r: FootprintModels, id: string) => {
    const m = r.models.find((x) => x.id === id);
    if (!m) throw new Error(`No model ${id} for ${r.footprint} (models: ${r.models.map((x) => x.id).join(", ") || "none"})`);
    return m;
  };
  const order = (ws: string | undefined) => readPartsPolicy(ws).policy.model3d.order;

  const handlers: MHandlers = {
    "models3d.list": () => {
      const ws = host.workspace();
      return {
        footprints: (ws ? listRecords(ws) : []).map((f) => {
          const c = currentChoice(f);
          return {
            footprint: f.footprint,
            file: modelRecordsFile(f.footprint),
            models: f.models.map((m) => ({ id: m.id, line: modelRecordLine(m), status: m.status, kind: m.source.kind, checked: !!m.check, ...(m.check ? { ok: m.check.ok } : {}), level: m.provenance.verification.level })),
            ...(c ? { chosen: { model: c.model, reason: c.reason, by: c.by, at: c.at, ...(c.mpn ? { mpn: c.mpn } : {}) } } : {}),
          };
        }),
      };
    },

    "models3d.get": ({ footprint }) => {
      const ws = host.workspace();
      const records = ws ? readRecords(ws, footprint) : undefined;
      const o = order(ws);
      const c = records ? currentChoice(records) : undefined;
      const text = !records
        ? `No 3D model records for ${footprint}. The policy's order: ${o.join(" → ")}.`
        : [
            `${footprint}: ${records.models.length} model${records.models.length === 1 ? "" : "s"}; policy order ${o.join(" → ")}.`,
            ...records.models.map((m) => `  ${m.id}  ${modelRecordLine(m)}${m.source.url ? `\n      from ${m.source.url}` : ""}${m.source.licence ? ` (${m.source.licence})` : ""}\n      sha256 ${m.sha256}`),
            c ? `Chosen: ${c.model} by ${c.by} on ${c.at.slice(0, 10)}: ${c.reason}${c.differsBecause ? ` (differs from the policy: ${c.differsBecause})` : ""}` : "None chosen yet.",
            ...records.choices.filter((x) => x.mpn).map((x) => `  for ${x.mpn}: ${x.model} (${x.reason})`),
          ].join("\n");
      return { ...(records ? { records } : {}), file: modelRecordsFile(footprint), order: o, text };
    },

    "models3d.fetchKicad": async ({ footprint, path, tag, from = "auto" }, { actor }) => {
      const ws = needWs(host);
      // The footprint's own (model …) path names the file when it's KiCad's (a _ThermalVias variant uses its base model).
      const own = !path && footprint ? host.footprint(footprint)?.models?.find((m) => /\$[{(](KICAD\d*_3DMODEL_DIR|KISYS3DMOD)[})]/.test(m.path))?.path : undefined;
      const ref = kicadModelRef(path ?? own ? { path: (path ?? own)! } : { footprint: footprint! });
      const fpId = footprint ?? `${ref.library}:${ref.name}`;
      const t = safeModelName(tag ?? KICAD_MODELS.tag);
      const installed = (host.installedDir ?? kicad3dModelDir)();
      const local = installed ? join(installed, `${ref.library}.3dshapes`, `${ref.name}.step`) : undefined;
      const useLocal = from !== "fetch" && !tag && local && existsSync(local);
      if (from === "installed" && !useLocal) throw new Error(installed ? `${ref.library}.3dshapes/${ref.name}.step isn't in KiCad's installed 3D models (${installed})` : "KiCad's 3D models aren't installed on this computer: fetch it instead (from: \"fetch\")");
      const at = now();
      if (useLocal) {
        const bytes = new Uint8Array(readFileSync(local));
        const r = store(ws, fpId, bytes, kicadModelFile(ref.library, ref.name, "installed"), {
          name: `${ref.name}.step`,
          source: { kind: "kicad", ref: "installed", licence: KICAD_MODELS.licence, licenceUrl: KICAD_MODELS.licenceUrl, note: `Copied from KiCad's installed 3D models (${local}); no network.` },
          fetchedAt: at,
          fetchedBy: who(actor),
          by: actor,
        });
        host.changed(fpId);
        return { ...r, footprint: fpId, fetched: false, text: `${r.reused ? "Already recorded" : "Recorded"} from KiCad's installed models: ${modelRecordLine(r.record)}` };
      }
      const base = process.env["ZHINU_KICAD_MODELS_URL"];
      const url = kicadModelUrl(ref.library, ref.name, t, ...(base ? [base] : []));
      let bytes: Uint8Array;
      try {
        bytes = await download(url);
      } catch (e) {
        throw new Error(`Couldn't fetch KiCad's model ${ref.library}.3dshapes/${ref.name}.step (${(e as Error).message}). Offline or not in KiCad's library at ${t}: no model fetched.`);
      }
      const r = store(ws, fpId, bytes, kicadModelFile(ref.library, ref.name, t), {
        name: `${ref.name}.step`,
        source: { kind: "kicad", url, ref: t, licence: KICAD_MODELS.licence, licenceUrl: KICAD_MODELS.licenceUrl, note: KICAD_MODELS.licenceNote },
        fetchedAt: at,
        fetchedBy: who(actor),
        by: actor,
      });
      host.changed(fpId);
      return { ...r, footprint: fpId, fetched: true, text: `${r.reused ? "Already recorded" : "Fetched"} from KiCad's library ${t} (${KICAD_MODELS.licence}): ${modelRecordLine(r.record)}` };
    },

    "models3d.add": async ({ footprint, cell, name, base64, path, source, datasheet, placement, fetchedAt }, { actor }) => {
      const ws = needWs(host);
      if (!footprint === !cell) throw new Error("models3d.add takes a footprint or a library cell (cell), one of them");
      if (footprint) kicadModelRef({ footprint });
      const src = Model3dSource.parse(source);
      // A model built in Niulang (Niulang 0229) is a library cell's own 3D: recorded on the cell, not on a footprint.
      if (src.kind === "niulang-from-datasheet" && !cell) throw new Error("A model built in Niulang belongs to its library cell: give cell (the library cell's id), not a footprint");
      let bytes: Uint8Array;
      if (base64) bytes = new Uint8Array(Buffer.from(base64, "base64"));
      else if (path) {
        const full = isAbsolute(path) ? path : resolve(ws, path);
        if (!existsSync(full) || !statSync(full).isFile()) throw new Error(`No file ${path}`);
        if (statSync(full).size > MAX_FILE) throw new Error(`${path} is over 64 MB`);
        bytes = new Uint8Array(readFileSync(full));
      } else throw new Error("models3d.add needs base64 or path");
      const file = safeModelName(name.replace(/\.(step|stp)$/i, ""));
      if (cell) {
        const r = storeCellModel(ws, cell, bytes, file, { source: src, fetchedAt: fetchedAt ?? now(), fetchedBy: who(actor), ...(datasheet ? { datasheet: Model3dDatasheet.parse(datasheet) } : {}), ...(placement ? { placement } : {}), by: actor });
        host.changed(cell);
        return r;
      }
      const rel = `${MODELS3D_DIR}/files/${src.kind}/${sha256(bytes).slice(0, 12)}-${file}.step`;
      const r = store(ws, footprint!, bytes, rel, {
        name: `${file}.step`,
        source: src,
        fetchedAt: fetchedAt ?? now(),
        fetchedBy: who(actor),
        ...(placement ? { placement } : {}),
        ...(datasheet ? { datasheet: Model3dDatasheet.parse(datasheet) } : {}),
        by: actor,
      });
      host.changed(footprint!);
      return r;
    },

    "models3d.check": async ({ footprint, model: id, dimensions }) => {
      const ws = needWs(host);
      const m0 = model(get(ws, footprint), id);
      const fp = host.footprint(footprint);
      if (!fp) throw new Error(`Footprint ${footprint} isn't in the footprint libraries here, so the model can't be checked against its pads`);
      if (!existsSync(join(ws, m0.file))) throw new Error(`${m0.file} is missing from the knowledge base: bring the model in again`);
      const bytes = new Uint8Array(readFileSync(join(ws, m0.file)));
      if (sha256(bytes) !== m0.sha256) throw new Error(`${m0.file} changed since it was recorded (hash differs): bring it in again`);
      const dims = dimensions ?? m0.datasheet?.dimensions ?? [];
      const meshes = await stepMeshes(bytes);
      // Read the records again after the wait (review b22-review-zhinu): a choice, a verification or another model's
      // check written meanwhile would otherwise be lost when this one writes the file back.
      const records = get(ws, footprint);
      const m = model(records, id);
      const check = checkModelGeometry(meshes, fp, footprint, { dimensions: dims, ...(m.placement ? { placement: m.placement } : {}), at: now() });
      m.check = check;
      if (dimensions?.length) m.datasheet = { ...(m.datasheet ?? { pages: [], figures: [] }), dimensions };
      const byChecks = m.status === "rejected" && m.note?.startsWith("Rejected by the checks");
      if (!check.ok) {
        m.status = "rejected";
        m.note = `Rejected by the checks on ${check.at.slice(0, 10)}: ${check.items.filter((i) => !i.ok).map((i) => i.detail).join("; ")}`;
      } else if (byChecks) {
        m.status = "candidate";
        m.note = `Passed the checks on ${check.at.slice(0, 10)} (was rejected by them before)`;
      }
      writeRecords(ws, records);
      host.changed(footprint);
      return { record: m, check, text: checkText(m, check) };
    },

    "models3d.choose": ({ footprint, model: id, reason, differsBecause, mpn }, { actor }) => {
      const ws = needWs(host);
      if (!reason.trim()) throw new Error("Say why this model (reason)");
      const records = get(ws, footprint);
      const o = order(ws);
      const { record, differs } = checkChoice(records, id, o, differsBecause);
      if (!record.check?.ok) throw new Error(`${record.name} doesn't pass its checks`);
      const choice = { model: id, ...(mpn ? { mpn } : {}), by: who(actor), at: now(), origin: origin(actor), reason, policyOrder: [...o], ...(differs && differsBecause ? { differsBecause } : {}) };
      records.choices.push(choice);
      writeRecords(ws, records);
      host.changed(footprint);
      return { choice, text: `${mpn ? `${mpn} on ` : ""}${footprint} uses ${record.name} (${record.source.kind})${differs ? `, not ${differs.preferred.source.kind} first as the policy says: ${differsBecause}` : ""}. Recorded as ${actor.kind === "human" ? who(actor) : `AI (${who(actor)}), unverified`}.` };
    },

    "models3d.generate": async ({ footprint, value, colour, height, mpn, choose }, client) => {
      const ws = needWs(host);
      const fp = host.footprint(footprint);
      if (!fp) throw new Error(`Footprint ${footprint} isn't in the footprint libraries here; the generators build from its pads`);
      const g = generateModel(footprint, fp, { ...(value !== undefined ? { value } : {}), ...(colour ? { colour } : {}), ...(height !== undefined ? { height } : {}) });
      const bytes = new Uint8Array(Buffer.from(g.step, "latin1"));
      const inputsHash = sha256(new TextEncoder().encode(canonicalJson({ generator: g.generator, inputs: g.inputs })));
      const rel = `${MODELS3D_DIR}/files/zhinu-generator/${g.generator.id}-v${g.generator.version}/${sha256(bytes).slice(0, 12)}-${safeModelName(g.name)}.step`;
      const figures = [...new Set(g.dimensions.flatMap((d) => (d.figure ? [d.figure] : [])))];
      const r = store(ws, footprint, bytes, rel, {
        name: `${g.name}.step`,
        source: {
          kind: "zhinu-generator",
          ref: `${g.generator.id} v${g.generator.version}`,
          licence: "Zhinü's own output, generated from the footprint (no third-party content)",
          generator: { ...g.generator, inputsHash, inputs: g.inputs },
          note: g.notes.join("; "),
        },
        fetchedAt: now(),
        fetchedBy: who(client.actor),
        // Drawn in the footprint's own frame: the identity, whatever model line the footprint names.
        placement: { offset: { x: 0, y: 0, z: 0 }, rotate: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } },
        datasheet: { ...(mpn ? { mpn } : {}), pages: [], figures, dimensions: g.dimensions },
        by: client.actor,
      });
      const checked = await handlers["models3d.check"]({ footprint, model: r.record.id }, client);
      let chosen: Model3dChoice | undefined, chooseText = "";
      if (choose) {
        const marked = typeof g.inputs["marking"] === "string";
        if (marked && !mpn) throw new Error(`Generated and checked ${r.record.id}, but not chosen: it carries the marking ${String(g.inputs["marking"])}, so choose it for one part (mpn), not as ${footprint}'s model for every part`);
        const c = handlers["models3d.choose"]({ footprint, model: r.record.id, reason: choose.reason, ...(choose.differsBecause ? { differsBecause: choose.differsBecause } : {}), ...(mpn ? { mpn } : {}) }, client) as { choice: Model3dChoice; text: string };
        chosen = c.choice;
        chooseText = `\n${c.text}`;
      }
      return {
        record: checked.record,
        reused: r.reused,
        check: checked.check,
        notes: g.notes,
        ...(chosen ? { chosen } : {}),
        text: `${r.reused ? "Same inputs, same model: already recorded" : "Generated"} ${r.record.id} (${g.generator.id} v${g.generator.version}, inputs ${inputsHash.slice(0, 12)}…)\n${g.notes.map((n) => `  ${n}`).join("\n")}\n${checked.text}${chooseText}`,
      };
    },

    "models3d.chosenFor": ({ parts }) => chosenFor(host, parts, 1500),

    "models3d.cell": async ({ library, cell }) => {
      const at = host.cellShape?.(library, cell);
      if (!at) throw new Error(`No cell ${cell} in the library ${library}`);
      const fp = at.footprint ? host.footprint(at.footprint) : undefined;
      const own = at.path && host.workspace() && at.footprint ? await shapeOn(host.workspace()!, at.path, at.footprint, fp) : {};
      return {
        ...(at.footprint ? { footprint: at.footprint } : {}), ...(fp ? { pads: fp } : {}), ...(at.path ? { path: at.path } : {}),
        ...("shape" in own ? { hash: own.shape.hash, placement: own.shape.fit.placement, how: own.shape.fit.how, text: shapeFitText(own.shape.fit) } : { text: own.why ?? (at.path ? "it has no footprint to sit on" : "it has no 3D shape") }),
      };
    },

    "models3d.place": async ({ library, cell, placement, note }, { actor }) => {
      const ws = needWs(host), at = host.cellShape?.(library, cell);
      if (!at?.path) throw new Error(`${cell} in the library ${library} has no 3D shape of its own to place`);
      if (!at.footprint) throw new Error(`${cell} has no footprint, so there is nothing to place its shape on`);
      const fp = host.footprint(at.footprint), file = join(ws, at.path);
      if (!fp) throw new Error(`The footprint ${at.footprint} isn't here`);
      if (!plainRelativePath(at.path) || !isInside(file, ws) || !existsSync(file)) throw new Error(`Its 3D file ${at.path} is missing`);
      const was = shapeRecord(ws, at.path), bytes = readFileSync(file), when = now();
      const { placement: _, check: __, ...kept } = was ?? {
        id: `own-${sha256(bytes).slice(0, 10)}`, name: basename(at.path), file: at.path, sha256: sha256(bytes), bytes: bytes.length, format: "step" as const,
        source: niulangsOwn(at.path) ? { kind: "niulang-from-datasheet" as const, note: "Saved from the cell's own 3D view in Niulang" } : { kind: "manufacturer" as const, note: "Found in the cell without a record of where it came from" },
        fetchedAt: when, fetchedBy: who(actor), status: "candidate" as const, provenance: { origin: origin(actor), verification: { level: "unverified" as const, by: null, date: null } },
      };
      const next = Model3dRecord.parse({
        ...kept,
        ...(placement ? { placement, check: checkModelGeometry(await meshesOf(ws, file), fp, at.footprint, { placement, at: when }) } : {}),
        // Another placement is another claim: what was verified was the old one (D0016).
        provenance: { origin: kept.provenance.origin === origin(actor) ? kept.provenance.origin : "joint", verification: { level: "unverified", by: null, date: null, note: `${placement ? "Placed on" : "Placement taken away, fitted to"} ${at.footprint} by ${who(actor)}, ${when.slice(0, 10)}${note?.trim() ? `: ${note.trim()}` : ""}` } },
      });
      const rec = join(ws, shapeRecordFile(at.path)), tmp = `${rec}.tmp-${process.pid}`;
      writeFileSync(tmp, canonicalJson(next) + "\n");
      renameSync(tmp, rec);
      host.changed(cell);
      const r = await handlers["models3d.cell"]({ library, cell }, { actor });
      return { ...(r.placement ? { placement: r.placement } : {}), text: `${cell}'s shape on ${at.footprint}: ${r.text}.` };
    },

    "models3d.verify": ({ footprint, model: id, level, note }, { actor }) => {
      const ws = needWs(host);
      if (!note.trim()) throw new Error("Say what you checked or why you dispute it (note)");
      // At run time too (review b22-review-zhinu): the type says verified | disputed, a raw client can send anything.
      if (level !== "verified" && level !== "disputed") throw new Error(`level is "verified" or "disputed" (got ${JSON.stringify(level)})`);
      if (level === "verified" && actor.kind !== "human") throw new Error("Only a person verifies a model (D0016). Dispute it with a reason, or ask them to look.");
      const records = get(ws, footprint);
      const m = model(records, id);
      m.provenance.verification = { level, by: who(actor), date: now().slice(0, 10), note };
      writeRecords(ws, records);
      host.changed(footprint);
      return { record: m };
    },
  };
  return handlers;
}

/** KiCad's installed footprint libraries, for the command line's checks. */
export const cliFootprints = () => new FootprintLibraries();

/** Copy helper for tests and the CLI: a file into a temp mirror laid out like KiCad's library (<tag>/<Lib>.3dshapes/<name>.step). */
export function mirrorKicadModel(mirror: string, tag: string, library: string, name: string, from: string): string {
  const f = join(mirror, tag, `${library}.3dshapes`, `${name}.step`);
  mkdirSync(dirname(f), { recursive: true });
  copyFileSync(from, f);
  return f;
}
