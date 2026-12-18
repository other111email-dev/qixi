/**
 * The workspace's technology files (D0410–D0413): Zhinü's shipped technologies (@zhinu/board TECHNOLOGIES, read from
 * their files) plus the workspace's own in its knowledge base, `technologies/<id>/` (README.md + technology.json, Qixi
 * Q0010; before it `technologies/<id>.tech.json`, D0449, and `common/technologies/`, both still read; the first write
 * of one goes to its folder). Technologies of kinds the layout doesn't read (sheet-metal, …) are listed, never offered
 * to a layout (Q0010). A workspace technology with a shipped id is used
 * in its place (the session's layout editor asks `technologies()`).
 *
 * - ensureTechnologies (D0449): a knowledge base gets `technologies/` with a copy of each shipped file, each saying
 *   which shipped version it was copied from and that file's sha256, once (when the folder is made); files from
 *   `common/technologies/` are moved into it, with a record in `_kb/migrations/`.
 * - save / importKicad: make a workspace technology (a copy, a whole file, or from KiCad rules, D0411).
 * - propose: rule changes with the line they quote (an agent reading a fab's page), kept at once for an agent whose
 *   person applies agent changes at once (D0380: AI, unverified), else open for a person to keep or reject.
 * - refresh: the source read again and compared rule by rule (D0412, @zhinu/board refreshCheck); its differences
 *   go through propose; the source's checked date moves to today.
 * - review: a fab's review of a real order recorded against a rule (D0413), people only (D0016).
 */
import { constants, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { homedir } from "node:os";
import { createHash, randomUUID } from "node:crypto";
import { applyTechProposal, formatTechLength, readTechnologyFile, readTechnologyHeader, refreshCheck, SHIPPED_OTHER_TECHNOLOGY_FILES, SHIPPED_TECHNOLOGY_FILES, techChecked, type Technology, TECHNOLOGIES, type TechnologyFile, type TechnologyHeader, type TechProposal, TechRule, writeTechnologyFile } from "@zhinu/board";
import type { Actor, Methods, TechnologyChange, TechnologySummary } from "@zhinu/core";
import { frontMatterText, KB_BACKUPS_DIR, KB_CONFIG_PATH, KB_LOCAL_TECHNOLOGIES, OLD_TECHNOLOGY_SUFFIX, readTechnologyReadme, SHIPPED_TECHNOLOGY_PINS, TECHNOLOGY_FILE, technologyPaths, technologyReadmeText, type TechnologyPin } from "@zhinu/kb";
import { expandHome, isInside, relKey, TECHNOLOGIES_README_V6, technologyReadmeFor } from "@zhinu/kb-host";
import { technologyFromKicadRules } from "@zhinu/kicad-io";

/** A workspace's own technologies (D0449), at the knowledge base's top. */
export const TECH_DIR = "technologies";
/** Where they were before D0449 (D0410): still read (a file in TECH_DIR with the same id wins), moved on the first write. */
export const OLD_TECH_DIR = "common/technologies";

/** A value as JSON with its keys sorted at every level (so the same data always gives the same text). */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).filter((k) => (v as Record<string, unknown>)[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v);
}

/**
 * sha256 of a technology's content (D0449): the parsed technology, keys sorted, lengths in nm, without the bookkeeping
 * a refresh or an order review moves (sources' checked dates, cites' read dates, reviews). What a seeded copy records
 * of its shipped original, and how an edit to the rules shows; independent of how the file's text is written.
 */
export function techContentHash(t: Technology): string {
  const { sources, rules, ...rest } = t;
  const content = {
    ...rest,
    ...(sources ? { sources: sources.map(({ checked: _c, ...s }) => s) } : {}),
    rules: rules.map(({ reviews: _r, cite, ...r }) => ({ ...r, ...(cite ? { cite: (({ read: _d, ...c }) => c)(cite) } : {}) })),
  };
  return createHash("sha256").update(canonical(content)).digest("hex");
}

/** The knowledge base's note that its technologies were seeded (D0449): seeding happens once per knowledge base, not once per folder. */
/**
 * Shared, not this machine's (Qixi Q0005, review of batch 27 S): it says the shared technologies/ folder was seeded, so a
 * fresh clone (no `_kb/local/`) doesn't copy back the shipped technologies someone deleted. Night A's first build kept
 * it in `_kb/local/` (still read).
 */
export const SEED_RECORD = "_kb/technologies-seeded.json";
const LEGACY_SEED_RECORD = "_kb/local/technologies-seeded.json";

function readSeedRecord(workspace: string): { at?: string; copied: { technology: string; version: number; sha256: string }[] } | undefined {
  for (const rel of [SEED_RECORD, LEGACY_SEED_RECORD]) {
    try {
      const r = JSON.parse(readFileSync(join(workspace, rel), "utf8")) as { at?: string; copied?: { technology: string; version: number; sha256: string }[] };
      return { ...(r.at ? { at: r.at } : {}), copied: Array.isArray(r.copied) ? r.copied : [] };
    } catch {
      // next
    }
  }
  return undefined;
}

/** The knowledge base's technologies/README.md (Qixi Q0010). */
const TECH_README = TECHNOLOGIES_README_V6;

export interface TechnologiesEnsured {
  /** The folder was made now. */
  created: boolean;
  /** Shipped ids copied in (once per knowledge base). */
  seeded: string[];
  /** Files moved from common/technologies/. */
  moved: string[];
  /** Files left in common/technologies/ because technologies/ has one of that name already (still read; the new one wins). */
  kept: string[];
  /** Files that couldn't be moved, with why (left in common/technologies/, still read). */
  failed: string[];
  /** The move's record, relative to the workspace. */
  record?: string;
}

/** Move one file; across file systems (EXDEV: a linked common/ elsewhere) copy, then remove the original. */
function moveFile(from: string, to: string): void {
  try {
    renameSync(from, to);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EXDEV") throw e;
    copyFileSync(from, to, constants.COPYFILE_EXCL);
    unlinkSync(from);
  }
}

/** sha256 of any technology file's content (a kind the layout doesn't read): its JSON, keys sorted, without bookkeeping. */
export function rawContentHash(raw: Record<string, unknown>): string {
  const { shipped: _s, proposals: _p, provenance: _v, sources, ...rest } = raw;
  const src = Array.isArray(sources) ? sources.map((x) => (x && typeof x === "object" ? (({ checked: _c, ...y }) => y)(x as Record<string, unknown>) : x)) : sources;
  return createHash("sha256").update(canonical({ ...rest, ...(src ? { sources: src } : {}) })).digest("hex");
}

/** Write a technology's folder (README.md when it has none, then technology.json, each atomically). */
function writeTechFolder(workspace: string, id: string, text: string, raw: Record<string, unknown>, shippedFrom?: string, flag?: "wx"): void {
  const p = technologyPaths(safeId(id));
  mkdirSync(join(workspace, p.dir), { recursive: true });
  if (!existsSync(join(workspace, p.readme))) {
    const r = technologyReadmeFor(raw, shippedFrom);
    writeFileSync(join(workspace, p.readme), technologyReadmeText(r.meta, r.description));
  }
  const tmp = join(workspace, p.dir, `.technology.json.qixi-tmp-${process.pid}`);
  if (flag === "wx" && existsSync(join(workspace, p.file))) throw Object.assign(new Error(`${p.file} exists`), { code: "EEXIST" });
  writeFileSync(tmp, text);
  renameSync(tmp, join(workspace, p.file));
}

/**
 * After a shipped version is taken: the folder's README says what technology.json now says (batch 39 trial: it kept the
 * old `version`). Its front matter gets the new version, `copiedFrom` and provenance; its title and heading only when
 * they were still the old name (a person's own wording stays), and the rest of the body is kept. No README, or one that
 * isn't a technology README: a new one from the file, as a copy gets. Written atomically.
 */
function retakeReadme(workspace: string, id: string, oldName: string, file: TechnologyFile): void {
  const p = technologyPaths(safeId(id));
  const path = join(workspace, p.readme);
  const raw = JSON.parse(writeTechnologyFile(file)) as Record<string, unknown>;
  const fresh = technologyReadmeFor(raw);
  const cur = existsSync(path) ? readTechnologyReadme(readFileSync(path, "utf8")) : undefined;
  let text: string;
  if (!cur) text = technologyReadmeText(fresh.meta, fresh.description);
  else {
    const renamed = cur.meta.title === oldName && fresh.meta.title !== oldName;
    const meta: Record<string, unknown> = { ...cur.meta, ...(renamed ? { title: fresh.meta.title } : {}) };
    for (const k of ["version", "copiedFrom", "provenance"] as const) if (fresh.meta[k] !== undefined) meta[k] = fresh.meta[k];
    const heading = `# ${oldName}`;
    const body = renamed ? cur.body.split("\n").map((l) => (l.trimEnd() === heading ? `# ${fresh.meta.title}` : l)).join("\n") : cur.body;
    text = frontMatterText(meta, body);
  }
  const tmp = join(workspace, p.dir, `.README.md.qixi-tmp-${process.pid}`);
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}

/**
 * The workspace's `technologies/` (D0449). Files from `common/technologies/` are moved in, each on its own (never over
 * a file there; one that fails stays and is still read), with a record in `_kb/migrations/` whenever something moved
 * or failed. A knowledge base is seeded once (`_kb/technologies-seeded.json` says it was): a copy of each shipped
 * technology it doesn't have, with the version and content hash it was copied from, and a README. Removing copies, or
 * the whole folder, doesn't bring them back. Outside a knowledge base no folder is made here (a write makes it).
 */
export function ensureTechnologies(workspace: string, opts: { seed?: boolean; now?: () => string } = {}): TechnologiesEnsured {
  const now = opts.now ?? (() => new Date().toISOString());
  const dir = join(workspace, TECH_DIR);
  const isKb = existsSync(join(workspace, KB_CONFIG_PATH));
  const out: TechnologiesEnsured = { created: false, seeded: [], moved: [], kept: [], failed: [] };
  const old = join(workspace, OLD_TECH_DIR);
  const oldFiles = existsSync(old) ? readdirSync(old).filter((n) => n.endsWith(".tech.json")).sort() : [];
  const seed = isKb && opts.seed !== false && !existsSync(join(workspace, SEED_RECORD)) && !existsSync(join(workspace, LEGACY_SEED_RECORD));
  // Seeded before: a technology Zhinü ships now and didn't then is copied in once (Q0010: jlccnc-sheet-metal); one in the
  // record isn't brought back when removed.
  const record = isKb && opts.seed !== false && !seed ? readSeedRecord(workspace) : undefined;
  const later = record ? [...SHIPPED_TECHNOLOGY_FILES.map((f) => f.technology.id), ...SHIPPED_OTHER_TECHNOLOGY_FILES.map((r) => String(r.id))].filter((id) => !record.copied.some((c) => c.technology === id)) : [];
  if (!oldFiles.length && !seed && !later.length) return out;
  out.created = !existsSync(dir);
  mkdirSync(dir, { recursive: true });
  try {
    for (const f of oldFiles) {
      const id = f.slice(0, -OLD_TECHNOLOGY_SUFFIX.length);
      if (existsSync(join(dir, f)) || existsSync(join(dir, id))) {
        out.kept.push(f);
        continue;
      }
      try {
        // Into its folder (Q0010): technology.json, and a README from the file.
        mkdirSync(join(dir, id), { recursive: true });
        moveFile(join(old, f), join(dir, id, TECHNOLOGY_FILE));
        try {
          const r = technologyReadmeFor(JSON.parse(readFileSync(join(dir, id, TECHNOLOGY_FILE), "utf8")) as Record<string, unknown>);
          writeFileSync(join(dir, id, "README.md"), technologyReadmeText(r.meta, r.description), { flag: "wx" });
        } catch {
          // a README is a convenience: the file is what's read
        }
        out.moved.push(f);
      } catch (e) {
        out.failed.push(`${f}: ${(e as Error).message}`);
      }
    }
    // The emptied old folders go (only when empty: anything else in them is the person's).
    for (const d of [old, dirname(old)]) {
      try {
        if (existsSync(d) && !readdirSync(d).length) rmdirSync(d);
      } catch {
        // left as it is
      }
    }
  } finally {
    if ((out.moved.length || out.failed.length) && isKb) {
      const at = now();
      const rel = `_kb/local/migrations/technologies-${at.replace(/[:.]/g, "-")}.json`;
      mkdirSync(join(workspace, "_kb", "local", "migrations"), { recursive: true });
      writeFileSync(join(workspace, rel), `${JSON.stringify({ schemaVersion: 1, kind: "technologies-folder", decision: "D0449", at, by: "zhinu", from: OLD_TECH_DIR, to: TECH_DIR, moved: out.moved, kept: out.kept, failed: out.failed }, null, 2)}\n`);
      out.record = rel;
    }
  }
  if (seed || later.length) {
    const at = now();
    const copied: { technology: string; version: number; sha256: string; present?: boolean }[] = [...(record?.copied ?? [])];
    const has = (id: string) => existsSync(join(dir, id)) || existsSync(join(dir, `${id}${OLD_TECHNOLOGY_SUFFIX}`));
    for (const f of SHIPPED_TECHNOLOGY_FILES) {
      const id = f.technology.id;
      if (!seed && !later.includes(id)) continue;
      if (has(id)) {
        // There already (a copy someone made, or the old folder's): recorded as seen, so deleting it later doesn't seed it back.
        if (!copied.some((c) => c.technology === id)) copied.push({ technology: id, version: f.version ?? 1, sha256: techContentHash(f.technology), present: true });
        continue;
      }
      const shipped = { id, version: f.version ?? 1, sha256: techContentHash(f.technology), copied: at };
      const text = writeTechnologyFile({ ...f, shipped });
      writeTechFolder(workspace, id, text, JSON.parse(text) as Record<string, unknown>, "Zhinü", "wx");
      copied.push({ technology: shipped.id, version: shipped.version, sha256: shipped.sha256 });
      out.seeded.push(id);
    }
    // Kinds the layout doesn't read (Q0010: sheet metal for Niulang): copied as they are, with where they came from.
    for (const raw of SHIPPED_OTHER_TECHNOLOGY_FILES) {
      const id = String(raw.id);
      if (!seed && !later.includes(id)) continue;
      if (has(id)) {
        if (!copied.some((c) => c.technology === id)) copied.push({ technology: id, version: typeof raw.version === "number" ? raw.version : 1, sha256: rawContentHash(raw), present: true });
        continue;
      }
      const shipped = { id, version: typeof raw.version === "number" ? raw.version : 1, sha256: rawContentHash(raw), copied: at };
      writeTechFolder(workspace, id, `${JSON.stringify({ ...raw, shipped }, null, 2)}\n`, raw, "Zhinü", "wx");
      copied.push({ technology: id, version: shipped.version, sha256: shipped.sha256 });
      out.seeded.push(id);
    }
    if (!existsSync(join(dir, "README.md"))) writeFileSync(join(dir, "README.md"), TECH_README);
    mkdirSync(dirname(join(workspace, SEED_RECORD)), { recursive: true });
    writeFileSync(join(workspace, SEED_RECORD), `${JSON.stringify({ schemaVersion: 1, kind: "technologies-seeded", decision: "D0449", at: record?.at ?? at, by: "zhinu", copied, ...(record ? { added: at } : {}) }, null, 2)}\n`);
  }
  return out;
}

/**
 * Whether the session seeds on its own (D0449): only when Layout is on by a setting someone made (the workspace's
 * file, the person's default, $ZHINU_FEATURES), not when it is on because this is a source checkout or because its data
 * was found: seeded files would then turn Layout on by detection in an installed copy (D0127).
 */
export const seedsOnItsOwn = (source: string): boolean => source === "kb" || source === "user" || source === "env";

/** One line for a server log or the CLI about what ensureTechnologies did, or undefined when it did nothing (files left in the old folder are said only beside a move). */
export function technologiesLine(r: TechnologiesEnsured): string | undefined {
  const did = r.seeded.length || r.moved.length || r.failed.length;
  const parts = [
    r.seeded.length ? `copied Zhinü's ${r.seeded.length} technologies into ${TECH_DIR}/ (${r.seeded.join(", ")})` : "",
    r.moved.length ? `moved ${r.moved.length} from ${OLD_TECH_DIR}/ to ${TECH_DIR}/` : "",
    r.failed.length ? `couldn't move ${r.failed.join("; ")} (left in ${OLD_TECH_DIR}/, still read)` : "",
    did && r.kept.length ? `left ${r.kept.join(", ")} in ${OLD_TECH_DIR}/ (${TECH_DIR}/ has a file of that name; it wins)` : "",
  ].filter(Boolean);
  return parts.length ? `${parts.join("; ")}${r.record ? ` (record: ${r.record})` : ""}` : undefined;
}

export interface TechnologyHost {
  workspace(): string | undefined;
  /** Whether this agent's changes are kept at once (its person's Agent changes, D0380); people always. */
  direct(actor: Actor): boolean;
  changed(id: string): void;
  /** Today, YYYY-MM-DD (tests fix it). */
  today?(): string;
  /** A source page's text (online only); tests pass their own. */
  fetchText?(url: string): Promise<string>;
}

interface Entry {
  file: TechnologyFile;
  where: "shipped" | "kb";
  path?: string;
  /** Its README's front matter (Q0010): a PDK's pin. */
  pin?: TechnologyPin;
}

const who = (a: Actor) => (a.kind === "human" ? a.id : a.model);
const isHuman = (a: Actor) => a.kind === "human";
const safeId = (id: string) => {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/.test(id)) throw new Error(`"${id}" isn't a technology id (letters, digits, . _ -)`);
  return id;
};

/** Every technology file in the knowledge base, oldest place first (a later one with the same id wins): common/technologies/, technologies/<id>.tech.json, technologies/<id>/. */
function techFilesOf(workspace: string): { rel: string; path: string; readme?: string }[] {
  const out: { rel: string; path: string; readme?: string }[] = [];
  for (const rel of [OLD_TECH_DIR, TECH_DIR]) {
    const dir = join(workspace, rel);
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir).filter((n) => n.endsWith(OLD_TECHNOLOGY_SUFFIX)).sort()) out.push({ rel: `${rel}/${f}`, path: join(dir, f) });
  }
  const dir = join(workspace, TECH_DIR);
  if (existsSync(dir))
    for (const d of readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith(".")).map((e) => e.name).sort()) {
      const path = join(dir, d, TECHNOLOGY_FILE);
      if (existsSync(path)) out.push({ rel: `${TECH_DIR}/${d}/${TECHNOLOGY_FILE}`, path, ...(existsSync(join(dir, d, "README.md")) ? { readme: join(dir, d, "README.md") } : {}) });
    }
  return out;
}

const pinOf = (readme: string | undefined): TechnologyPin | undefined => {
  if (!readme) return undefined;
  try {
    return readTechnologyReadme(readFileSync(readme, "utf8"))?.meta.pin;
  } catch {
    return undefined;
  }
};

/** The workspace's technologies the layout reads, by id (shipped first, a workspace copy replacing one with its id). */
export function loadTechnologies(workspace: string | undefined): Map<string, Entry> {
  const out = new Map<string, Entry>();
  for (const t of TECHNOLOGIES) out.set(t.id, { file: { technology: t, proposals: [] }, where: "shipped", ...(SHIPPED_TECHNOLOGY_PINS[t.id] ? { pin: SHIPPED_TECHNOLOGY_PINS[t.id] } : {}) });
  if (!workspace) return out;
  for (const f of techFilesOf(workspace)) {
    try {
      const text = readFileSync(f.path, "utf8");
      if (!readTechnologyHeader(text, f.rel).layout) continue; // another tool's kind (Q0010): listed by otherTechnologies
      const file = readTechnologyFile(text, f.rel);
      const pin = pinOf(f.readme) ?? (f.readme ? undefined : SHIPPED_TECHNOLOGY_PINS[file.shipped?.id ?? ""]);
      out.set(file.technology.id, { file, where: "kb", path: f.path, ...(pin ? { pin } : {}) });
    } catch (e) {
      // A broken file is skipped, not fatal: the list says so through the server log; the shipped one stays usable.
      console.warn(`Technology ${f.rel} not read: ${(e as Error).message}`);
    }
  }
  return out;
}

/** Technologies of kinds the layout doesn't read (Q0010: sheet-metal, …), shipped and the knowledge base's, by id. */
export function otherTechnologies(workspace: string | undefined): Map<string, { header: TechnologyHeader; where: "shipped" | "kb"; path?: string }> {
  const out = new Map<string, { header: TechnologyHeader; where: "shipped" | "kb"; path?: string }>();
  for (const raw of SHIPPED_OTHER_TECHNOLOGY_FILES) {
    const h = readTechnologyHeader(raw);
    out.set(h.id, { header: h, where: "shipped" });
  }
  if (!workspace) return out;
  for (const f of techFilesOf(workspace)) {
    try {
      const h = readTechnologyHeader(readFileSync(f.path, "utf8"), f.rel);
      if (!h.layout) out.set(h.id, { header: h, where: "kb", path: f.path });
    } catch {
      // skipped (loadTechnologies logs broken files)
    }
  }
  return out;
}

/** Where this machine has a pinned PDK (Q0010): `_kb/local/technologies.json`, else Zhinü's default place when it is there. */
export function pdkInstall(workspace: string | undefined, id: string, pin: TechnologyPin): { installed: boolean; path?: string; where: string } {
  let path: string | undefined;
  if (workspace) {
    try {
      const j = JSON.parse(readFileSync(join(workspace, KB_LOCAL_TECHNOLOGIES), "utf8")) as { technologies?: Record<string, { pdk?: string }> };
      path = j.technologies?.[id]?.pdk;
    } catch {
      // none recorded
    }
  }
  path ??= join(homedir(), ".cache/zhinu/pdks", pin.name);
  const installed = existsSync(path);
  return { installed, ...(installed ? { path } : {}), where: `${pin.name} @ ${pin.version}${pin.url ? ` from ${pin.url}` : ""}` };
}

/** The technologies a layout can use here (D0410): the workspace's in place of shipped ones with the same id. */
export function workspaceTechnologies(workspace: string | undefined): Technology[] {
  return [...loadTechnologies(workspace).values()].map((e) => e.file.technology);
}

export function summary(e: Entry, today: string, workspace?: string): TechnologySummary {
  const t = e.file.technology;
  return {
    id: t.id, name: t.name, kind: t.kind, copper: t.layers.filter((l) => l.role === "conductor").length, ...(t.stackup?.name ? { stackup: t.stackup.name } : {}),
    where: e.where, ...(e.where === "kb" && TECHNOLOGIES.some((s) => s.id === t.id) ? { replacesShipped: true } : {}),
    ...(e.where === "kb" && e.file.shipped ? { shipped: shippedState(e.file) } : {}),
    rules: t.rules.length, checked: techChecked(t, today), openProposals: e.file.proposals.filter((p) => p.status === "open").length,
    ...(e.pin ? { pin: { name: e.pin.name, version: e.pin.version, ...(e.pin.url ? { url: e.pin.url } : {}) }, pdk: pdkInstall(workspace, t.id, e.pin) } : {}),
  };
}

/**
 * A seeded copy against Zhinü's shipped file now (D0449): the version it was copied from; `edited` when its rules
 * differ from what was copied; `newer` when Zhinü ships a higher version; `differs` when Zhinü's file now differs from
 * what was copied at all (a newer version, or a change made without bumping the version).
 */
export function shippedState(f: TechnologyFile): NonNullable<TechnologySummary["shipped"]> {
  const from = f.shipped!;
  const now = SHIPPED_TECHNOLOGY_FILES.find((x) => x.technology.id === from.id);
  const nowVersion = now?.version ?? 1;
  return {
    id: from.id, version: from.version, edited: techContentHash(f.technology) !== from.sha256,
    ...(now && nowVersion > from.version ? { newer: nowVersion } : {}),
    ...(now && techContentHash(now.technology) !== from.sha256 ? { differs: true } : {}),
  };
}

/** A rule, layer or setting as compared (D0466): the bookkeeping techContentHash leaves out is left out here too. */
const ruleContent = ({ reviews: _r, cite, ...r }: TechRule) => ({ ...r, ...(cite ? { cite: (({ read: _d, ...c }) => c)(cite) } : {}) });
const LENGTH_SETTINGS = new Set(["arcTolerance", "grid", "thickness"]);

/**
 * What changes from one technology to another (D0466, batch 25 c5), in words: rules and layers by id (added, removed,
 * or which fields changed, min / max as lengths), then the other settings by name. Order reviews, cites' read dates and
 * sources' checked dates are bookkeeping, not changes (as in techContentHash).
 */
export function techDiff(from: Technology, to: Technology): TechnologyChange[] {
  const unit = to.kind === "ic" ? "um" : "mm";
  const len = (v: unknown) => (typeof v === "number" ? formatTechLength(v, unit) : v === undefined ? "none" : canonical(v));
  const out: TechnologyChange[] = [];
  const byId = <T extends { id: string }>(part: "rule" | "layer", a: T[], b: T[], content: (x: T) => Record<string, unknown>, lengths: Set<string>) => {
    const am = new Map(a.map((x) => [x.id, content(x)]));
    const bm = new Map(b.map((x) => [x.id, content(x)]));
    for (const [id, x] of am) if (!bm.has(id)) out.push({ part, id, change: "removed", text: `${part} ${id} removed${x.check ? ` (${String(x.check)}${x.layer ? ` on ${String(x.layer)}` : ""}${typeof x.min === "number" ? `, min ${len(x.min)}` : ""})` : ""}` });
    for (const [id, y] of bm) {
      const x = am.get(id);
      if (!x) {
        out.push({ part, id, change: "added", text: `${part} ${id} added${y.check ? ` (${String(y.check)}${y.layer ? ` on ${String(y.layer)}` : ""}${typeof y.min === "number" ? `, min ${len(y.min)}` : ""}${typeof y.max === "number" ? `, max ${len(y.max)}` : ""})` : ""}` });
        continue;
      }
      const keys = [...new Set([...Object.keys(x), ...Object.keys(y)])].sort().filter((k) => canonical(x[k]) !== canonical(y[k]));
      if (!keys.length) continue;
      const words = keys.map((k) => (lengths.has(k) ? `${k} ${len(x[k])} → ${len(y[k])}` : `${k} changed`));
      out.push({ part, id, change: "changed", text: `${part} ${id}: ${words.join("; ")}` });
    }
  };
  byId("layer", from.layers, to.layers, (l) => l as unknown as Record<string, unknown>, new Set(["thickness"]));
  byId("rule", from.rules, to.rules, (r) => ruleContent(r) as unknown as Record<string, unknown>, new Set(["min", "max"]));
  const settings = (t: Technology): Record<string, unknown> => {
    const { rules: _r, layers: _l, id: _i, sources, ...rest } = t;
    return { ...rest, ...(sources ? { sources: sources.map(({ checked: _c, ...s }) => s) } : {}) };
  };
  const a = settings(from), b = settings(to);
  for (const k of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
    if (canonical(a[k]) === canonical(b[k])) continue;
    out.push({ part: "setting", id: k, change: a[k] === undefined ? "added" : b[k] === undefined ? "removed" : "changed", text: LENGTH_SETTINGS.has(k) ? `${k} ${len(a[k])} → ${len(b[k])}` : k === "name" ? `name "${String(a[k])}" → "${String(b[k])}"` : `${k} ${a[k] === undefined ? "added" : b[k] === undefined ? "removed" : "changed"}` });
  }
  return out;
}

/** Text of an HTML page, roughly as a browser shows it (scripts and styles out, one line per block). */
export function htmlText(html: string): string {
  return html
    .replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<(br|\/p|\/div|\/tr|\/li|\/h\d|\/td|\/th)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(+n))
    .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n");
}

async function fetchText(url: string): Promise<string> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 20_000);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { "user-agent": "Zhinu technology refresh" } });
    if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
    const body = await r.text();
    return /html/i.test(r.headers.get("content-type") ?? "") ? htmlText(body) : body;
  } catch (e) {
    throw new Error(`Couldn't read ${url} (${(e as Error).message}). Offline, or the page needs a browser: read it in the browser and pass its text.`);
  } finally {
    clearTimeout(timer);
  }
}

type TMethod = Extract<keyof Methods, `layout.technology.${string}`>;
type THandlers = { [M in TMethod]: (params: Methods[M]["params"], client: { actor: Actor }) => Promise<Methods[M]["result"]> | Methods[M]["result"] };

export function technologyHandlers(host: TechnologyHost): THandlers {
  const today = () => host.today?.() ?? new Date().toISOString().slice(0, 10);
  const all = () => loadTechnologies(host.workspace());
  const need = (id: string) => {
    const m = all();
    const e = m.get(id) ?? [...m.values()].find((x) => x.file.technology.id.startsWith(id));
    if (!e) throw new Error(`No technology "${id}": ${[...m.keys()].join(", ")}`);
    return e;
  };
  const ws = () => {
    const w = host.workspace();
    if (!w) throw new Error("No knowledge base open: technology files are kept in a knowledge base");
    return w;
  };
  const write = (file: TechnologyFile): { path: string; text: string } => {
    ensureTechnologies(ws());
    const id = safeId(file.technology.id);
    const p = technologyPaths(id);
    const path = join(ws(), p.file);
    const text = writeTechnologyFile(file);
    readTechnologyFile(text, path); // never write what can't be read back
    writeTechFolder(ws(), id, text, JSON.parse(text) as Record<string, unknown>);
    // The older single file (D0449) would be read under the folder's: kept with the backups, not beside it.
    for (const old of [join(ws(), p.old), join(ws(), OLD_TECH_DIR, `${id}${OLD_TECHNOLOGY_SUFFIX}`)]) {
      if (!existsSync(old)) continue;
      const to = join(ws(), KB_BACKUPS_DIR, "technologies", `${id}${OLD_TECHNOLOGY_SUFFIX}-${new Date().toISOString().replace(/[:.]/g, "-")}`);
      mkdirSync(dirname(to), { recursive: true });
      moveFile(old, to);
    }
    host.changed(file.technology.id);
    return { path, text };
  };
  /** The workspace's own file for `id`, made from the shipped one when there's none yet. */
  const own = (id: string, actor: Actor, why: string): Entry => {
    ensureTechnologies(ws()); // a knowledge base's seeded copy is its own already (D0449)
    const e = need(id);
    if (e.where === "kb") return e;
    const file: TechnologyFile = { technology: e.file.technology, proposals: [], provenance: { by: who(actor), origin: isHuman(actor) ? "human" : "ai", at: new Date().toISOString(), why } };
    const w = write(file);
    return { file, where: "kb", path: w.path };
  };
  const relPath = (p: string) => { const ws = host.workspace(); return ws && isInside(p, ws) ? relKey(ws, p) : p; };
  const readArg = (a: { path?: string; text?: string; name?: string } | undefined, ext: string) => {
    if (!a) return undefined;
    if (a.text !== undefined) return { name: a.name ?? `rules${ext}`, text: a.text };
    if (!a.path) throw new Error(`Give the ${ext} as path or text`);
    const full = expandHome(a.path, homedir());
    if (!existsSync(full)) throw new Error(`No file ${a.path}`);
    return { name: a.name ?? basename(full), text: readFileSync(full, "utf8") };
  };

  /** Add proposals to a workspace technology: an agent's in propose mode stay open; others are kept at once. */
  const addProposals = (e: Entry, ps: TechProposal[], actor: Actor) => {
    const direct = isHuman(actor) || host.direct(actor);
    let t = e.file.technology;
    const at = new Date().toISOString();
    const out = ps.map((p) => {
      if (!direct) return p;
      t = applyTechProposal(t, p, today());
      return { ...p, status: "kept" as const, decidedBy: who(actor), decidedAt: at, note: isHuman(actor) ? "made by a person" : "kept at once: its person's Agent changes is Auto (D0380); AI, unverified" };
    });
    e.file = { ...e.file, technology: t, proposals: [...e.file.proposals, ...out] };
    return { out, direct };
  };

  return {
    "layout.technology.list": () => ({
      technologies: [...all().values()].map((e) => summary(e, today(), host.workspace())),
      // Q0010: kinds the layout doesn't read, listed so a person or agent sees them; never offered to a layout.
      others: [...otherTechnologies(host.workspace()).values()].map((o) => ({ id: o.header.id, name: o.header.name, kind: o.header.kind, where: o.where, ...(o.header.version !== undefined ? { version: o.header.version } : {}), ...(o.path ? { path: relPath(o.path) } : {}) })),
    }),

    "layout.technology.get": ({ id }) => {
      const e = need(id);
      return { technology: e.file.technology, text: writeTechnologyFile(e.file), where: e.where, ...(e.path ? { path: relPath(e.path) } : {}), proposals: e.file.proposals, checked: techChecked(e.file.technology, today()) };
    },

    "layout.technology.save": ({ id, from, name, text, replace, why }, client) => {
      const a = client.actor;
      let file: TechnologyFile;
      if (text !== undefined) {
        if (!isHuman(a) && !host.direct(a)) throw new Error("Your person reviews agent changes (Agent changes: Manual): propose rule changes with layout.technology.propose instead of writing the file");
        file = readTechnologyFile(text, "the technology text");
      } else if (from) {
        const src = need(from).file;
        file = { technology: { ...src.technology, ...(id ? { id } : {}), ...(name ? { name } : {}) }, proposals: id && id !== src.technology.id ? [] : src.proposals };
      } else throw new Error("Give `from` (a technology to copy) or `text` (a whole technology file)");
      if (id && text !== undefined) file = { ...file, technology: { ...file.technology, id } };
      const tid = safeId(file.technology.id);
      const was = all().get(tid);
      if (was?.where === "kb" && !replace) throw new Error(`The knowledge base has ${tid} already (${relPath(was.path!)}): say replace to write over it`);
      file = { ...file, provenance: { by: who(a), origin: isHuman(a) ? "human" : "ai", at: new Date().toISOString(), ...(why ? { why } : from ? { why: `copy of ${from}` } : {}) } };
      // Where a seeded copy came from (D0449) stays with its id: kept when the same id is written over, never carried to another id.
      if (!file.shipped && was?.where === "kb" && was.file.shipped) file = { ...file, shipped: was.file.shipped, ...(file.version === undefined && was.file.version !== undefined ? { version: was.file.version } : {}) };
      if (file.shipped && file.shipped.id !== file.technology.id) file = (({ shipped: _s, ...rest }) => rest)(file);
      const w = write(file);
      return { technology: summary({ file, where: "kb", path: w.path }, today()), path: relPath(w.path), text: w.text };
    },

    "layout.technology.importKicad": ({ id, name, base, dru, pro, url, replace }, client) => {
      const tid = safeId(id);
      const was = all().get(tid);
      if (was?.where === "kb" && !replace) throw new Error(`The knowledge base has ${tid} already: say replace to write over it`);
      const b = need(base ?? "jlc-2layer-1.6mm").file.technology;
      if (b.kind === "ic") throw new Error(`${b.name} is a chip process: KiCad rules need a board's layers (base: a PCB technology)`);
      const d = readArg(dru, ".kicad_dru"), p = readArg(pro, ".kicad_pro");
      const r = technologyFromKicadRules({ id: tid, name, base: b, ...(d ? { dru: d } : {}), ...(p ? { pro: p } : {}), ...(url ? { url } : {}), read: today() });
      const a = client.actor;
      const file: TechnologyFile = { technology: r.technology, proposals: [], provenance: { by: who(a), origin: isHuman(a) ? "human" : "ai", at: new Date().toISOString(), why: `from KiCad rules ${[p?.name, d?.name].filter(Boolean).join(" + ")}` } };
      const w = write(file);
      return { technology: summary({ file, where: "kb", path: w.path }, today()), path: relPath(w.path), notCarried: r.notCarried, text: w.text };
    },

    "layout.technology.propose": ({ id, changes }, client) => {
      const a = client.actor;
      if (!changes.length) throw new Error("No changes to propose");
      const e = own(id, a, "workspace copy to hold proposed rule changes");
      const at = new Date().toISOString();
      const ps: TechProposal[] = changes.map((c) => {
        const newRule = c.newRule === undefined ? undefined : TechRule.parse(c.newRule);
        if (c.op === "add" && !newRule) throw new Error(`Adding rule ${c.rule}: give newRule (id, check, layer, min, why, source, cite)`);
        if (c.op === "set" && c.min === undefined && c.max === undefined && !newRule) throw new Error(`Setting rule ${c.rule}: give min or max`);
        if (c.op !== "add" && !e.file.technology.rules.some((r) => r.id === c.rule)) throw new Error(`${e.file.technology.id} has no rule ${c.rule}: ${e.file.technology.rules.map((r) => r.id).join(", ")}`);
        if (!isHuman(a) && c.op !== "remove" && !c.quote) throw new Error(`Rule ${c.rule}: quote the line of the source that says so (D0411)`);
        return { id: randomUUID().slice(0, 8), op: c.op, rule: c.rule, ...(c.min !== undefined ? { min: Math.round(c.min) } : {}), ...(c.max !== undefined ? { max: Math.round(c.max) } : {}), ...(newRule ? { newRule } : {}), ...(c.quote ? { quote: c.quote } : {}), ...(c.source ? { source: c.source } : {}), why: c.why, by: who(a), origin: isHuman(a) ? ("human" as const) : ("ai" as const), at, status: "open" as const };
      });
      const { out } = addProposals(e, ps, a);
      const w = write(e.file);
      return { proposals: out, kept: out.filter((p) => p.status === "kept").length, open: out.filter((p) => p.status === "open").length, path: relPath(w.path), text: w.text };
    },

    "layout.technology.decide": ({ id, proposal, keep, note }, client) => {
      const a = client.actor;
      if (!isHuman(a)) throw new Error("Only a person keeps or rejects a technology proposal");
      const e = need(id);
      if (e.where !== "kb") throw new Error(`${id} has no proposals (it's Zhinü's shipped copy)`);
      const p = e.file.proposals.find((x) => x.id === proposal || x.id.startsWith(proposal));
      if (!p) throw new Error(`${id} has no proposal ${proposal}`);
      if (p.status !== "open") throw new Error(`Proposal ${p.id} was ${p.status} already`);
      const decided: TechProposal = { ...p, status: keep ? "kept" : "rejected", decidedBy: who(a), decidedAt: new Date().toISOString(), ...(note ? { note } : {}) };
      e.file = { ...e.file, technology: keep ? applyTechProposal(e.file.technology, p, today()) : e.file.technology, proposals: e.file.proposals.map((x) => (x.id === p.id ? decided : x)) };
      const w = write(e.file);
      return { proposal: decided, path: relPath(w.path), text: w.text };
    },

    "layout.technology.refresh": async ({ id, source, text }, client) => {
      const a = client.actor;
      const t0 = need(id).file.technology;
      const cited = [...new Set(t0.rules.map((r) => r.cite?.source).filter((s): s is string => !!s))];
      const sid = source ?? cited.find((s) => t0.sources?.find((x) => x.id === s)?.url) ?? cited[0];
      const src = t0.sources?.find((s) => s.id === sid);
      if (!sid || !src) throw new Error(`${t0.id} has no source to check against${cited.length ? ` (its rules cite ${cited.join(", ")})` : ""}`);
      let page = text;
      if (page === undefined) {
        if (!src.url) throw new Error(`${src.title} has no URL: pass its text`);
        page = await (host.fetchText ?? fetchText)(src.url);
      }
      const r = refreshCheck(t0, sid, page, { by: who(a), origin: isHuman(a) ? "human" : "ai", at: new Date().toISOString(), newId: () => randomUUID().slice(0, 8) });
      if (r.findings.every((f) => f.status === "missing")) throw new Error(`None of ${t0.id}'s lines were found in the text given for ${src.title}: is it the right page (and all of it)? Nothing changed.`);
      const e = own(id, a, `workspace copy for a refresh check against ${src.title}`);
      // The rules' cites get today's date where the line still says the same.
      const same = new Set(r.findings.filter((f) => f.status === "same").map((f) => f.rule));
      e.file = { ...e.file, technology: { ...e.file.technology, rules: e.file.technology.rules.map((x) => (same.has(x.id) && x.cite ? { ...x, cite: { ...x.cite, read: today() } } : x)), sources: (e.file.technology.sources ?? []).map((s) => (s.id === sid ? { ...s, checked: today() } : s)) } };
      const { out } = addProposals(e, r.proposals, a);
      const w = write(e.file);
      return { findings: r.findings, proposals: out, checked: today(), path: relPath(w.path), text: w.text };
    },

    "layout.technology.review": ({ id, rule, order, result, at, note, date }, client) => {
      const a = client.actor;
      if (!isHuman(a)) throw new Error("Only a person records a fab's review of an order (D0016): tell your person what the fab said, with the order number");
      const e = own(id, a, "workspace copy to record an order review");
      const r = e.file.technology.rules.find((x) => x.id === rule);
      if (!r) throw new Error(`${id} has no rule ${rule}`);
      const reviews = [...(r.reviews ?? []), { by: who(a), date: date ?? today(), order, result, ...(at !== undefined ? { at: Math.round(at) } : {}), ...(note ? { note } : {}) }];
      e.file = { ...e.file, technology: { ...e.file.technology, rules: e.file.technology.rules.map((x) => (x.id === rule ? { ...x, reviews } : x)) } };
      const w = write(e.file);
      return { rule, reviews: reviews.length, path: relPath(w.path) };
    },

    // A seeded copy against the version Zhinü ships now, and taking it whole (D0466, batch 25 c5).
    "layout.technology.update": ({ id, take, replaceEdits }, client) => {
      const e = need(id);
      const tid = e.file.technology.id;
      if (e.where !== "kb" || !e.file.shipped) throw new Error(`${tid} isn't a copy of one of Zhinü's shipped technologies${e.where === "shipped" ? " (it is Zhinü's own: there is nothing to update)" : " (made here, not seeded): there's no shipped version to take"}`);
      const from = e.file.shipped;
      const now = SHIPPED_TECHNOLOGY_FILES.find((x) => x.technology.id === from.id);
      if (!now) throw new Error(`Zhinü doesn't ship ${from.id} any more: the copy here is all there is`);
      const to = now.version ?? 1;
      const state = shippedState(e.file);
      const changes = techDiff(e.file.technology, now.technology);
      const head = `${tid}: this copy is from Zhinü's v${from.version}${state.edited ? ", edited here since" : ""}; Zhinü ships v${to}${state.differs ? (to > from.version ? "" : " (changed without a new version)") : ", the same as was copied"}.`;
      const list = changes.length ? `Taking it would change: ${changes.map((c) => c.text).join("; ")}.` : "Taking it would change nothing.";
      const base = { id: tid, from: from.version, to, edited: state.edited, changes };
      if (!take) return { ...base, taken: false, text: `${head} ${list}${changes.length ? ` Take it with take${state.edited ? " and replaceEdits (the edits here go)" : ""}; boards keep their own copy.` : ""}` };
      const a = client.actor;
      if (!isHuman(a) && !host.direct(a)) throw new Error("Your person reviews agent changes (Agent changes: Manual): tell them what the new version changes and let them take it");
      if (state.edited && !replaceEdits) throw new Error(`${tid} was edited here since it was copied: taking v${to} replaces those edits. Say replaceEdits to take it anyway, or keep the copy and propose the new rules one by one (layout.technology.propose).`);
      if (!changes.length && !state.differs) return { ...base, taken: false, text: `${head} Nothing to take.` };
      // Order reviews (D0413) are what got made: kept on the rules that are still there.
      const reviews = new Map(e.file.technology.rules.filter((r) => r.reviews?.length).map((r) => [r.id, r.reviews!]));
      const technology: Technology = { ...now.technology, rules: now.technology.rules.map((r) => (reviews.has(r.id) ? { ...r, reviews: [...(r.reviews ?? []), ...reviews.get(r.id)!] } : r)) };
      const at = new Date().toISOString();
      const file: TechnologyFile = {
        ...e.file,
        technology,
        version: to,
        shipped: { id: from.id, version: to, sha256: techContentHash(now.technology), copied: at },
        provenance: { by: who(a), origin: isHuman(a) ? "human" : "ai", at, why: `took Zhinü's shipped v${to} (was v${from.version}${state.edited ? ", edited here" : ""})` },
      };
      // The copy as it was goes to _kb/migrations/ first (nothing goes without a trace, D0013): its edits and any
      // order reviews on rules the new version drops are there.
      const kept = `_kb/local/migrations/technology-${safeId(tid)}-v${from.version}-${at.replace(/[:.]/g, "-")}.tech.json`;
      mkdirSync(join(ws(), "_kb", "local", "migrations"), { recursive: true });
      writeFileSync(join(ws(), kept), writeTechnologyFile(e.file));
      const w = write(file);
      retakeReadme(ws(), tid, e.file.technology.name, file);
      const lost = [...reviews.keys()].filter((r) => !technology.rules.some((x) => x.id === r));
      return { ...base, taken: true, path: relPath(w.path), text: `Took Zhinü's v${to} of ${tid} (was v${from.version}): ${changes.length} change${changes.length === 1 ? "" : "s"}. ${relPath(w.path)}; the copy as it was is in ${kept}. Boards keep their own copy until their technology is set again.${lost.length ? ` Order reviews of ${lost.join(", ")} stay only in that kept copy (the new version has no such rule).` : ""}` };
    },
  };
}

/** Record where this machine has a technology's pinned PDK (Q0010), in `_kb/local/technologies.json` (never a shared file). */
export function setPdkInstall(workspace: string, id: string, path: string): { id: string; pdk: { installed: boolean; path?: string; where: string } } {
  const e = loadTechnologies(workspace).get(id);
  if (!e) throw new Error(`No technology "${id}"`);
  if (!e.pin) throw new Error(`${id} isn't pinned to a PDK (its README has no pin)`);
  const file = join(workspace, KB_LOCAL_TECHNOLOGIES);
  let j: { schemaVersion?: number; kind?: string; technologies?: Record<string, { pdk?: string }> } = {};
  try {
    j = JSON.parse(readFileSync(file, "utf8")) as typeof j;
  } catch {
    // a new file
  }
  j = { schemaVersion: 1, kind: "technology-installs", ...j, technologies: { ...(j.technologies ?? {}), [id]: { pdk: path } } };
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(j, null, 2)}\n`);
  return { id, pdk: pdkInstall(workspace, id, e.pin) };
}
