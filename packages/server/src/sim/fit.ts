/**
 * Fit a model to a datasheet reading in ngspice (D0136): the class's template
 * (core model-fit.ts), the checks made from the reading's rows and figure
 * points, Levenberg–Marquardt with each evaluation running every check in the
 * person's ngspice (D0098), several at a time. The result is written to the
 * model library like any other model (D0122) and validated there, so the
 * report per point is the usual one, and the model becomes the part's
 * default only when every check passes. It stays unverified until a person
 * verifies it.
 *
 * Verilog-A templates are compiled once by the person's OpenVAF (D0132); the
 * fit only changes their `.model` parameters.
 */
import {
  type Actor, autoChecks, lintModel, checkCommands, checkDeck, type DatasheetDoc, evaluateCheck, type FitReport, fitParameters, fittedNumbers, modelSlug, renderModel, SimModelDoc, type SimCheckResult, type SimModelForm, modelTemplateFor,
} from "@zhinu/core";
import { compileVerilogA } from "./models.ts";
import { findNgspice, problems, runNgspice } from "./ngspice.ts";

/** Run `fn` over items, at most `n` at a time. */
async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  }));
  return out;
}

export async function fitFromDatasheet(doc: DatasheetDoc, opts: { form?: SimModelForm; maxIterations?: number } = {}): Promise<FitReport> {
  const started = Date.now();
  const ng = await findNgspice();
  if (!ng.available) throw new Error(`ngspice isn't installed, so the model can't be fitted. ${ng.install ?? ""}`);
  const t = modelTemplateFor(doc, opts.form);
  const auto = autoChecks(doc, t);
  if (!auto.checks.length) throw new Error(`No checks from ${doc.part.mpn}'s reading: its characteristics have no rows the ${doc.partClass} template knows (${auto.skipped.slice(0, 4).map((s) => s.why).join("; ") || "no rows"}). Add rows or figure points, or set the class.`);
  // The library's own lint (D0122) on the checks, before spending ngspice runs: validation would refuse them later.
  const bad = lintModel({ form: t.form, name: t.name, ports: t.ports, checks: auto.checks, whyThisForm: t.whyThisForm ?? "template", numbers: [] }, renderModel(t, {}).text).filter((l) => l.startsWith("check "));
  if (bad.length) throw new Error(`The checks made from ${doc.part.mpn}'s reading aren't valid: ${bad.join("; ")}`);
  // Verilog-A: one compile; the fit changes only the .model parameters.
  const osdi = t.form === "verilog-a" ? [await compileVerilogA(t.text, { slug: modelSlug(doc.part.mpn), file: `${t.name}.va` })] : [];
  const concurrency = Math.max(1, Math.min(4, Number(process.env["ZHINU_FIT_JOBS"] ?? 4)));
  const evaluate = async (values: Record<string, number>): Promise<SimCheckResult[]> => {
    const m = renderModel(t, values);
    const entry = { doc: { form: t.form, name: t.name, ports: t.ports, vaParams: m.vaParams, part: { mpn: doc.part.mpn, aliases: [] } } as unknown as SimModelDoc, text: m.text };
    return pool(auto.checks, concurrency, async (c) => {
      try {
        const out = await runNgspice(checkDeck(entry, c), [checkCommands(c)], { osdi, timeoutMs: 30_000, job: { label: "fit a model" } });
        return evaluateCheck(c, out.plots[0], problems(out.log));
      } catch (e) {
        return evaluateCheck(c, undefined, (e as Error).message);
      }
    });
  };
  const fit = await fitParameters(t, evaluate, { maxIterations: opts.maxIterations ?? 12 });
  return {
    mpn: doc.part.mpn, form: t.form,
    template: { name: t.name, ports: t.ports, pins: t.pins, method: t.method, limits: t.limits, params: t.params },
    values: fit.values, start: fit.start, checks: auto.checks, results: fit.results, pass: fit.pass, evaluations: fit.evaluations, steps: fit.steps, stopped: fit.stopped,
    used: auto.used, skipped: auto.skipped, seconds: Math.round((Date.now() - started) / 100) / 10,
  };
}

/** The sim.model.write input for a fit (the model text with the fitted numbers, the checks, where every number came from). */
export function fitToWrite(doc: DatasheetDoc, fit: FitReport, actor: Actor) {
  const t = modelTemplateFor(doc, fit.form);
  const m = renderModel(t, fit.values);
  const points = fit.checks.reduce((n, c) => n + c.points.length, 0);
  return {
    source: { kind: "fitted" as const }, // Q0020: the cell's `fitted` entry
    part: { mpn: doc.part.mpn, ...(doc.part.manufacturer ? { manufacturer: doc.part.manufacturer } : {}), aliases: [] as string[] },
    form: t.form,
    text: m.text,
    name: t.name,
    ports: t.ports,
    pins: t.pins,
    ...(m.vaParams ? { vaParams: m.vaParams } : {}),
    datasheet: { source: doc.source.url ?? doc.source.file ?? doc.source.name, pages: String(doc.source.pages), revision: `reading ${doc.id}, PDF hash ${doc.source.hash}` },
    method: `${t.method} ${fit.evaluations} evaluations, ${fit.stopped}. Fitted by ${actor.kind === "human" ? actor.id : actor.model} with Zhinü's fitter (D0136).`,
    ...(t.whyThisForm ? { whyThisForm: t.whyThisForm } : {}),
    numbers: fittedNumbers(t, fit, points),
    checks: fit.checks,
    limits: t.limits,
    title: `Simulation model: ${doc.part.mpn} (fitted to its datasheet)`,
  };
}

export { validateModel, writeModel } from "./models.ts";
