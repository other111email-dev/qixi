/**
 * What the Plot window lists (D0497): which files in a listing can be plotted. A `.raw` (ngspice) always can; a
 * `.csv` only when it has numbers to plot (core `plotJudge`: an x column and a y column, never a BOM, a CPL or a
 * pin table). Each CSV is read once (its first 64 kB) and the answer kept by path, size and modified time.
 *
 * `files.list` never waits for a read: it marks what is already judged, and a file not judged yet (or changed)
 * is read in the background, a few at a time; when one turns out plottable, `onJudged` runs once the queue is
 * empty (the session sends `files`, and the windows list again, now from the cache). So a cold listing of a big
 * knowledge base costs only the walk listFiles already does.
 */
import { constants } from "node:fs";
import { open, stat } from "node:fs/promises";
import { join } from "node:path";
import { plotJudge, plotOpenWhy, type ListedFile } from "@zhinu/core";

const HEAD = 65536;
/** Files read at once in the background. */
const AT_ONCE = 4;
type Seen = { size: number; mtime: number; ok: boolean; why?: string };
const cache = new Map<string, Seen>();

/** The first 64 kB of a regular file as text (non-blocking open: a FIFO or a device never hangs the server). */
async function head(abs: string): Promise<string> {
  const st = await stat(abs);
  if (!st.isFile()) throw new Error("not a regular file");
  const fh = await open(abs, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  try {
    const buf = Buffer.alloc(Math.min(HEAD, st.size));
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    return buf.subarray(0, bytesRead).toString("utf8");
  } finally {
    await fh.close();
  }
}

/** Can the file at `abs` (of this size and time) be plotted, and if not why; read once, then cached. */
export async function judgeFile(abs: string, size: number, mtime: number): Promise<Seen> {
  const seen = cache.get(abs);
  if (seen && seen.size === size && seen.mtime === mtime) return seen;
  let next: Seen;
  if (/\.raw$/i.test(abs)) next = { size, mtime, ok: true };
  else {
    try {
      // A file cut at 64 kB: its last, partial line is dropped.
      const text = await head(abs);
      const j = plotJudge(size > HEAD ? text.slice(0, text.lastIndexOf("\n") + 1) : text);
      next = j.ok ? { size, mtime, ok: true } : { size, mtime, ok: false, why: j.why };
    } catch (e) {
      next = { size, mtime, ok: false, why: (e as Error).message };
    }
  }
  if (cache.size > 20000) cache.clear();
  cache.set(abs, next);
  return next;
}

/** The cached answer for a file of this size and time, if any (no reading). */
const cached = (abs: string, size: number, mtime: number): Seen | undefined => {
  const s = cache.get(abs);
  return s && s.size === size && s.mtime === mtime ? s : undefined;
};

/** Marks listings and judges the files not seen yet in the background (one per server). */
export class PlotSources {
  private queue = new Map<string, { size: number; mtime: number }>();
  private running = 0;
  private found = false;
  private onJudged: () => void;
  constructor(onJudged: () => void) {
    this.onJudged = onJudged;
  }

  /**
   * A listing with its plottable `.csv` / `.raw` files marked `plot`, keeping their `mtime` (ms, from listFiles)
   * for the Plot window's newest first; every other file loses `mtime`. Reads nothing: files not judged yet are
   * queued and show once judged.
   */
  mark(dir: string, files: ListedFile[]): ListedFile[] {
    const out = files.map((f) => {
      if (f.mtime === undefined) return f;
      const { mtime, ...rest } = f;
      if (!/\.(csv|raw)$/i.test(f.path)) return rest;
      const abs = join(dir, f.path);
      const j = cached(abs, f.size, mtime);
      if (!j) this.queue.set(abs, { size: f.size, mtime });
      return j?.ok ? { ...rest, plot: true as const, mtime } : rest;
    });
    this.pump();
    return out;
  }

  /** Resolves when nothing is queued or being read (tests). */
  async idle(): Promise<void> {
    while (this.queue.size || this.running) await new Promise((r) => setTimeout(r, 10));
  }

  private pump(): void {
    while (this.running < AT_ONCE && this.queue.size) {
      const [abs, f] = this.queue.entries().next().value!;
      this.queue.delete(abs);
      this.running++;
      void judgeFile(abs, f.size, f.mtime).then(
        (j) => {
          if (j.ok) this.found = true;
        },
        () => undefined,
      ).finally(() => {
        this.running--;
        if (this.queue.size) this.pump();
        else if (!this.running && this.found) {
          this.found = false;
          this.onJudged();
        }
      });
    }
  }
}

/**
 * Why a file opened on purpose has nothing to plot (core `plotOpenWhy`, on its first 64 kB; D0497), or undefined
 * when it plots. A `.raw` is left to the raw reader. Never reads more than 64 kB, never opens a FIFO.
 */
export async function openWhyOfFile(abs: string): Promise<string | undefined> {
  if (/\.raw$/i.test(abs)) return undefined;
  const st = await stat(abs);
  const text = await head(abs);
  return plotOpenWhy(st.size > HEAD ? text.slice(0, text.lastIndexOf("\n") + 1) : text);
}

/** For tests: forget every answer. */
export const clearPlotCache = () => cache.clear();
