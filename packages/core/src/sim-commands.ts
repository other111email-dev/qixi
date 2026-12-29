/**
 * Simulation commands (D0097–D0099, D0124), spread into engine.ts `commands`.
 *
 * - Stand-ins are part of the design (D0124): Zhinu.Sim.* fields on the part,
 *   so picking one (by a person, an agent or Zhinü itself before a run) is an
 *   undoable design edit in the history.
 * - Sim files (sims/<name>.cir) are part of the design too: `sim.file.write`.
 *   An agent's .control script that reaches outside the run needs the
 *   person's approval (`sim.file.approve`, people only).
 * - Results are knowledge, not circuit: `sim.run.record` is annotation-only
 *   (off the undo stack), writes facts and overlays, and keeps the newest runs
 *   in memory; the run itself is a folder the server writes (D0124).
 *
 * The host runs ngspice (packages/server) and records what came out with
 * `sim.run.record`; the operating point also becomes knowledge facts on the
 * nets (method "simulated", basis = the design hash, so any later change
 * marks them out of date) and "value" overlays on the schematic.
 *
 * Note on imports: engine.ts imports this file, so CommandError is only used
 * inside functions here (ES module cycle).
 */
import type { Draft } from "immer";
import { z } from "zod";
import { computeNetlist } from "./connectivity.ts";
import { designHash } from "./debug-sim.ts";
import { DESIGN_BASIS } from "./enrich.ts";
import { CommandError, type CommandDef } from "./engine.ts";
import type { Project } from "./model.ts";
import { actorLabel, type Provenance } from "./provenance.ts";
import { describeAnalysis, formatSi, MAX_RUNS, SimRun, type SimKnowledge } from "./sim.ts";
import { simFileRisks, simNameOk, simTextHash } from "./sim-files.ts";
import { standInById } from "./sim-standins.ts";
import { AUTO_STAND_IN_NOTE, paramsText, STAND_IN_FIELD, STAND_IN_NOTE_FIELD, STAND_IN_PARAMS_FIELD, STAND_IN_PINS_FIELD } from "./spice.ts";

const simOf = (d: Draft<Project>): Draft<SimKnowledge> => (d.simulation ??= { models: {}, runs: {} });
const simsOf = (d: Draft<Project>) => (d.sims ??= {});

const symbolOf = (d: Draft<Project>, id: string) => {
  for (const sh of Object.values(d.sheets)) for (const x of sh.symbols) if (x.uuid === id) return x;
  return undefined;
};

/** Set (or, with standIn undefined, remove) a part's stand-in fields (D0124). */
function setStandInFields(d: Draft<Project>, symbol: string, a: { standIn?: string; params?: Record<string, string>; pins?: Record<string, string>; note?: string | undefined }): void {
  const sym = symbolOf(d, symbol);
  if (!sym) throw new CommandError(`No part ${symbol}`);
  const set = (k: string, v: string | undefined) => {
    if (v === undefined || v === "") {
      delete sym.fields[k];
      delete sym.fieldStyles[k];
    } else sym.fields[k] = v;
  };
  if (!a.standIn) {
    for (const k of [STAND_IN_FIELD, STAND_IN_PARAMS_FIELD, STAND_IN_PINS_FIELD, STAND_IN_NOTE_FIELD]) set(k, undefined);
    return;
  }
  const s = standInById(a.standIn);
  if (!s) throw new CommandError(`No stand-in "${a.standIn}"`);
  for (const k of Object.keys(a.params ?? {})) if (!s.params.some((p) => p.name === k)) throw new CommandError(`Stand-in ${s.id} has no parameter "${k}" (it has: ${s.params.map((p) => p.name).join(", ") || "none"})`);
  for (const port of Object.values(a.pins ?? {})) if (!s.ports.some((p) => p.name === port)) throw new CommandError(`Stand-in ${s.id} has no port "${port}" (it has: ${s.ports.map((p) => p.name).join(", ")})`);
  set(STAND_IN_FIELD, s.id);
  set(STAND_IN_PARAMS_FIELD, paramsText(a.params ?? {}));
  set(STAND_IN_PINS_FIELD, Object.entries(a.pins ?? {}).map(([pin, port]) => `${pin}=${port}`).join(" "));
  set(STAND_IN_NOTE_FIELD, a.note);
}

export { AUTO_STAND_IN_NOTE };

/** Topic of the facts a simulation writes (one per net, replaced by the next run). */
export const SIM_FACT_TOPIC = "simulated DC voltage";
/** First source of a fact written by a simulation run. */
export const SIM_FACT_SOURCE = "Qixi simulation";
/** What it said before Q0230: facts already written keep it. */
const OLD_SIM_FACT_SOURCE = "Zhinü simulation";
/** Overlay group of the latest operating point's values. */
export const SIM_OVERLAY_GROUP = "sim:op";

const RunArgs = z.object({
  /** The run as the host made it; uuid, time and who are filled in here. */
  run: z.record(z.string(), z.unknown()),
  /** Write the operating point as facts on the nets (default: yes for op runs). */
  facts: z.boolean().optional(),
  /** Show the operating point on the schematic (default: yes for op runs). */
  overlays: z.boolean().optional(),
});

export const simCommands = {
  /**
   * Use a stand-in model for a part (D0097): for parts with no SPICE model.
   * A design edit since D0124 (Zhinu.Sim.* fields on the part): undoable, in
   * the history with who chose it and why; results made with it name it.
   */
  "sim.model.set": {
    args: z.object({
      symbol: z.string().min(1),
      standIn: z.string().min(1),
      params: z.record(z.string(), z.union([z.string(), z.number()]).transform(String)).default({}),
      pins: z.record(z.string(), z.string()).default({}),
      why: z.string().optional(),
    }),
    apply(d, a, ctx) {
      setStandInFields(d, a.symbol, { standIn: a.standIn, params: a.params, pins: a.pins, note: a.why });
      ctx.touched(a.symbol);
    },
  } satisfies CommandDef<{ symbol: string; standIn: string; params: Record<string, string>; pins: Record<string, string>; why?: string | undefined }>,

  /** Stop using a stand-in for a part. */
  "sim.model.clear": {
    args: z.object({ symbol: z.string().min(1) }),
    apply(d, a, ctx) {
      const sym = symbolOf(d, a.symbol);
      if (!sym?.fields[STAND_IN_FIELD]) throw new CommandError(`No stand-in for ${a.symbol}`);
      setStandInFields(d, a.symbol, {});
      ctx.touched(a.symbol);
    },
  } satisfies CommandDef<{ symbol: string }>,

  /**
   * Stand-ins for several parts in one undoable edit (D0124): what Zhinü
   * adds before a run for parts with no model ("Add stand-in models for P1,
   * Y1"), each marked as its automatic choice unless a note is given.
   */
  "sim.standins.apply": {
    args: z.object({
      parts: z.array(z.object({ symbol: z.string().min(1), standIn: z.string().min(1), params: z.record(z.string(), z.string()).default({}), note: z.string().optional() })).min(1),
    }),
    apply(d, a, ctx) {
      for (const p of a.parts) {
        setStandInFields(d, p.symbol, { standIn: p.standIn, params: p.params, note: p.note ?? AUTO_STAND_IN_NOTE });
        ctx.touched(p.symbol);
      }
    },
  } satisfies CommandDef<{ parts: { symbol: string; standIn: string; params: Record<string, string>; note?: string | undefined }[] }>,

  /**
   * Write a simulation file, sims/<name>.cir (D0124): its whole text. The
   * Simulate form rewrites only its own lines (sim-files.ts setFormLines) and
   * sends the result here. Who wrote it is kept: an agent's .control script
   * that reaches outside the run needs the person's approval to run.
   */
  "sim.file.write": {
    /** `copied`: the text wasn't written by whoever sends it (a run's frozen copy): risky lines in it wait for approval. */
    args: z.object({ name: z.string().min(1), text: z.string().max(200_000), copied: z.boolean().optional() }),
    apply(d, a, ctx) {
      if (!simNameOk(a.name)) throw new CommandError(`"${a.name}" can't be a simulation name: use letters, digits, - _ . (not "sims" or "scratch")`);
      const old = simsOf(d)[a.name];
      const text = a.text.replace(/\r/g, "");
      if (old && old.text === text) return;
      const uuid = old?.uuid ?? ctx.newId();
      // A person's edit keeps an agent's unapproved risky lines agent-written: they still need approval (D0124).
      let author: "human" | "agent" = ctx.actor.kind === "human" ? "human" : "agent";
      if (author === "human" && old?.author === "agent" && old.approved?.hash !== simTextHash(old.text)) {
        const theirs = new Set(simFileRisks(old.text).map((r) => r.text.trim()));
        if (simFileRisks(text).some((r) => theirs.has(r.text.trim()))) author = "agent";
      }
      // Putting back a run's file isn't writing it: a run may have come from anywhere (Qixi Q0063).
      if (a.copied && simFileRisks(text).length) author = "agent";
      simsOf(d)[a.name] = { uuid, name: a.name, text, author, ...(old?.approved ? { approved: old.approved } : {}) };
      if (old) ctx.touched(uuid);
      else ctx.created(uuid);
    },
  } satisfies CommandDef<{ name: string; text: string; copied?: boolean | undefined }>,

  /** Remove a simulation file (its runs stay on disk until removed). */
  "sim.file.remove": {
    args: z.object({ name: z.string().min(1) }),
    apply(d, a) {
      if (!simsOf(d)[a.name]) throw new CommandError(`No simulation ${a.name}`);
      delete simsOf(d)[a.name];
    },
  } satisfies CommandDef<{ name: string }>,

  /** Rename a simulation file. */
  "sim.file.rename": {
    args: z.object({ name: z.string().min(1), to: z.string().min(1) }),
    apply(d, a, ctx) {
      const old = simsOf(d)[a.name];
      if (!old) throw new CommandError(`No simulation ${a.name}`);
      if (!simNameOk(a.to)) throw new CommandError(`"${a.to}" can't be a simulation name`);
      if (simsOf(d)[a.to]) throw new CommandError(`There is already a simulation ${a.to}`);
      delete simsOf(d)[a.name];
      simsOf(d)[a.to] = { ...old, name: a.to };
      ctx.touched(old.uuid);
    },
  } satisfies CommandDef<{ name: string; to: string }>,

  /**
   * A person approves an agent-written sim file to run as it is (D0124): its
   * .control script reaches outside the run folder (shell, other files). Only
   * for exactly this text (`hash`, sim-files.ts simTextHash).
   */
  "sim.file.approve": {
    args: z.object({ name: z.string().min(1), hash: z.string().min(1) }),
    humanOnly: true,
    apply(d, a, ctx) {
      const f = simsOf(d)[a.name];
      if (!f) throw new CommandError(`No simulation ${a.name}`);
      if (simTextHash(f.text) !== a.hash) throw new CommandError(`${a.name} changed since you looked at it: look again before approving`);
      f.approved = { hash: a.hash, by: ctx.actor.id, at: ctx.now };
      ctx.touched(f.uuid);
    },
  } satisfies CommandDef<{ name: string; hash: string }>,

  /** Record a simulation run (D0098, D0099); see the file comment. */
  "sim.run.record": {
    args: RunArgs,
    annotation: true,
    capability: "annotate",
    apply(d, a, ctx) {
      const uuid = ctx.newId();
      const r = SimRun.safeParse({ ...a.run, uuid, at: ctx.now, by: actorLabel(ctx.actor) });
      if (!r.success) throw new CommandError(`sim.run.record: not a simulation run: ${r.error.message}`);
      const run = r.data;
      const sim = simOf(d);
      sim.runs[uuid] = run;
      const source: NonNullable<Provenance["source"]> = { type: "simulation", ref: `run ${uuid}; netlist ${run.netlistHash}; ${run.simulator}`, designRev: run.designHash };
      ctx.created(uuid);
      ctx.sourced?.(uuid, source);
      // Keep the newest runs.
      const all = Object.values(sim.runs).sort((x, y) => (x.at < y.at ? 1 : x.at > y.at ? -1 : x.uuid === uuid ? -1 : 1));
      for (const old of all.slice(MAX_RUNS)) delete sim.runs[old.uuid];

      if (!run.op) return;
      const netlist = computeNetlist(d as Project);
      const standIns = run.models.filter((m) => m.source === "stand-in").map((m) => m.name);
      const conditions = `operating point (${describeAnalysis(run.analysis, run.step)}), to ground`;
      const nets = Object.entries(run.op.voltages).filter(([net]) => !/^(\/)?(gnd|0)$/i.test(net) && !net.startsWith("unconnected-") && netlist.nets.some((n) => n.name === net));

      if (a.facts ?? true) {
        for (const [net, volts] of nets) {
          const existing = Object.values(d.knowledge).find((f) => f.target.type === "net" && f.target.name === net && f.topic === SIM_FACT_TOPIC && [SIM_FACT_SOURCE, OLD_SIM_FACT_SOURCE].some((s) => f.sources[0]?.startsWith(s)) && !f.retired);
          // A probe on the net pointing at this run (Qixi Q0042): no copied number; its reading is the run's, read live
          // (here from the run just recorded; `refreshProbeReadings` after loading).
          const probe = { quantity: "DC voltage", unit: "V", condition: conditions, source: { run: uuid, measure: `V(${net})` } };
          const fact = {
            target: { type: "net" as const, name: net },
            kind: "probe" as const,
            text: `Simulated DC voltage (${conditions}${standIns.length ? `; stand-in models: ${standIns.join(", ")}` : ""}); the value is the run's.`,
            probe,
            expected: { quantity: "DC voltage", unit: "V", nominal: Number(volts.toPrecision(6)), condition: conditions, method: "simulated" as const },
            sources: [`${SIM_FACT_SOURCE}: ${run.simulator}, run ${uuid.slice(0, 8)}`, `netlist ${run.netlistHash}`],
            basis: `${DESIGN_BASIS}${run.designHash}`,
            topic: SIM_FACT_TOPIC,
            because: [],
            reconfirmed: [],
          };
          if (existing) {
            Object.assign(existing, fact);
            delete existing.suggestion;
            ctx.touched(existing.uuid);
            ctx.sourced?.(existing.uuid, source);
            // New content: an earlier verification no longer covers it (engine marks it stale).
          } else {
            const id = ctx.newId();
            d.knowledge[id] = { uuid: id, ...fact };
            ctx.created(id);
            ctx.sourced?.(id, source);
          }
        }
      }

      if (a.overlays ?? true) {
        for (const [id, o] of Object.entries(d.overlays)) if (o.group === SIM_OVERLAY_GROUP) delete d.overlays[id];
        const details = `Simulated with ${run.simulator}, ${describeAnalysis(run.analysis, run.step)}; netlist ${run.netlistHash}${standIns.length ? `; stand-ins: ${standIns.join(", ")}` : ""}${run.designHash !== designHash(d as Project, netlist) ? " (the design has changed since)" : ""}`;
        const add = (anchor: Project["overlays"][string]["anchor"], label: string, text: string) => {
          const id = ctx.newId();
          d.overlays[id] = { uuid: id, kind: "value", anchor, label, text, color: "info", lifetime: "session", group: SIM_OVERLAY_GROUP };
          ctx.created(id);
          ctx.sourced?.(id, source);
        };
        for (const [net, volts] of nets) add({ type: "net", name: net }, formatSi(volts, "V", 3), `${net}: ${formatSi(volts, "V")}. ${details}`);
        // Currents through two-pin parts (R1: "into pin 1, out of pin 2"), on the part.
        const ids = new Map<string, string>();
        for (const doc of Object.values(d.sheets)) for (const s of doc.symbols) for (const an of s.annotations) ids.set(an.reference, s.uuid);
        for (const m of run.models) {
          const i = run.op.currents[m.name];
          const id = ids.get(m.ref);
          if (i === undefined || !id || m.name.toUpperCase().startsWith("X")) continue;
          add({ type: "symbol", id }, formatSi(Math.abs(i), "A", 3), `${m.ref}: ${formatSi(i, "A")} (positive: into its first pin). ${details}`);
        }
      }
    },
  } satisfies CommandDef<z.output<typeof RunArgs>>,

  /** Forget a run (its facts stay, as out-of-date knowledge, until retired). */
  "sim.run.remove": {
    args: z.object({ run: z.string().min(1) }),
    annotation: true,
    capability: "annotate",
    apply(d, a) {
      const sim = simOf(d);
      if (!sim.runs[a.run]) throw new CommandError(`No run ${a.run}`);
      delete sim.runs[a.run];
    },
  } satisfies CommandDef<{ run: string }>,
};
