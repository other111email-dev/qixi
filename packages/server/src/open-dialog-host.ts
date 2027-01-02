/**
 * The shared Open… dialog's listings (batch 31 f4 / f7, Qixi Q0017): `files.openPlaces` (the cells and every run,
 * newest first) and `files.browse` (a folder in the knowledge base, or on This computer for people only).
 *
 * Runs are found by their `run.json` under a cell's simulation view: today's `views/spice/<sim>/runs/<time>/`
 * and f7's one run shape `views/simulation/runs/<time>/` (points in `points/<n>/<test>/`) and
 * `views/simulation/scratch/<time>/`. `findRuns` is the one place that knows; once M's run-path helpers are in
 * `packages/core` it reads through them (coordinator, batch 31: "keep it behind a small function you can swap").
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, normalize, relative, sep } from "node:path";
import { realInside } from "./delete-host.ts";
import { LOG_FILE, OLD_SIM_VIEW, PLOT_VIEW_FILE, readResults, RESULTS_FILE, RUN_FILE, RunRecordV2, runFolderTime, SIM_POINTS_DIR, SIM_SCRATCH_DIR, SIM_VIEW, type Actor, type BrowseEntry, type BrowseListing, type Methods, type OpenPlaces, type PlaceCell, type RecentCapture, type RecentRun, type RunPoint } from "@zhinu/core";
import { isInside } from "@zhinu/kb-host";

export interface OpenDialogHost {
  /** The knowledge base folder (absolute), if the server has one. */
  kb(): string | undefined;
}

type OpenMethod = "files.openPlaces" | "files.browse";
type Handlers = { [M in OpenMethod]: (params: Methods[M]["params"], client: { actor: Actor }) => Promise<Methods[M]["result"]> | Methods[M]["result"] };

const slash = (p: string) => p.split(sep).join("/");
/** Folders never walked: the engine's own, version control, packages, the trash. */
const SKIP = new Set(["_kb", ".git", "node_modules", "chat", "trash", "backups"]);
/** The simulation view (Q0016, M's helpers), and its name before kbSchemaVersion 8. */
const SIM_DIRS = [SIM_VIEW, OLD_SIM_VIEW];
const PLOTTABLE = /\.(raw|csv|tsv)$/i;
const MAX_ENTRIES = 2000;

/** Where runs live, in words (f4: "The browser says so in its Cells place"; f7's one run shape). */
export const RUNS_RULE = "Runs live in <cell>/views/simulation/runs/<date_time>/ (each point in points/<n>/<test>/: out.raw, deck.cir, log.txt); the agent's quick checks in <cell>/views/simulation/scratch/<date_time>/.";

const readDir = (dir: string) => {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
};

/** Every cell of the knowledge base: a folder holding `views/` (Qixi Q0008), under projects/ and libraries/. */
export function findCells(kb: string): PlaceCell[] {
  const out: PlaceCell[] = [];
  const walk = (dir: string, rel: string, depth: number) => {
    if (depth > 6 || out.length > 5000) return;
    const entries = readDir(dir);
    if (rel && entries.some((e) => e.isDirectory() && e.name === "views")) {
      const parts = rel.split("/");
      const sim = SIM_DIRS.map((s) => `${rel}/views/${s}`).find((s) => existsSync(join(kb, s)));
      out.push({ name: parts[parts.length - 1]!, path: rel, ...(parts[0] === "projects" && parts.length > 2 ? { project: parts[1]! } : {}), ...(sim ? { simulation: sim } : {}) });
      return;
    }
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith(".") || SKIP.has(e.name)) continue;
      walk(join(dir, e.name), rel ? `${rel}/${e.name}` : e.name, depth + 1);
    }
  };
  for (const top of ["projects", "libraries"]) if (existsSync(join(kb, top))) walk(join(kb, top), top, 0);
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

/** "2026-12-09_04-31-20" → "04:31"; else the ISO time's. */
const hhmm = (folder: string, at?: string) => folder.match(/^\d{4}-\d\d-\d\d_(\d\d)-(\d\d)/)?.slice(1, 3).join(":") ?? at?.match(/T(\d\d):(\d\d)/)?.slice(1, 3).join(":") ?? folder;
const atOf = runFolderTime;

/** Plottable files under a run folder, shallowest first (points/1/tran/out.raw before …/sweep.csv). */
function plotFiles(dir: string, rel: string, depth = 0, out: string[] = []): string[] {
  if (depth > 4 || out.length >= 200) return out;
  const entries = readDir(dir);
  for (const e of entries) if (e.isFile() && PLOTTABLE.test(e.name)) out.push(`${rel}/${e.name}`);
  const dirs = entries.filter((e) => e.isDirectory()).map((e) => e.name).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  for (const d of dirs) plotFiles(join(dir, d), `${rel}/${d}`, depth + 1, out);
  return out;
}

/** A plot file's saved view (D0123, plot-raw.ts `viewFileOf`): `plot-view.json` beside a run's file, else `<file>.view.json`. */
const hasView = (kb: string, file: string) => existsSync(join(kb, dirname(file), PLOT_VIEW_FILE)) || existsSync(join(kb, `${file}.view.json`));

/** A point's words from its results line (b16): "G = 1000", "corner ff · 85 °C". */
function pointLabel(r: { values?: Record<string, string>; corner?: string | undefined; temp?: string | undefined } | undefined, dir: string): string {
  const vals = Object.entries(r?.values ?? {}).map(([k, v]) => `${k} = ${v}`);
  if (r?.corner) vals.push(`corner ${r.corner}`);
  if (r?.temp) vals.push(`${r.temp} °C`);
  return vals.length ? vals.join(" · ") : `point ${dir.replace(/^0+(?=\d)/, "")}`;
}

/** A multi-point run's points (b16, D0513): each with its words and files, by results.jsonl where it says. */
function pointsOf(kb: string, rel: string, files: string[]): { list: RunPoint[]; varies?: string } {
  const dir = join(kb, rel);
  let results: ReturnType<typeof readResults> = [];
  try {
    results = readResults(readFileSync(join(dir, RESULTS_FILE), "utf8"));
  } catch {
    /* no results.jsonl: points named by their folders */
  }
  const dirs = readDir(join(dir, SIM_POINTS_DIR)).filter((e) => e.isDirectory()).map((e) => e.name).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const resultOf = (d: string) => results.find((x) => x.dir === d) ?? results.find((x) => String(x.point) === d.replace(/^0+(?=\d)/, ""));
  const list = dirs.slice(0, 200).map((d) => {
    const r = resultOf(d);
    const prefix = `${rel}/${SIM_POINTS_DIR}/${d}/`;
    const own = files.filter((f) => f.startsWith(prefix));
    return { dir: d, label: pointLabel(r, d), files: own, ...(own[0] && hasView(kb, own[0]) ? { savedView: true } : {}) };
  });
  // What varies: each value name with its values in point order ("G 1000, 800, 600"), short. Point order is the points'
  // folders' order (batch 33 X review), not results.jsonl's, whose lines come as points finish; results with no folder last.
  const inOrder = [...dirs.map(resultOf).filter((r): r is NonNullable<typeof r> => !!r)];
  for (const r of results) if (!inOrder.includes(r)) inOrder.push(r);
  const names = [...new Set(inOrder.flatMap((r) => Object.keys(r.values ?? {})))];
  const varies = names.map((n) => `${n} ${[...new Set(inOrder.map((r) => r.values?.[n]).filter(Boolean))].slice(0, 4).join(", ")}${new Set(inOrder.map((r) => r.values?.[n])).size > 4 ? "…" : ""}`).join(" · ");
  return { list, ...(varies ? { varies } : {}) };
}

const hasBytes = (file: string) => {
  try {
    return statSync(file).size > 0;
  } catch {
    return false;
  }
};

/** What ngspice said in the first test of a run that left a log. */
function logOf(dir: string): string {
  const points = readDir(join(dir, SIM_POINTS_DIR)).filter((e) => e.isDirectory()).slice(0, 20);
  const dirs = [dir, ...points.flatMap((p) => readDir(join(dir, SIM_POINTS_DIR, p.name)).filter((e) => e.isDirectory()).map((t) => join(dir, SIM_POINTS_DIR, p.name, t.name)))];
  const log = dirs.map((d) => join(d, LOG_FILE)).find((f) => hasBytes(f));
  try {
    return log ? readFileSync(log, "utf8") : "";
  } catch {
    return "";
  }
}

/** Is the process that ran it still there? Without a process id nobody can say: yes. */
function runs(pid: unknown): boolean {
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 1) return true;
  try {
    process.kill(pid, 0); // only asks whether it runs
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Why a run failed, in a few words for its line in the list (D0587); the whole message is one click away. */
export function shortWhy(error: string, log: () => string = () => ""): string {
  const words = / took too long /.test(error) ? `${error}\n${log()}` : error;
  const late = words.match(/ took longer than (\d[\d.]* ?[a-z]+)/i);
  if (late) return `stopped after ${late[1]}`;
  if (/ took too long /.test(error)) return "took too long and was stopped";
  const first = error.replace(/\s+/g, " ").trim().split(/(?<=[a-z)])[.;:] /i)[0]!.replace(/\.$/, "");
  return first.length > 70 ? `${first.slice(0, 69).trimEnd()}…` : first;
}

/** One run folder (with its run.json) as the dialog shows it. */
function runOf(kb: string, rel: string, cell: PlaceCell): RecentRun {
  const dir = join(kb, rel);
  let rec: Record<string, unknown> = {};
  try {
    rec = JSON.parse(readFileSync(join(dir, RUN_FILE), "utf8")) as Record<string, unknown>;
    // run.json format 2 (Q0016, M's RunRecordV2): tests, points, failed, name, kind.
    if (rec.runSchemaVersion === 2) {
      const v2 = RunRecordV2.safeParse(rec);
      if (v2.success) rec = v2.data as Record<string, unknown>;
    }
  } catch {
    /* a run without a readable record: named by its folders */
  }
  const folder = rel.split("/").pop()!;
  const scratch = rec.kind === "scratch" || rel.split("/").includes(SIM_SCRATCH_DIR);
  const pointsDir = join(dir, SIM_POINTS_DIR);
  const points = typeof rec.points === "number" && rec.points > 0 ? rec.points : existsSync(pointsDir) ? readDir(pointsDir).filter((e) => e.isDirectory()).length || 1 : 1;
  const failed = typeof rec.failed === "number" && rec.failed > 0 ? rec.failed : undefined;
  const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : undefined);
  // What ran: the run's tests (f7's run.json v2), else its sim (v1), else the test folders of its first point, else the folder above runs/.
  const tests = list(rec.tests) ?? (str(rec.test) ? [str(rec.test)!] : undefined);
  let what = scratch ? "scratch" : tests?.length ? tests.join(" + ") : str(rec.sim);
  if (!what && existsSync(pointsDir)) {
    const first = readDir(pointsDir).filter((e) => e.isDirectory()).map((e) => e.name).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))[0];
    if (first) what = readDir(join(pointsDir, first)).filter((e) => e.isDirectory()).map((e) => e.name).sort().join(" + ") || undefined;
  }
  if (!what) {
    const up = rel.split("/");
    what = up[up.length - 2] === "runs" ? up[up.length - 3] ?? "run" : "run";
  }
  const at = str(rec.at) ?? str(rec.startedAt) ?? atOf(folder);
  // Who, short: "claude-opus-5-5 via anthropic (cloud) via Claude Code, …" → "claude-opus-5-5".
  const by = str(rec.by)?.split(" via ")[0]?.split(",")[0]?.trim() || undefined;
  const name = str(rec.name);
  const label = [what, hhmm(folder, at), points > 1 ? `${points} points` : cell.name].join(" · ");
  const state = str(rec.state);
  let files = plotFiles(dir, rel);
  // A run that didn't end well can leave an empty file: nothing to open (D0587).
  if (state !== "done" || rec.error) files = files.filter((f) => hasBytes(join(kb, f)));
  let err = str(rec.error);
  let why: string | undefined;
  if (!err && (state === "failed" || (!files.length && state !== "running"))) {
    let results: ReturnType<typeof readResults> = [];
    try {
      results = readResults(readFileSync(join(dir, RESULTS_FILE), "utf8"));
    } catch {
      /* no results: nothing says why */
    }
    err = results.flatMap((r) => Object.values(r.tests ?? {})).find((t) => t.state === "failed")?.error;
    if (!err && state === "failed") err = "The run failed, and its record doesn't say why";
  }
  if (err) why = shortWhy(err, () => logOf(dir));
  else if (state === "running" || state === "interrupted") why = state === "running" && runs(rec.pid) ? "still running" : "never finished";
  else if (state === "stopped") why = "stopped before its end";
  else if (!files.length) why = "no waveforms kept";
  const config = str(rec.config);
  const many = points > 1 && existsSync(pointsDir) ? pointsOf(kb, rel, files) : undefined;
  const savedView = files.some((f) => hasView(kb, f));
  return {
    path: rel,
    cell: cell.name,
    cellPath: cell.path,
    ...(cell.project ? { project: cell.project } : {}),
    what,
    label: points > 1 ? `${label} · ${cell.name}` : label,
    ...(at ? { at } : {}),
    ...(by ? { by } : {}),
    ...(name ? { name } : {}),
    points,
    scratch,
    files,
    ...(err ? { error: err } : {}),
    ...(why ? { why } : {}),
    ...(failed ? { failed } : {}),
    ...(config ? { config } : {}),
    ...(savedView ? { savedView } : {}),
    ...(many && many.list.length > 1 ? { pointList: many.list } : {}),
    ...(many?.varies ? { varies: many.varies } : {}),
  };
}

/**
 * Every run of every cell, newest first. A run is a folder holding `run.json` in a cell's simulation view, not
 * inside a point (`points/`). Swap for M's run helpers when they're in (f7).
 */
export function findRuns(kb: string, cells: PlaceCell[] = findCells(kb), limit = 500): RecentRun[] {
  const runs: RecentRun[] = [];
  for (const cell of cells) {
    if (!cell.simulation) continue;
    const walk = (dir: string, rel: string, depth: number) => {
      if (depth > 4) return;
      const entries = readDir(dir);
      if (depth > 0 && entries.some((e) => e.isFile() && e.name === RUN_FILE)) {
        runs.push(runOf(kb, rel, cell));
        return;
      }
      for (const e of entries) if (e.isDirectory() && e.name !== SIM_POINTS_DIR && e.name !== "knowledge" && e.name !== "history") walk(join(dir, e.name), `${rel}/${e.name}`, depth + 1);
    };
    for (const s of SIM_DIRS) {
      const rel = `${cell.path}/views/${s}`;
      if (existsSync(join(kb, rel))) walk(join(kb, rel), rel, 0);
    }
  }
  const key = (r: RecentRun) => r.at ?? r.path.split("/").pop()!;
  return runs.sort((a, b) => key(b).localeCompare(key(a))).slice(0, limit);
}

/** "2026-12-08T10-00-00-000-scope.csv" → "2026-12-08T10:00:00.000Z" (the lab's capture names, D0116). */
const captureTime = (name: string) => {
  const m = name.match(/^(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)(?:-(\d{3}))?/);
  return m ? `${m[1]}T${m[2]}:${m[3]}:${m[4]}${m[5] ? `.${m[5]}` : ""}Z` : undefined;
};

/**
 * Every unit's captures in every cell, newest first: `<cell>/production/units/<serial>/captures/*.csv|tsv|raw`
 * (batch 31 P, D0505: Open… lists them as the Plot's own menu did, D0497; captures, never BOMs or exports).
 */
export function findCaptures(kb: string, cells: PlaceCell[] = findCells(kb), limit = 500): RecentCapture[] {
  const out: RecentCapture[] = [];
  for (const cell of cells) {
    const units = `${cell.path}/production/units`;
    for (const u of readDir(join(kb, units))) {
      if (!u.isDirectory()) continue;
      const rel = `${units}/${u.name}/captures`;
      for (const f of readDir(join(kb, rel))) {
        if (!f.isFile() || !PLOTTABLE.test(f.name)) continue;
        let at = captureTime(f.name);
        if (!at) {
          try {
            at = new Date(statSync(join(kb, rel, f.name)).mtimeMs).toISOString();
          } catch {
            at = undefined;
          }
        }
        out.push({ path: `${rel}/${f.name}`, cell: cell.name, cellPath: cell.path, ...(cell.project ? { project: cell.project } : {}), unit: u.name, label: ["capture", at ? hhmm("", at) : f.name, u.name, cell.name].join(" · "), ...(at ? { at } : {}) });
      }
    }
  }
  return out.sort((a, b) => (b.at ?? "").localeCompare(a.at ?? "")).slice(0, limit);
}

/** A folder's entries, folders first; a folder whose only child is a folder is compacted with it (f7). */
export function listFolder(full: string, opts: { hidden?: boolean; /** Leave out entries that lead outside this folder through a link. */ inside?: string } = {}): { entries: BrowseEntry[]; truncated: boolean } {
  const all = readDir(full).filter((e) => opts.hidden || !e.name.startsWith("."));
  const truncated = all.length > MAX_ENTRIES;
  const entries: BrowseEntry[] = [];
  for (const e of all.slice(0, MAX_ENTRIES)) {
    let st;
    try {
      st = statSync(join(full, e.name));
    } catch {
      continue;
    }
    if (opts.inside && !realInside(opts.inside, join(full, e.name))) continue;
    if (st.isDirectory()) {
      let name = e.name;
      let at = join(full, e.name);
      // Compact folders (VS Code's, f7): descend while the folder's only entry is a folder.
      for (let i = 0; i < 12; i++) {
        const kids = readDir(at).filter((k) => opts.hidden || !k.name.startsWith("."));
        if (kids.length !== 1 || !kids[0]!.isDirectory() || (opts.inside && !realInside(opts.inside, join(at, kids[0]!.name)))) break;
        name = `${name}/${kids[0]!.name}`;
        at = join(at, kids[0]!.name);
      }
      entries.push({ name, dir: true, mtime: st.mtimeMs });
    } else if (st.isFile()) entries.push({ name: e.name, dir: false, size: st.size, mtime: st.mtimeMs });
  }
  entries.sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name, undefined, { numeric: true }));
  return { entries, truncated };
}

export function openDialogHandlers(host: OpenDialogHost): Handlers {
  const kbDir = () => {
    const k = host.kb();
    if (!k) throw new Error("This server has no knowledge base folder");
    return k;
  };
  return {
    "files.openPlaces": ({ limit }, { actor }) => {
      const k = host.kb();
      const person = actor.kind === "human";
      const cells = k ? findCells(k) : [];
      const out: OpenPlaces = { kb: k ?? "", cells, runs: k ? findRuns(k, cells, limit ?? 500) : [], captures: k ? findCaptures(k, cells, limit ?? 500) : [], runsRule: RUNS_RULE, computer: person, ...(person ? { home: homedir() } : {}) };
      return out;
    },
    "files.browse": ({ place, dir }, { actor }) => {
      if (place === "computer") {
        // This computer is the person's only (Ben, f4: "the person only, never an agent").
        if (actor.kind !== "human") throw new Error("This computer is for the person only: an agent opens files in the knowledge base");
        const raw = dir ?? homedir();
        const full = normalize(raw.startsWith("~") ? join(homedir(), raw.slice(1)) : raw);
        if (!full.startsWith("/") && !/^[A-Za-z]:\\/.test(full)) throw new Error("Give the folder as a full path, e.g. ~/Downloads");
        if (!existsSync(full) || !statSync(full).isDirectory()) throw new Error(`No folder ${raw}`);
        const parent = dirname(full);
        const l = listFolder(full);
        const out: BrowseListing = { place, dir: full, ...(parent !== full ? { parent } : {}), entries: l.entries, ...(l.truncated ? { truncated: true } : {}) };
        return out;
      }
      const k = kbDir();
      const full = normalize(join(k, dir ?? ""));
      if (!isInside(full, k, { orSame: true })) throw new Error(`Not allowed: ${dir} is outside the knowledge base`);
      const rel = slash(relative(k, full));
      if (!existsSync(full) || !statSync(full).isDirectory()) throw new Error(`No folder ${rel || "(top)"} in the knowledge base`);
      // Through a link the folder may really be elsewhere (batch 31 review): the real path must be in the knowledge base.
      if (!realInside(k, full)) throw new Error(`Not allowed: ${rel} leads outside the knowledge base`);
      const l = listFolder(full, { inside: k });
      const parent = rel ? (rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "") : undefined;
      const out: BrowseListing = { place, dir: rel, ...(parent !== undefined ? { parent } : {}), entries: l.entries.filter((e) => !(rel === "" && e.name === "_kb")), ...(l.truncated ? { truncated: true } : {}) };
      return out;
    },
  };
}
