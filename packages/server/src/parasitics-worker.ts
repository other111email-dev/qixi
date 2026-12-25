/**
 * Works out one net's resistance, inductance and capacitance (D0535) in a process of its own, so a large pour can't
 * hold up the session and Stop ends it: `node parasitics-worker.ts <folder>`, which holds `input.json`; the answer is
 * written to `result.json` there. The two field solvers run in the same folder, one at a time, at low priority.
 */
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { availableParallelism, setPriority, totalmem } from "node:os";
import { join } from "node:path";
import {
  type Answer, boardStack, capacitanceError, capacitanceOf, capacitanceSetup, collectDrcItems, copperKey, INDUCTANCE_HZ, inductanceBetween, inductanceSetup, migrateLayout, netCopper, netResistance,
  type NetParasitics, panelArgs, planeAreas, readBars, readPanels, writeBars, writePanels, COPPER_SIGMA, PLATING_NM, unfilled,
} from "@zhinu/board";
import { GET_FASTERCAP, GET_FASTERHENRY, type SolverPrograms } from "./parasitics-programs.ts";

export interface WorkerInput { db: unknown; net: string; er?: number; programs: SolverPrograms; /** The pours are known to be as new as the layout. */ poursKnown?: boolean }
export type WorkerResult = Omit<NetParasitics, "prov">;

/** The longest one run of a solver may take; the tests make it short. */
const LIMIT_MS = Number(process.env["ZHINU_PARASITICS_LIMIT_MS"]) || 5 * 60_000;
let child: ReturnType<typeof spawn> | undefined;
// Stopped by the job runner: what runs goes too.
for (const s of ["SIGTERM", "SIGINT"] as const) process.on(s, () => {
  child?.kill("SIGKILL");
  process.exit(143);
});
process.on("exit", () => child?.kill("SIGKILL"));

/** The most memory a solver may take, KiB: FasterCap took up to about 1 GB on the largest nets, and a small server must go on. */
const MEMORY = Math.round(Math.min(3 * 2 ** 30, 0.6 * totalmem()) / 1024);

/** Runs a solver and gives what it printed. FasterCap also complains on stderr about a missing window: only its end is kept. */
function solve(cmd: string, args: string[], cwd: string): Promise<string> {
  return new Promise((done, fail) => {
    // No core dump when it crashes: each is some 40 MB on the person's disk.
    const [file, argv] = process.platform === "win32" ? [cmd, args] : ["/bin/sh", ["-c", `ulimit -c 0; ulimit -d ${MEMORY} 2>/dev/null; exec "$@"`, "sh", cmd, ...args]];
    const p = (child = spawn(file, argv, { cwd, stdio: ["ignore", "pipe", "pipe"], windowsHide: true, env: { ...process.env, OMP_NUM_THREADS: String(Math.max(1, Math.floor(availableParallelism() / 2))) } }));
    let out = "", err = "", late = false;
    p.stdout!.setEncoding("utf8").on("data", (t: string) => (out += t));
    p.stderr!.setEncoding("utf8").on("data", (t: string) => (err = (err + t).slice(-2000)));
    const timer = setTimeout(() => { late = true; p.kill("SIGKILL"); }, LIMIT_MS);
    p.on("error", (e) => { clearTimeout(timer); fail(e); });
    p.on("close", (code, signal) => {
      clearTimeout(timer);
      child = undefined;
      if (late) fail(new Error(`it didn't end within ${LIMIT_MS < 60_000 ? `${LIMIT_MS / 1000} seconds` : `${LIMIT_MS / 60_000} minutes`} and was stopped`));
      else if (signal) fail(new Error(`it crashed (${signal})`));
      else if (code) fail(new Error(err.trim().split("\n").at(-1) || out.trim().split("\n").at(-1) || `the program ended with ${code}`));
      else done(out);
    });
  });
}
const words = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function workOut(input: WorkerInput, dir: string): Promise<WorkerResult> {
  const began = performance.now();
  const db = migrateLayout(input.db as never);
  const stack = boardStack(db.technology, input.er), items = collectDrcItems(db), { net, programs } = input;
  const used = ["Zhinü"];
  const assumptions = [
    `Copper at 20 °C, ${COPPER_SIGMA / 1e6} MS/m (IEC 60028); in a hole's wall ${PLATING_NM / 1000} µm of it (JLCPCB's average).`,
    "Each pad and each via is one point: the solder and the part's lead, or the hole's wall, spread the current over it.",
  ];
  const copper = netCopper(items, stack, net);
  const resistance = netResistance(items, stack, net);
  if (!("why" in resistance)) assumptions.push(`Resistance: from the outline of the net's copper on each layer, worked out twice, once always too low and once always too high; what is shown is within ${Math.max(0.1, Math.ceil(resistance.within * 10) / 10)} % of the exact value for that outline.`);
  const zones = items.some((i) => i.kind === "zone"), empty = unfilled(db);
  if (zones && !input.poursKnown) assumptions.push("The pours are taken as they were last filled. Zhinü hasn't filled them since the layout was opened, so it can't tell whether they are up to date.");
  if (empty.length) assumptions.push(`Drawn but not filled, so not counted: the pour of ${empty.join("; ")}.`);

  let inductance: NetParasitics["inductance"];
  const setup = inductanceSetup(copper, stack, planeAreas(items, net), resistance);
  if ("why" in setup) inductance = setup;
  else if (!programs.fasterhenry) inductance = { why: GET_FASTERHENRY };
  else try {
    const file = join(dir, "bars.inp");
    writeFileSync(file, writeBars(setup.problem, INDUCTANCE_HZ));
    const r = readBars(await solve(programs.fasterhenry.cmd, ["run", file], dir), setup.problem.ports.length);
    inductance = { pins: setup.pins, henries: inductanceBetween(r, setup.pins), hz: INDUCTANCE_HZ, planes: setup.planes.map(({ layer, plane, covered }) => ({ layer, plane, covered })) };
    used.push(`fasterhenry ${programs.fasterhenry.version}`);
    assumptions.push(`Inductance: the current comes back in ${[...new Set(setup.planes.map((p) => `${p.plane} (${p.nets.join(", ")}) under or over ${p.layer}`))].join(" and ")}, taken as one unbroken, perfect plane; at ${INDUCTANCE_HZ / 1e6} MHz. Within 2 % of published values for straight tracks and half circles over such a plane, worked out this same way.`);
    for (const p of setup.planes) if (p.covered < 0.995) assumptions.push(`The plane isn't whole along this net: ${p.plane} has a slot, a hole or its edge under or beside ${Math.max(1, Math.round((1 - p.covered) * 100))} % of the track on ${p.layer}. The current has to go around it, so the real inductance is higher than the number says.`);
  } catch (e) {
    inductance = { why: `the calculation failed, so there is no value. fasterhenry: ${words(e)}` };
  }

  const parts = capacitanceSetup(items, stack, net);
  const capacitance: Answer<object> = await (async () => {
    if ("why" in parts) return parts;
    if (!programs.fastercap) return { why: GET_FASTERCAP };
    try {
      const got: { nets: string[]; rest: boolean; c: number[][]; apart: number[][] }[] = [];
      for (const [i, p] of parts.entries()) {
        const file = join(dir, `panels${i}.txt`);
        writeFileSync(file, writePanels(p.mesh.problem, p.mesh.scale));
        const r = readPanels(await solve(programs.fastercap.cmd, [file, ...panelArgs(p.mesh.problem, p.mesh.scale)], dir), p.nets.length, p.mesh.scale);
        got.push({ nets: p.nets, rest: p.rest, c: r.c, apart: r.apart });
      }
      used.push(`FasterCap ${programs.fastercap.version}`);
      const reach = Math.max(...parts.map((p) => p.reach)), c = capacitanceOf(got), error = capacitanceError(Math.max(...parts.map((p) => p.panel)));
      const pours = new Set(items.filter((i) => i.kind === "zone").map((i) => i.net));
      assumptions.push(`Capacitance: εr ${[...new Set(stack.dielectrics.map((d) => d.er))].join(" and ")}${input.er ? " (given by hand where the technology says none)" : ""}; copper farther than ${reach / 1e6} mm isn't looked at. Up to ${error.plane} % off to a plane and ${error.between} % between tracks, as checked on straight tracks against exact values with panels this fine.`);
      return { ...c, to: c.to.map((t) => ({ ...t, ...(pours.has(t.net) ? { pour: true as const } : {}) })), reach, error };
    } catch (e) {
      return { why: `the calculation failed, so there is no value. FasterCap: ${words(e)}` };
    }
  })();
  return { net, copper: copperKey(items, stack, net), programs: used, resistance, inductance, capacitance: capacitance as NetParasitics["capacitance"], assumptions, ms: Math.round(performance.now() - began) };
}

if (import.meta.main) {
  try {
    setPriority(10);
  } catch {
    /* not allowed here: as it is */
  }
  const dir = process.argv[2]!;
  workOut(JSON.parse(readFileSync(join(dir, "input.json"), "utf8")) as WorkerInput, dir).then((r) => writeFileSync(join(dir, "result.json"), JSON.stringify(r)), (e) => {
    process.stderr.write(`${words(e)}\n`);
    process.exitCode = 1;
  });
}
