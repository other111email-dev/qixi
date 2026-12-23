// Process accounting from /proc, read only at the start and end of a case (batch 41 b1, Q0052): never polled.
// The head-to-head harness read every process every 100 ms during a run and slowed what it measured on this
// 2-core machine (docs/batch-41-reports/baseline/niulang-open-breakdown.md, "Correction"); this one doesn't.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";

/** Clock ticks per second for /proc/<pid>/stat's times (`getconf CLK_TCK`, 100 on Linux x86). */
export const HZ = (() => {
  try {
    return Number(execFileSync("getconf", ["CLK_TCK"], { encoding: "utf8" }).trim()) || 100;
  } catch {
    return 100;
  }
})();

/**
 * One snapshot of every process: pid → { ppid, cpu }. `cpu` is utime + stime + cutime + cstime in seconds, so
 * the CPU of a worker that has already exited and been waited for (a job, a kicad-cli) still counts in its parent.
 */
export function procTable() {
  const t = new Map();
  for (const d of readdirSync("/proc")) {
    if (!/^\d+$/.test(d)) continue;
    try {
      const s = readFileSync(`/proc/${d}/stat`, "utf8");
      const f = s.slice(s.lastIndexOf(")") + 2).split(" ");
      // After the command: state ppid ... utime(14) stime(15) cutime(16) cstime(17), counted from field 3.
      t.set(Number(d), { ppid: Number(f[1]), cpu: (Number(f[11]) + Number(f[12]) + Number(f[13]) + Number(f[14])) / HZ });
    } catch {
      // gone between readdir and read
    }
  }
  return t;
}

/** The pids of `roots` and every descendant, in a snapshot. */
export function treeOf(roots, table = procTable()) {
  const kids = new Map();
  for (const [pid, { ppid }] of table) (kids.get(ppid) ?? kids.set(ppid, []).get(ppid)).push(pid);
  const out = new Set();
  const stack = [...roots].filter((p) => table.has(p));
  while (stack.length) {
    const p = stack.pop();
    if (out.has(p)) continue;
    out.add(p);
    stack.push(...(kids.get(p) ?? []));
  }
  return out;
}

/** CPU seconds of a set of pids in a snapshot. */
export const cpuOf = (pids, table) => [...pids].reduce((s, p) => s + (table.get(p)?.cpu ?? 0), 0);

/** Summed PSS (MB) of a set of pids: shared pages counted once (smaps_rollup). Read once, at a case's end. */
export function pssOf(pids) {
  let kb = 0;
  for (const p of pids) {
    try {
      const m = /^Pss:\s+(\d+) kB/m.exec(readFileSync(`/proc/${p}/smaps_rollup`, "utf8"));
      if (m) kb += Number(m[1]);
    } catch {
      // gone, or not ours
    }
  }
  return Math.round(kb / 1024);
}

/** The 1-, 5- and 15-minute load averages, recorded with every case (load-independent numbers come first). */
export function load() {
  const [a, b, c] = readFileSync("/proc/loadavg", "utf8").split(" ").map(Number);
  return { load1: a, load5: b, load15: c };
}

/**
 * A meter over named process groups: `start()` takes one snapshot, `end()` another, and gives CPU-s per group
 * and the groups' PSS at the end. `groups` maps a name to a function giving that group's root pids (read at each
 * snapshot, so a browser started during the case is counted), and an optional `exclude` set of roots.
 */
export function meter(groups) {
  const snap = () => {
    const table = procTable();
    const sets = {};
    for (const [name, g] of Object.entries(groups)) {
      const ex = g.exclude ? treeOf(g.exclude(), table) : new Set();
      sets[name] = new Set([...treeOf(g.roots(), table)].filter((p) => !ex.has(p)));
    }
    return { table, sets, t: performance.now() };
  };
  let a;
  return {
    start() {
      a = snap();
      return this;
    },
    /** CPU-s per group since start (processes alive at either snapshot), PSS per group now, and the seconds between. */
    end({ pss = true } = {}) {
      const b = snap();
      const out = { cpuS: {}, pssMb: {}, wallS: +((b.t - a.t) / 1000).toFixed(3) };
      for (const name of Object.keys(groups)) {
        // A process alive at the end: its CPU then minus its CPU at the start (0 if it started during the case).
        // A process that ended during the case and wasn't reaped into one of ours is lost; the server and the
        // browser reap their own children, so their cutime keeps it.
        let s = 0;
        for (const p of b.sets[name]) s += (b.table.get(p)?.cpu ?? 0) - (a.sets[name].has(p) ? a.table.get(p)?.cpu ?? 0 : 0);
        out.cpuS[name] = +s.toFixed(2);
        if (pss) out.pssMb[name] = pssOf(b.sets[name]);
      }
      return out;
    },
  };
}

/** The direct children of `pid` whose command line matches `re` (e.g. the browser Playwright started, not the server). */
export function childrenMatching(pid, re) {
  let kids = [];
  try {
    kids = readdirSync(`/proc/${pid}/task`).flatMap((t) => readFileSync(`/proc/${pid}/task/${t}/children`, "utf8").trim().split(/\s+/).filter(Boolean).map(Number));
  } catch {
    for (const [p, { ppid }] of procTable()) if (ppid === pid) kids.push(p);
  }
  return kids.filter((p) => {
    try {
      return re.test(readFileSync(`/proc/${p}/cmdline`, "utf8"));
    } catch {
      return false;
    }
  });
}
