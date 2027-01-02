/**
 * A simulation run for the Plot window (D0587): its names and x first, then a signal's values when the window shows it.
 * From the server by signal (`plot.run.*`); a file from this computer is read the same way here, a piece at a time, so
 * the page never stands still.
 */
import { type PlotData, type PlotTrace, type RawSource, RunColumns, sayDigital, type SessionClient, type XRange } from "@zhinu/core";
import { fromBase64 } from "../board/open-files.ts";
import { readBytes } from "./tabs.ts";

export interface RunFile {
  /** Signals with an empty `y` are still to be read. */
  plot: PlotData;
  /** Every how many points are shown, of a run longer than the window takes. */
  every?: number;
  /**
   * A run of more points than are sent whole: how many. `load` then gives the samples that show a signal, each with its x:
   * of all of the run, and more of them in `range`; `whole` has every one, and the x the run's signals share.
   */
  long?: number;
  /** Read these; `got` hears them as they come. */
  load(names: string[], got: (traces: Shown[]) => void, range?: XRange): Promise<void>;
  whole?(names: string[]): Promise<{ x: number[]; traces: PlotTrace[] }>;
}

/** A signal as it came. `all`: every sample of the range asked for is there. */
export type Shown = PlotTrace & { all?: boolean };

/** Pieces a view is asked for in: some more than a wide window has pixels. */
export const RUN_PIECES = 2000;

const numbers = (b64: string): number[] => Array.from(new Float64Array(fromBase64(b64).buffer as ArrayBuffer));
/** Values asked for at once: about 2 MB, a few ms of this page's time. */
const AT_ONCE = 250_000;

async function inParts(names: string[], points: number, ask: (names: string[]) => Promise<void>) {
  const n = Math.max(1, Math.min(200, Math.floor(AT_ONCE / Math.max(1, points))));
  for (let i = 0; i < names.length; i += n) await ask(names.slice(i, i + n));
}

/** The bytes of a file on this computer: others get their turn before every piece. */
const bytesSource = (b: Uint8Array): RawSource => ({
  size: b.length,
  read: (at, length) => new Promise((done) => setTimeout(() => done(b.subarray(at, at + length)))),
});

export async function runOfBytes(bytes: Uint8Array, opts: { title?: string | undefined; plot?: number | undefined }): Promise<RunFile> {
  const src = bytesSource(bytes), run = await RunColumns.open(src, opts.title ? { title: opts.title } : {});
  const head = run.head(opts.plot);
  return { ...head, load: (names, got) => inParts(names, head.plot.x.values.length, async (some) => got(await run.columns(src, some, opts.plot))) };
}

/** A run by its file id. `big`: too long for the window on its own (never when `beside` others). */
export async function openRunFile(client: SessionClient | undefined, fileId: string, opts: { title?: string | undefined; plot?: number | undefined; beside?: boolean }): Promise<RunFile | { big: true }> {
  if (!client || fileId.startsWith("local:")) return runOfBytes(await readBytes(client, fileId), opts);
  const which = { fileId, ...(opts.plot !== undefined ? { plot: opts.plot } : {}) };
  const r = await client.call("plot.run.open", { ...which, ...(opts.title ? { title: opts.title } : {}), ...(opts.beside ? { beside: true } : {}) });
  if ("big" in r) return r;
  const plot: PlotData = { schemaVersion: 1, ...(r.title ? { title: r.title } : {}), x: { ...r.x, values: numbers(r.x.values) }, traces: r.traces.map((t) => ({ ...t, y: [] })), ...(r.saved ? { saved: r.saved } : {}) };
  return {
    plot,
    ...(r.every ? { every: r.every } : {}),
    ...(r.points ? { long: r.points, whole: async (names: string[]) => {
      const out: PlotTrace[] = [];
      let ax: number[] = [];
      // Each at least once: the x comes along even for no signal.
      await inParts(names.length ? names : [""], r.points!, async (some) => {
        const a = await client.call("plot.run.columns", { ...which, rev: r.rev, names: some, x: true }), xs = a.xs.map(numbers);
        ax = ax.length ? ax : numbers(a.ax ?? "");
        for (const { x, y, all: _all, digital: _digital, ...t } of a.traces) out.push({ ...t, y: numbers(y), x: x === undefined ? ax : xs[x]! });
      });
      return { x: ax, traces: out };
    } } : {}),
    load: (names, got, range) => r.points ? inParts(names, 6 * RUN_PIECES, async (some) => {
      const a = await client.call("plot.run.columns", { ...which, rev: r.rev, names: some, view: { pieces: RUN_PIECES, ...(range ? { range } : {}) } }), xs = a.xs.map(numbers);
      got(a.traces.map(({ x, y, digital, ...t }) => {
        const own = { x: x === undefined ? plot.x.values : xs[x]!, y: numbers(y) };
        sayDigital(own.x, own.y, !!digital);
        return { ...t, ...own };
      }));
    }) : inParts(names, plot.x.values.length, async (some) => {
      const a = await client.call("plot.run.columns", { ...which, rev: r.rev, names: some }), xs = a.xs.map(numbers);
      got(a.traces.map(({ x, y, ...t }) => ({ ...t, y: numbers(y), ...(x !== undefined ? { x: xs[x]! } : {}) })));
    }),
  };
}
