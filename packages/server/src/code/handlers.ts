/**
 * The Code view's and the live run's methods (core live-run.ts, D0528): a cell's programs, their builds, and the live
 * runs, one a person and cell (runs.ts, D0532), each followed by every window that sees it.
 */
import { wifiWaitWords } from "./wifi-wait.ts";
import { randomUUID } from "node:crypto";
import { mayWriteRules } from "@zhinu/kb-host";
import { existsSync, lstatSync, readFileSync, statSync } from "node:fs";
import { basename, isAbsolute, join, relative } from "node:path";
import {
  esp32camSays, type Actor, type ArmsJob, boardsOf, boardThatOnlyWires, cameBuilt, isSource, type CodeTarget, CODE_TARGETS, type CodeEvents, type CodeJson, type CodeMethods, CODE_SCHEMA_VERSION, type CodeProgram, type Engine, FIRMWARE_FIELD, firmwareHash, IMAGE_MAX, imageNameOk, isQuantity, type LiveDetail, type LiveState, plainNet, computeNetlist, quickNetlist, type QuickNetlist, quickNets, runsImage, esp32Lacks, esp32OtherCore, sameCircuit, lineHunks, textLines, movedLine,
} from "@zhinu/core";
import { writeHex } from "../sim/firmware.ts";
import { simViewDir } from "../sim/view.ts";
import { buildProgram, findToolchain, type Toolchain } from "./build.ts";
import { findEsp32Toolchain } from "./build-esp32.ts";
import { findPicoToolchain } from "./build-pico.ts";
import { type DetailHost, runDetail } from "./detail.ts";
import { LiveWorker } from "./live-host.ts";
import { picoFlash } from "./live-pico-image.ts";
import { asked } from "../access/limits.ts";
import { personKey, samePerson } from "../access/store.ts";
import { chipOf, pinRows, pinsInSource, PROBE_ESP32_S, PROBE_S } from "./pins.ts";
import { type Run, type RunClient, Runs, type RunsEnv } from "./runs.ts";
import { fenced } from "./tool-run.ts";
import { checkFront, checkText, textHash, textOf } from "./text-files.ts";
import { codeDir, lastLogged, logCode, programDir, programNames, PROGRAM_MAX, readBuilt, readCode, readSource, SOURCE_MAX, sourceFiles, sourceHashOf, sourceNameOk, sourcesOf, writeCode, writeFileWhole } from "./programs.ts";

/** `wiring.*` is wiring-host.ts, `arms.*` is arms-host.ts, `sources.*` sources-host.ts. */
type Handlers = { [M in Exclude<keyof CodeMethods, `${"wiring" | "arms" | "sources"}.${string}`>]: (params: CodeMethods[M]["params"], client: RunClient) => Promise<CodeMethods[M]["result"]> | CodeMethods[M]["result"] };

export interface CodeHostEnv extends RunsEnv {
  engine(): Engine;
  /** Whether people sign in here (Q0058): then others can write what the owner builds. */
  signIn(): boolean;
  /** The open cell's id. */
  cell(): string | undefined;
  /** Its name, for people. */
  cellName(): string;
  /** The open cell's folder, if it has one; `make` creates it. */
  folder(): string | undefined;
  /** The knowledge base's folder. */
  kb(): string | undefined;
  /** May change a program's text. */
  writes(c: RunClient): boolean;
  make(): string;
  filesChanged(): void;
  /** A part's simulation field changed. */
  simChanged(): void;
  /** The session's own `sim.run`, for a stretch in full SPICE (detail.ts). */
  simRun: (params: Parameters<DetailHost["simRun"]>[0], actor: Actor) => ReturnType<DetailHost["simRun"]>;
  /** The assemblies its servos turn (arms-host.ts, Q0066): what moves them, and `net` with what is said of those servos. */
  arms(net: QuickNetlist): Promise<{ net: QuickNetlist; arms?: ArmsJob; notes: string[] }>;
  /** `net` with what its sensors sense (sources-host.ts, Q0071). */
  sources(net: QuickNetlist): Promise<QuickNetlist>;
  broadcast<E extends Exclude<keyof CodeEvents, "live">>(event: E, data: CodeEvents[E]): void;
}

const NEW_SKETCH = "void setup() {\n}\n\nvoid loop() {\n}\n";

/** How long Stop waits for the run's last state. */
const STOP_MS = 500;
/** Furthest a run is taken at once by `ahead` (s). */
const AHEAD_MAX = 24 * 3600;
/** Most nets the quick circuit takes: its work grows with their cube, and 300 already is far from real time. */
const NETS_MAX = 300;
export function fits(net: QuickNetlist): void {
  const nets = new Set([...net.parts.flatMap((p) => quickNets(p)), ...net.pins.flatMap((p) => p.net ?? [])]).size;
  if (nets > NETS_MAX) throw new Error(`This circuit is too big for a live run: ${nets} nets, and it takes ${NETS_MAX}`);
}

/** Said with every run of an ESP32 (Q0114). */
const ESP32_SAYS = ["An ESP32's program runs without breakpoints and line steps so far; its variables can be read while it is paused.", "A loop() without a delay runs much slower than real time here; one that waits with delay() keeps up better."];

/** Most text sent to a run's Serial at once. */
const SERIAL_IN_MAX = 256;
/** What a program for this board is built for. */
const isLoaded = (c: CodeJson, dir: string) => cameBuilt(c, sourceFiles(dir));
const targetOf = (b: ReturnType<typeof boardsOf>[number] | undefined): CodeTarget | undefined => b?.pins.chip;
const BOARDS = "Arduino Uno or Nano, Raspberry Pi Pico, ESP32-DevKitC or ESP32-CAM";
/** The build tools a target needs, how they are called, and whether that is one thing. */
const TOOLS = {
  avr: { find: findToolchain, name: "Arduino tools", it: "them" },
  pico: { find: findPicoToolchain, name: "compiler for the Pico", it: "it" },
  esp32: { find: findEsp32Toolchain, name: "compiler for the ESP32", it: "it" },
} as const;
type ToolsFor = keyof typeof TOOLS;
/** A server's install brings the Uno's and the Pico's compilers (Q0113), not the ESP32's. */
const NOT_YET = "Qixi can't add it to a server yet";

/**
 * Why somebody who isn't the owner can't build here, in words for them: building is the owner's (access/methods.ts), and
 * how the tools or the fence get there is the owner's business. For a program that never was built, which can't play then:
 * what else it needs, and an example that plays at once.
 */
export function visitorSays(o: { server: boolean; fence: boolean; tools: boolean; chip: ToolsFor }, unbuilt: { servo: boolean } | undefined): string {
  const here = o.server ? "this server" : "this Qixi", This = o.server ? "This server" : "This Qixi";
  const missing = o.fence && !o.tools;
  const why = !o.fence ? `Programs can't be built on ${here} as it is set up. Its owner can change that`
    : missing ? `${This} has no ${TOOLS[o.chip].name}, so programs can't be built here. ${o.server && o.chip === "esp32" ? NOT_YET : `Its owner can add ${TOOLS[o.chip].it}`}`
    : `Only the server admin can build programs. Ask them to open this cell and press Build`;
  if (!unbuilt) return why;
  return `${why}${missing && unbuilt.servo ? "; this program also needs Arduino's Servo library" : ""}. The example Knob dimmer comes built and plays here right away`;
}
const usesServo = (dir: string) => sourceFiles(dir).some((x) => /^\s*#\s*include\s*<Servo\.h>/m.test(readFileSync(join(dir, x), "utf8")));

/** What an ESP32's program will miss in a run, said before it is started. */
const esp32Before = (sources: Record<string, string>, code: CodeJson): string[] => {
  const waits = wifiWaitWords(sources);
  // A program that waits for Wi-Fi without end is told so in more words.
  return [...waits, ...esp32Lacks(sources, code.build?.tool).filter((l) => !waits.length || !l.startsWith("Wi-Fi")), ...(code.target === "esp32cam" ? esp32camSays(sources) : [])];
};

const NO_FENCE = "Programs aren't built on this server: people sign in here, and the compiler can't be fenced off from the server's files. The fence is bubblewrap, on Linux: install it, or allow it for the service Qixi runs as";

export class CodeHost {
  private readonly env: CodeHostEnv;
  /** Breakpoints by person, cell folder and program, for as long as this server runs. */
  private readonly breaks = new Map<string, Record<string, number[]>>();
  private readonly building = new Set<string>();
  readonly runs: Runs;

  /** Somebody may no longer be here: their programs end. */
  left(person: string): void {
    for (const r of [...this.runs.list]) if (samePerson(r.by, person)) void this.runs.end(r).catch((e: Error) => console.error(`Qixi: a program couldn't be ended: ${e.message}`));
  }

  constructor(env: CodeHostEnv) {
    this.env = env;
    this.runs = new Runs(env);
  }

  close(): void {
    this.runs.close();
  }

  /** A window went, or shows another cell: a run nobody sees any more waits. */
  look(): void {
    this.runs.look();
  }

  /** The run this one works (`id`, else their own). */
  private worked(client: RunClient, id: string | undefined, find: "worked" | "ended" = "worked"): Run {
    const r = this.runs[find](client, this.env.cell(), id);
    r.used = Date.now();
    this.followed(client, r);
    return r;
  }
  /** An agent's call shows that it follows the run; one that may only watch doesn't keep it from ending. */
  private followed(client: RunClient, r: Run): void {
    if (client.actor.kind === "agent" && this.runs.may(client, r) !== "watch") r.asked = Date.now();
  }
  /** The run this one sees on a cell, as it is now; when it ends meanwhile, the one they see then. */
  private async now(client: RunClient, cell: string | undefined): Promise<LiveState | null> {
    for (;;) {
      const r = this.runs.seen(client, cell);
      if (!r) return null;
      this.followed(client, r);
      try {
        return this.runs.view(client, r, await r.worker.ask({ ask: "state" }));
      } catch (e) {
        if (this.runs.list.includes(r)) throw e;
      }
    }
  }
  /** A new state, told to everyone who sees the run and answered to the one who asked. */
  private publish(client: RunClient, r: Run, s: LiveState): LiveState {
    this.runs.publish(r, s);
    return this.runs.view(client, r, s);
  }
  private breaksOf(person: string, dir: string): string {
    return `person ${personKey(person)}\n${dir}`;
  }
  /** Whose breakpoints one's own are, and one's own runs': the person's, or those of an agent that works for nobody in particular. */
  private ownBreaks(client: RunClient, dir: string): string {
    const { person } = this.env.who(client);
    return person === undefined ? `agent ${client.actor.id}\n${dir}` : this.breaksOf(person, dir);
  }
  /** Whose breakpoints a call means, and the run to tell: `id`'s, else one's own. Never those of a run one happens to see. */
  private breaksFor(client: RunClient, program: string, dir: string, id: string | undefined): { key: string; run?: Run | undefined } {
    if (id !== undefined) {
      const run = this.worked(client, id);
      if (run.dir !== dir) throw new Error(`That run is of ${run.worker.job.program}, not of ${program}`);
      return { key: run.breaksOf!, run };
    }
    const key = this.ownBreaks(client, dir);
    return { key, run: this.runs.list.find((r) => r.cell === this.env.cell() && r.breaksOf === key) };
  }

  // ---------- Programs ----------

  private dirOf(program: string): { dir: string } {
    const f = this.env.folder();
    if (!f) throw new Error("This cell has no folder yet, so it has no programs");
    const dir = programDir(codeDir(f), program);
    if (!existsSync(dir)) throw new Error(`No program ${program} in this cell. It has: ${programNames(codeDir(f)).join(", ") || "none"}`);
    return { dir };
  }

  /** The board a program runs on: the one it names, else the only one there is. */
  private boardOf(code: CodeJson): ReturnType<typeof boardsOf>[number] | undefined {
    const all = boardsOf(this.env.engine().state);
    return all.find((b) => b.symbol === code.part) ?? (code.part === undefined && all.length === 1 ? all[0] : undefined);
  }

  /** Said instead of "no board": there is one, for wiring only. */
  private onlyWires(ref?: string): string | undefined {
    const b = boardThatOnlyWires(this.env.engine().state);
    return b && (ref === undefined || b.ref === ref) ? `${b.ref}: ${b.why}` : undefined;
  }

  /** A program's hash and the pins its source names, kept until a file is another one, or has another size or time.
   * Not kept while a file is new: two changes within a few milliseconds can have the same times (third look, R2). */
  private readonly known = new Map<string, { files: string; sourceHash: string; named: ReturnType<typeof pinsInSource> }>();
  private read(dir: string, target: CodeTarget = "uno"): { sourceHash: string; named: ReturnType<typeof pinsInSource> } {
    const stats = sourceFiles(dir).map((f) => [f, lstatSync(join(dir, f), { bigint: true })] as const);
    const files = JSON.stringify([chipOf(target), ...stats.map(([f, s]) => [f, `${s.ino}`, `${s.size}`, `${s.mtimeNs}`, `${s.ctimeNs}`])]);
    const old = this.known.get(dir);
    if (old?.files === files) return old;
    const sources = sourcesOf(dir), now = { files, sourceHash: sourceHashOf(sources), named: pinsInSource(sources, chipOf(target)) };
    if (this.known.size > 500) this.known.clear();
    if (stats.every(([, s]) => Date.now() - Number(s.ctimeMs) > 1000)) this.known.set(dir, now);
    else this.known.delete(dir);
    return now;
  }

  private program(name: string): CodeProgram {
    const { dir } = this.dirOf(name);
    const code = readCode(dir);
    const { sourceHash, named } = this.read(dir, code.target);
    const board = this.boardOf(code);
    const b = code.build;
    const has = b?.ok && (runsImage(code.target) ? b.image && existsSync(join(dir, b.image)) : b.hex && b.elf && existsSync(join(dir, b.hex)) && existsSync(join(dir, b.elf)));
    const project = this.env.engine().state;
    const net = board && quickNetlist(project, board.symbol);
    const on = new Map(computeNetlist(project).nets.map((n) => [plainNet(n.name), n.nodes.filter((x) => x.ref !== board?.ref && !x.ref.startsWith("#")).map((x) => `${x.ref}.${x.pin}`)]));
    const before = chipOf(code.target) === "esp32" ? esp32Before(sourcesOf(dir), code) : [];
    return {
      name, code, ...(board ? { ref: board.ref } : {}), files: sourceFiles(dir), sourceHash,
      buildState: !b ? "none" : !b.ok ? (b.sourceHash === sourceHash ? "failed" : "old") : !has ? "none" : b.sourceHash === sourceHash ? "current" : "old",
      pins: pinRows(named, net, (n) => on.get(n) ?? [], b?.ok && b.sourceHash === sourceHash ? b.pinsSeen : undefined, isLoaded(code, dir)),
      ...(before.length ? { before } : {}),
      ...lastLogged(dir),
    };
  }

  private changed(program: string): void {
    this.env.filesChanged();
    this.env.broadcast("code", { program });
  }

  // ---------- Methods ----------

  /** Every live run here, for the owner's Server page, and an end to one of them. */
  working(): { id: string; by: string; what: string; since?: string }[] {
    return this.runs.list.map((r) => ({ id: r.worker.job.id, by: r.by, what: `${r.cellName}, ${r.worker.job.program}`, ...(r.since ? { since: r.since } : {}) }));
  }
  async stopRun(id: string): Promise<void> {
    const r = this.runs.list.find((x) => x.worker.job.id === id);
    if (r) await this.runs.end(r);
  }

  handlers(): Handlers {
    return {
      "code.list": async (_p, client) => {
        const picos = boardsOf(this.env.engine().state).filter((b) => b.pins.chip === "pico").map((b) => b.ref);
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
        const noBuild = await this.whyNoBuild(client, programs);
        return { programs, ...(noBuild ? { noBuild } : {}), ...(picos.length ? { picos } : {}) };
      },
      "code.read": ({ program, file }, client) => this.readFile(this.dirOf(program).dir, file, client),
      "code.write": (p, client) => this.write(p, client),
      "code.build": ({ program, why }, client) => this.build(program, client.actor, why),
      "code.load": (p, client) => this.load(p, client),
      "code.breaks": async ({ program, file, lines, line, on, run: id }, client) => {
        const { dir } = this.dirOf(program), { key, run } = this.breaksFor(client, program, dir, id);
        const breaks = { ...this.breaks.get(key) };
        if (file !== undefined) {
          if (!sourceNameOk(file)) throw new Error(`"${file.slice(0, 80)}" isn't a source file's name`);
          // One line on or off keeps the file's others as they are now, not as the one asking last saw them.
          const wanted = line === undefined ? (lines ?? []) : [...(breaks[file] ?? []).filter((l) => l !== line), ...(on === false ? [] : [line])];
          const own = [...new Set(wanted.filter((l) => Number.isInteger(l) && l > 0))].sort((a, b) => a - b).slice(0, 200);
          if (own.length) breaks[file] = own;
          else delete breaks[file];
          this.breaks.set(key, breaks);
          // A run goes on with the text it was built from: lines of a newer one are for its next start.
          const later = run?.sourceHash !== undefined && run.sourceHash !== this.read(dir).sourceHash;
          if (run && !later && run.last?.status !== "error") await run.worker.ask({ ask: "breaks", breaks });
          this.env.broadcast("code", { program });
          return { breaks, ...(later ? { later } : {}) };
        }
        return { breaks };
      },
      "live.start": ({ program, paused, arms }, client) => this.start(program, paused ?? false, client, arms !== false),
      "live.do": async (p, client) => {
        const r = this.worked(client, p.run, p.do === "stop" ? "ended" : "worked");
        if (p.do === "stop") {
          // The state it ends at, if it says so soon: a long step back doesn't hold up Stop.
          const s = await Promise.race([r.worker.ask({ ask: "state" }).catch(() => r.last), new Promise<LiveState | null>((ok) => setTimeout(() => ok(r.last), STOP_MS))]);
          const end = s && { ...this.runs.view(client, r, s), status: "ended" as const };
          await this.runs.end(r);
          if (!end) throw new Error("The run had already ended");
          return end;
        }
        if (p.do === "seek") {
          if (!Number.isFinite(p.t)) throw new Error("Give the time to go to, in seconds");
          return this.publish(client, r, await r.worker.ask({ ask: "seek", t: p.t }));
        }
        if (p.do === "ahead") {
          if (!Number.isFinite(p.t) || p.t > AHEAD_MAX) throw new Error(`Give the time to run on to, in seconds, at most ${AHEAD_MAX}`);
          return this.publish(client, r, await r.worker.ask({ ask: "ahead", t: p.t }));
        }
        return this.publish(client, r, await r.worker.ask({ ask: p.do }));
      },
      "live.allow": async ({ others, run }, client) => {
        const r = this.worked(client, run);
        if (this.runs.may(client, r) !== "own") throw new Error(`Only ${r.by} says who works this run`);
        r.others = others === true;
        return this.publish(client, r, await r.worker.ask({ ask: "state" }));
      },
      "live.input": async ({ ref, input, run }, client) => {
        const sensed = isQuantity(input.kind);
        if (input.kind === "serial" && !(typeof input.value === "string" && input.value.length > 0 && input.value.length <= SERIAL_IN_MAX)) throw new Error(`What is sent over Serial is text of 1 to ${SERIAL_IN_MAX} characters`);
        if (!sensed && !["position", "pressed", "arm", "draw", "serial"].includes(input.kind)) throw new Error("An input is a knob's position, a button pressed, a servo's arm or draw, or what a sensor senses: its temperature, humidity or distance");
        if (sensed && input.value !== null && !(Number.isFinite(input.value) && Math.abs(input.value as number) <= 1e6)) throw new Error("What a sensor senses is a number (°C, %RH or mm), or null to hand it back to its source");
        if (input.kind === "position" && !Number.isFinite(input.value)) throw new Error("A knob's position is a number from 0 to 1");
        if ((input.kind === "arm" || input.kind === "draw") && input.value !== null && !(Number.isFinite(input.value) && Math.abs(input.value) <= (input.kind === "arm" ? 3600 : 100) && (input.kind === "arm" || input.value >= 0))) throw new Error(input.kind === "arm" ? "A servo's arm is an angle in degrees, or null to hand it back" : "A servo's draw is a current in A, from 0 to 100, or null to hand it back");
        const r = this.worked(client, run);
        // Only of a servo in this run's circuit: other names would stay here, and the worker refuses them.
        if ((input.kind === "arm" || input.kind === "draw") && r.worker.job.net.parts.some((x) => x.kind === "servo" && x.ref === ref)) r.given?.set(`${ref} ${input.kind}`, { by: client, at: Date.now() });
        const s = await r.worker.ask({ ask: "input", ref, input });
        // Worked in the past: what was run after that moment is gone, and so are its stretches in full SPICE.
        if (this.dropDetails(r, s.reached)) return this.publish(client, r, s);
        r.last = s;
        return this.runs.view(client, r, s);
      },
      "live.state": async (_p, client) => ({ state: await this.now(client, this.env.cell()) }),
      "live.traces": async ({ from, to, names, points, run }, client) => {
        const cell = this.env.cell(), r = run === undefined ? this.runs.seen(client, cell) : this.runs.named(client, cell, run);
        if (!r) throw new Error("No program is running: start one first");
        this.followed(client, r);
        return { traces: await r.worker.ask({ ask: "traces", from, to, names: names.slice(0, 40), points: Math.min(20_000, Math.max(10, points ?? 2000)) }) };
      },
      "live.detail": ({ from, to, run }, client) => this.detail(from, to, client, run),
    };
  }

  /** Take away the run's stretches that end after `t` (s), one still being simulated too. */
  private dropDetails(r: Run, t: number): boolean {
    const gone = r.details.filter((d) => d.to > t + 1e-6);
    for (const d of gone) {
      r.details.splice(r.details.indexOf(d), 1);
      r.detailStops.get(d.id)?.abort();
    }
    return gone.length > 0;
  }

  /** A stretch again in full SPICE (detail.ts, D0530). */
  private async detail(from: number, to: number, client: RunClient, id: string | undefined): Promise<LiveDetail> {
    const run = this.worked(client, id), { worker, details, cell } = run;
    if (worker.job.net.chip) throw new Error(`A stretch in full SPICE is for an Arduino Uno or Nano so far: ${worker.job.net.chip === "esp32" ? "an ESP32" : "a Pico"}'s run has the quick circuit only`);
    // `sim.run` simulates the open cell as it is now: that must be the circuit this run plays.
    const check = () => {
      if (this.env.cell() !== cell) throw new Error("Another cell is open now: open the one this program runs in, then simulate in detail");
      if (!sameCircuit(quickNetlist(this.env.engine().state, worker.job.net.symbol), worker.job.net)) throw new Error("The schematic was changed since this program was started: stop it and play it again, then simulate in detail");
    };
    check();
    const free = () => {
      if (details.some((d) => d.state === "running")) throw new Error("A stretch is being run in full SPICE already: wait for it");
    };
    free();
    const { reached } = await worker.ask({ ask: "state" });
    free(); // another may have been asked for meanwhile; from here to `put` nothing is waited for
    const stop = new AbortController(), signal = AbortSignal.any([worker.ended, stop.signal]);
    const put = (d: LiveDetail) => {
      if (d.state === "running") run.detailStops.set(d.id, stop);
      else run.detailStops.delete(d.id);
      if (!this.runs.list.includes(run) || signal.aborted) return; // ended meanwhile, or a future that was dropped
      const i = details.findIndex((x) => x.id === d.id);
      if (i < 0) details.push(d);
      else details[i] = d;
      if (run.last) this.runs.publish(run);
    };
    const d = runDetail(from, to, {
      ref: worker.job.net.ref,
      reached,
      startAt: async (t) => ({ ...(await worker.ask({ ask: "startAt", t })), hash: firmwareHash(worker.job.hex) }),
      simRun: (p) => this.env.simRun(p, client.actor),
      check, signal,
      update: put,
    });
    put(d);
    return d;
  }

  /** Everyone's breakpoints stay at their lines when a source is written; one on a line that is gone goes with it. */
  private moveBreaks(dir: string, file: string, was: string, is: string): void {
    const mine = [...this.breaks].filter(([key, b]) => key.endsWith(`\n${dir}`) && b[file]);
    if (!mine.length || was === is) return;
    const hunks = lineHunks(textLines(was), textLines(is));
    for (const [key, b] of mine) {
      const { [file]: old, ...rest } = b, lines = [...new Set(old!.flatMap((l) => movedLine(hunks, l) ?? []))];
      this.breaks.set(key, lines.length ? { ...rest, [file]: lines } : rest);
    }
  }

  private readFile(dir: string, file: string, client: RunClient): CodeMethods["code.read"]["result"] {
    readSource(dir, file); // its checks: the name, no link, the size
    const bytes = readFileSync(join(dir, file)), { text, not } = textOf(bytes), hash = textHash(bytes);
    const w = lastLogged(dir, file).written, readOnly = not ?? (this.env.writes(client) ? undefined : "You can look at this Qixi's programs, not change them");
    return { text, hash, ...(readOnly ? { readOnly } : {}), ...(w ? { written: { by: w.by, at: w.at, ...(w.why ? { why: w.why } : {}), ...(w.hashes?.[file] !== undefined && w.hashes[file] !== hash ? { since: true } : {}) } } : {}) };
  }

  private write(p: CodeMethods["code.write"]["params"], client: RunClient): CodeMethods["code.write"]["result"] {
    const { actor } = client;
    if (p.cell !== undefined && p.cell !== this.env.cell()) throw new Error("Another cell is open now: nothing was written. Open the program's cell, then save");
    const files = p.files ?? {};
    for (const [f, text] of Object.entries(files)) {
      if (!sourceNameOk(f)) throw new Error(`"${f.slice(0, 80)}" can't be a source file's name: a plain name ending in .ino, .c, .cpp, .h, .hpp, .md or .txt`);
      checkText(f, text, SOURCE_MAX);
    }
    if (p.target !== undefined && !Object.hasOwn(CODE_TARGETS, p.target)) throw new Error(`Only an ${BOARDS} can be the target so far`);
    if (p.main !== undefined && !sourceNameOk(p.main)) throw new Error("`main` is the name of a source file");
    if (Object.values(files).reduce((a, t) => a + Buffer.byteLength(t), 0) > PROGRAM_MAX) throw new Error(`A program's sources are at most ${PROGRAM_MAX / 1024} KB together`);
    const board = p.ref === undefined ? undefined : boardsOf(this.env.engine().state).find((b) => b.ref === p.ref);
    if (p.ref !== undefined && !board) throw new Error(this.onlyWires(p.ref) ?? `${p.ref} isn't an ${BOARDS} in the open schematic`);
    const dir = programDir(codeDir(this.env.folder() ?? this.env.make()), p.program);
    const kb = this.env.kb();
    if (kb && !/^projects[\\/]/.test(relative(kb, dir)) && !this.env.who(client).owner) throw new Error("Only the server admin changes library cells");
    const old = existsSync(dir) ? readCode(dir) : undefined;
    if (old && p.baseHash !== undefined && p.baseHash !== sourceHashOf(sourcesOf(dir))) throw new Error(`${p.program} was changed since you read it: read it again, then write`);
    if (!old && p.baseHash) throw new Error(`There is no program ${p.program} any more`);
    const read = p.fileHashes ?? {}, there = new Map(sourceFiles(dir).map((f) => [f, readFileSync(join(dir, f))]));
    for (const f of Object.keys(files)) {
      const is = there.get(f);
      if (read[f] !== undefined && !is) throw new Error(`${f} isn't in ${p.program} any more`);
      if (read[f] !== undefined && textHash(is!) !== read[f]) throw new Error(`${f} was changed since you read it: read it again, then write`);
    }
    // Written whole, over what may be someone else's work: only by one who read what is there.
    const over = Object.keys(files).filter((f) => read[f] === undefined && existsSync(join(dir, f)) && readSource(dir, f) !== files[f]);
    // The program's hash says nothing of its notes: those need their own.
    const notes = over.filter((f) => /\.(md|txt)$/i.test(f));
    if (notes.length && p.baseHash !== undefined) throw new Error(`${notes.join(", ")} ${notes.length === 1 ? "is" : "are"} in ${p.program} already: read it first, then write with its own hash (fileHashes)`);
    for (const f of Object.keys(files)) {
      const not = there.has(f) && textOf(there.get(f)!).not;
      if (not) throw new Error(`${f} wasn't changed. ${not}`);
      checkFront(f, there.get(f)?.toString("utf8"), files[f]!);
    }
    if (over.length && p.baseHash === undefined) throw new Error(`${over.join(", ")} ${over.length === 1 ? "is" : "are"} in ${p.program} already: read it first, then write with the hash it was read at (baseHash, the program's sourceHash)`);
    // A loaded program has only its notes: its first sketch is what it begins with from then on.
    const ino = Object.keys(files).find((f) => /\.ino$/i.test(f)), main = p.main ?? (old && ino && !isSource(old.main) ? ino : old?.main) ?? ino ?? `${p.program}.ino`;
    if (!old && !(main in files)) files[main] = NEW_SKETCH;
    if (old && !(main in files) && !sourceFiles(dir).includes(main)) throw new Error(`${main} isn't in the program`);
    // What is sent as it was is nobody's change.
    const wrote = Object.entries(files).filter(([f, text]) => !there.has(f) || textHash(there.get(f)!) !== textHash(text));
    for (const [f] of wrote) mayWriteRules(f); // before the first is written
    for (const [f, text] of wrote) {
      writeFileWhole(join(dir, f), text);
      if (there.has(f)) this.moveBreaks(dir, f, there.get(f)!.toString("utf8"), text);
    }
    const only = boardsOf(this.env.engine().state);
    // The board says what it is built for; without one, what was asked.
    const runsOn = board ?? this.boardOf(old ?? { schemaVersion: CODE_SCHEMA_VERSION, title: "", target: "uno", main }), target = targetOf(runsOn) ?? p.target ?? old?.target ?? "uno";
    const part = board?.symbol ?? old?.part ?? (only.length === 1 ? only[0]!.symbol : undefined);
    const code: CodeJson = { ...(old ?? { schemaVersion: CODE_SCHEMA_VERSION }), title: p.title?.trim().slice(0, 200) || old?.title || p.program, target, main, ...(part ? { part } : {}) };
    if (p.summary !== undefined) {
      const text = p.summary.trim().slice(0, 4000);
      if (text) code.summary = { text, by: actor, at: new Date().toISOString(), sourceHash: sourceHashOf(sourcesOf(dir)) };
      else delete code.summary;
    }
    writeCode(dir, code);
    const sourceHash = sourceHashOf(sourcesOf(dir)), why = p.why?.trim().slice(0, 1000);
    logCode(dir, { by: actor, what: "write", ...(why ? { why } : {}), ...(wrote.length ? { files: wrote.map(([f]) => f), hashes: Object.fromEntries(wrote.map(([f, t]) => [f, textHash(t)])) } : {}), sourceHash });
    this.changed(p.program);
    // Each file as this call left it: read afterwards, it could be someone else's by then.
    const left = Object.fromEntries(Object.entries(files).map(([f, t]) => {
      const w = lastLogged(dir, f).written;
      return [f, { hash: textHash(t), ...(w ? { written: { by: w.by, at: w.at, ...(w.why ? { why: w.why } : {}) } } : {}) }];
    }));
    return { ...this.program(p.program), ...(Object.keys(left).length ? { wrote: left } : {}) };
  }

  /** The compiler for this chip, else why nothing can be built, in words for the owner: only they build (others: `visitorSays`). */
  private async toolchain(target: CodeTarget): Promise<Toolchain | string> {
    if (this.env.signIn() && !fenced()) return NO_FENCE;
    const kind = TOOLS[chipOf(target)], t = await kind.find();
    if (typeof t !== "string" || !this.env.signIn()) return t;
    return `This server has no ${kind.name}, so programs can't be built here.${chipOf(target) === "esp32" ? ` ${NOT_YET}` : ` Whoever runs the server adds ${kind.it} with one line in its terminal: sudo qixi-server arduino`}`;
  }

  private async build(name: string, actor: Actor, why?: string): Promise<CodeProgram> {
    const { dir } = this.dirOf(name);
    const cell = this.env.cell();
    const same = () => {
      if (this.env.cell() !== cell) throw new Error(`Another cell was opened while ${name} was being built: open its cell and build it again`);
    };
    if (this.building.has(dir)) throw new Error(`${name} is being built already`);
    if (this.env.signIn() && !fenced()) throw new Error(NO_FENCE);
    const target = targetOf(this.boardOf(readCode(dir))) ?? readCode(dir).target;
    if (isLoaded(readCode(dir), dir)) throw new Error(`${name} was built elsewhere, and its source isn't here: load it again when it has changed`);
    if (readCode(dir).build?.ok && !sourceFiles(dir).some((f) => /\.(ino|c|cc|cpp)$/i.test(f))) throw new Error(`There is nothing to compile in ${name}: its last build stays`);
    const t = await this.toolchain(target);
    if (typeof t === "string") throw new Error(t);
    this.building.add(dir);
    try {
      const sources = sourcesOf(dir);
      const built = await buildProgram(t, name, readCode(dir).main, sources, sourceHashOf(sources), { target });
      same();
      const board = this.boardOf(readCode(dir));
      if (built.elf) {
        if (built.hex) writeFileWhole(join(dir, built.build.hex!), built.hex);
        if (built.image) writeFileWhole(join(dir, built.build.image!), built.image);
        writeFileWhole(join(dir, built.build.elf!), built.elf);
        if (board) {
          try {
            built.build.pinsSeen = await this.probe(name, board.symbol, { hex: built.hex ?? "", ...(built.build.image ? { image: { name: built.build.image, bytes: new Uint8Array(built.image ?? built.elf) } } : {}) });
          } catch {
            // The pin check then goes by the source alone.
          }
        }
      }
      same();
      // Read again: the title or summary may have been written meanwhile.
      const code = readCode(dir);
      writeCode(dir, { ...code, target: targetOf(board) ?? code.target, ...(board && !code.part ? { part: board.symbol } : {}), build: built.build });
      const reason = why?.trim().slice(0, 1000);
      logCode(dir, { by: actor, what: "build", ...(reason ? { why: reason } : {}), sourceHash: built.build.sourceHash, ok: built.build.ok });
      if (built.hex && board) this.putOn(board, `${name}.hex`, built.hex, actor);
      this.changed(name);
      return this.program(name);
    } finally {
      this.building.delete(dir);
    }
  }

  /** What a short run does with each pin. */
  private async probe(name: string, symbol: string, code: { hex: string; image?: { name: string; bytes: Uint8Array } }): Promise<{ pin: string; uses: string[] }[]> {
    const net = quickNetlist(this.env.engine().state, symbol);
    fits(net);
    const w = new LiveWorker({ id: "probe", program: name, ...code, net, lines: [], vars: [], notes: [] });
    try {
      return await w.ask({ ask: "probe", seconds: net.chip === "esp32" ? PROBE_ESP32_S : PROBE_S });
    } finally {
      await w.stop();
    }
  }

  /** A program for a Pico that was built elsewhere (D0538): checked, kept as the program's build, ready to play. */
  private async load(p: CodeMethods["code.load"]["params"], client: RunClient): Promise<CodeProgram> {
    const { actor } = client;
    const file = p.path === undefined ? (p.file ?? "") : basename(p.path), big = `${file.slice(0, 80)} is over ${IMAGE_MAX / 1024 / 1024} MB`;
    if (!imageNameOk(file)) throw new Error(`"${file.slice(0, 80)}" isn't a Pico's program: a .uf2, .elf or .bin is, with a plain name`);
    let bytes: Uint8Array;
    if (p.path !== undefined) {
      const s = isAbsolute(p.path) ? statSync(p.path, { throwIfNoEntry: false }) : undefined;
      if (!s?.isFile()) throw new Error(`There is no file ${p.path.slice(0, 300)}${isAbsolute(p.path) ? "" : ": give its whole path"}`);
      if (s.size > IMAGE_MAX) throw new Error(big);
      bytes = new Uint8Array(readFileSync(p.path));
    } else {
      if (typeof p.data !== "string") throw new Error("Give the program: `file` and `data`, or `path`");
      if (p.data.length > Math.ceil(IMAGE_MAX / 3) * 4) throw new Error(big);
      if (p.data.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(p.data)) throw new Error("`data` is the file's bytes as base64");
      bytes = new Uint8Array(Buffer.from(p.data, "base64"));
    }
    picoFlash(file, bytes); // its checks
    const dir = programDir(codeDir(this.env.folder() ?? this.env.make()), p.program), old = existsSync(dir) ? readCode(dir) : undefined;
    const picos = boardsOf(this.env.engine().state).filter((b) => b.pins.chip === "pico");
    const board = p.ref !== undefined ? picos.find((b) => b.ref === p.ref) : (picos.find((b) => b.symbol === old?.part) ?? (picos.length === 1 ? picos[0] : undefined));
    if (!board) throw new Error(p.ref !== undefined ? `${p.ref} isn't a Raspberry Pi Pico in the open schematic` : picos.length ? `Which one is it for? There are ${picos.map((b) => b.ref).join(", ")}` : "There is no Raspberry Pi Pico in the open schematic for it to run on");
    if (old && (old.target !== "pico" || sourceFiles(dir).some(isSource))) throw new Error(`${p.program} has its own source here, which this file wasn't built from as far as Qixi knows: load it under another name`);
    const why = p.why?.trim().slice(0, 1000), at = new Date().toISOString(), main = old?.main ?? "about.md";
    const image = `build/${p.program}.${file.split(".").pop()!.toLowerCase()}`, cell = this.env.cell();
    let pinsSeen: { pin: string; uses: string[] }[] | undefined;
    try {
      pinsSeen = await this.probe(p.program, board.symbol, { hex: "", image: { name: image, bytes } });
    } catch {
      // The pin check then has nothing to say.
    }
    if (this.env.cell() !== cell) throw new Error("Another cell was opened while the program was being loaded: nothing was kept");
    if (!existsSync(join(dir, main))) writeFileWhole(join(dir, main), `# ${p.title?.trim().slice(0, 200) || p.program}\n\nThis program was built somewhere else and loaded here: Qixi has what runs on the Pico, not its source. Notes about it, such as where the source is, can go here.\n`);
    writeFileWhole(join(dir, image), bytes);
    const sourceHash = sourceHashOf(sourcesOf(dir));
    writeCode(dir, {
      ...(old ?? { schemaVersion: CODE_SCHEMA_VERSION }), title: p.title?.trim().slice(0, 200) || old?.title || p.program, target: "pico", main, part: board.symbol,
      build: { ok: true, at, sourceHash, tool: `${file}, built elsewhere`, image, problems: [], ...(pinsSeen ? { pinsSeen } : {}) },
    });
    logCode(dir, { by: actor, what: "build", why: `Loaded ${file}${why ? `: ${why}` : ""}`, files: [file], hashes: { [file]: textHash(Buffer.from(bytes)) }, sourceHash, ok: true });
    this.changed(p.program);
    return this.program(p.program);
  }

  /** The .hex on the part, as `sim.firmware.set` does: a full SPICE run then runs the same program. */
  private putOn(board: { ref: string; symbol: string }, file: string, hex: string, actor: Actor): void {
    writeHex(simViewDir(this.env.make()), file, hex);
    const e = this.env.engine();
    const now = Object.values(e.state.sheets).flatMap((d) => d.symbols).find((s) => s.uuid === board.symbol)?.fields[FIRMWARE_FIELD]?.trim();
    if (now !== file) e.dispatch(actor, { type: "symbol.setField", args: { uuid: board.symbol, name: FIRMWARE_FIELD, value: file } }, { why: `${board.ref} runs ${file}` });
    this.env.simChanged();
  }

  /** Why this person can't build here, if so; `programs`: those whose needs are said when they were never built. */
  private async whyNoBuild(client: RunClient, programs: readonly CodeProgram[]): Promise<string | undefined> {
    // Of the chip that is here; with both kinds, a build for the other says itself what is missing.
    const boards = boardsOf(this.env.engine().state), first = boards[0]?.pins.chip ?? "uno";
    const target: CodeTarget = boards.every((b) => chipOf(b.pins.chip) === chipOf(first)) ? first : "uno", t = await this.toolchain(target);
    if (this.env.who(client).owner) return typeof t === "string" ? t : undefined;
    const f = this.env.folder(), server = this.env.signIn(), unbuilt = programs.filter((p) => p.buildState === "none" || p.buildState === "failed");
    const tools = typeof (await TOOLS[chipOf(target)].find()) !== "string";
    return visitorSays({ server, fence: !server || fenced(), tools, chip: chipOf(target) }, f && unbuilt.length ? { servo: unbuilt.some((p) => usesServo(join(codeDir(f), p.name))) } : undefined);
  }

  // ---------- Starting and stopping ----------

  private async start(name: string, paused: boolean, client: RunClient, withArms: boolean): Promise<LiveState> {
    const { dir } = this.dirOf(name);
    const p = this.program(name);
    const b = p.code.build;
    if (!b?.ok || p.buildState === "none") {
      const why = await this.whyNoBuild(client, [p]);
      throw new Error(`${name} ${b && !b.ok ? "didn't build" : "isn't built yet"}${why ? `. ${why}` : ": build it first"}`);
    }
    const board = this.boardOf(p.code);
    if (!board) throw new Error(this.onlyWires() ?? `${name} has no ${BOARDS} to run on in the open schematic${p.code.part ? " (its part is gone: choose another)" : ""}`);
    const { chip } = board.pins, image = runsImage(chip);
    // The two ESP32 boards have another flash layout and other memory.
    if ((chip === "esp32cam") !== (p.code.target === "esp32cam") && chipOf(chip) === chipOf(p.code.target)) throw new Error(`${name} was built for ${CODE_TARGETS[p.code.target]}, and ${board.ref} is ${CODE_TARGETS[chip]}: build it again`);
    if (chipOf(chip) !== chipOf(p.code.target)) throw new Error(`${name} was made for ${CODE_TARGETS[p.code.target]}, and ${board.ref} is ${chip === "pico" ? "a Raspberry Pi Pico" : chip === "esp32" ? "an ESP32-DevKitC" : chip === "esp32cam" ? "an ESP32-CAM" : "an Arduino"}`);
    const hex = image ? "" : readBuilt(dir, b.hex!)?.toString("latin1"), elf = b.elf ? readBuilt(dir, b.elf) : undefined, bytes = image ? readBuilt(dir, b.image!) : undefined;
    if (image ? !bytes : !hex || !elf) throw new Error(`${name}'s build is gone: ${isLoaded(p.code, dir) ? "load" : "build"} it again`);
    const debug = elf && { elf: new Uint8Array(elf), sources: sourcesOf(dir) };
    const circuit = quickNetlist(this.env.engine().state, board.symbol), cell = this.env.cell();
    fits(circuit);
    const plain = await this.env.sources(circuit);
    const { net, arms, notes } = withArms ? await this.env.arms(plain) : { net: plain, notes: [] as string[] };
    if (this.env.cell() !== cell) throw new Error("Another cell was opened while this program was being started");
    // From here to `add` nothing is waited for, so two starts at once can't both find room.
    const { person } = this.env.who(client), only = [...new Set(this.env.windows(cell).map((c) => this.env.who(c).person))];
    const by = person ?? (only.length === 1 ? only[0] : undefined) ?? (client.actor.kind === "agent" ? client.actor.model : client.actor.id);
    this.runs.room(by, cell, asked()?.liveRuns);
    const mine = this.ownBreaks(client, dir), breaksOf = person === undefined && only.includes(by) ? this.breaksOf(by, dir) : mine;
    const breaks = { ...this.breaks.get(breaksOf), ...this.breaks.get(mine) };
    if (breaksOf !== mine) this.breaks.set(breaksOf, breaks); // an agent for nobody in particular: the run counts as the one person's here
    const worker = new LiveWorker(
      {
        id: randomUUID(), program: name, hex: hex!, net, ...(debug ? { debug } : {}), ...(bytes ? { image: { name: b.image!, bytes: new Uint8Array(bytes) } } : {}), lines: [], vars: [], ...(arms ? { arms } : {}),
        notes: [...(p.buildState === "old" ? ["The source has changed since this was built: the run is of the old build, and lines may not fit."] : []), ...(chip === "esp32" || chip === "esp32cam" ? [...wifiWaitWords(sourcesOf(dir)), ...ESP32_SAYS, ...(chip === "esp32cam" ? esp32camSays(sourcesOf(dir)) : []), esp32OtherCore(b.tool) ?? [], esp32Lacks(sourcesOf(dir), b.tool)].flat() : []), ...notes],
      },
      (s) => this.runs.list.includes(run) && this.runs.publish(run, s),
      (why) => void this.runs.end(run, true, run.last ? { ...run.last, status: "error", error: why } : undefined),
    );
    const run: Run = { worker, cell, cellName: this.env.cellName(), dir, sourceHash: b.sourceHash, breaksOf, by, others: person === undefined, last: null, details: [], detailStops: new Map(), asked: client.actor.kind === "agent" ? Date.now() : 0, used: Date.now(), since: new Date().toISOString(), given: new Map(), ...(person === undefined && !only.includes(by) ? { nobodys: true } : {}) };
    this.runs.add(run);
    try {
      // An old build's lines aren't the new text's, which the breakpoints are of.
      await worker.ask({ ask: "breaks", breaks: b.sourceHash === this.read(dir).sourceHash ? breaks : {} });
      const first = await worker.ask({ ask: "begin" });
      // The last window may have closed meanwhile: then it waits, as any run nobody watches.
      this.runs.look();
      const s = this.publish(client, run, paused || run.alone !== undefined ? first : await worker.ask({ ask: "play" }));
      this.runs.look();
      return s;
    } catch (e) {
      // Their next Play took its place while it started: that one is their run now.
      const next = !this.runs.list.includes(run) && this.runs.seen(client, cell);
      if (next && this.runs.may(client, next) === "own") return (await this.now(client, cell)) ?? Promise.reject(e);
      void this.runs.end(run);
      throw e;
    }
  }
}
