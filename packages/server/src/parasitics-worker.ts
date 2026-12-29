/**
 * Works out one net's resistance, inductance and capacitance (D0535) in a process of its own, so a large pour can't
 * hold up the session and Stop ends it: `node parasitics-worker.ts <folder>`, which holds `input.json`; the answer is
 * written to `result.json` there. The two field solvers run in the same folder, one at a time, at low priority.
 */
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { availableParallelism, setPriority, totalmem } from "node:os";
import { join } from "node:path";
import { collectDrcItems, migrateLayout } from "@zhinu/board";
import { type Answer, boardStack, capacitanceCannot, capacitanceError, capacitanceOf, capacitanceSetup, copperKey, engineering, ERROR_UNKNOWN, HELD_BACK, INDUCTANCE_HZ, inductanceBetween, inductanceSetup, netCopper, netResistance, type NetParasitics, panelArgs, planeAreas, readBars, readPanels, writeBars, writePanels, COPPER_SIGMA, PLATING_NM, pourNets, poursUnfit, unfilled } from "@zhinu/board/parasitics";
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
    let out = "", err = "", late = false, much = false;
    p.stdout!.setEncoding("utf8").on("data", (t: string) => { out += t; if (out.length > MOST) (much = true, p.kill("SIGKILL")); });
    p.stderr!.setEncoding("utf8").on("data", (t: string) => (err = (err + t).slice(-2000)));
    const timer = setTimeout(() => { late = true; p.kill("SIGKILL"); }, LIMIT_MS);
    p.on("error", (e) => { clearTimeout(timer); fail(e); });
    p.on("close", (code, signal) => {
      clearTimeout(timer);
      child = undefined;
      if (late) fail(new Error(`it didn't end within ${LIMIT_MS < 60_000 ? `${LIMIT_MS / 1000} seconds` : `${LIMIT_MS / 60_000} minutes`} and was stopped`));
      else if (much) fail(new Error("it printed far more than an answer and was stopped"));
      else if (signal) fail(new Error(`it crashed (${signal})`));
      else if (code) fail(new Error(err.trim().split("\n").at(-1) || out.trim().split("\n").at(-1) || `the program ended with ${code}`));
      else done(out);
    });
  });
}
/** The most a solver may print, characters: its matrix is far smaller. */
const MOST = 50_000_000;
/** How far it is, a line of JSON for the session. */
const say = (text: string, fraction?: number) => void process.stdout.write(`${JSON.stringify({ text, ...(fraction !== undefined ? { fraction } : {}) })}\n`);
const words = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function workOut(input: WorkerInput, dir: string): Promise<WorkerResult> {
  const began = performance.now();
  const db = migrateLayout(input.db as never);
  const stack = boardStack(db.technology, input.er), items = collectDrcItems(db), { net, programs } = input;
  const used = ["Zhinü"];
  const assumptions: string[] = [
    `Copper at 20 °C, ${COPPER_SIGMA / 1e6} MS/m (IEC 60028); in a hole's wall ${PLATING_NM / 1000} µm of it (JLCPCB's average).`,
    "A pad on the outside of the board is one voltage, as solder covers it; rings and the copper on a hole's wall count as copper like the rest.",
    "The drill in the file is taken as the finished hole. Where it is the drill bit's size, a via in a plane is 2 to 3 % higher than shown.",
  ];
  // First, as it takes seconds: whether there will be a capacitance at all, so nobody waits for a "no".
  const never = capacitanceCannot(items, stack, net) ?? (programs.fastercap ? undefined : GET_FASTERCAP);
  if (!never) say("Looking at the copper around the net");
  const parts = never ? { why: never } : capacitanceSetup(items, stack, net);
  if ("why" in parts) say(`No capacitance: ${parts.why.replace(/\.$/, "")}. Working out the resistance`);
  else say("Working out the resistance, then the capacitance");
  const copper = netCopper(items, stack, net);
  const resistance = netResistance(items, stack, net);
  if (!("why" in resistance)) assumptions.push(`Resistance: from the outline of the net's copper on each layer, worked out twice, once always too low and once always too high; what is shown is within ${Math.max(0.1, Math.ceil(resistance.within * 10) / 10)} % of the exact value for that outline.`);
  if (!("why" in resistance) && resistance.through) assumptions.push(`Pins through the board are taken without the solder and the lead in their holes: a value can be up to ${engineering(resistance.through, "Ω")} too high for each such pin.`);
  const zones = items.some((i) => i.kind === "zone"), empty = unfilled(db);
  if (zones && !input.poursKnown) assumptions.push("The pours are taken as they were last filled. Zhinü hasn't filled them since the layout was opened, so it can't tell whether they are up to date.");
  if (empty.length) assumptions.push(`Drawn but not filled, so not counted: the pour of ${empty.join("; ")}.`);

  let inductance: NetParasitics["inductance"];
  const setup = HELD_BACK.inductance ? { why: HELD_BACK.inductance } : inductanceSetup(copper, stack, planeAreas(items, net), resistance);
  if ("why" in setup) inductance = setup;
  else if (!programs.fasterhenry) inductance = { why: GET_FASTERHENRY };
  else try {
    // By name, in the folder it runs in: FasterCap cuts its command line at spaces, which a folder's path may have.
    const file = "bars.inp";
    writeFileSync(join(dir, file), writeBars(setup.problem, INDUCTANCE_HZ));
    const r = readBars(await solve(programs.fasterhenry.cmd, ["run", file], dir), setup.problem.ports.length);
    inductance = { pins: setup.pins, henries: inductanceBetween(r, setup.pins), hz: INDUCTANCE_HZ, planes: setup.planes.map(({ layer, plane, covered }) => ({ layer, plane, covered })) };
    used.push(`fasterhenry ${programs.fasterhenry.version}`);
    assumptions.push(`Inductance: the current comes back in ${[...new Set(setup.planes.map((p) => `${p.plane} (${p.nets.join(", ")}) under or over ${p.layer}`))].join(" and ")}, taken as one unbroken, perfect plane; at ${INDUCTANCE_HZ / 1e6} MHz. Within 2 % of published values for straight tracks and half circles over such a plane, worked out this same way.`);
    for (const p of setup.planes) if (p.covered < 0.995) assumptions.push(`The plane isn't whole along this net: ${p.plane} has a slot, a hole or its edge under or beside ${Math.max(1, Math.round((1 - p.covered) * 100))} % of the track on ${p.layer}. The current has to go around it, so the real inductance is higher than the number says.`);
  } catch (e) {
    inductance = { why: `the calculation failed, so there is no value. fasterhenry: ${words(e)}` };
  }

  const answer = (capacitance: Answer<object>): WorkerResult => ({ net, copper: copperKey(items, stack, net), programs: used, resistance, inductance, capacitance: capacitance as NetParasitics["capacitance"], assumptions, ms: Math.round(performance.now() - began) });
  // Kept should the capacitance, which can take minutes, not come to its end.
  if (!("why" in parts)) writeFileSync(join(dir, "half.json"), JSON.stringify(answer({ why: "the calculation ended before it was done; work it out again" })));
  const capacitance: Answer<object> = await (async () => {
    if ("why" in parts) return parts;
    if (!programs.fastercap) return { why: GET_FASTERCAP };
    try {
      const got: { nets: string[]; rest: boolean; piece: boolean; c: number[][]; apart: number[][] }[] = [];
      // FasterCap's time goes with the square of the panels: after the first piece it is known what the rest takes.
      const work = parts.map((p) => p.mesh.panels ** 2), all = work.reduce((s, w) => s + w, 0), since = performance.now();
      let did = 0;
      for (const [i, p] of parts.entries()) {
        const left = did ? Math.ceil(((performance.now() - since) * (all - did)) / did / 60_000) : 0;
        say(`Capacitance${parts.length > 1 ? `, piece ${i + 1} of ${parts.length}` : ""}${left ? `, about ${left} minute${left > 1 ? "s" : ""} left` : ""}`, did / all);
        const file = `panels${i}.txt`;
        writeFileSync(join(dir, file), writePanels(p.mesh.problem, p.mesh.scale));
        const r = readPanels(await solve(programs.fastercap.cmd, [file, ...panelArgs(p.mesh.problem, p.mesh.scale)], dir), p.mesh.problem.conductors.length, p.mesh.scale);
        did += work[i]!;
        got.push({ nets: p.nets, rest: p.rest, piece: p.piece, c: r.c, apart: r.apart });
      }
      used.push(`FasterCap ${programs.fastercap.version}`);
      const reach = Math.max(...parts.map((p) => p.reach)), c = capacitanceOf(got), cut = parts.some((p) => p.piece);
      const error = parts.every((p) => p.measured) ? capacitanceError(Math.max(...parts.map((p) => p.panel))) : undefined;
      // A small one is less sure than that: FasterCap's two answers for it differ by more.
      const off = (t: { farads: number; apart: number }): { off?: number; apart?: number } => { const own = Math.ceil((100 * t.apart) / t.farads); if (!error) return own > 5 ? { apart: own } : {}; const said = error.between; return own > Math.min(error.plane, said) ? { off: said + own } : {}; };
      const pours = pourNets(items), rough = parts.flatMap((p) => p.rough ?? []), mm = (nm: number) => `${Number((nm / 1e6).toPrecision(2))} mm`;
      assumptions.push(`Capacitance: εr ${[...new Set(stack.dielectrics.map((d) => d.er))].join(" and ")}${input.er ? " (given by hand where the technology says none)" : ""}; copper farther than ${reach / 1e6} mm isn't looked at${rough.length ? `, and from ${mm(Math.min(...rough))} on it is taken roughly, by how much there is of it and where` : ""}. ${!error ? `${ERROR_UNKNOWN[0]!.toUpperCase()}${ERROR_UNKNOWN.slice(1)}: not for the whole, nor for a single neighbour.` : `Up to ${error.plane} % off to a plane and ${error.between} % between tracks, as measured on straight tracks against exact values with panels this fine.`}${c.to.some((t) => "off" in off(t)) ? " Small ones can be off by more, which is said with each: the solver's two answers for them differ by that much on top." : ""}`);
      if (cut) assumptions.push(`Capacitance: the net was worked out in ${parts.length} pieces, each with the copper around it and the rest of the net at the same voltage, and the pieces added.`);
      return { ...c, to: c.to.map(({ apart, ...t }) => ({ ...t, ...off({ ...t, apart }), ...(pours.has(t.net) ? { pour: true as const } : {}) })), reach, ...(error ? { error } : {}) };
    } catch (e) {
      return { why: `the calculation failed, so there is no value. FasterCap: ${words(e)}` };
    }
  })();
  return answer(capacitance);
}

if (import.meta.main) {
  try {
    setPriority(10);
  } catch {
    /* not allowed here: as it is */
  }
  const dir = process.argv[2]!;
  const input = JSON.parse(readFileSync(join(dir, "input.json"), "utf8")) as WorkerInput;
  // Here and not in the session: on a board with large pours it takes a second.
  const pours = poursUnfit(collectDrcItems(migrateLayout(input.db as never)), undefined);
  (pours ? Promise.resolve({ pours }) : workOut(input, dir)).then((r) => writeFileSync(join(dir, "result.json"), JSON.stringify(r)), (e) => {
    process.stderr.write(`${words(e)}\n`);
    process.exitCode = 1;
  });
}
