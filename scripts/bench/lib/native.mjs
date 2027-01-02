// KiCad and FreeCAD cases (batch 41 b1): the other side of the target table, on this machine. Optional: a case
// is skipped when its tool isn't installed. Every run gets throwaway settings (KICAD_CONFIG_HOME, XDG_CONFIG_HOME,
// FREECAD_USER_HOME in the run's temp folder), and no case sends keystrokes or clicks to any window: KiCad is
// driven by kicad-cli and its Python scripting, FreeCAD by a macro it runs itself.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { kicadCli, timed } from "./cli.mjs";
import { load, meter } from "./proc.mjs";

const HERE = import.meta.dirname;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const has = (cmd) => spawnSync("bash", ["-c", `command -v ${cmd}`]).status === 0;

// ------------------------------------------------------------------------------------------------------ KiCad
const havePcbnew = () => has("python3") && spawnSync("python3", ["-c", "import importlib.util,sys; sys.exit(0 if importlib.util.find_spec('pcbnew') else 1)"]).status === 0;

/**
 * KiCad's warm switch, by its own scripting (never keystrokes; the head-to-head's keys landed in another window).
 * eeschema can't be driven this way in KiCad 9: its IPC API registers one schematic command, GetOpenDocuments
 * (eeschema/api/api_handler_sch.cpp, API_HANDLER_SCH::API_HANDLER_SCH, 9.0.8), and has no command to open a file;
 * eeschema has no Python scripting; its cross-probe socket (eeschema/cross-probing.cpp,
 * SCH_EDIT_FRAME::ExecuteRemoteCommand) takes $NET / $PART / $CLEAR selections only. So the warm schematic switch
 * stays unmeasured (b1 report), and this case gives the nearest thing KiCad's scripting allows: pcbnew loading one
 * board, then another, in one running Python process (pcbnew.LoadBoard), each load timed in-process.
 */
function pcbnewWarm(ctx) {
  const py = join(ctx.tmp, "pcbnew-warm.py");
  writeFileSync(py, readFileSync(join(HERE, "kicad-pcbnew-warm.py"), "utf8"));
  const boards = ["ecc83/ecc83-pp.kicad_pcb", "video/video.kicad_pcb", "ecc83/ecc83-pp.kicad_pcb", "video/video.kicad_pcb"].map((b) => join(ctx.demos, b));
  const l = load();
  const r = spawnSync("python3", [py, ...boards], { encoding: "utf8", env: { ...process.env, KICAD_CONFIG_HOME: ctx.env.KICAD_CONFIG_HOME, XDG_CONFIG_HOME: ctx.env.XDG_CONFIG_HOME, HOME: process.env.HOME }, cwd: ctx.tmp });
  if (r.status) throw new Error(`pcbnew script failed: ${r.stderr.slice(-600)}`);
  const ms = JSON.parse(r.stdout.trim().split("\n").at(-1));
  // ms: [import, first ecc83 (cold), video, ecc83 (warm), video (warm)]
  return { ...l, importMs: ms[0], firstLoadMs: ms[1], videoColdMs: ms[2], ecc83WarmMs: ms[3], videoWarmMs: ms[4] };
}

export const kicadCases = {
  "kicad-cli:fab:video": {
    what: "kicad-cli Gerbers + drill, video",
    needs: "kicad",
    run: (c) => {
      const out = mkdtempSync(join(c.tmp, "kfab-"));
      const pcb = join(c.demos, "video/video.kicad_pcb");
      return timed("bash", ["-c", `kicad-cli pcb export gerbers -o "${out}/" "${pcb}" >/dev/null && kicad-cli pcb export drill -o "${out}/" "${pcb}" >/dev/null`], { env: { KICAD_CONFIG_HOME: c.env.KICAD_CONFIG_HOME, XDG_CONFIG_HOME: c.env.XDG_CONFIG_HOME }, cwd: c.tmp, tmp: c.tmp });
    },
  },
  "kicad:pcbnew-warm-load": {
    what: "KiCad (pcbnew scripting): load a board in a running process, ecc83 → video",
    needs: "kicad",
    available: () => havePcbnew(),
    run: (c) => pcbnewWarm(c),
  },
};
export { kicadCli };

// ---------------------------------------------------------------------------------------------------- FreeCAD
// FreeCAD 1.1 here is the Flathub build. Its macro writes epoch times and results to a file, then waits for a
// "quit" file, so the harness reads CPU-s and PSS of the whole tree while FreeCAD is still up, once.
const FLATPAK_ID = "org.freecad.FreeCAD";
function freecadCmd() {
  if (has("flatpak") && spawnSync("flatpak", ["info", FLATPAK_ID], { stdio: "ignore" }).status === 0) return "flatpak";
  if (has("freecad")) return "freecad";
  if (has("FreeCAD")) return "FreeCAD";
  return undefined;
}

/** The STEPs the FreeCAD cases open, in the knowledge base copy (the same files Niulang opens). */
export const FREECAD_FILES = {
  enclosure: ["projects/ecc83-pp/ecc83-enclosure.cell/views/3d/imported/base.step", "projects/ecc83-pp/ecc83-enclosure.cell/views/3d/imported/lid.step"],
  tps: ["projects/model-library-pilot/tps-24-360w-3d.cell/views/3d/derived/tps-24-360w-3d-body.step"],
};

/**
 * One FreeCAD GUI run of macro `kind` ("start" | "open" | "edit"): from process start until the macro has done
 * its work and the view has been redrawn (Gui.updateGui()), then CPU-s and PSS of the tree at that moment.
 */
async function freecadRun(ctx, kind, files = []) {
  const how = freecadCmd();
  const dir = mkdtempSync(join(ctx.tmp, "fc-"));
  const out = join(dir, "out.json"), quit = join(dir, "quit");
  const macro = join(dir, "bench.FCMacro");
  writeFileSync(macro, readFileSync(join(HERE, "freecad-bench.py"), "utf8"));
  writeFileSync(join(dir, "args.json"), JSON.stringify({ kind, files: files.map((f) => join(ctx.kb, f)), out, quit, edits: ctx.edits }));
  const env = { ...process.env, FREECAD_USER_HOME: join(dir, "home"), BENCH_ARGS: join(dir, "args.json") };
  const [cmd, args] = how === "flatpak"
    ? ["flatpak", ["run", `--env=FREECAD_USER_HOME=${env.FREECAD_USER_HOME}`, `--env=BENCH_ARGS=${env.BENCH_ARGS}`, `--filesystem=${ctx.tmp}`, FLATPAK_ID, macro]]
    : [how, [macro]];
  const l = load();
  const t0 = Date.now();
  const child = spawn(cmd, args, { env, stdio: "ignore" });
  const m = meter({ freecad: { roots: () => [child.pid] } }).start();
  try {
    const deadline = Date.now() + 240_000;
    while (!existsSync(out)) {
      if (child.exitCode !== null) throw new Error(`FreeCAD exited (${child.exitCode}) before the macro finished`);
      if (Date.now() > deadline) throw new Error("FreeCAD: no result after 240 s");
      await sleep(200); // a file check, not a /proc read: FreeCAD isn't sampled while it works
    }
    const w = m.end();
    const r = JSON.parse(readFileSync(out, "utf8"));
    if (r.error) throw new Error(`FreeCAD macro: ${r.error}`);
    return { ...l, macroStartMs: Math.round(r.macroStart * 1000 - t0), doneMs: Math.round(r.done * 1000 - t0), cpuS: w.cpuS.freecad, pssMb: w.pssMb.freecad, ...r.measures };
  } finally {
    writeFileSync(quit, "");
    await Promise.race([new Promise((r) => child.once("exit", r)), sleep(15_000)]);
    if (child.exitCode === null) {
      child.kill("SIGTERM");
      await sleep(2000);
    }
    // flatpak's bwrap may outlive `flatpak run`; stop what we started, by the instance's own name.
    if (how === "flatpak") spawnSync("flatpak", ["kill", FLATPAK_ID], { stdio: "ignore" });
  }
}

const fcAvailable = () => !!freecadCmd() && !!process.env.DISPLAY;
export const freecadCases = {
  "freecad:start-empty": { what: "FreeCAD GUI: start until a macro runs, empty", needs: "freecad", available: fcAvailable, run: (c) => freecadRun(c, "start") },
  "freecad:open-enclosure": { what: "FreeCAD GUI: start and open the ecc83 enclosure STEPs (base + lid), drawn", needs: "freecad", available: fcAvailable, run: (c) => freecadRun(c, "open", FREECAD_FILES.enclosure) },
  "freecad:open-tps": { what: "FreeCAD GUI: start and open the tps-24-360w STEP (5.2 MB), drawn; then a warm re-open", needs: "freecad", available: fcAvailable, run: (c) => freecadRun(c, "open", FREECAD_FILES.tps) },
  "freecad:gui-edit": { what: "FreeCAD GUI: feature edit by macro (the test bracket's fillet radius), recompute + redraw", needs: "freecad", available: fcAvailable, run: (c) => freecadRun(c, "edit") },
};

/** Is KiCad installed at all (for the README / skip messages). */
export const kicadInstalled = () => has("kicad-cli");
export { execFileSync };
