/**
 * Batch 38 b10's migration (kbSchemaVersion → 21; Qixi Q0045, supersedes Q0023 point 5 and Zhinü D0514 point 4): one
 * `libraries/testbenches/` folder for the whole knowledge base.
 *
 * Ben, 2026-12-15: "i'd name the folder explicitly \"testbenches\" to avoid confusion. and document in readmes that this
 * is special folder"; "i'm leaning just one testbenches folder under library, not one for each library".
 *
 *   - "testbenches": every library bench (a cell in a library of parts whose README marks it a testbench: Q0016's
 *     `testbench_for`, or `tests:` / `fits:`) moves to `libraries/testbenches/<name>`, named by what it tests without
 *     `-tb-` (the part's kind word, its first keyword, and the test: `GL55-GL56-tb-r-vs-lux` → `ldr-r-vs-lux`; logged);
 *     its README gets `tests:` (the part first; `testbench_for` folded in and removed), `slot:` (the designators on its
 *     schematic whose model is the part's, `Zhinu.Sim.Model: model:<part id>:…`; none found: no slot, logged) and
 *     `formerPaths:` (the old folder, so an old path still finds it). Schematics, runs, knowledge: moved with it.
 *     Every shared text file naming the old folder (its own runs' `cells[].path`, other cells' bindings, ownership
 *     rules) is rewritten to the new one; history files, chats, wiki Talk (`talk.jsonl`), `derived/`, `_kb/local/`,
 *     older backups (`_kb/backups/`), the index, metrics and trash are left as written (history
 *     is append-only; the alias resolves them). The cell's id never changes, so links by id need nothing.
 *   - "readmes": `libraries/testbenches/README.md` (reserved, nothing placeable) and the testbenches part of
 *     `libraries/README.md` (added; the rest of a person's README kept).
 *
 * Each bench is one all-or-nothing group (cell-layout.ts `runKbStep`, crash-safe, tag "v21"); the README and every
 * rewritten file are copied to `_kb/local/backups/kb-v21/` first. A symbolic link is never read, followed or written
 * through (noted and left). Idempotent: a second run finds no library bench outside `testbenches/` and the READMEs current.
 */
import { inFolder, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "./confined-fs.ts";
import { basename, dirname, join } from "node:path";
import {
  benchFolderName, FORMER_PATHS, frontMatterText, hasTestbenchMeta, KB_BACKUPS_DIR, KB_CONFIG_PATH, KB_LOCAL_DIR, KB_MIGRATIONS_DIR, parseFrontMatter, TESTBENCH_FOR, TESTBENCH_SLOT, TESTBENCH_TESTS, TESTBENCHES_DIR, TESTBENCHES_KB_VERSION,
  TESTBENCHES_PATH, testbenchSlot, testbenchTests,
} from "@zhinu/kb";
import { kbStepPending, rewritePaths, runKbStep, type StepContext, type V6Move, type V6Step } from "./cell-layout.ts";
import { cellIndex, invalidateCellIndex, testbenchesReadmeTexts } from "./cell-index.ts";

const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
const lstat = (p: string) => {
  try {
    return lstatSync(p);
  } catch {
    return undefined;
  }
};
const readText = (p: string) => {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return undefined;
  }
};
const readJson = <T>(p: string): T | undefined => {
  const t = readText(p);
  if (t === undefined) return undefined;
  try {
    return JSON.parse(t) as T;
  } catch {
    return undefined;
  }
};
function writeAtomic(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = join(dirname(path), `.${basename(path)}.qixi-tmp-${process.pid}`);
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}
const entries = (p: string) => {
  try {
    return readdirSync(p).sort();
  } catch {
    return [];
  }
};
const isLink = (p: string) => !!lstat(p)?.isSymbolicLink();
const isDir = (p: string) => {
  const st = lstat(p);
  return !!st && !st.isSymbolicLink() && st.isDirectory();
};
const isFile = (p: string) => {
  const st = lstat(p);
  return !!st && !st.isSymbolicLink() && st.isFile();
};

/** Where the rewritten files' old texts go (nothing is deleted). */
export const V21_BACKUP = `${KB_BACKUPS_DIR}/kb-v21`;

/** One bench the migration moved (or would). */
export interface BenchMove {
  id: string;
  from: string;
  to: string;
  tests: string[];
  slot: string[];
  /** Why the name (the part's kind word and the test). */
  named: string;
}

const TEXT_FILE = /\.(md|json|jsonl|txt|yaml|yml|cir)$/i;
/** Shared text files that may name a bench's folder: not history (append-only), chats, derived/, this machine's. */
function textFiles(kb: string, rel: string, out: string[] = [], depth = 0): string[] {
  if (depth > 14) return out;
  for (const n of entries(rel ? join(kb, rel) : kb)) {
    if (n.startsWith(".")) continue;
    const r = rel ? `${rel}/${n}` : n;
    if (r === KB_LOCAL_DIR || r === "chat" || n === "history" || n === "derived" || n === "node_modules" || n === "trash" || n === ".trash") continue;
    // fixT review: never older backups (`_kb/backups/`, before `_kb/local/`), the derived index and metrics, or the
    // trash (as cell-layout.ts's rewriteAll); and never a wiki page's Talk (`talk.jsonl`: discussion, left as written
    // like chats; the bench's formerPaths resolves an old folder named there).
    if (r === "_kb/backups" || r === "_kb/index" || r === "_kb/metrics" || r === "_kb/trash" || n === "talk.jsonl") continue;
    const abs = join(kb, r);
    const st = lstat(abs);
    if (!st || st.isSymbolicLink()) continue;
    if (st.isDirectory()) textFiles(kb, r, out, depth + 1);
    else if (st.isFile() && TEXT_FILE.test(n) && st.size < 8 * 1024 * 1024) out.push(r);
  }
  return out;
}

/** The designators on a bench's schematic whose model is the part's (`Zhinu.Sim.Model: model:<part>:…`), sorted. */
export function slotOfBench(kb: string, benchDir: string, partId: string): string[] {
  const f = join(kb, benchDir, "views", "schematic", "schematic.jsonl");
  if (!isFile(f)) return [];
  const refs: string[] = [];
  const want = `model:${partId}:`.toLowerCase();
  for (const line of (readText(f) ?? "").split("\n")) {
    if (!line.includes('"part"')) continue;
    try {
      const o = JSON.parse(line) as { kind?: string; ref?: string; fields?: Record<string, string> };
      if (o.kind !== "part" || !o.ref) continue;
      const m = (o.fields?.["Zhinu.Sim.Model"] ?? "").trim().toLowerCase();
      if (m.startsWith(want) || m === `model:${partId}`.toLowerCase()) refs.push(o.ref);
    } catch {
      /* a line that isn't JSON: the jsonl check reports it */
    }
  }
  return [...new Set(refs)].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

/** The test words of a `<part>-tb-<test>` folder (the whole folder name when it has no `-tb-`). */
const testOf = (folder: string) => {
  const m = /-tb-(.+)$/i.exec(folder);
  return m ? m[1]! : folder;
};

export function testbenchesStep(moved: BenchMove[]): V6Step {
  return {
    id: "testbenches",
    decisions: ["Q0045", "Q0023", "D0514"],
    plan(ctx: StepContext) {
      const { kb } = ctx;
      if (isLink(join(kb, "libraries"))) {
        ctx.note("libraries/ is a symbolic link; left as it is");
        return;
      }
      if (isLink(join(kb, TESTBENCHES_PATH))) {
        ctx.note(`${TESTBENCHES_PATH} is a symbolic link; no bench moved into it`);
        return;
      }
      invalidateCellIndex(kb);
      const index = cellIndex(kb);
      const taken = new Set([...index.map((c) => c.folder), ...entries(join(kb, TESTBENCHES_PATH))]);
      const benches: { dir: string; id: string; fm: Record<string, unknown>; body: string; text: string }[] = [];
      for (const c of index) {
        if (c.top !== "libraries" || c.home === TESTBENCHES_DIR) continue;
        const readme = join(kb, c.dir, "README.md");
        if (isLink(join(kb, c.dir)) || isLink(readme)) {
          ctx.note(`${c.dir}: a symbolic link; left as it is`);
          continue;
        }
        const text = readText(readme);
        if (text === undefined) continue;
        let fm: Record<string, unknown>, body: string;
        try {
          const r = parseFrontMatter(text);
          fm = r.fm as Record<string, unknown>;
          body = r.body;
        } catch {
          continue; // an unreadable README is reported by kb check
        }
        if (!hasTestbenchMeta(fm)) continue;
        benches.push({ dir: c.dir, id: c.id, fm, body, text });
      }
      if (!benches.length) return;
      const moves = new Map<string, string>();
      for (const b of benches) {
        const tests = testbenchTests(b.fm);
        const part = tests[0] ? index.find((x) => x.id === tests[0]) : undefined;
        const partFm = part ? (() => {
          try {
            return parseFrontMatter(readText(join(kb, part.dir, "README.md")) ?? "").fm as Record<string, unknown>;
          } catch {
            return {};
          }
        })() : {};
        const folder = basename(b.dir);
        const test = testOf(folder);
        let name = benchFolderName({ keywords: partFm.keywords, name: partFm.name, folder: part ? basename(part.dir) : folder }, test);
        const base = name;
        for (let k = 2; taken.has(name); k++) name = `${base}-${k}`;
        taken.add(name);
        const to = `${TESTBENCHES_PATH}/${name}`;
        const slot = testbenchSlot(b.fm).length ? testbenchSlot(b.fm) : tests[0] ? slotOfBench(kb, b.dir, tests[0]) : [];
        const { [TESTBENCH_FOR]: _old, testbenchFor: _old2, ...rest } = b.fm;
        const former = Array.isArray(b.fm[FORMER_PATHS]) ? (b.fm[FORMER_PATHS] as unknown[]).filter((x): x is string => typeof x === "string") : [];
        const fm = { ...rest, [TESTBENCH_TESTS]: tests, ...(slot.length ? { [TESTBENCH_SLOT]: slot } : {}), [FORMER_PATHS]: [...new Set([...former, b.dir])] };
        ctx.group(b.dir);
        ctx.write(`${V21_BACKUP}/${b.dir}/README.md`, b.text, undefined);
        ctx.move(b.dir, to);
        ctx.write(`${b.dir}/README.md`, frontMatterText(fm, b.body), b.text);
        ctx.group(undefined);
        moves.set(b.dir, to);
        const kindWord = Array.isArray(partFm.keywords) && typeof partFm.keywords[0] === "string" ? `its part's first keyword "${partFm.keywords[0]}"` : `its part's name`;
        moved.push({ id: b.id, from: b.dir, to, tests, slot, named: `${kindWord} and the test "${test}"${name !== base ? ` (${base} was taken)` : ""}` });
        ctx.note(`${b.dir} → ${to}: tests ${tests.join(", ") || "(none)"}; slot ${slot.join(", ") || "none found (no part on its schematic uses the part's model: set slot: by hand)"}`);
      }
      // Shared text naming an old folder: rewritten (each file backed up first). A file inside a moved bench belongs to
      // that bench's group (written at its new place: runKbStep moves edits with their folders).
      for (const f of textFiles(kb, "")) {
        if (f.startsWith(`${KB_BACKUPS_DIR}/`) || f.startsWith(`${KB_MIGRATIONS_DIR}/`)) continue;
        const t = readText(join(kb, f));
        if (t === undefined || ![...moves.keys()].some((m) => t.includes(m))) continue;
        const n = rewritePaths(t, moves);
        if (n === t) continue;
        const owner = [...moves.keys()].find((m) => f === m || f.startsWith(`${m}/`));
        ctx.group(owner);
        ctx.write(`${V21_BACKUP}/${f}`, t, undefined);
        // A bench's README is already planned (its new front matter keeps the old folder in formerPaths): not rewritten.
        if (!(owner && f === `${owner}/README.md`)) ctx.write(f, n, t);
        ctx.group(undefined);
      }
    },
  };
}

/** The two READMEs (Q0045): `libraries/testbenches/README.md` written whole, the part of `libraries/README.md` added. */
export function testbenchesReadmeStep(): V6Step {
  return {
    id: "readmes",
    decisions: ["Q0045"],
    plan(ctx: StepContext) {
      const { kb } = ctx;
      if (isLink(join(kb, "libraries")) || isLink(join(kb, TESTBENCHES_PATH))) return;
      if (!isDir(join(kb, "libraries"))) return;
      const libsNow = isLink(join(kb, "libraries", "README.md")) ? undefined : readText(join(kb, "libraries", "README.md"));
      const want = testbenchesReadmeTexts(libsNow);
      const tbRel = `${TESTBENCHES_PATH}/README.md`;
      if (!isLink(join(kb, tbRel))) {
        const was = readText(join(kb, tbRel));
        if (was !== want.testbenches) {
          if (was !== undefined) ctx.write(`${V21_BACKUP}/${tbRel}`, was, undefined);
          ctx.write(tbRel, want.testbenches, was);
        }
      }
      if (!isLink(join(kb, "libraries", "README.md")) && libsNow !== want.libraries) {
        if (libsNow !== undefined) ctx.write(`${V21_BACKUP}/libraries/README.md`, libsNow, undefined);
        ctx.write("libraries/README.md", want.libraries, libsNow);
      }
    },
  };
}

export interface KbV21Migration {
  already: boolean;
  from: number;
  to: number;
  steps: { id: string; moves: number; edits: number; notes: string[]; left: string[]; resumed?: boolean }[];
  moved: V6Move[];
  rewritten: string[];
  notes: string[];
  left: string[];
  benches: BenchMove[];
  record?: string;
}

/**
 * Bring a knowledge base to kbSchemaVersion 21 (see the top of this file). `dryRun`: the plan only. Tests:
 * `_crashAfter` stops as a crash would after that many moves / writes.
 */
function migrateKbV21In(kb: string, opts: { dryRun?: boolean; now?: string; by?: string; _crashAfter?: number } = {}): KbV21Migration {
  const cfgPath = join(kb, KB_CONFIG_PATH);
  const cfg = readJson<Record<string, unknown>>(cfgPath);
  const from = Number(cfg?.kbSchemaVersion ?? 1);
  const base: KbV21Migration = { already: true, from, to: from, steps: [], moved: [], rewritten: [], notes: [], left: [], benches: [] };
  // Not a knowledge base, or one v20 hasn't reached yet (that migration runs first).
  if (!cfg || from < TESTBENCHES_KB_VERSION - 1) return base;
  const benches: BenchMove[] = [];
  const all = [testbenchesStep(benches), testbenchesReadmeStep()];
  const recorded = Array.isArray(cfg.kbV21Steps) ? (cfg.kbV21Steps as unknown[]).filter((x): x is string => typeof x === "string") : undefined;
  const had = new Set(from >= TESTBENCHES_KB_VERSION ? recorded ?? all.map((s) => s.id) : []);
  const todo = all.filter((s) => !had.has(s.id) || kbStepPending(kb, s.id, "v21"));
  if (from >= TESTBENCHES_KB_VERSION && !todo.length) return base;
  const now = opts.now ?? new Date().toISOString();
  const by = opts.by ?? "zhinu kb migrate";
  let n = 0;
  const crash = opts._crashAfter === undefined ? undefined : () => {
    if (n++ >= opts._crashAfter!) throw new Error(`kb v21 migration cut short after ${opts._crashAfter} step(s) (test)`);
  };
  const out: KbV21Migration = { already: false, from, to: Math.max(from, TESTBENCHES_KB_VERSION), steps: [], moved: [], rewritten: [], notes: [], left: [], benches };
  for (const step of todo) {
    const r = runKbStep(kb, step, now, by, !!opts.dryRun, crash, "v21");
    out.steps.push({ id: step.id, moves: r.moves.length, edits: r.edits.length, notes: r.notes, left: r.left, ...(r.resumed ? { resumed: true } : {}) });
    out.moved.push(...r.moves);
    out.rewritten.push(...r.edits);
    out.notes.push(...r.notes.map((x) => `${step.id}: ${x}`));
    out.left.push(...r.left.map((x) => `${step.id}: ${x}`));
  }
  invalidateCellIndex(kb);
  if (opts.dryRun) return out;
  const record = `${KB_MIGRATIONS_DIR}/kb-v21-${now.replace(/[:.]/g, "-")}.json`;
  writeAtomic(join(kb, record), json({ kind: "migration", migration: "kb-v21", decisions: [...new Set(todo.flatMap((s) => s.decisions))], from, to: out.to, at: now, by, steps: out.steps, moved: out.moved, rewritten: [...new Set(out.rewritten)].sort(), notes: out.notes, left: out.left, benches }));
  const cur = readJson<Record<string, unknown>>(cfgPath) ?? cfg;
  const steps = [...new Set([...had, ...todo.map((t) => t.id)])];
  writeAtomic(cfgPath, json({ ...cur, kbSchemaVersion: Math.max(Number(cur.kbSchemaVersion ?? 1), out.to), kbV21Steps: steps }));
  return { ...out, record };
}

/** Held to its folder: a path a file made up can't lead out of it (confined-fs.ts). */
export function migrateKbV21(...a: Parameters<typeof migrateKbV21In>): ReturnType<typeof migrateKbV21In> {
  return inFolder(a[0], () => migrateKbV21In(...a));
}
