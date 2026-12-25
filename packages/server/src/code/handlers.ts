/**
 * The Code view's and the live run's methods (core live-run.ts, D0528): a cell's programs, their builds, and the one live
 * run of the session, which every window follows.
 */
import { randomUUID } from "node:crypto";
import { existsSync, lstatSync } from "node:fs";
import { join } from "node:path";
import {
  type Actor, boardsOf, type CodeEvents, type CodeJson, type CodeMethods, type CodeProgram, type Engine, FIRMWARE_FIELD, firmwareHash, type LiveDetail, type LiveState, plainNet, computeNetlist, quickNetlist, type QuickNetlist, sameCircuit,
} from "@zhinu/core";
import { writeHex } from "../sim/firmware.ts";
import { simViewDir } from "../sim/view.ts";
import { buildProgram, findToolchain } from "./build.ts";
import { type DetailHost, runDetail } from "./detail.ts";
import { LiveWorker } from "./live-host.ts";
import type { LiveMoment, LiveStart } from "./live-types.ts";
import { pinRows, pinsInSource } from "./pins.ts";
import { fenced } from "./tool-run.ts";
import { codeDir, lastLogged, logCode, programDir, programNames, PROGRAM_MAX, readBuilt, readCode, readSource, SOURCE_MAX, sourceFiles, sourceHashOf, sourceNameOk, sourcesOf, writeCode, writeFileWhole } from "./programs.ts";

/** `wiring.*` is wiring-host.ts. */
type Handlers = { [M in Exclude<keyof CodeMethods, `wiring.${string}`>]: (params: CodeMethods[M]["params"], client: { actor: Actor }) => Promise<CodeMethods[M]["result"]> | CodeMethods[M]["result"] };

export interface CodeHostEnv {
  engine(): Engine;
  /** Whether people sign in here (Q0058): then others can write what the owner builds. */
  signIn(): boolean;
  /** The open cell's id. */
  cell(): string | undefined;
  /** The open cell's folder, if it has one; `make` creates it. */
  folder(): string | undefined;
  make(): string;
  filesChanged(): void;
  /** A part's simulation field changed. */
  simChanged(): void;
  /** The session's own `sim.run`, for a stretch in full SPICE (detail.ts). */
  simRun: (params: Parameters<DetailHost["simRun"]>[0], actor: Actor) => ReturnType<DetailHost["simRun"]>;
  broadcast<E extends keyof CodeEvents>(event: E, data: CodeEvents[E]): void;
}

const NEW_SKETCH = "void setup() {\n}\n\nvoid loop() {\n}\n";
/** How long the pin check's own run is (simulated s). */
const PROBE_S = 0.3;

/** How long Stop waits for the run's last state. */
const STOP_MS = 500;
/** Most nets the quick circuit takes: its work grows with their cube, and 300 already is far from real time. */
const NETS_MAX = 300;
export function fits(net: QuickNetlist): void {
  const nets = new Set([...net.parts.flatMap((p) => ("w" in p ? [p.a, p.w, p.b] : [p.a, p.b])), ...net.pins.flatMap((p) => p.net ?? [])]).size;
  if (nets > NETS_MAX) throw new Error(`This circuit is too big for a live run: ${nets} nets, and it takes ${NETS_MAX}`);
}

export class CodeHost {
  private readonly env: CodeHostEnv;
  /** Breakpoints by cell folder and program, for as long as this server runs. */
  private readonly breaks = new Map<string, Record<string, number[]>>();
  private run: LiveWorker | undefined;
  private last: LiveState | null = null;
  private readonly building = new Set<string>();
  /** Stretches run again in full SPICE (item P, detail.ts), added to every state. */
  readonly details: LiveDetail[] = [];

  constructor(env: CodeHostEnv) {
    this.env = env;
  }

  close(): void {
    void this.run?.stop();
    this.run = undefined;
  }

  /** Nobody is connected any more: a run nobody sees waits. */
  alone(): void {
    this.run?.ask({ ask: "pause" }).catch(() => undefined);
  }

  // ---------- The live run, for detail.ts ----------

  /** The run's job and its circuit at a moment already run (voltages, knobs, and what was turned after it). */
  async momentOf(t: number): Promise<LiveMoment & { net: QuickNetlist }> {
    const r = this.live();
    return { ...(await r.ask({ ask: "at", t })), net: r.job.net };
  }
  /** What a replay of the run up to `from` (s) needs. */
  startAt(from: number): Promise<LiveStart> {
    return this.live().ask({ ask: "startAt", t: from });
  }
  /** Tell everyone the details changed. */
  detailsChanged(): void {
    if (this.last) this.publish(this.last);
  }

  private live(): LiveWorker {
    if (!this.run) throw new Error("No program is running: start one first");
    return this.run;
  }
  private full(s: LiveState): LiveState {
    return { ...s, ...(this.runCell === undefined ? {} : { cell: this.runCell }), detail: [...this.details] };
  }
  private publish(s: LiveState): LiveState {
    this.last = this.full(s);
    this.env.broadcast("live", this.last);
    return this.last;
  }

  // ---------- Programs ----------

  private dirOf(program: string): { dir: string; key: string } {
    const f = this.env.folder();
    if (!f) throw new Error("This cell has no folder yet, so it has no programs");
    const dir = programDir(codeDir(f), program);
    if (!existsSync(dir)) throw new Error(`No program ${program} in this cell. It has: ${programNames(codeDir(f)).join(", ") || "none"}`);
    return { dir, key: dir };
  }

  /** The Uno a program runs on: the one it names, else the only one there is. */
  private boardOf(code: CodeJson): { ref: string; symbol: string } | undefined {
    const all = boardsOf(this.env.engine().state);
    return all.find((b) => b.symbol === code.part) ?? (code.part === undefined && all.length === 1 ? all[0] : undefined);
  }

  /** A program's hash and the pins its source names, kept until a file is another one, or has another size or time.
   * Not kept while a file is new: two changes within a few milliseconds can have the same times (third look, R2). */
  private readonly known = new Map<string, { files: string; sourceHash: string; named: ReturnType<typeof pinsInSource> }>();
  private read(dir: string): { sourceHash: string; named: ReturnType<typeof pinsInSource> } {
    const stats = sourceFiles(dir).map((f) => [f, lstatSync(join(dir, f), { bigint: true })] as const);
    const files = JSON.stringify(stats.map(([f, s]) => [f, `${s.ino}`, `${s.size}`, `${s.mtimeNs}`, `${s.ctimeNs}`]));
    const old = this.known.get(dir);
    if (old?.files === files) return old;
    const sources = sourcesOf(dir), now = { files, sourceHash: sourceHashOf(sources), named: pinsInSource(sources) };
    if (this.known.size > 500) this.known.clear();
    if (stats.every(([, s]) => Date.now() - Number(s.ctimeMs) > 1000)) this.known.set(dir, now);
    else this.known.delete(dir);
    return now;
  }

  private program(name: string): CodeProgram {
    const { dir } = this.dirOf(name);
    const code = readCode(dir);
    const { sourceHash, named } = this.read(dir);
    const board = this.boardOf(code);
    const b = code.build;
    const has = b?.ok && b.hex && b.elf && existsSync(join(dir, b.hex)) && existsSync(join(dir, b.elf));
    const project = this.env.engine().state;
    const net = board && quickNetlist(project, board.symbol);
    const on = new Map(computeNetlist(project).nets.map((n) => [plainNet(n.name), n.nodes.filter((x) => x.ref !== board?.ref && !x.ref.startsWith("#")).map((x) => `${x.ref}.${x.pin}`)]));
    return {
      name, code, ...(board ? { ref: board.ref } : {}), files: sourceFiles(dir), sourceHash,
      buildState: !b ? "none" : !b.ok ? (b.sourceHash === sourceHash ? "failed" : "old") : !has ? "none" : b.sourceHash === sourceHash ? "current" : "old",
      pins: pinRows(named, net, (n) => on.get(n) ?? [], b?.ok && b.sourceHash === sourceHash ? b.pinsSeen : undefined),
      ...lastLogged(dir),
    };
  }

  private changed(program: string): void {
    this.env.filesChanged();
    this.env.broadcast("code", { program });
  }

  // ---------- Methods ----------

  handlers(): Handlers {
    return {
      "code.list": async () => {
        const t = await findToolchain();
        const f = this.env.folder();
        const programs: CodeProgram[] = [];
        for (const n of f ? programNames(codeDir(f)) : []) {
          try {
            programs.push(this.program(n));
            // A long list gives way to everything else the server does.
            await new Promise((r) => setImmediate(r));
          } catch {
            // A folder that isn't a program (no code.json, or one that can't be read) isn't listed.
          }
        }
        return { programs, ...(typeof t === "string" ? { noBuild: t } : {}) };
      },
      "code.read": ({ program, file }) => ({ text: readSource(this.dirOf(program).dir, file) }),
      "code.write": (p, client) => this.write(p, client.actor),
      "code.build": ({ program, why }, client) => this.build(program, client.actor, why),
      "code.breaks": async ({ program, file, lines }) => {
        const { dir, key } = this.dirOf(program);
        const breaks = { ...this.breaks.get(key) };
        if (file !== undefined) {
          if (!sourceNameOk(file)) throw new Error(`"${file.slice(0, 80)}" isn't a source file's name`);
          const own = [...new Set((lines ?? []).filter((l) => Number.isInteger(l) && l > 0))].sort((a, b) => a - b).slice(0, 200);
          if (own.length) breaks[file] = own;
          else delete breaks[file];
          this.breaks.set(key, breaks);
          if (this.run?.job.program === program && this.runDir === dir) await this.run.ask({ ask: "breaks", breaks });
          this.env.broadcast("code", { program });
        }
        return { breaks };
      },
      "live.start": ({ program, paused }) => this.start(program, paused ?? false),
      "live.do": async (p) => {
        const r = this.live();
        if (p.do === "stop") {
          // The state it ends at, if it says so soon: a long step back doesn't hold up Stop.
          const s = await Promise.race([r.ask({ ask: "state" }).catch(() => this.last), new Promise<LiveState | null>((ok) => setTimeout(() => ok(this.last), STOP_MS))]);
          const end = s && { ...this.full(s), status: "ended" as const };
          await this.stop();
          if (!end) throw new Error("The run had already ended");
          return end;
        }
        if (p.do === "seek") {
          if (!Number.isFinite(p.t)) throw new Error("Give the time to go to, in seconds");
          return this.publish(await r.ask({ ask: "seek", t: p.t }));
        }
        return this.publish(await r.ask({ ask: p.do }));
      },
      "live.input": async ({ ref, input }) => {
        if (input.kind === "position" && !Number.isFinite(input.value)) throw new Error("A knob's position is a number from 0 to 1");
        const s = await this.live().ask({ ask: "input", ref, input });
        // Worked in the past: what was run after that moment is gone, and so are its stretches in full SPICE.
        const dropped = this.dropDetails(s.reached);
        this.last = this.full(s);
        if (dropped) this.detailsChanged();
        return this.last;
      },
      "live.state": async () => ({ state: this.run ? this.full(await this.run.ask({ ask: "state" })) : null }),
      "live.traces": async ({ from, to, names, points }) => ({ traces: await this.live().ask({ ask: "traces", from, to, names: names.slice(0, 40), points: Math.min(20_000, Math.max(10, points ?? 2000)) }) }),
      "live.detail": ({ from, to }, client) => this.detail(from, to, client.actor),
    };
  }

  /** Ends each stretch's simulation, by its id. */
  private readonly detailStops = new Map<string, AbortController>();
  /** Take away the stretches that end after `t` (s), one still being simulated too. */
  private dropDetails(t: number): boolean {
    const gone = this.details.filter((d) => d.to > t + 1e-6);
    for (const d of gone) {
      this.details.splice(this.details.indexOf(d), 1);
      this.detailStops.get(d.id)?.abort();
    }
    return gone.length > 0;
  }

  /** A stretch again in full SPICE (detail.ts, D0530). */
  private async detail(from: number, to: number, actor: Actor): Promise<LiveDetail> {
    const run = this.live(), cell = this.runCell;
    // `sim.run` simulates the open cell as it is now: that must be the circuit this run plays.
    const check = () => {
      if (this.env.cell() !== cell) throw new Error("Another cell is open now: open the one this program runs in, then simulate in detail");
      if (!sameCircuit(quickNetlist(this.env.engine().state, run.job.net.symbol), run.job.net)) throw new Error("The schematic was changed since this program was started: stop it and play it again, then simulate in detail");
    };
    check();
    if (this.details.some((d) => d.state === "running")) throw new Error("A stretch is being run in full SPICE already: wait for it");
    const { reached } = await run.ask({ ask: "state" });
    const stop = new AbortController(), signal = AbortSignal.any([run.ended, stop.signal]);
    const put = (d: LiveDetail) => {
      if (d.state === "running") this.detailStops.set(d.id, stop);
      else this.detailStops.delete(d.id);
      if (this.run !== run || signal.aborted) return; // another run by now, or a future that was dropped: this stretch isn't part of it
      const i = this.details.findIndex((x) => x.id === d.id);
      if (i < 0) this.details.push(d);
      else this.details[i] = d;
      this.detailsChanged();
    };
    const d = runDetail(from, to, {
      ref: run.job.net.ref,
      reached,
      startAt: async (t) => ({ ...(await this.startAt(t)), hash: firmwareHash(run.job.hex) }),
      simRun: (p) => this.env.simRun(p, actor),
      check, signal,
      update: put,
    });
    put(d);
    return d;
  }

  private write(p: CodeMethods["code.write"]["params"], actor: Actor): CodeProgram {
    const files = p.files ?? {};
    for (const [f, text] of Object.entries(files)) {
      if (!sourceNameOk(f)) throw new Error(`"${f.slice(0, 80)}" can't be a source file's name: a plain name ending in .ino, .c, .cpp, .h, .hpp, .md or .txt`);
      if (typeof text !== "string" || text.length > SOURCE_MAX) throw new Error(`${f} is over ${SOURCE_MAX / 1024} KB`);
    }
    if (p.target !== undefined && p.target !== "uno") throw new Error("Only an Arduino Uno can be the target so far");
    if (p.main !== undefined && !sourceNameOk(p.main)) throw new Error("`main` is the name of a source file");
    if (Object.values(files).reduce((a, t) => a + t.length, 0) > PROGRAM_MAX) throw new Error(`A program's sources are at most ${PROGRAM_MAX / 1024} KB together`);
    const board = p.ref === undefined ? undefined : boardsOf(this.env.engine().state).find((b) => b.ref === p.ref);
    if (p.ref !== undefined && !board) throw new Error(`${p.ref} isn't an Arduino Uno in the open schematic`);
    const dir = programDir(codeDir(this.env.folder() ?? this.env.make()), p.program);
    const old = existsSync(dir) ? readCode(dir) : undefined;
    if (old && p.baseHash !== undefined && p.baseHash !== sourceHashOf(sourcesOf(dir))) throw new Error(`${p.program} was changed since you read it: read it again, then write`);
    if (!old && p.baseHash) throw new Error(`There is no program ${p.program} any more`);
    // Written whole, over what may be someone else's work: only by one who read what is there.
    const over = Object.keys(files).filter((f) => existsSync(join(dir, f)) && readSource(dir, f) !== files[f]);
    if (over.length && p.baseHash === undefined) throw new Error(`${over.join(", ")} ${over.length === 1 ? "is" : "are"} in ${p.program} already: read it first, then write with the hash it was read at (baseHash, the program's sourceHash)`);
    const main = p.main ?? old?.main ?? Object.keys(files).find((f) => /\.ino$/i.test(f)) ?? `${p.program}.ino`;
    if (!old && !(main in files)) files[main] = NEW_SKETCH;
    if (old && !(main in files) && !sourceFiles(dir).includes(main)) throw new Error(`${main} isn't in the program`);
    for (const [f, text] of Object.entries(files)) writeFileWhole(join(dir, f), text);
    const only = boardsOf(this.env.engine().state);
    const part = board?.symbol ?? old?.part ?? (only.length === 1 ? only[0]!.symbol : undefined);
    const code: CodeJson = { ...(old ?? { schemaVersion: 1 as const }), title: p.title?.trim().slice(0, 200) || old?.title || p.program, target: "uno", main, ...(part ? { part } : {}) };
    if (p.summary !== undefined) {
      const text = p.summary.trim().slice(0, 4000);
      if (text) code.summary = { text, by: actor, at: new Date().toISOString(), sourceHash: sourceHashOf(sourcesOf(dir)) };
      else delete code.summary;
    }
    writeCode(dir, code);
    const sourceHash = sourceHashOf(sourcesOf(dir)), why = p.why?.trim().slice(0, 1000);
    logCode(dir, { by: actor, what: "write", ...(why ? { why } : {}), ...(Object.keys(files).length ? { files: Object.keys(files) } : {}), sourceHash });
    this.changed(p.program);
    return this.program(p.program);
  }

  private async build(name: string, actor: Actor, why?: string): Promise<CodeProgram> {
    const { dir } = this.dirOf(name);
    const cell = this.env.cell();
    const same = () => {
      if (this.env.cell() !== cell) throw new Error(`Another cell was opened while ${name} was being built: open its cell and build it again`);
    };
    if (this.building.has(dir)) throw new Error(`${name} is being built already`);
    if (this.env.signIn() && !fenced()) throw new Error("Programs aren't built on this server: people sign in here, and the compiler can't be fenced off from the server's files. The fence is bubblewrap, on Linux: install it, or allow it for the service Qixi runs as");
    const t = await findToolchain();
    if (typeof t === "string") throw new Error(t);
    this.building.add(dir);
    try {
      const sources = sourcesOf(dir);
      const built = await buildProgram(t, name, readCode(dir).main, sources, sourceHashOf(sources));
      same();
      const board = this.boardOf(readCode(dir));
      if (built.hex && built.elf) {
        writeFileWhole(join(dir, built.build.hex!), built.hex);
        writeFileWhole(join(dir, built.build.elf!), built.elf);
        if (board) {
          try {
            const net = quickNetlist(this.env.engine().state, board.symbol);
            fits(net);
            const w = new LiveWorker({ id: "probe", program: name, hex: built.hex, net, lines: [], vars: [], notes: [] });
            try {
              built.build.pinsSeen = await w.ask({ ask: "probe", seconds: PROBE_S });
            } finally {
              await w.stop();
            }
          } catch {
            // The pin check then goes by the source alone.
          }
        }
      }
      same();
      // Read again: the title or summary may have been written meanwhile.
      const code = readCode(dir);
      writeCode(dir, { ...code, ...(board && !code.part ? { part: board.symbol } : {}), build: built.build });
      const reason = why?.trim().slice(0, 1000);
      logCode(dir, { by: actor, what: "build", ...(reason ? { why: reason } : {}), sourceHash: built.build.sourceHash, ok: built.build.ok });
      if (built.hex && board) this.putOn(board, `${name}.hex`, built.hex, actor);
      this.changed(name);
      return this.program(name);
    } finally {
      this.building.delete(dir);
    }
  }

  /** The .hex on the part, as `sim.firmware.set` does: a full SPICE run then runs the same program. */
  private putOn(board: { ref: string; symbol: string }, file: string, hex: string, actor: Actor): void {
    writeHex(simViewDir(this.env.make()), file, hex);
    const e = this.env.engine();
    const now = Object.values(e.state.sheets).flatMap((d) => d.symbols).find((s) => s.uuid === board.symbol)?.fields[FIRMWARE_FIELD]?.trim();
    if (now !== file) e.dispatch(actor, { type: "symbol.setField", args: { uuid: board.symbol, name: FIRMWARE_FIELD, value: file } }, { why: `${board.ref} runs ${file}` });
    this.env.simChanged();
  }

  // ---------- Starting and stopping ----------

  private runDir: string | undefined;
  private runCell: string | undefined;

  private async start(name: string, paused: boolean): Promise<LiveState> {
    const { dir, key } = this.dirOf(name);
    const p = this.program(name);
    const b = p.code.build;
    if (!b?.ok || p.buildState === "none") throw new Error(`${name} ${b && !b.ok ? "didn't build" : "isn't built yet"}: build it first`);
    const board = this.boardOf(p.code);
    if (!board) throw new Error(`${name} has no Arduino Uno to run on in the open schematic${p.code.part ? " (its part is gone: choose another)" : ""}`);
    const hex = readBuilt(dir, b.hex!)?.toString("latin1"), elf = readBuilt(dir, b.elf!);
    if (!hex || !elf) throw new Error(`${name}'s build is gone: build it again`);
    const debug = { elf: new Uint8Array(elf), sources: sourcesOf(dir) };
    // Before anything is waited for: the person may open another cell meanwhile.
    const net = quickNetlist(this.env.engine().state, board.symbol), cell = this.env.cell(), breaks = this.breaks.get(key) ?? {};
    fits(net);
    await this.stop(false);
    this.details.length = 0;
    const worker = new LiveWorker(
      {
        id: randomUUID(), program: name, hex, net, debug, lines: [], vars: [],
        notes: p.buildState === "old" ? ["The source has changed since this was built: the run is of the old build, and lines may not fit."] : [],
      },
      (s) => this.run === worker && this.publish(s),
      (why) => {
        if (this.run !== worker) return;
        this.run = undefined;
        if (this.last) this.env.broadcast("live", (this.last = { ...this.last, status: "error", error: why }));
      },
    );
    this.run = worker;
    this.runDir = dir;
    this.runCell = cell;
    await worker.ask({ ask: "breaks", breaks });
    const first = await worker.ask({ ask: "begin" });
    return this.publish(paused ? first : await worker.ask({ ask: "play" }));
  }

  private async stop(tell = true): Promise<void> {
    const r = this.run;
    this.run = undefined;
    this.runDir = undefined;
    this.runCell = undefined;
    this.last = null;
    if (r) await r.stop();
    if (r && tell) this.env.broadcast("live", null);
  }
}
