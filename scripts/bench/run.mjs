#!/usr/bin/env node
// The standing benchmark (batch 41 b1, Q0052): Qixi against KiCad and FreeCAD on this machine, one command.
//
//   node scripts/bench/run.mjs [<case|group> …] [--kb <folder>] [--out <file.json>] [--md <file.md>]
//        [--repo <checkout>] [--runs N] [--port N] [--build] [--headed] [--list]
//
// - A throwaway Qixi server per case (built pages, a throwaway config, a spare port from --port, default 5930) over
//   a COPY of the knowledge base (--kb, default ~/Desktop/Qixi; copied with `cp -a` into a temp folder, never
//   opened in place). Never 5173, never a real folder, never Ben's KiCad / FreeCAD settings.
// - --repo: the checkout whose server, pages and CLI are measured (default this one). Its pages must be built
//   (`--build` runs `pnpm --filter @qixi/server-app build:pages` there first, and `pnpm build:node` where it exists).
// - Processes are sampled at the start and end of a case only (CPU-s of the whole tree, PSS from smaps_rollup),
//   never polled; the 1-minute load is recorded with every run. Clock times only mean something under load 3
//   (docs/batch-41.md): run it inside scripts/safe-run.sh when nothing else runs, and read the load columns.
// - Output: JSON (every run, plus median / min / max) and a markdown table beside the baseline and the target
//   from targets.json (docs/batch-41.md's target table).
// See scripts/bench/README.md for the cases and what each number means.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { cpus, homedir, tmpdir, totalmem } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { haveKicadCli, haveTime, kicadCli, nodeFloor, zhinu } from "./lib/cli.mjs";
import { coldOpen, emptyKb, featureEdit, idle, latency, serverStart, warmSwitch } from "./lib/qixi.mjs";
import { freecadCases, kicadCases } from "./lib/native.mjs";

const HERE = import.meta.dirname;
const HARNESS_REPO = resolve(HERE, "../..");

const { values: opt, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    kb: { type: "string" }, out: { type: "string" }, md: { type: "string" }, repo: { type: "string" },
    runs: { type: "string" }, port: { type: "string" }, build: { type: "boolean" }, headed: { type: "boolean" },
    list: { type: "boolean" }, "keep-traces": { type: "boolean" }, "keep-tmp": { type: "boolean" }, help: { type: "boolean", short: "h" },
    settle: { type: "string" }, "idle-s": { type: "string" }, edits: { type: "string" },
  },
});

// ------------------------------------------------------------------------------------------------- the cases
// Zhinü cells are imported into the copy as my/bench-<name> (as the head-to-head did); demo/<name> opens the
// KiCad files themselves (KICAD_DEMOS_DIR, a copy of KiCad's demos).
const DESIGNS = {
  rc_filter: "fixtures/kicad/rc_filter/rc_filter.kicad_sch",
  ecc83: "ecc83/ecc83-pp.kicad_sch",
  pic_programmer: "pic_programmer/pic_programmer.kicad_sch",
  video: "video/video.kicad_sch",
};
const KICAD_DEMOS = "/usr/share/kicad/demos";
const cell = (n) => `my/bench-${n}`;

/** id → { what, run(ctx) → one run's record }. Ids with a ":" take their target from the id. */
const CASES = {
  "server-start": { what: "Server: process start → port", run: (c) => serverStart(c) },
  "zhinu-empty": { what: "Zhinü: start, empty workspace, until connected", run: (c) => coldOpen(c, { app: "zhinu", target: "", kb: emptyKb(c.tmp) }) },
  "niulang-empty": { what: "Niulang: start, empty workspace, until connected", run: (c) => coldOpen(c, { app: "niulang", target: "", kb: emptyKb(c.tmp) }) },
  "zhinu-open:my/bench-rc_filter": { what: "Zhinü: open rc_filter, cold", run: (c) => coldOpen(c, { app: "zhinu", target: cell("rc_filter") }) },
  "zhinu-open:my/bench-ecc83": { what: "Zhinü: open ecc83, cold", run: (c) => coldOpen(c, { app: "zhinu", target: cell("ecc83") }) },
  "zhinu-open:my/bench-video": { what: "Zhinü: open video (big), cold", run: (c) => coldOpen(c, { app: "zhinu", target: cell("video") }) },
  "zhinu-open:demo/ecc83": { what: "Zhinü: open ecc83 from its .kicad_sch, cold", run: (c) => coldOpen(c, { app: "zhinu", target: "demo/ecc83" }) },
  "zhinu-switch:my/bench-rc_filter>my/bench-ecc83": { what: "Zhinü: warm switch rc_filter → ecc83", run: (c) => warmSwitch(c, { app: "zhinu", from: cell("rc_filter"), to: cell("ecc83") }) },
  "zhinu-switch:demo/ecc83>demo/video": { what: "Zhinü: warm switch, KiCad files demo/ecc83 → demo/video", run: (c) => warmSwitch(c, { app: "zhinu", from: "demo/ecc83", to: "demo/video" }) },
  "niulang-open:ecc83-enclosure": { what: "Niulang: open ecc83-enclosure, cold", run: (c) => coldOpen(c, { app: "niulang", target: "ecc83-enclosure" }) },
  "niulang-open:ecc83-in-enclosure": { what: "Niulang: open ecc83-in-enclosure, cold", run: (c) => coldOpen(c, { app: "niulang", target: "ecc83-in-enclosure" }) },
  "niulang-open:parts-tps-24-360w": { what: "Niulang: open parts-tps-24-360w, cold", run: (c) => coldOpen(c, { app: "niulang", target: "parts-tps-24-360w" }) },
  "niulang-open:scissor-test-assembly": { what: "Niulang: open scissor-test-assembly, cold", run: (c) => coldOpen(c, { app: "niulang", target: "scissor-test-assembly" }) },
  "niulang-reload:ecc83-enclosure": { what: "Niulang: warm reload, ecc83-enclosure", run: (c) => warmSwitch(c, { app: "niulang", from: "ecc83-enclosure", to: "reload" }) },
  "niulang-reload:ecc83-in-enclosure": { what: "Niulang: warm reload, ecc83-in-enclosure", run: (c) => warmSwitch(c, { app: "niulang", from: "ecc83-in-enclosure", to: "reload" }) },
  "niulang-switch:ecc83-enclosure>ecc83-in-enclosure": { what: "Niulang: warm switch enclosure → assembly", run: (c) => warmSwitch(c, { app: "niulang", from: "ecc83-enclosure", to: "ecc83-in-enclosure" }) },
  "niulang-switch:ecc83-in-enclosure>ecc83-enclosure": { what: "Niulang: warm switch assembly → enclosure", run: (c) => warmSwitch(c, { app: "niulang", from: "ecc83-in-enclosure", to: "ecc83-enclosure" }) },
  "niulang-edit:page": { what: "Niulang: feature edit with the page open (floss-pick fillet)", run: (c) => featureEdit(c, { item: "floss-pick", feature: "floss-pick-fillet-7", values: [0.35, 0.4], page: true }) },
  "niulang-edit:nopage": { what: "Niulang: feature edit, no page (floss-pick fillet)", run: (c) => featureEdit(c, { item: "floss-pick", feature: "floss-pick-fillet-7", values: [0.35, 0.4], page: false }) },
  "latency:niulang:ecc83-enclosure": { what: "Niulang open, 100 ms added per round trip (warm server)", run: (c) => latency(c, { app: "niulang", target: "ecc83-enclosure" }) },
  "latency:niulang:ecc83-in-enclosure": { what: "Niulang assembly open, 100 ms added per round trip (warm server)", run: (c) => latency(c, { app: "niulang", target: "ecc83-in-enclosure" }) },
  "latency:zhinu:my/bench-ecc83": { what: "Zhinü open ecc83, 100 ms added per round trip (warm server)", run: (c) => latency(c, { app: "zhinu", target: cell("ecc83") }) },
  "idle:zhinu": { what: "Zhinü page at rest (ecc83 open)", run: (c) => idle(c, { app: "zhinu", target: cell("ecc83") }) },
  "idle:niulang": { what: "Niulang page at rest (ecc83-enclosure open)", run: (c) => idle(c, { app: "niulang", target: "ecc83-enclosure" }) },
  "cli:node": { what: "`node -e 0` (the floor)", run: (c) => nodeFloor(c) },
  "cli:usage": { what: "CLI: `zhinu` doing nothing (usage)", run: (c) => zhinu(c, []) },
  "cli:netlist:rc_filter": { what: "CLI: netlist rc_filter (cell)", run: (c) => zhinu(c, ["netlist", join(c.kb, "projects", cell("rc_filter"))]) },
  "cli:netlist:video": { what: "CLI: netlist video (cell)", run: (c) => zhinu(c, ["netlist", join(c.kb, "projects", cell("video"))]) },
  "cli:fab:video": { what: "CLI: Gerbers + drill, video", run: (c) => zhinu(c, ["fab", "write", join(c.demos, "video/video.kicad_pcb"), join(c.tmp, `fab-${Date.now()}`)]) },
  "kicad-cli:netlist:rc_filter": { what: "kicad-cli netlist rc_filter", needs: "kicad", run: (c) => kicadCli(c, ["sch", "export", "netlist", "-o", join(c.tmp, "rc.net"), resolve(c.repo, DESIGNS.rc_filter)]) },
  "kicad-cli:netlist:video": { what: "kicad-cli netlist video", needs: "kicad", run: (c) => kicadCli(c, ["sch", "export", "netlist", "-o", join(c.tmp, "video.net"), join(c.demos, DESIGNS.video)]) },
  ...kicadCases,
  ...freecadCases,
};

const GROUPS = {
  // What later items re-run after a change: quick, and every row of the target table that has a Qixi number.
  core: ["server-start", "zhinu-empty", "niulang-empty", "zhinu-open:my/bench-ecc83", "zhinu-switch:my/bench-rc_filter>my/bench-ecc83", "niulang-open:ecc83-enclosure", "niulang-reload:ecc83-enclosure", "idle:zhinu", "idle:niulang", "cli:usage"],
  qixi: Object.keys(CASES).filter((k) => !CASES[k].needs && !k.startsWith("kicad") && !k.startsWith("freecad")),
  kicad: Object.keys(CASES).filter((k) => CASES[k].needs === "kicad"),
  freecad: Object.keys(CASES).filter((k) => CASES[k].needs === "freecad"),
  latency: Object.keys(CASES).filter((k) => k.startsWith("latency:")),
};
GROUPS.all = [...GROUPS.qixi, ...GROUPS.kicad, ...GROUPS.freecad];

if (opt.help || opt.list) {
  console.log("Cases:");
  for (const [k, v] of Object.entries(CASES)) console.log(`  ${k.padEnd(52)} ${v.what}${v.needs ? ` (needs ${v.needs})` : ""}`);
  console.log("\nGroups:");
  for (const [k, v] of Object.entries(GROUPS)) console.log(`  ${k.padEnd(10)} ${v.length} cases`);
  process.exit(0);
}

const wanted = (positionals.length ? positionals : ["core"]).flatMap((p) => GROUPS[p] ?? (CASES[p] ? [p] : (() => { throw new Error(`bench: no case or group "${p}" (--list)`); })()));
const ids = [...new Set(wanted)];
const runsOf = (id) => Number(opt.runs ?? (id.startsWith("cli") || id.startsWith("kicad-cli") ? 5 : 3));

// ----------------------------------------------------------------------------------------------- the context
const repo = resolve(opt.repo ?? HARNESS_REPO);
const realKb = resolve(homedir(), "Desktop/Qixi");
const kbSrc = resolve(opt.kb ?? realKb);
const tmp = mkdtempSync(join(tmpdir(), "qixi-bench-"));
const git = (...a) => { try { return execFileSync("git", ["-C", repo, ...a], { encoding: "utf8" }).trim(); } catch { return ""; } };

function setup() {
  if (opt.build) {
    console.error(`bench: building the pages in ${repo}`);
    execFileSync("pnpm", ["--filter", "@qixi/server-app", "build:pages"], { cwd: repo, stdio: "inherit" });
    // s1's pre-built Node bundle (Q0053), what an installed Qixi and Ben's own run; older checkouts have none.
    if (existsSync(join(repo, "apps/qixi/src/build-node.ts"))) execFileSync("pnpm", ["build:node"], { cwd: repo, stdio: "inherit" });
  }
  // Throwaway settings for everything the server or a tool might write (f1: kicad-cli writes its config).
  const env = {
    ZHINU_CONFIG_DIR: join(tmp, "config/zhinu"), XDG_CONFIG_HOME: join(tmp, "config"), XDG_CACHE_HOME: join(tmp, "cache"),
    KICAD_CONFIG_HOME: join(tmp, "config/kicad"), FREECAD_USER_HOME: join(tmp, "freecad"), ZHINU_FEATURES: "all",
    KICAD_DEMOS_DIR: join(tmp, "demos"),
  };
  for (const d of [env.ZHINU_CONFIG_DIR, env.KICAD_CONFIG_HOME, env.XDG_CACHE_HOME, env.FREECAD_USER_HOME]) mkdirSync(d, { recursive: true });
  delete process.env.ZHINU_KB;
  delete process.env.ZHINU_WORKSPACE;
  delete process.env.QIXI_PORT;
  // KiCad's demos, copied: opening a .kicad_sch must never write beside the installed one.
  if (existsSync(KICAD_DEMOS)) for (const d of ["ecc83", "video", "pic_programmer"]) if (existsSync(join(KICAD_DEMOS, d))) cpSync(join(KICAD_DEMOS, d), join(env.KICAD_DEMOS_DIR, d), { recursive: true });
  // The knowledge base: always a copy.
  const kb = join(tmp, "kb");
  console.error(`bench: copying ${kbSrc} → ${kb}`);
  execFileSync("cp", ["-a", kbSrc, kb]);
  const ctx = {
    repo, tmp, kb, env, demos: env.KICAD_DEMOS_DIR, port: Number(opt.port ?? 5930), headed: !!opt.headed, keepTraces: !!opt["keep-traces"],
    settleMs: Number(opt.settle ?? 3000), idleS: Number(opt["idle-s"] ?? 5), edits: Number(opt.edits ?? 5),
  };
  // The Zhinü cells the cases open, imported with the measured checkout's own CLI (skipped when already there).
  if (ids.some((i) => i.includes("my/bench-") || i.startsWith("cli:netlist") || i === "idle:zhinu"))
    for (const [n, f] of Object.entries(DESIGNS)) {
      // A cell keeps its schematic in <cell>/views/schematic (the knowledge base's cell layout); `zhinu import`
      // writes Zhinü's own format into the folder it's given.
      const out = join(kb, "projects", cell(n), "views/schematic");
      if (existsSync(join(out, "schematic.jsonl"))) continue;
      const src = n === "rc_filter" ? resolve(repo, f) : join(ctx.demos, f);
      if (!existsSync(src)) { console.error(`bench: no ${src}; cases on ${cell(n)} will fail`); continue; }
      execFileSync(process.execPath, [join(repo, "packages/cli/src/main.ts"), "import", src, out, "--actor", "Bench"], { cwd: repo, env: { ...process.env, ...env }, stdio: ["ignore", "ignore", "inherit"] });
    }
  return ctx;
}

// --------------------------------------------------------------------------------------------------- summary
const NUM = (v) => typeof v === "number" && Number.isFinite(v);
function stats(runs) {
  const keys = [...new Set(runs.flatMap((r) => Object.keys(r)))].filter((k) => runs.every((r) => r[k] === undefined || NUM(r[k])) && runs.some((r) => NUM(r[k])));
  const out = { median: {}, min: {}, max: {} };
  for (const k of keys) {
    const v = runs.map((r) => r[k]).filter(NUM).sort((a, b) => a - b);
    out.median[k] = v.length % 2 ? v[(v.length - 1) / 2] : +((v[v.length / 2 - 1] + v[v.length / 2]) / 2).toFixed(3);
    out.min[k] = v[0];
    out.max[k] = v.at(-1);
  }
  return out;
}

const TARGETS = JSON.parse(readFileSync(join(HERE, "targets.json"), "utf8"));

/** One cell of the markdown table: the case's key numbers, median [min–max] where it varies. */
function headline(id, s) {
  const m = s.median, f = (k, unit = "", d = 2) => {
    if (!NUM(m[k])) return undefined;
    // " s": a value in ms shown in seconds; "s": a value already in seconds.
    const fmt = (v) => (unit === " s" ? (v / 1000).toFixed(d) : unit === "s" ? v.toFixed(d) : Number.isInteger(v) ? String(v) : v.toFixed(d));
    return `${fmt(m[k])}${s.min[k] !== s.max[k] ? ` [${fmt(s.min[k])}–${fmt(s.max[k])}]` : ""}${unit === "s" ? " s" : unit}`;
  };
  const parts = [];
  if (NUM(m.portMs) && id === "server-start") parts.push(`port ${f("portMs", " s")}`);
  if (NUM(m.pageMs) && !id.startsWith("latency")) parts.push(`ready ${f("readyMs", " s")} (page ${f("pageMs", " s")})`);
  else if (NUM(m.readyMs)) parts.push(f("readyMs", " s"));
  if (id.startsWith("latency")) parts.push(`page ${f("pageMs", " s")}, without delay ${f("pageMsNoDelay", " s")}, delay costs ${f("extraMs", " s")}; ${f("delayedRpcs")} RPCs, ${f("delayedWaves")} waves`);
  if (NUM(m.replyMs)) parts.push(`reply ${f("replyMs", " s")}${NUM(m.shownMs) ? `, shown ${f("shownMs", " s")}` : ""}`);
  if (NUM(m.wallS)) parts.push(`${f("wallS", "s")}`);
  if (NUM(m.serverCpuS) || NUM(m.browserCpuS)) parts.push(`${[f("serverCpuS"), f("browserCpuS")].filter(Boolean).join(" + ")} CPU-s`);
  if (NUM(m.cpuS)) parts.push(`${f("cpuS")} CPU-s`);
  if (NUM(m.serverPssMb) && !id.startsWith("niulang-edit")) parts.push(`${[f("serverPssMb", "", 0), f("browserPssMb", "", 0)].filter(Boolean).join(" + ")} MB PSS`);
  if (NUM(m.peakRssMb)) parts.push(`${f("peakRssMb", "", 0)} MB peak RSS`);
  if (NUM(m.browserCores)) parts.push(`browser ${f("browserCores", "", 3)} + server ${f("serverCores", "", 3)} cores`);
  if (NUM(m.rpcs) && !id.startsWith("latency")) parts.push(`${f("rpcs")} RPCs${NUM(m.waves) ? ` / ${f("waves")} waves` : ""}${NUM(m.rpcReplyBytes) ? ` / ${Math.round(m.rpcReplyBytes / 1024)} KB` : ""}`);
  if (NUM(m.httpBytes)) parts.push(`${f("httpRequests")} req / ${(m.httpBytes / 1e6).toFixed(2)} MB`);
  // Any other timings a case reports (in-process ms of KiCad's or FreeCAD's own work).
  const shown = new Set(["portMs", "readyMs", "pageMs", "pageMsNoDelay", "extraMs", "replyMs", "shownMs", "delayMs"]);
  for (const k of Object.keys(m)) if (/Ms$/.test(k) && !shown.has(k)) parts.push(`${k.replace(/Ms$/, "")} ${f(k, " s")}`);
  for (const k of ["faces", "filletEdges", "volume"]) if (NUM(m[k])) parts.push(`${k} ${f(k)}`);
  if (NUM(m.pssMb)) parts.push(`${f("pssMb", "", 0)} MB PSS`);
  if (NUM(m.load1)) parts.push(s.min.load1 === s.max.load1 ? `load ${s.min.load1}` : `load ${s.min.load1}–${s.max.load1}`);
  return parts.join(" · ");
}

function markdown(res) {
  const lines = [
    `# Benchmark run ${res.meta.date}`,
    "",
    `- Checkout: \`${res.meta.repo}\` at ${res.meta.commit}${res.meta.dirty ? " (uncommitted changes)" : ""}; harness ${res.meta.harness}`,
    `- Machine: ${res.meta.cpu}, ${res.meta.memGb} GB; Node ${res.meta.node}; knowledge base: a copy of \`${res.meta.kb}\``,
    "- Medians [min–max] of the runs; CPU-s = server + browser tree (or the one process); PSS at the end of the case. Load-independent numbers first; clock times next to the 1-minute load.",
    "",
    "| Case | Runs | Result | Baseline (docs/batch-41.md) | Target |",
    "|---|---|---|---|---|",
  ];
  for (const [id, c] of Object.entries(res.cases)) {
    const t = TARGETS[id] ?? {};
    lines.push(`| ${CASES[id]?.what ?? id} | ${c.skipped ? "skipped" : c.runs.length} | ${c.skipped ? c.skipped : c.error ? `error: ${c.error.split("\n")[0]}` : headline(id, c)} | ${t.baseline ?? ""} | ${t.target ?? ""} |`);
  }
  return lines.join("\n") + "\n";
}

// ------------------------------------------------------------------------------------------------------- run
const ctx = setup();
const res = {
  meta: {
    date: new Date().toISOString(), repo, commit: git("rev-parse", "--short=8", "HEAD"), dirty: !!git("status", "--porcelain", "--untracked-files=no"),
    harness: execFileSync("git", ["-C", HARNESS_REPO, "rev-parse", "--short=8", "HEAD"], { encoding: "utf8" }).trim(),
    cpu: cpus()[0]?.model, threads: cpus().length, memGb: Math.round(totalmem() / 2 ** 30), node: process.version, kb: kbSrc === realKb ? "~/Desktop/Qixi" : kbSrc, cases: ids,
  },
  cases: {},
};
const needOk = { kicad: haveKicadCli(), time: haveTime() };
try {
  for (const id of ids) {
    const c = CASES[id];
    if (c.needs && c.available && !(await c.available(ctx))) {
      res.cases[id] = { skipped: `${c.needs} not installed`, runs: [] };
      continue;
    }
    if (c.needs === "kicad" && !c.available && !needOk.kicad) {
      res.cases[id] = { skipped: "kicad-cli not installed", runs: [] };
      continue;
    }
    if ((id.startsWith("cli") || id.startsWith("kicad-cli")) && !needOk.time) {
      res.cases[id] = { skipped: "/usr/bin/time (GNU time) not installed", runs: [] };
      continue;
    }
    const runs = [];
    let error;
    for (let i = 0; i < runsOf(id); i++) {
      try {
        const r = await c.run(ctx);
        runs.push(r);
        console.error(`bench: ${id} run ${i + 1}: ${JSON.stringify(Object.fromEntries(Object.entries(r).filter(([k, v]) => k !== "methods" && k !== "trace" && v !== undefined)))}`);
      } catch (e) {
        error = String(e?.stack ?? e);
        console.error(`bench: ${id} run ${i + 1} failed: ${error}`);
        break;
      }
    }
    res.cases[id] = { runs, ...stats(runs), ...(error ? { error } : {}) };
  }
} finally {
  const out = resolve(opt.out ?? join(process.cwd(), `bench-${res.meta.date.slice(0, 16).replace(/:/g, "")}.json`));
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(res, null, 1) + "\n");
  const md = markdown(res);
  writeFileSync(opt.md ? resolve(opt.md) : out.replace(/\.json$/, "") + ".md", md);
  console.log(md);
  console.error(`bench: wrote ${out}`);
  if (!opt["keep-tmp"]) rmSync(tmp, { recursive: true, force: true });
  else console.error(`bench: kept ${tmp}`);
}
