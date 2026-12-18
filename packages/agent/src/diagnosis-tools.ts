/**
 * Bring-up and differential diagnosis for agents (D0121): the checklist for a
 * unit, recording what the person measured, the ranked candidates with
 * evidence, what to measure next (shown as probes), and test programs that
 * drive the bench. Every hardware action waits for the person's approval in
 * the Lab panel (D0116) and stays inside the plan's limits; only a person
 * confirms a root cause (D0016).
 */
import { Observable, OperatingState } from "@zhinu/core";
import { z } from "zod";
import type { ToolContext, ToolDef } from "./tools.ts";

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string>): ToolDef => ({
  name,
  description,
  input: z.object(shape) as unknown as z.ZodObject<z.ZodRawShape>,
  run: run as ToolDef["run"],
});

const ObservationIn = z.object({ observable: Observable, state: OperatingState, value: z.union([z.number(), z.string()]), unit: z.string().optional() });
const clean = <T extends Record<string, unknown>>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

export const DIAGNOSIS_TOOLS: ToolDef[] = [
  tool(
    "bringup_plan",
    "The bring-up checklist for a unit's cell (serial) or a cell folder (item), or the open cell: inspect, unpowered resistance of each rail to ground, rails in power-tree order with the bench supply's volts and current limit, clocks, resets, interfaces. Each check says what a good unit reads; '(estimated)' values are guesses to check before power-on.",
    { serial: z.string().optional(), item: z.string().optional() },
    async (a, ctx) => (await ctx.call("bringup.plan", clean(a))).text,
  ),
  tool(
    "bringup_start",
    "Start a bring-up run on a unit (by serial). Returns the first step.",
    { serial: z.string() },
    async ({ serial }, ctx) => (await ctx.call("bringup.run.start", { serial })).text,
  ),
  tool(
    "bringup_status",
    "Where a unit's bring-up run is: next step with its checks, failed steps, steps blocked by a failure, diagnoses opened.",
    { serial: z.string(), id: z.string().optional() },
    async (a, ctx) => (await ctx.call("bringup.run.get", clean(a))).text,
  ),
  tool(
    "bringup_record",
    "Record what the person measured or saw for a step (values by check index, as the step lists them), or a pass/fail/skipped status. Only record what the person told you. A failed step opens a diagnosis and returns its ranking.",
    { serial: z.string(), id: z.string(), step: z.string(), values: z.array(z.object({ check: z.number().int(), value: z.union([z.number(), z.string()]), unit: z.string().optional() })).optional(), status: z.enum(["pass", "fail", "skipped"]).optional(), note: z.string().optional() },
    async (a, ctx) => {
      const r = await ctx.call("bringup.run.record", clean(a));
      return [`${a.step}: ${r.status ?? "not judged yet"}`, r.text, ...(r.diagnosis ? ["", r.diagnosis.text] : [])].join("\n");
    },
  ),
  tool(
    "bringup_read",
    "Test program step: read one check of a bring-up step from an instrument (a DMM for volts/ohms/current, a scope for waveforms) and record it. The person sees what you'll do and approves it in the Lab panel first.",
    { serial: z.string(), id: z.string(), step: z.string(), check: z.number().int(), instrument: z.string(), channel: z.number().int().optional() },
    async (a, ctx) => {
      const r = await ctx.call("bringup.run.read", clean(a));
      if (r.plot) await ctx.call("view.openTab", { tab: "plot", title: `${a.step} on ${a.serial}`, data: r.plot }).catch(() => undefined);
      return [`Read ${r.value}: ${a.step} ${r.status ?? "not judged yet"}`, r.text, ...(r.diagnosis ? ["", r.diagnosis.text] : [])].join("\n");
    },
  ),
  tool(
    "bringup_supply",
    "Set a bench supply (a lab instrument of kind supply) for a powered bring-up step: volts and current limit, output on (output false: off). Refused above the plan's values for that rail, before the unpowered steps have passed, and over the supply's or rail's limits (D0118); the person approves it once in the Lab panel. channel: the supply channel, if the card doesn't name the rail.",
    { serial: z.string(), id: z.string(), rail: z.string(), volts: z.number(), currentLimit: z.number().describe("amps"), instrument: z.string(), channel: z.number().int().optional(), output: z.boolean().optional() },
    async (a, ctx) => (await ctx.call("bringup.supply", clean(a))).message,
  ),
  tool(
    "diagnose_start",
    "Open a differential diagnosis on a unit (serial), against its cell's fault library, optionally with what's been observed so far. context: bringup (new build), production, or field (a return).",
    { serial: z.string(), context: z.enum(["bringup", "production", "field"]).optional(), observations: z.array(ObservationIn).optional() },
    async (a, ctx) => {
      const v = await ctx.call("diagnosis.start", clean({ ...a, ...(a.observations ? { observations: a.observations.map((o) => clean(o)) } : {}) }) as never);
      return `${(v as { diagnosis: { id: string } }).diagnosis.id}\n${(v as { text: string }).text}`;
    },
  ),
  tool(
    "diagnose_status",
    "A diagnosis's ranking: candidates with probabilities and the evidence for and against each, ruled-out rows and why, and the suggested next measurement.",
    { serial: z.string(), id: z.string(), pairs: z.boolean().optional().describe("force pairs of faults on/off") },
    async (a, ctx) => (await ctx.call("diagnosis.rank", clean(a))).text,
  ),
  tool(
    "diagnose_observe",
    "Add what was observed on the unit (by the person, or read by you): DC volts, resistance, supply current, a waveform feature, a test result, or something sensed ('U3 hot', smoke). Returns the new ranking.",
    { serial: z.string(), id: z.string(), observations: z.array(ObservationIn).min(1) },
    async (a, ctx) => (await ctx.call("diagnosis.observe", { serial: a.serial, id: a.id, observations: a.observations.map((o) => clean(o)) as never })).text,
  ),
  tool(
    "diagnose_next",
    "What to measure next (best information per cost: unpowered before powered, a meter before a scope), and show it as red/black probes on the schematic and layout.",
    { serial: z.string(), id: z.string(), show: z.boolean().optional() },
    async (a, ctx) => (await ctx.call("diagnosis.next", clean(a))).text,
  ),
  tool(
    "diagnose_measure",
    "Test program step: take the suggested next measurement (or the given observable) with an instrument, add it to the diagnosis and re-rank. A scope capture comes back with the simulated waveform overlaid. The person approves it in the Lab panel first.",
    { serial: z.string(), id: z.string(), instrument: z.string(), observable: Observable.optional(), state: OperatingState.optional(), channel: z.number().int().optional() },
    async (a, ctx) => {
      const r = await ctx.call("diagnosis.measure", clean(a));
      if (r.plot) await ctx.call("view.openTab", { tab: "plot", title: `diagnosis ${a.id}`, data: r.plot }).catch(() => undefined);
      return `${r.action.summary}: ${r.value}\n${r.text}`;
    },
  ),
  tool(
    "diagnose_rule_out",
    "Rule a candidate out, with why (what the person checked). It stays listed as ruled out.",
    { serial: z.string(), id: z.string(), row: z.string(), why: z.string() },
    async (a, ctx) => (await ctx.call("diagnosis.ruleOut", a)).text,
  ),
];
