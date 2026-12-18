/**
 * Board import reference check (D0014, D0064): for every KiCad demo board,
 * what `importKicadPcb` reads must equal what kicad-cli itself exports.
 *
 * - `kicad-cli pcb export ipcd356`: every copper pad and via with its
 *   absolute position, size, drill, rotation, net and (vias) tenting.
 *   Record layout from pcbnew/exporters/export_d356.cpp
 *   (IPC356D_WRITER::write_D356_records, build_pad_testpoints,
 *   build_via_testpoints): decimil units, y up from the aux origin, refdes
 *   cut to 6 and pin to 4 characters, net names upper-cased, cut to their
 *   last 14 characters and made unique. Nets are therefore checked as a
 *   one-to-one mapping between our names and the D-356 names.
 * - `kicad-cli pcb export pos`: footprint position, rotation and side.
 * - `kicad-cli sch export netlist` of the demo's schematic: the pin set of
 *   every net must equal the board's (`netPins`), where both exist.
 *
 * KiCad's demos are not copied into the repo (see oracle.test.ts); skipped
 * without kicad-cli or the demos.
 */
import { execFileSync } from "node:child_process";
import { kicadCliSync } from "./kicad-cli.ts";
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { type Board, netPins } from "@zhinu/board";
import { importKicadPcb } from "@zhinu/kicad-io";
import { child, num, parseKicadNetlist, parseSExpr } from "@zhinu/kicad-io";
import { describe, expect, it } from "vitest";

const DEMOS = process.env.KICAD_DEMOS_DIR ?? "/usr/share/kicad/demos";

const hasKicadCli = (() => {
  try {
    execFileSync("kicad-cli", ["version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

function findBoards(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return findBoards(p);
    return name.endsWith(".kicad_pcb") ? [p] : [];
  }).sort();
}
// fixtures/board/: small hand-written boards in this repo (rotations, bottom side, custom pads, …).
const FIXTURES = join(import.meta.dirname, "../../fixtures/board");
const boards = hasKicadCli ? [...findBoards(FIXTURES), ...findBoards(DEMOS)] : [];

const tmp = mkdtempSync(join(tmpdir(), "zhinu-board-oracle-"));
const out = (ext: string) => join(tmp, `${Math.random().toString(36).slice(2)}.${ext}`);
const cli = (args: string[], file: string) => kicadCliSync([...args, file]);

/** KiROUND(iu / (IU_PER_MILS / 10)): mm → decimils via integer nanometres, as export_d356.cpp iu_to_d356 does. */
const decimil = (mm: number) => {
  const iu = Math.round(mm * 1e6);
  const v = iu / 2540; // IU_PER_MILS = 25400 nm
  return v < 0 ? -Math.round(-v) : Math.round(v); // KiROUND rounds half away from zero
};

interface D356 { key?: string; net: string; ref: string; pin: string; drill: number | null; x: number; y: number; w: number; h: number; rot: number; mask: number }

function readD356(file: string): D356[] {
  const out: D356[] = [];
  for (const line of readFileSync(file, "latin1").split(/\r?\n/)) {
    if (!/^(317|327|367|307)/.test(line)) continue;
    const rest = line.slice(32);
    const m = /^(?:D(\d{4})[PU])?\s*A\d\dX([+-]\d{6})Y([+-]\d{6})X(\d{4})Y(\d{4})R(\d{3})S(\d)/.exec(rest);
    if (!m) throw new Error(`Unreadable D-356 record: ${line}`);
    out.push({
      net: line.slice(3, 17).trimEnd(),
      ref: line.slice(20, 26).trimEnd(),
      pin: line.slice(27, 31).trimEnd(),
      drill: m[1] ? Number(m[1]) : null,
      x: Number(m[2]), y: Number(m[3]), w: Number(m[4]), h: Number(m[5]), rot: Number(m[6]), mask: Number(m[7]),
    });
  }
  return out;
}

/** Our pads and vias as D-356 records (net left as our name). */
function ourD356(board: Board, origin: { x: number; y: number }): D356[] {
  const out: D356[] = [];
  const clamp = (v: number, c: number) => Math.max(-c, Math.min(c, v));
  for (const fp of board.footprints) {
    for (const pad of fp.pads) {
      if (!pad.layers.length) continue; // compute_pad_access_code: no copper, no record
      const rot = Math.trunc(-pad.rotation < 0 ? -pad.rotation + 360 : -pad.rotation);
      out.push({
        key: `${fp.refdes}.${pad.number}`, net: pad.net ?? "", ref: fp.refdes.slice(0, 6), pin: pad.number.slice(0, 4),
        drill: pad.drill ? clamp(decimil(Math.min(pad.drill.w, pad.drill.h)), 9999) : null,
        x: clamp(decimil(pad.at.x - origin.x), 999999), y: clamp(decimil(origin.y - pad.at.y), 999999),
        w: clamp(decimil(pad.size.w), 9999), h: pad.shape === "circle" ? 0 : clamp(decimil(pad.size.h), 9999),
        rot: rot % 1000, mask: 3,
      });
    }
  }
  for (const via of board.vias) {
    out.push({
      net: via.net ?? "", ref: "VIA", pin: "", drill: clamp(decimil(via.drill), 9999),
      x: clamp(decimil(via.at.x - origin.x), 999999), y: clamp(decimil(origin.y - via.at.y), 999999),
      w: clamp(decimil(via.diameter), 9999), h: 0, rot: 0,
      mask: (via.tented.includes("top") ? 1 : 0) | (via.tented.includes("bottom") ? 2 : 0),
    });
  }
  return out;
}

// The S (solder mask) field is not compared: for pads it comes from mask layers the model doesn't
// keep, and for vias build_via_testpoints ORs into an uninitialised D356_RECORD::soldermask.
const geomKey = (r: D356) => [r.ref, r.pin, r.x, r.y, r.w, r.h, r.drill, r.rot].join("|");

/** The setup section, parsed on its own (the whole file is parsed by the importer). */
function setupOrigin(text: string) {
  const start = text.indexOf("\n\t(setup");
  if (start < 0) return { x: 0, y: 0 };
  let depth = 0, i = start + 2;
  for (; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")" && --depth === 0) break;
  }
  const aux = child(parseSExpr(text.slice(start + 2, i + 1)), "aux_axis_origin");
  return aux ? { x: num(aux, 1), y: num(aux, 2) } : { x: 0, y: 0 };
}

const totals = { boards: 0, pads: 0, vias: 0, footprints: 0, positionsChecked: 0, schematicNetsMatched: 0 };

describe.skipIf(!boards.length)("KiCad demo boards vs kicad-cli", () => {
  for (const file of boards) {
    const name = file.startsWith(FIXTURES) ? `fixtures/board/${file.slice(FIXTURES.length + 1)}` : file.slice(DEMOS.length + 1);
    it(name, { timeout: 900_000 }, () => {
      const text = readFileSync(file, "utf8");
      const board = importKicadPcb(text, basename(file));

      // ---- Pads and vias: IPC-D-356 ----
      const d356File = out("d356");
      cli(["pcb", "export", "ipcd356", "-o", d356File], file);
      const theirs = readD356(d356File);
      const ours = ourD356(board, setupOrigin(text));
      const pool = new Map<string, D356[]>();
      for (const r of theirs) pool.set(geomKey(r), [...(pool.get(geomKey(r)) ?? []), r]);
      const unmatched: D356[] = [];
      // kicad-cli's own board nets, as pin sets with full refdes/pin (taken from the matched pad).
      const kicadNets = new Map<string, string[]>();
      const ourToTheirs = new Map<string, Set<string>>(), theirsToOurs = new Map<string, Set<string>>();
      for (const r of ours) {
        const list = pool.get(geomKey(r));
        const t = list?.pop();
        if (!t) {
          unmatched.push(r);
          continue;
        }
        const tn = t.net === "N/C" ? "" : t.net;
        if (tn && r.ref !== "VIA" && r.pin) kicadNets.set(tn, [...(kicadNets.get(tn) ?? []), r.key!]);
        if (!ourToTheirs.has(r.net)) ourToTheirs.set(r.net, new Set());
        ourToTheirs.get(r.net)!.add(tn);
        if (!theirsToOurs.has(tn)) theirsToOurs.set(tn, new Set());
        theirsToOurs.get(tn)!.add(r.net);
      }
      const left = [...pool.values()].flat();
      const fmt = (rs: D356[]) => rs.slice(0, 10).map((r) => `    ${geomKey(r)} ${r.net}`).join("\n");
      expect(unmatched.length + left.length, `${name}: pads/vias differ\n  ours only:\n${fmt(unmatched)}\n  kicad-cli only:\n${fmt(left)}`).toBe(0);
      expect(ours.length).toBe(theirs.length);
      // Nets: our names map one-to-one onto D-356 names, and agree with D-356's own canonical form.
      const canon = (s: string) => [...s].map((c) => (c.charCodeAt(0) > 126 || !/[!-~]/.test(c) ? "?" : c)).join("").toUpperCase();
      for (const [net, set] of ourToTheirs) {
        expect([...set], `${name}: our net "${net}" maps to several D-356 nets`).toHaveLength(1);
        const t = [...set][0]!;
        if (net === "") expect(t).toBe("");
        else if (!t.includes("#")) expect(canon(net).slice(-14), `${name}: net "${net}"`).toBe(t);
      }
      for (const [t, set] of theirsToOurs) expect([...set], `${name}: D-356 net "${t}" maps to several of ours`).toHaveLength(1);

      // ---- Footprints: position file ----
      // Skipped for very large boards: kicad-cli needs minutes to load vme-wren (70 MB) per export,
      // and every pad position (which depends on its footprint's placement) is checked above.
      let rows: string[] = [];
      if (text.length < 20_000_000) {
        const posFile = out("csv");
        cli(["pcb", "export", "pos", "--format", "csv", "--units", "mm", "-o", posFile], file);
        rows = readFileSync(posFile, "utf8").trim().split(/\r?\n/).slice(1);
      }
      const byRef = new Map<string, Board["footprints"]>();
      for (const fp of board.footprints) byRef.set(fp.refdes, [...(byRef.get(fp.refdes) ?? []), fp]);
      for (const row of rows) {
        const cols = [...row.matchAll(/"((?:[^"]|"")*)"|([^,]+)/g)].map((m) => m[1] ?? m[2]!);
        const [ref, , , x, y, rot, side] = cols as [string, string, string, string, string, string, string];
        const fp = byRef.get(ref)?.find((f) => Math.abs(f.at.x - Number(x)) < 1e-6 && Math.abs(-f.at.y - Number(y)) < 1e-6);
        expect(fp, `${name}: ${ref} at ${x},${y} not found`).toBeDefined();
        expect(fp!.rotation, `${name}: ${ref} rotation`).toBeCloseTo(Number(rot), 6);
        expect(fp!.side).toBe(side);
      }

      // ---- Nets: schematic pin sets, where the demo has a schematic of the same name ----
      const sch = file.replace(/\.kicad_pcb$/, ".kicad_sch");
      let schematicMatched = 0;
      if (existsSync(sch) && !name.includes("unrouted")) {
        const netFile = out("net");
        cli(["sch", "export", "netlist", "--format", "kicadsexpr", "-o", netFile], sch);
        const schNets = parseKicadNetlist(readFileSync(netFile, "utf8"));
        // Schematic nets whose pins (those on the board) don't form one board net. Some demo boards
        // differ from their schematic (RoyalBlue54L, tinytapeout), so the check is that our board nets
        // differ from the schematic exactly where kicad-cli's own board export does.
        const key = (pins: string[]) => [...new Set(pins)].sort().join(" ");
        const differences = (nets: Map<string, string[]>) => {
          const pins = new Set([...nets.values()].flat());
          const sets = new Set([...nets.values()].map(key));
          return schNets.map((n) => n.nodes.filter((p) => pins.has(p))).filter((p) => p.length > 0 && !sets.has(key(p))).map(key).sort();
        };
        const ourNets = new Map([...netPins(board)].filter(([net]) => net));
        const ours = differences(ourNets);
        expect(ours, `${name}: schematic vs board`).toEqual(differences(kicadNets));
        const onBoard = new Set([...ourNets.values()].flat());
        schematicMatched = schNets.filter((n) => n.nodes.some((p) => onBoard.has(p))).length - ours.length;
      }

      totals.boards++;
      totals.pads += ours.length - board.vias.length;
      totals.vias += board.vias.length;
      totals.footprints += board.footprints.length;
      totals.positionsChecked += rows.length;
      totals.schematicNetsMatched += schematicMatched;
      if (totals.boards === boards.length) console.log(`board oracle: ${JSON.stringify(totals)}`);
    });
  }
});
