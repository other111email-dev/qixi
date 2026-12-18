/**
 * Adapter (2), test-log folder (D0070): the newest test logs that mention a
 * unit's (or one of its boards') serial, read with a configurable parser.
 * The folder is watched, so a test finishing on the station updates the
 * context of a unit already on the bench.
 *
 * Generic formats (the default parser); column / key names are matched
 * loosely and can be renamed in the config (`columns`):
 * - CSV, one row per measurement: serial, test (test_id, name), station,
 *   result (status, pass/fail), measured (value), low (min), high (max),
 *   unit (units), time (timestamp, at, date).
 * - JSON: an array of such rows, or { serial, station, at, tests: [rows] }.
 * A file belongs to a serial when its name contains it, or (files under
 * 2 MB) its rows do.
 */
import { type FSWatcher, readdirSync, readFileSync, statSync, watch } from "node:fs";
import { join, relative } from "node:path";
import type { ContextPatch, TestResult, UnitContextConfig } from "@zhinu/core";
import { parseCsv } from "./csv.ts";
import { relKey } from "@zhinu/kb-host";

type LogConfig = NonNullable<UnitContextConfig["testLogs"]>;
type Row = Record<string, unknown>;

const norm = (k: string) => k.trim().toLowerCase().replace(/[\s.-]+/g, "_");

/** Generic names for each field, first match wins. */
const GENERIC: Record<string, string[]> = {
  serial: ["serial", "sn", "serial_number", "unit_serial", "board_serial", "uut", "dut"],
  testId: ["test_id", "test", "testid", "name", "step", "test_name"],
  station: ["station", "tester", "fixture"],
  result: ["result", "status", "verdict", "pass_fail", "outcome"],
  measured: ["measured", "value", "measurement", "reading", "meas"],
  low: ["low", "min", "lo", "lower", "low_limit", "ll"],
  high: ["high", "max", "hi", "upper", "high_limit", "hl"],
  expected: ["expected", "nominal", "target"],
  unit: ["unit", "units", "uom"],
  at: ["time", "timestamp", "at", "date", "datetime", "start_time"],
};

function field(row: Row, name: string, cfg: LogConfig): unknown {
  const keys = Object.keys(row);
  const wanted = cfg.columns[name] ? [cfg.columns[name]!] : GENERIC[name]!;
  for (const w of wanted) {
    const k = keys.find((x) => norm(x) === norm(w));
    if (k !== undefined && row[k] !== "" && row[k] != null) return row[k];
  }
  return undefined;
}

function result(v: unknown): TestResult["result"] {
  const s = String(v ?? "").trim().toLowerCase();
  if (["pass", "passed", "ok", "p", "true", "1", "good"].includes(s)) return "pass";
  if (["fail", "failed", "f", "ng", "false", "0", "bad"].includes(s)) return "fail";
  if (["error", "err", "aborted", "abort"].includes(s)) return "error";
  if (["skip", "skipped", "n/a", "na"].includes(s)) return "skip";
  return "unknown";
}

const num = (v: unknown) => (v === undefined || v === "" || Number.isNaN(Number(v)) ? undefined : Number(v));

function rowsOf(path: string, text: string): Row[] {
  if (/\.csv$/i.test(path)) return parseCsv(text);
  const data = JSON.parse(text) as unknown;
  if (Array.isArray(data)) return data as Row[];
  if (data && typeof data === "object") {
    const { tests, ...common } = data as Row & { tests?: Row[] };
    return Array.isArray(tests) ? tests.map((t) => ({ ...common, ...t })) : [common];
  }
  return [];
}

/** Log files under `dir` (two levels deep), newest first. */
function logFiles(dir: string, cfg: LogConfig): { path: string; mtime: number; size: number }[] {
  const out: { path: string; mtime: number; size: number }[] = [];
  const ext = cfg.format === "csv" ? /\.csv$/i : cfg.format === "json" ? /\.json$/i : /\.(csv|json)$/i;
  const walk = (d: string, depth: number) => {
    let names: string[];
    try {
      names = readdirSync(d);
    } catch {
      return;
    }
    for (const n of names) {
      const p = join(d, n);
      try {
        const s = statSync(p);
        if (s.isDirectory()) depth > 0 && walk(p, depth - 1);
        else if (ext.test(n)) out.push({ path: p, mtime: s.mtimeMs, size: s.size });
      } catch {
        // vanished while listing
      }
    }
  };
  walk(dir, 2);
  return out.sort((a, b) => b.mtime - a.mtime);
}

const cache = new Map<string, { mtime: number; rows: Row[] }>();

export function lookupTestLogs(cfg: LogConfig, serials: string[]): ContextPatch | null {
  const wanted = serials.filter(Boolean).map((s) => s.toLowerCase());
  if (!wanted.length) return null;
  const tests: Omit<TestResult, "source">[] = [];
  let used = 0;
  for (const f of logFiles(cfg.dir, cfg)) {
    if (used >= cfg.files) break;
    const byName = wanted.some((s) => f.path.toLowerCase().includes(s));
    if (!byName && f.size > 2 * 1024 * 1024) continue;
    let rows = cache.get(f.path)?.mtime === f.mtime ? cache.get(f.path)!.rows : undefined;
    if (!rows) {
      try {
        rows = rowsOf(f.path, readFileSync(f.path, "utf8"));
      } catch {
        continue; // half-written or not a log: skip it
      }
      cache.set(f.path, { mtime: f.mtime, rows });
    }
    const mine = rows.filter((r) => {
      const s = field(r, "serial", cfg);
      return s === undefined ? byName : wanted.includes(String(s).toLowerCase());
    });
    if (!mine.length) continue;
    used++;
    const logFile = relKey(cfg.dir, f.path);
    const fileTime = new Date(f.mtime).toISOString();
    for (const r of mine) {
      const low = num(field(r, "low", cfg)), high = num(field(r, "high", cfg));
      const expected = field(r, "expected", cfg);
      const m = field(r, "measured", cfg);
      const station = field(r, "station", cfg), unit = field(r, "unit", cfg);
      tests.push({
        testId: String(field(r, "testId", cfg) ?? "?"),
        result: result(field(r, "result", cfg)),
        ...(m !== undefined ? { measured: num(m) ?? String(m) } : {}),
        ...(low !== undefined || high !== undefined || expected !== undefined ? { limits: { ...(low !== undefined ? { low } : {}), ...(high !== undefined ? { high } : {}), ...(expected !== undefined ? { expected: String(expected) } : {}) } } : {}),
        ...(unit !== undefined ? { unit: String(unit) } : {}),
        ...(station !== undefined ? { station: String(station) } : {}),
        at: String(field(r, "at", cfg) ?? fileTime),
        logFile,
      });
    }
  }
  if (!tests.length) return null;
  return { latestTests: tests.slice(0, 200), source: { adapter: "test-logs", ref: cfg.dir, origin: "imported" } };
}

/** Call `onChange` (debounced) when the log folder changes. Returns a stop function. */
export function watchTestLogs(dir: string, onChange: () => void): () => void {
  let w: FSWatcher | undefined;
  let t: ReturnType<typeof setTimeout> | undefined;
  try {
    w = watch(dir, { recursive: true }, () => {
      clearTimeout(t);
      t = setTimeout(onChange, 300);
    });
    w.on("error", () => undefined);
  } catch {
    // Folder missing or not watchable: lookups still read it on every scan.
  }
  return () => {
    clearTimeout(t);
    w?.close();
  };
}
