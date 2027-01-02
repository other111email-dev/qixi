/**
 * A design's board (D0071). A board attached in Zhinü lives in the design's
 * workspace folder under `board/` (the files as given, so a re-import can use
 * a better importer later). Without one, a KiCad design's own project board
 * (`<name>.kicad_pcb` next to its root schematic) is used while the design is
 * linked to its original (D0058). A STEP beside either is the 3D look.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import type { DesignBoard } from "@zhinu/core";
import { type BoardFile, importBoardFiles, importBoardFills, isStepFile } from "@zhinu/kicad-io/board-files";
import { boardDirOf } from "./cell-views.ts";

export const BOARD_FOLDER = "board";

const read = (dir: string, names: string[]): BoardFile[] => names.map((name) => ({ name, data: new Uint8Array(readFileSync(join(dir, name))) }));

/** Where the design's board files are: its own board/ folder, else the KiCad project's board. */
export function boardFiles(designFolder: string | undefined, kicad: { dir: string; root: string } | undefined): { from: DesignBoard["from"]; dir: string; names: string[] } | undefined {
  const own = designFolder && boardDirOf(designFolder);
  if (own && existsSync(own)) {
    const names = readdirSync(own).filter((n) => !n.startsWith(".")).sort();
    if (names.some((n) => !isStepFile(n))) return { from: "attached", dir: own, names };
  }
  if (kicad) {
    const base = basename(kicad.root).replace(/\.kicad_sch$/, "");
    const names = [`${base}.kicad_pcb`, `${base}.step`, `${base}.stp`].filter((n) => existsSync(join(kicad.dir, n)));
    if (names.some((n) => n.endsWith(".kicad_pcb"))) return { from: "kicad", dir: kicad.dir, names };
  }
  return undefined;
}

export type BoardWhere = NonNullable<ReturnType<typeof boardFiles>>;

/** `fills: false`: without its zone fills, `fillsLater` when it has some (`loadBoardFills`, batch-6 B). */
export function loadBoard(designId: string, where: BoardWhere, opts: { fills?: boolean } = {}): DesignBoard {
  // The STEP is only named here; its bytes go to the page on request (board.step).
  const { board, fillsLater } = importBoardFiles(read(where.dir, where.names.filter((n) => !isStepFile(n))), opts);
  if (!board) throw new Error(`No board among ${where.names.join(", ")}`);
  const step = where.names.find(isStepFile);
  return { designId, board: step && !board.step ? { ...board, step } : board, from: where.from, files: where.names, ...(step ? { step } : {}), ...(fillsLater ? { fillsLater } : {}) };
}

/** The board's zone fills alone (`DesignBoard.board.zones` of the whole board). */
export function loadBoardFills(where: BoardWhere): DesignBoard["board"]["zones"] {
  return importBoardFills(read(where.dir, where.names.filter((n) => !isStepFile(n))));
}

/**
 * The board without its fills as JSON text, written so `withFills` can put them in without parsing it:
 * `fillsLater` before `board`, and `board.zones` (empty) last.
 */
export function liteBoardJson(d: Omit<DesignBoard, "designId"> & { designId?: string }): string {
  const { designId: _, board, fillsLater, ...rest } = d;
  const { zones: _z, ...b } = board;
  return JSON.stringify({ ...rest, ...(fillsLater ? { fillsLater: true } : {}), board: { ...b, zones: [] } });
}

const LATER = '"fillsLater":true,';
const LITE_END = '"zones":[]}}';
/** The whole board's JSON text from `liteBoardJson`'s and the fills' (a JSON array): text splicing only, no parse. */
export function withFills(lite: string, fills: string): string {
  const at = lite.indexOf(LATER);
  if (at < 0) return lite;
  if (!lite.endsWith(LITE_END)) throw new Error("Not a board without fills");
  return `${lite.slice(0, at)}${lite.slice(at + LATER.length, -LITE_END.length)}"zones":${fills}}}`;
}

export function readStep(where: NonNullable<ReturnType<typeof boardFiles>>): { name: string; base64: string } | null {
  const name = where.names.find(isStepFile);
  return name ? { name, base64: readFileSync(join(where.dir, name)).toString("base64") } : null;
}

/** The board's STEP file (absolute), if it has one. */
export function boardStepFile(where: NonNullable<ReturnType<typeof boardFiles>>): { name: string; file: string } | null {
  const name = where.names.find(isStepFile);
  return name ? { name, file: join(where.dir, name) } : null;
}

/** Replace the design's attached board with these files. */
export function attachBoard(designFolder: string, files: { name: string; base64: string }[]): void {
  const dir = boardDirOf(designFolder);
  // Check it imports before replacing what's there.
  const decoded = files.map((f) => ({ name: basename(f.name), data: new Uint8Array(Buffer.from(f.base64, "base64")) }));
  const { board } = importBoardFiles(decoded);
  // The fab importer makes an empty board of files it doesn't recognise; that isn't a board.
  if (!board || (!board.footprints.length && !board.outline.length && !board.graphics.length)) throw new Error("None of these files is a board (.kicad_pcb, a fab package, board JSON or a GDS layout)");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (const f of decoded) writeFileSync(join(dir, f.name), f.data);
}

// ---- The imported board, cached by file hash and made off the main thread (D0205) ----

/** Bump when the importer's output changes in a way the source stamp below can't see. */
const BOARD_CACHE_VERSION = 2;
/** Files kept in the cache (8 boards, each without fills and its fills; vme-wren's are 11.6 and 29 MB); the least recently used go first. */
const BOARD_CACHE_KEEP = 16;

/** A board in two parts (batch-6 B): without its zone fills (what a Board view shows first), and the fills. */
export type BoardPart = "lite" | "fills";

let stamp: string | undefined;
/**
 * What made the cached boards: the importer's source files (kicad-io and board, by name, size and time), so a
 * changed importer never serves an old import. In a build without the sources, the version alone.
 */
function importerStamp(): string {
  if (stamp !== undefined) return stamp;
  const h = createHash("sha256").update(`v${BOARD_CACHE_VERSION}`);
  const walk = (dir: string) => {
    let names: string[];
    try {
      names = readdirSync(dir).sort();
    } catch {
      return;
    }
    for (const n of names) {
      if (n === "node_modules" || n.startsWith(".") || n.endsWith(".test.ts")) continue;
      const f = join(dir, n);
      const st = statSync(f);
      if (st.isDirectory()) walk(f);
      else if (n.endsWith(".ts")) h.update(`${f}\0${st.size}\0${st.mtimeMs}\0`);
    }
  };
  for (const pkg of ["@zhinu/kicad-io", "@zhinu/board"]) {
    try {
      walk(dirname(fileURLToPath(import.meta.resolve(pkg))));
    } catch {
      /* not resolvable (a bundle): the version stands for it */
    }
  }
  return (stamp = h.digest("hex").slice(0, 16));
}

/** The cache key: the board files' bytes (not their names or times: a copy hits too), where it came from, and the importer. */
export function boardKey(where: BoardWhere): string {
  const h = createHash("sha256").update(`${importerStamp()}\0${where.from}\0`);
  for (const n of where.names) h.update(`${n}\0`).update(readFileSync(join(where.dir, n))).update("\0");
  return h.digest("hex").slice(0, 32);
}

/**
 * A part of the design's board as JSON text: "lite", the board without its fills and without its `designId`
 * (`liteBoardJson`); "fills", its zones (a JSON array). Read from the cache if these files were imported before,
 * else imported and written there. Runs in the caller's thread; the session runs it in a worker
 * (`boardJsonOffThread`) so a 6 s import doesn't stop the server.
 */
export function boardJson(where: BoardWhere, cacheDir: string | undefined, part: BoardPart = "lite"): string {
  const file = cacheDir ? join(cacheDir, `${boardKey(where)}.${part}.json`) : undefined;
  if (file && existsSync(file)) {
    const text = readFileSync(file, "utf8");
    try {
      const now = new Date();
      utimesSync(file, now, now); // recently used
    } catch {
      /* read-only cache: fine */
    }
    return text;
  }
  const text = part === "fills" ? JSON.stringify(loadBoardFills(where)) : liteBoardJson(loadBoard("", where, { fills: false }));
  if (file && cacheDir) {
    try {
      mkdirSync(cacheDir, { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      writeFileSync(tmp, text);
      renameSync(tmp, file);
      pruneBoardCache(cacheDir);
    } catch {
      /* no cache this time */
    }
  }
  return text;
}

function pruneBoardCache(cacheDir: string) {
  const all = readdirSync(cacheDir).filter((n) => n.endsWith(".json")).map((n) => ({ n, t: statSync(join(cacheDir, n)).mtimeMs })).sort((a, b) => b.t - a.t);
  for (const { n } of all.slice(BOARD_CACHE_KEEP)) rmSync(join(cacheDir, n), { force: true });
}

const inflight = new Map<string, Promise<string>>();
/** Below this (board files, without the STEP) the import runs in place: it takes milliseconds. */
export const SMALL_BOARD_BYTES = 2_000_000;

/**
 * `boardJson` in a worker thread, so the session keeps answering while a big board imports (vme-wren: ~5 s,
 * 1.4 GB while parsing, all freed when the worker ends). One import per set of files at a time: a Board view
 * asked for while the background import (on design.open) runs waits for that one. Falls back to the main
 * thread if a worker can't start.
 */
export function boardJsonOffThread(where: BoardWhere, cacheDir: string | undefined, part: BoardPart = "lite"): Promise<string> {
  const k = `${part}\0${where.dir}\0${where.names.join("\0")}`;
  const had = inflight.get(k);
  if (had) return had;
  // A small board imports faster than a worker starts (loading the importer in it takes ~0.5 s): in place.
  let size = 0;
  try {
    for (const n of where.names) if (!isStepFile(n)) size += statSync(join(where.dir, n)).size;
  } catch {
    size = Infinity;
  }
  if (size < SMALL_BOARD_BYTES) {
    try {
      return Promise.resolve(boardJson(where, cacheDir, part));
    } catch (e) {
      return Promise.reject(e);
    }
  }
  const p = new Promise<string>((resolve, reject) => {
    let w: Worker;
    try {
      w = new Worker(new URL("./board-worker.ts", import.meta.url), { workerData: { where, cacheDir, part }, resourceLimits: { maxOldGenerationSizeMb: 2048 } });
    } catch {
      try {
        return resolve(boardJson(where, cacheDir, part));
      } catch (e) {
        return reject(e);
      }
    }
    let done = false;
    w.once("message", (m: { text?: string; error?: string }) => {
      done = true;
      if (m.text !== undefined) resolve(m.text);
      else reject(new Error(m.error ?? "The board import failed"));
    });
    w.once("error", (e) => {
      if (!done) reject(e);
      done = true;
    });
    w.once("exit", (code) => {
      if (!done) reject(new Error(`The board import stopped (${code})`));
    });
  }).finally(() => inflight.delete(k));
  inflight.set(k, p);
  return p;
}
