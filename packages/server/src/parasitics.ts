/**
 * The resistance, inductance and capacitance of the open cell's copper (D0535): `parasitics.*`, which a net's card on
 * the schematic and the agent's `board_parasitics` tool both call (D0004). One net at a time, each in a process of its
 * own (parasitics-worker.ts) that the job list can stop.
 *
 * Kept in the layout view's `derived/parasitics/nets.json` (rebuildable, Qixi Q0012), by net, with who asked and when,
 * the assumptions and a fingerprint of the copper that went in; a net whose copper changed is out of date, never dropped.
 */
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { collectDrcItems, type DrcItem, type Layout } from "@zhinu/board";
import { asGiven, type BoardStack, boardStack, capacitanceCannot, copperKey, type NetParasitics, PARASITICS_LIMITS, PARASITICS_SCHEMA_VERSION, poursUnfit, printSteps, inTurns, sideBySideSteps } from "@zhinu/board/parasitics";
import type { Actor, Methods } from "@zhinu/core";
import { layoutDirOf } from "./cell-views.ts";
import type { JobRunner } from "./jobs.ts";
import { findSolvers, missingSolvers } from "./parasitics-programs.ts";
import type { WorkerInput, WorkerResult } from "./parasitics-worker.ts";

const WORKER = fileURLToPath(new URL("./parasitics-worker.ts", import.meta.url));

export interface ParasiticsEnv {
  layout(): Layout | undefined;
  /** Changes whenever the layout does. */
  rev(): string;
  /** Whether the pours are older than the layout; undefined when that isn't known (not filled since it was opened). */
  poursStale(): boolean | undefined;
  /** The open cell's folder; undefined without a knowledge base (results are then kept for the session only). */
  folder(): string | undefined;
  jobs(): JobRunner;
  /** Windows read again (`parasitics` event). */
  changed(): void;
}

interface Kept { parasiticsSchemaVersion: number; nets: Record<string, NetParasitics>; /** The file couldn't be read, in words. */ damaged?: string }
export const parasiticsFileOf = (designDir: string) => join(layoutDirOf(designDir), "derived", "parasitics", "nets.json");

function readKept(file: string): Kept {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return { parasiticsSchemaVersion: PARASITICS_SCHEMA_VERSION, nets: {} };
  }
  let k: Kept;
  try {
    k = JSON.parse(text) as Kept;
    if (typeof k?.parasiticsSchemaVersion !== "number" || typeof k.nets !== "object" || !k.nets) throw new Error("it isn't a file of results");
  } catch (e) {
    // It can all be worked out again, so it doesn't stand in the way; the next result replaces it.
    return { parasiticsSchemaVersion: PARASITICS_SCHEMA_VERSION, nets: {}, damaged: `The results kept for this layout can't be read (${(e as Error).message}): work out the nets you need again.` };
  }
  if (k.parasiticsSchemaVersion > PARASITICS_SCHEMA_VERSION) throw new Error(`${file} is format v${k.parasiticsSchemaVersion}; this Zhinü reads up to v${PARASITICS_SCHEMA_VERSION}. Please update.`);
  for (const [n, r] of Object.entries(k.nets)) k.nets[n] = asGiven(r);
  return k;
}

/** What a worker that didn't end had done before the capacitance. */
function halfDone(dir: string): WorkerResult | undefined {
  try {
    return JSON.parse(readFileSync(join(dir, "half.json"), "utf8")) as WorkerResult;
  } catch {
    return undefined; // it hadn't come that far
  }
}

type Method = Extract<keyof Methods, `parasitics.${string}`>;
type Handlers = { [M in Method]: (params: Methods[M]["params"], client: { actor: Actor }) => Promise<Methods[M]["result"]> | Methods[M]["result"] };

/** One layout's copper, its layers and each net's fingerprint: worked out once for every layout as it stands. */
interface Board { db: Layout; items: DrcItem[]; stack?: BoardStack; keys: Map<string, string> }
let last: Board | undefined;
function boardOf(db: Layout): Board {
  // By the layout itself, not its count: that starts again at 0 when a file is read again.
  if (last?.db === db) return last;
  let stack: BoardStack | undefined;
  try {
    stack = boardStack(db.technology);
  } catch {
    /* a thickness is missing: said when it is run */
  }
  return (last = { db, items: collectDrcItems(db), ...(stack ? { stack } : {}), keys: new Map() });
}
const pause = () => new Promise<void>((next) => setImmediate(next));
/** Whether a result's copper has changed since. */
function isOld(b: Board, db: Layout, r: NetParasitics): boolean {
  const id = `${r.net} ${r.er ?? ""}`;
  let key = b.keys.get(id);
  if (key === undefined) {
    try {
      key = copperKey(b.items, r.er ? boardStack(db.technology, r.er) : b.stack!, r.net);
    } catch {
      key = "?"; // a thickness is missing now: out of date
    }
    b.keys.set(id, key);
  }
  return key !== r.copper;
}

/** What is kept of the open cell, for a simulation with the board's capacitance. */
export function keptCopper(db: Layout | undefined, folder: string | undefined): { result: NetParasitics; outOfDate: boolean }[] | undefined {
  if (!db || !folder || db.technology.kind !== "pcb") return undefined;
  const b = boardOf(db);
  return Object.values(readKept(parasiticsFileOf(folder)).nets).map((result) => ({ result, outOfDate: isOld(b, db, result) }));
}

export function parasiticsHandlers(env: ParasiticsEnv): Handlers {
  const memory = new Map<string, Kept>(); // cells without a folder
  /** Nets being worked out or waiting for it, and what is said of each. */
  const running = new Map<string, string>();
  let queue: Promise<unknown> = Promise.resolve();
  const board = () => {
    const db = env.layout();
    if (!db) throw new Error("This cell has no layout: start one in the Layout window first");
    if (db.technology.kind !== "pcb") throw new Error("Only a circuit board's copper is worked out, not a chip's");
    return boardOf(db);
  };
  const cellOf = () => env.rev().split("#")[0]!;
  const readOf = (folder: string | undefined, cell: string): Kept => (folder ? readKept(parasiticsFileOf(folder)) : memory.get(cell) ?? { parasiticsSchemaVersion: PARASITICS_SCHEMA_VERSION, nets: {} });
  const read = (): Kept => readOf(env.folder(), cellOf());
  const keep = (folder: string | undefined, cell: string, r: NetParasitics) => {
    const k = readOf(folder, cell);
    delete k.damaged;
    k.parasiticsSchemaVersion = PARASITICS_SCHEMA_VERSION;
    k.nets[r.net] = r;
    if (!folder) return void memory.set(cell, k);
    const file = parasiticsFileOf(folder);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(`${file}.new`, `${JSON.stringify(k, null, 1)}\n`);
    renameSync(`${file}.new`, file);
  };
  const outOfDate = (r: NetParasitics): boolean => {
    const { db } = board();
    return isOld(boardOf(db), db, r);
  };
  const netsOf = (items: readonly DrcItem[]) => [...new Set(items.flatMap((i) => (i.net && (i.kind === "pad" || i.kind === "track" || i.kind === "via" || i.kind === "zone" || i.kind === "shape") ? [i.net] : [])))].sort();

  return {
    "parasitics.net": async ({ net }) => {
      const programs = await findSolvers(), missing = missingSolvers(programs);
      const base = { net, limits: PARASITICS_LIMITS, programs: { ...(programs.fasterhenry ? { fasterhenry: programs.fasterhenry.version } : {}), ...(programs.fastercap ? { fastercap: programs.fastercap.version } : {}) }, ...(missing ? { missing } : {}) };
      let b: ReturnType<typeof board>;
      try {
        b = board();
      } catch (e) {
        return { ...base, cannot: (e as Error).message };
      }
      const kept = read(), result = kept.nets[net], here = netsOf(b.items).includes(net), pours = env.poursStale() ? poursUnfit([], true) : undefined;
      const now = running.get(`${cellOf()} ${net}`), no = b.stack && !result && here ? capacitanceCannot(b.items, b.stack, net) : undefined;
      if (result) await inTurns(printSteps(b.items), pause);
      return { ...base, ...(kept.damaged ? { damaged: kept.damaged } : {}), ...(pours ? { pours } : {}), ...(result ? { result, outOfDate: isOld(b, b.db, result) } : {}), ...(now !== undefined ? { running: true, ...(now ? { now } : {}) } : {}), ...(no ? { noCapacitance: no } : {}), ...(here ? {} : { cannot: `${net} has no copper on the layout` }) };
    },
    "parasitics.list": () => {
      const b = board();
      return { nets: netsOf(b.items), results: Object.values(read().nets).map((r) => ({ net: r.net, outOfDate: outOfDate(r) })) };
    },
    "parasitics.beside": async ({ net, other }) => {
      const b = board();
      const s = await inTurns(sideBySideSteps(b.items, b.stack ?? boardStack(b.db.technology), net, other), pause);
      if (!s) throw new Error(`${net} and ${other} aren't near each other on the layout`);
      return { net, other, ...s };
    },
    "parasitics.run": async ({ nets, er }, { actor }) => {
      if (er !== undefined && !(er >= 1 && er < 100)) throw new Error("The dielectric constant is a number from 1 (air) up, as 4.4 for FR-4");
      const b = board(), all = netsOf(b.items), wanted = nets?.length ? [...new Set(nets)] : all;
      const none = wanted.filter((n) => !all.includes(n));
      if (none.length) throw new Error(`${none.join(", ")} ${none.length > 1 ? "have" : "has"} no copper on the layout`);
      // Known to be old: said at once. Whether they lie on other copper is looked at in the worker, as it can take a second.
      const stale = env.poursStale(), unfit = stale ? poursUnfit([], true) : undefined;
      if (unfit) throw new Error(unfit);
      // The layout as it is now, for all of them; the person may go on editing, or open another cell.
      const folder = env.folder(), cell = cellOf(), db = JSON.stringify(b.db), programs = await findSolvers(), by = actor.kind === "human" ? actor.id : actor.model;
      readOf(folder, cell); // a file from a newer Zhinü is refused before anything is worked out, not after
      const names = wanted.filter((n) => !running.has(`${cell} ${n}`));
      if (!names.length) throw new Error(`${wanted.join(", ")} ${wanted.length > 1 ? "are" : "is"} being worked out already`);
      names.forEach((n) => running.set(`${cell} ${n}`, ""));
      env.changed();
      let pours = "";
      const done: string[] = [], failed: { net: string; why: string }[] = [];
      const work = async () => {
        try {
          for (const net of names) {
            // The pours are the same for every net: once they don't fit, the rest isn't started.
            if (pours) { failed.push({ net, why: pours }); continue; }
            const dir = mkdtempSync(join(tmpdir(), "zhinu-parasitics-"));
            const made = (result: WorkerResult) => ({
              ...result, ...(er ? { er } : {}),
              prov: { by, origin: actor.kind === "human" ? "human" : "ai", at: new Date().toISOString(), ...(actor.kind === "agent" ? { provider: actor.provider, ...(actor.onBehalfOf ? { for: actor.onBehalfOf } : {}) } : {}) },
            } as NetParasitics);
            try {
              writeFileSync(join(dir, "input.json"), `{"net":${JSON.stringify(net)},"programs":${JSON.stringify(programs)},"poursKnown":${stale === false}${er ? `,"er":${er}` : ""},"db":${db}}`);
              const r = await env.jobs().run({ kind: "parasitics", label: `Copper of net ${net}`, by, command: process.execPath, args: [WORKER, dir], timeoutMs: 40 * 60_000, progress: (line) => {
                try {
                  const p = JSON.parse(line) as { text: string; fraction?: number };
                  running.set(`${cell} ${net}`, p.text);
                  env.changed();
                  return p;
                } catch {
                  return undefined;
                }
              } }).done;
              if (r.code) throw new Error(r.stderr.trim().split("\n").at(-1) || "it ended without an answer");
              const result = JSON.parse(readFileSync(join(dir, "result.json"), "utf8")) as WorkerResult | { pours: string };
              if ("pours" in result) throw new Error((pours = result.pours));
              keep(folder, cell, made(result));
              done.push(net);
            } catch (e) {
              failed.push({ net, why: (e as Error).message });
              // It ended in the capacitance: the resistance was done, and is kept unless there is a whole answer already.
              try {
                const half = (e as { reason?: string }).reason === "cancelled" ? undefined : halfDone(dir), before = readOf(folder, cell).nets[net];
                if (half && !(before?.capacitance.why === undefined && before?.copper === half.copper)) keep(folder, cell, made(half));
              } catch {
                /* the results can't be kept now: `why` says what went wrong, and the other nets go on */
              }
              // Stopped by a person: the rest isn't started.
              if ((e as { reason?: string }).reason === "cancelled") break;
            } finally {
              rmSync(dir, { recursive: true, force: true });
              running.delete(`${cell} ${net}`);
              env.changed();
            }
          }
        } finally {
          names.forEach((n) => running.delete(`${cell} ${n}`));
          env.changed();
        }
      };
      const mine = queue.then(work, work);
      queue = mine.catch(() => undefined);
      await mine;
      return { done, failed };
    },
  };
}
export type { WorkerInput };
