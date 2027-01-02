/**
 * Fab-package oracle (D0065, D0014): for every KiCad demo board, kicad-cli
 * 9.0.8 writes the fab package (Gerber X2, Excellon, centroid CSV,
 * IPC-D-356), Zhinü imports it, and every pad (refdes.pad, position within
 * 0.01 mm, net) and every net's pin set must match the board file.
 *
 * Two packages per board:
 * - "x2": Gerbers with X2 attributes; names and nets come from them.
 * - "no-x2" (a subset): Gerbers with neither X2 nor netlist attributes, so
 *   pad names and nets come from kicad-cli's IPC-D-356 alone, aligned by
 *   position. This is the route for packages from older tools.
 *
 * The references are the .kicad_pcb, read by board-reference.ts, and
 * kicad-cli's IPC-D-356 netlist (net pin sets). One demo file isn't
 * well-formed (RoyalBlue54L-Feather has 349 extra ')' that KiCad tolerates);
 * it is checked against IPC-D-356 only, because on it kicad-cli's IPC-D-356
 * and Gerbers disagree on some pad positions (J1 by 1.27 mm), so neither
 * the board file nor the no-X2 route can be held to exact positions.
 */
import { execFileSync } from "node:child_process";
import { kicadCli } from "./kicad-cli.ts";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Board, netPins } from "@zhinu/board";
import { type BoardComparison, compareBoards, importFabPackage, parseIpcD356 } from "@zhinu/board/fab";
import { describe, expect, it } from "vitest";
import { referencePads } from "./board-reference.ts";

const DEMOS = process.env.KICAD_DEMOS_DIR ?? "/usr/share/kicad/demos";
const NO_X2 = new Set(["pic_programmer", "complex_hierarchy", "interf_u", "video", "kit-dev-coldfire-xilinx_5213"]);

const hasKicadCli = (() => {
  try {
    execFileSync("kicad-cli", ["version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

function boards(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? boards(join(dir, e.name)) : e.name.endsWith(".kicad_pcb") ? [join(dir, e.name)] : [],
  );
}

const tmp = mkdtempSync(join(tmpdir(), "zhinu-fab-"));
const cli = (...args: string[]) => kicadCli(args);

const readDir = (dir: string) => readdirSync(dir).map((f) => ({ name: f, data: new Uint8Array(readFileSync(join(dir, f))) }));

/** kicad-cli's fab package for a board (exports run concurrently), imported with and without X2 Gerbers. */
async function fabImports(pcb: string, name: string, plain: boolean): Promise<{ x2: Board; plain?: Board; ipc: string }> {
  const dir = join(tmp, name);
  const common = join(dir, "common");
  const x2 = join(dir, "x2");
  const nox2 = join(dir, "nox2");
  const drill = join(dir, "drill");
  for (const d of [common, x2, nox2, drill]) mkdirSync(d, { recursive: true });
  await Promise.all([
    cli("pcb", "export", "gerbers", "-o", `${x2}/`, pcb),
    plain ? cli("pcb", "export", "gerbers", "--no-x2", "--no-netlist", "-o", `${nox2}/`, pcb) : undefined,
    cli("pcb", "export", "drill", "-o", `${drill}/`, pcb),
    cli("pcb", "export", "pos", "--format", "csv", "--units", "mm", "-o", join(common, `${name}-pos.csv`), pcb),
    cli("pcb", "export", "ipcd356", "-o", join(common, `${name}.d356`), pcb),
  ]);
  const shared = [...readDir(common), ...readDir(drill)];
  return {
    x2: importFabPackage([...readDir(x2), ...shared]),
    plain: plain ? importFabPackage([...readDir(nox2), ...shared]) : undefined,
    ipc: readFileSync(join(common, `${name}.d356`), "utf8"),
  };
}

/** IPC-D-356 cuts reference designators to 6 characters and pins to 4: compare only keys that fit. */
const fits = (key: string) => key.split(".")[0]!.length < 6 && (key.split(".")[1] ?? "").length < 4;

/** Per-net pin sets of kicad-cli's IPC-D-356 and of a board, names ignored (D0063). */
function pinSetDiff(ipcText: string, board: Board): { missing: string[]; extra: string[] } {
  const ipc = new Map<string, Set<string>>();
  for (const r of parseIpcD356(ipcText).records) {
    const key = `${r.refdes}.${r.pin}`;
    if (!r.net || !r.pin || r.refdes === "VIA" || !fits(key)) continue;
    if (!ipc.has(r.net)) ipc.set(r.net, new Set());
    ipc.get(r.net)!.add(key);
  }
  const a = new Set([...ipc.values()].map((pins) => [...pins].sort().join(" ")));
  const b = new Set([...netPins(board).values()].map((pins) => [...new Set(pins.filter(fits))].sort().join(" ")).filter(Boolean));
  return { missing: [...a].filter((k) => !b.has(k)), extra: [...b].filter((k) => !a.has(k)) };
}

function summary(c: BoardComparison): string {
  const j = (x: unknown) => JSON.stringify(x);
  return [
    `matched ${c.matched}, nets equal ${c.nets.equal}`,
    `missing ${c.missing.length} ${j(c.missing.slice(0, 8))}`,
    `extra ${c.extra.length} ${j(c.extra.slice(0, 8))}`,
    `moved ${c.moved.length} ${j(c.moved.slice(0, 3))}`,
    `net differs ${c.netDiffers.length} ${j(c.netDiffers.slice(0, 3))}`,
    `net sets missing ${j(c.nets.missing.slice(0, 3))} extra ${j(c.nets.extra.slice(0, 3))}`,
  ].join("\n");
}

function expectAgree(c: BoardComparison, label: string) {
  const s = `${label}\n${summary(c)}`;
  expect(c.matched, s).toBeGreaterThan(0);
  expect([c.missing.length, c.extra.length, c.moved.length, c.netDiffers.length, c.nets.missing.length, c.nets.extra.length], s).toEqual([0, 0, 0, 0, 0, 0]);
}

const demoBoards = boards(DEMOS).sort();

describe.skipIf(!hasKicadCli || demoBoards.length === 0)("fab package vs kicad-cli (demo boards)", () => {
  for (const pcb of demoBoards) {
    const name = pcb.slice(pcb.lastIndexOf("/") + 1, -".kicad_pcb".length).replace(/ /g, "_");
    it(name, async () => {
      let reference: Board | undefined;
      let unreadable: string | undefined;
      try {
        reference = referencePads(readFileSync(pcb, "utf8"));
      } catch (e) {
        unreadable = String(e);
      }
      const { x2, plain, ipc } = await fabImports(pcb, name, NO_X2.has(name) && !!reference);
      // Every net connects the same pins as in kicad-cli's IPC-D-356 netlist (an independent export).
      const sets = pinSetDiff(ipc, x2);
      expect(sets, `${name}: net pin sets vs IPC-D-356`).toEqual({ missing: [], extra: [] });
      if (reference) expectAgree(compareBoards(reference, x2), `${name} (X2 package vs .kicad_pcb)`);
      else console.warn(`${name}: board file ${unreadable}; checked against IPC-D-356 only`);
      if (plain && reference) expectAgree(compareBoards(reference, plain, { filter: fits }), `${name} (no-X2 package + IPC-D-356 vs .kicad_pcb)`);
    }, 300_000); // kicad-cli takes about a minute for vme-wren's Gerbers on a busy machine
  }
});
