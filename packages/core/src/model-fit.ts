/**
 * Datasheet → simulation model (D0136, extends D0122): the electrical
 * characteristics and figure points of a datasheet reading (D0135) become the
 * model's datasheet checks automatically, and a template model of the part's
 * class gets its parameters fitted to those points.
 *
 *  - Classes: LDO regulator, op-amp (single or multi-channel), diode. Each has
 *    templates on D0122's ladder: a subcircuit of primitives where SPICE's own
 *    devices do (the diode), behavioural B-sources (regulator, op-amp), and a
 *    Verilog-A module (regulator; parameters on the `.model` line, so a fit
 *    compiles once).
 *  - Checks: each characteristics row the class knows (output voltage,
 *    dropout, quiescent current, current limit, GBW, open-loop gain, slew
 *    rate, offset, VF, IR, capacitance) becomes a bench, an analysis, a
 *    measurement and points, with `where` naming the row and page. Bench
 *    conditions the row doesn't give (VIN when it says "VOUT + 1 V") are
 *    FITTED defaults, said so in the check.
 *  - Fit: Levenberg–Marquardt on the template's parameters (log scale for
 *    positive ones), residuals = each point's error over its tolerance (a
 *    limit counts only when crossed), starting from the datasheet's own
 *    numbers. The host evaluates (runs the checks in ngspice); this file is
 *    pure.
 *
 * Portable (D0019).
 */
import { type DatasheetDoc, type DsCharRow, charValues, conditionValues, type DsFigure, type DsPartClass } from "./datasheet.ts";
import type { SimCheck, SimCheckResult, SimModelForm } from "./sim-models.ts";
import { findChannels } from "./symbol-gen.ts";

export interface FitParam {
  name: string;
  value: number;
  min: number;
  max: number;
  /** Fit on a log scale (positive quantities spanning decades). */
  log: boolean;
  unit?: string;
  /** Held at its value (not fitted). */
  fixed?: boolean;
  /** Where the starting value came from. */
  from: "datasheet" | "FITTED";
  where: string;
}

export interface ModelTemplate {
  cls: DsPartClass;
  form: SimModelForm;
  /** Subcircuit or Verilog-A module name. */
  name: string;
  ports: string[];
  /** Symbol pin name → port. */
  pins: Record<string, string>;
  /** Model text with {param} placeholders (subckt, behavioural), or the Verilog-A module (parameters go in vaParams). */
  text: string;
  params: FitParam[];
  method: string;
  whyThisForm?: string;
  limits: string;
}

export interface AutoChecks {
  checks: SimCheck[];
  /** Which characteristics rows / figures went into which check. */
  used: { row: string; check: string }[];
  /** Rows the class has no check for, and why. */
  skipped: { row: string; why: string }[];
}

const sig = (v: number, n = 6) => Number(v.toPrecision(n));
const fmt = (v: number) => {
  if (v === 0) return "0";
  const a = Math.abs(v);
  return a >= 1e-3 && a < 1e6 ? String(sig(v)) : v.toExponential(5).replace(/\.?0+e/, "e");
};
const rowWhere = (r: DsCharRow) => `${r.parameter}${r.conditions ? `, ${r.conditions}` : ""} (row ${r.id}${r.ref ? `, page ${r.ref.page}` : ""})`;
const mid = (v: { min?: number; typ?: number; max?: number }) => v.typ ?? (v.min !== undefined && v.max !== undefined ? (v.min + v.max) / 2 : undefined);
const text = (r: DsCharRow) => `${r.parameter} ${r.symbol}`.toLowerCase();

/** Render the template with values: the model text, and the Verilog-A `.model` parameters. */
export function renderModel(t: ModelTemplate, values: Record<string, number>): { text: string; vaParams?: string } {
  const v = (n: string) => fmt(values[n] ?? t.params.find((p) => p.name === n)?.value ?? NaN);
  if (t.form === "verilog-a") return { text: t.text, vaParams: t.params.map((p) => `${p.name}=${v(p.name)}`).join(" ") };
  return { text: t.text.replace(/\{(\w+)\}/g, (m, n: string) => (t.params.some((p) => p.name === n) || n in values ? v(n) : m)) };
}

// ---------- Pins → ports ----------

function mapPins(doc: Pick<DatasheetDoc, "pins">, rules: [RegExp, string][]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of doc.pins) {
    const n = p.name.trim().toUpperCase().replace(/\s+/g, "");
    const r = rules.find(([re]) => re.test(n));
    if (r && !Object.values(out).includes(r[1]) && !(p.name in out)) out[p.name] = r[1];
  }
  return out;
}

// ---------- LDO ----------

/** The ground port is `com`: ngspice ties a subcircuit port called `gnd` to node 0 (batch 43 l3), wrong with a lifted ground pin.
 * The regulator's equations (behavioural subcircuit): a pass device limited by the error amplifier, the current limit and the headroom, plus the ground-pin current. Same shape as fixtures/sim-models/AMS1117-3.3.va (D0132). */
const LDO_SUBCKT = (name: string) => `.subckt ${name} vin vout com
* Zhinü: LDO regulator fitted to its datasheet (D0136), behavioural.
* ireg: error amplifier (0 … ilim); iavail: what the headroom vin - vout - vd0 allows (soft-plus, 10 mV knee) over rdo;
* the pass current is their soft minimum; gl keeps a slope where the limits flatten (Newton, D0132).
Bir zir 0 V = {ilim}*0.5*(1+tanh({gm}*({vref}-v(vout,com))/{ilim})) + {gl}*({vref}-v(vout,com))
Bia zia 0 V = ((v(vin,vout)-{vd0}) > 0 ? (v(vin,vout)-{vd0}) + 0.01*ln(1+exp(-(v(vin,vout)-{vd0})/0.01)) : 0.01*ln(1+exp((v(vin,vout)-{vd0})/0.01)))/{rdo} + {gl}*(v(vin,vout)-{vd0})
Bpass vin vout I = 0.5*(v(zir)+v(zia)-sqrt((v(zir)-v(zia))*(v(zir)-v(zia))+1e-6))
Bq vin com I = {iq}*tanh(v(vin,com)/0.5)
Rleak vout com 1G
.ends ${name}`;

const LDO_VA = (name: string) => `// Zhinü: LDO regulator fitted to its datasheet (D0136), Verilog-A. Same equations as
// the behavioural template and fixtures/sim-models/AMS1117-3.3.va (D0132).
\`include "disciplines.vams"

module ${name}(vin, vout, gnd);
  inout vin, vout, gnd;
  electrical vin, vout, gnd;
  parameter real vref = 3.3 from (0:inf);
  parameter real ilim = 1.0 from (0:inf);
  parameter real vd0 = 0.1 from [0:inf);
  parameter real rdo = 0.2 from (0:inf);
  parameter real gm = 1000 from (0:inf);
  parameter real iq = 1e-3 from [0:inf);
  parameter real gl = 1e-3 from [0:inf);
  real err, ireg, head, iavail, ipass, d;
  analog begin
    err = vref - V(vout, gnd);
    ireg = ilim * 0.5 * (1.0 + tanh(gm * err / ilim)) + gl * err;
    head = V(vin, vout) - vd0;
    if (head > 0)
      iavail = (head + 0.01 * ln(1.0 + exp(-head / 0.01))) / rdo;
    else
      iavail = 0.01 * ln(1.0 + exp(head / 0.01)) / rdo;
    iavail = iavail + gl * head;
    d = ireg - iavail;
    ipass = 0.5 * (ireg + iavail - sqrt(d * d + 1e-6));
    I(vin, vout) <+ ipass;
    I(vin, gnd) <+ iq * tanh(V(vin, gnd) / 0.5);
    I(vout, gnd) <+ 1e-9 * V(vout, gnd);
  end
endmodule
`;

interface LdoRows {
  vout: DsCharRow[];
  dropout: DsCharRow[];
  iq: DsCharRow[];
  ilim: DsCharRow[];
}

function ldoRows(doc: Pick<DatasheetDoc, "characteristics">, skipped: AutoChecks["skipped"]): LdoRows {
  const out: LdoRows = { vout: [], dropout: [], iq: [], ilim: [] };
  for (const r of doc.characteristics) {
    const t = text(r), base = charValues(r).base;
    if (/dropout/.test(t) && base === "V") out.dropout.push(r);
    else if (/current limit|short[- ]?circuit|output current limit|\bi_?(lim|cl|sc)\b/.test(t) && base === "A") out.ilim.push(r);
    else if (/quiescent|ground (pin )?current|supply current|\bi_?(q|gnd)\b/.test(t) && base === "A") out.iq.push(r);
    else if (/output voltage|^v_?o(ut)?\b|\bv_?out\b/.test(t) && !/regulation|noise|ripple|temperature|dropout|line|load|accuracy/.test(t) && base === "V") out.vout.push(r);
    else skipped.push({ row: r.id, why: `no regulator check for "${r.parameter}"${base ? ` (${base})` : ""}` });
  }
  return out;
}

export function ldoTemplate(doc: Pick<DatasheetDoc, "part" | "pins" | "characteristics">, form: SimModelForm = "behavioural"): ModelTemplate {
  const rows = ldoRows(doc, []);
  const vrow = rows.vout.map((r) => ({ r, v: charValues(r) })).find((x) => mid(x.v) !== undefined);
  const vref = vrow ? mid(vrow.v)! : 3.3;
  const ilimRow = rows.ilim.map((r) => ({ r, v: charValues(r) }))[0];
  const ilim = ilimRow ? ilimRow.v.typ ?? (ilimRow.v.min !== undefined ? ilimRow.v.min * 1.25 : (ilimRow.v.max ?? 1) * 0.8) : 1;
  const iqRow = rows.iq.map((r) => ({ r, v: charValues(r), c: conditionValues(r.conditions) })).sort((a, b) => (a.c["IOUT"] ?? 0) - (b.c["IOUT"] ?? 0))[0];
  const iq = iqRow ? iqRow.v.typ ?? (iqRow.v.max ?? 1e-3) * 0.7 : 1e-3;
  // Dropout: vd0 + rdo·I through the rows' (I, Vdo) points.
  const dpts = rows.dropout.map((r) => ({ i: conditionValues(r.conditions)["IOUT"] ?? conditionValues(r.conditions)["IO"] ?? conditionValues(r.conditions)["IL"], v: mid(charValues(r)) ?? charValues(r).max })).filter((p): p is { i: number; v: number } => p.i !== undefined && p.v !== undefined).sort((a, b) => a.i - b.i);
  let vd0 = 0.1, rdo = 0.2, dFrom: "datasheet" | "FITTED" = "FITTED", dWhere = "typical (no dropout rows)";
  if (dpts.length >= 2) {
    const a = dpts[0]!, b = dpts[dpts.length - 1]!;
    rdo = Math.max((b.v - a.v) / (b.i - a.i), 1e-3);
    vd0 = Math.max(a.v - rdo * a.i, 0.005);
    dFrom = "datasheet";
    dWhere = `line through the dropout rows (${dpts.length} points)`;
  } else if (dpts.length === 1) {
    vd0 = 0.3 * dpts[0]!.v;
    rdo = (0.7 * dpts[0]!.v) / dpts[0]!.i;
    dWhere = "split of the one dropout row (30 % offset, 70 % slope)";
  }
  const name = `zh_${doc.part.mpn.replace(/[^A-Za-z0-9]+/g, "_").toLowerCase()}`.slice(0, 40);
  const p = (name: string, value: number, min: number, max: number, log: boolean, from: "datasheet" | "FITTED", where: string, unit?: string, fixed?: boolean): FitParam => ({ name, value, min, max, log, from, where, ...(unit ? { unit } : {}), ...(fixed ? { fixed } : {}) });
  const com = form === "verilog-a" ? "gnd" : "com";
  return {
    cls: "ldo",
    form,
    name,
    ports: ["vin", "vout", com],
    pins: mapPins(doc, [[/^(V?IN|VI|PVIN)\d?$/, "vin"], [/^(V?OUT|VO)\d?$/, "vout"], [/^(GND|VSS|PGND|AGND|EP|PAD)$/, com]]),
    text: form === "verilog-a" ? LDO_VA(name) : LDO_SUBCKT(name),
    params: [
      p("vref", vref, vref * 0.9, vref * 1.1, false, vrow ? "datasheet" : "FITTED", vrow ? rowWhere(vrow.r) : "no output voltage row", "V"),
      p("ilim", ilim, ilim / 4, ilim * 4, true, ilimRow ? "datasheet" : "FITTED", ilimRow ? rowWhere(ilimRow.r) : "no current limit row", "A"),
      p("vd0", vd0, 1e-3, 3, true, dFrom, dWhere, "V"),
      p("rdo", rdo, 1e-3, 100, true, dFrom, dWhere, "Ω"),
      p("iq", iq, iq / 20, iq * 20, true, iqRow ? "datasheet" : "FITTED", iqRow ? rowWhere(iqRow.r) : "no quiescent current row", "A"),
      p("gm", 1000, 1, 1e5, true, "FITTED", "error amplifier gain (regulation within ~1 mV/A)", "A/V", true),
      p("gl", 1e-3, 0, 1, false, "FITTED", "slope kept where the limits flatten (Newton, D0132)", "S", true),
    ],
    method: "Template regulator (D0136): error amplifier, current limit, dropout vd0 + rdo·I, ground-pin current; parameters fitted to the datasheet's characteristics by Levenberg–Marquardt in ngspice.",
    ...(form === "verilog-a" ? { whyThisForm: "The same regulator in Verilog-A, for simulators and people who prefer it; the behavioural subcircuit does the same." } : {}),
    limits: "No enable pin, thermal shutdown, temperature drift, line/load transients (no internal poles), PSRR, noise or reverse current.",
  };
}

/**
 * Regulator benches start Newton at the regulated output (`.nodeset`): from
 * all-zero the steep error amplifier sends a Verilog-A regulator through gmin
 * and source stepping to a failed operating point (seen with OpenVAF 23.5 and
 * ngspice-43; the B-source one converges either way).
 */
function ldoChecks(doc: Pick<DatasheetDoc, "characteristics" | "figures">, t: ModelTemplate): AutoChecks {
  const out: AutoChecks = { checks: [], used: [], skipped: [] };
  const rows = ldoRows(doc, out.skipped);
  const vnom = t.params.find((p) => p.name === "vref")!.value;
  const vinOf = (r: DsCharRow, fallback: number) => conditionValues(r.conditions)["VIN"] ?? conditionValues(r.conditions)["VI"] ?? fallback;
  const ioutOf = (r: DsCharRow, fallback: number) => conditionValues(r.conditions)["IOUT"] ?? conditionValues(r.conditions)["IO"] ?? conditionValues(r.conditions)["IL"] ?? fallback;
  const assumed = (r: DsCharRow, vin: number, iout: number) => {
    const c = conditionValues(r.conditions);
    const a = [!("VIN" in c || "VI" in c) ? `VIN ${fmt(vin)} V` : "", !("IOUT" in c || "IO" in c || "IL" in c) ? `IOUT ${fmt(iout)} A` : ""].filter(Boolean);
    return a.length ? ` (FITTED bench: ${a.join(", ")} not in the row)` : "";
  };
  rows.vout.forEach((r, i) => {
    const v = charValues(r), vin = vinOf(r, vnom + 1), io = ioutOf(r, 10e-3);
    const pts = pointsOf(v, r, 0.01);
    if (!pts.length) return;
    const id = `vout${i ? i + 1 : ""}`;
    out.checks.push({ id, quantity: `output voltage${assumed(r, vin, io)}`, unit: "V", bench: `V1 in 0 ${fmt(vin)}\nXDUT in out 0 {model}\n.nodeset v(out)=${fmt(vnom)}\nI1 out 0 ${fmt(io)}`, analysis: "op", measure: { kind: "at", vector: "v(out)" }, points: pts });
    out.used.push({ row: r.id, check: id });
  });
  rows.dropout.forEach((r, i) => {
    const v = charValues(r), io = ioutOf(r, 0.1);
    const level = sig(vnom * 0.99, 5);
    const top = vnom + (v.max ?? v.typ ?? 1) * 2 + 1;
    // The tolerance is the dropout's (10 % of it), not VIN's: absolute once shifted by the level.
    const pts = pointsOf(v, r, 0.1).map((p) => ({ ...p, expect: sig(p.expect + level, 6), ...(p.bound ? {} : { abs: sig(Math.max(p.abs ?? 0, (p.rel ?? 0.1) * Math.abs(p.expect), 1e-3), 4), rel: 0 }) }));
    if (!pts.length) return;
    const id = `dropout${i ? i + 1 : ""}`;
    out.checks.push({ id, quantity: `VIN where VOUT has fallen 1 % (${fmt(level)} V), IOUT ${fmt(io)} A: ${fmt(level)} V + dropout (FITTED: the 1 % definition${conditionValues(r.conditions)["IOUT"] === undefined ? "; IOUT not in the row" : ""})`, unit: "V", bench: `V1 in 0 ${fmt(top)}\nXDUT in out 0 {model}\n.nodeset v(out)=${fmt(vnom)}\nI1 out 0 ${fmt(io)}`, analysis: `dc V1 ${fmt(sig(top, 4))} ${fmt(sig(vnom * 0.8, 4))} -0.002`, measure: { kind: "x_at_level", vector: "v(out)", level }, points: pts });
    out.used.push({ row: r.id, check: id });
  });
  rows.iq.forEach((r, i) => {
    const v = charValues(r), vin = vinOf(r, vnom + 1), io = ioutOf(r, 0);
    const pts = pointsOf(v, r, 0.1);
    if (!pts.length) return;
    const id = `iq${i ? i + 1 : ""}`;
    out.checks.push({ id, quantity: `ground-pin current${assumed(r, vin, io)}`, unit: "A", bench: `V1 in 0 ${fmt(vin)}\nXDUT in out 0 {model}\n.nodeset v(out)=${fmt(vnom)}${io ? `\nI1 out 0 ${fmt(io)}` : ""}`, analysis: "op", measure: { kind: "at", vector: io ? `-i(v1)-${fmt(io)}` : "-i(v1)" }, points: pts });
    out.used.push({ row: r.id, check: id });
  });
  rows.ilim.forEach((r, i) => {
    const v = charValues(r), vin = vinOf(r, vnom + 1.5);
    const pts = pointsOf(v, r, 0.1);
    if (!pts.length) return;
    const id = `ilim${i ? i + 1 : ""}`;
    out.checks.push({ id, quantity: `current limit, output held at 90 % (FITTED bench${conditionValues(r.conditions)["VIN"] === undefined ? `, VIN ${fmt(vin)} V` : ""})`, unit: "A", bench: `V1 in 0 ${fmt(vin)}\nXDUT in out 0 {model}\n.nodeset v(out)=${fmt(vnom)}\nVO out 0 ${fmt(sig(vnom * 0.9, 4))}`, analysis: "op", measure: { kind: "at", vector: "i(vo)" }, points: pts });
    out.used.push({ row: r.id, check: id });
  });
  // Figures: dropout vs output current.
  for (const f of doc.figures.filter((f) => f.quantity === "dropout-iout" && f.points.length)) {
    const level = sig(vnom * 0.99, 5);
    const xs = f.points.map((p) => p.x * scaleOf(f.x.unit)), ys = f.points.map((p) => p.y * scaleOf(f.y.unit));
    xs.forEach((io, k) => {
      const id = `${f.id}_${k + 1}`;
      const top = vnom + ys[k]! * 2 + 1;
      out.checks.push({ id, quantity: `dropout at ${fmt(io)} A, from the figure "${f.title}" (1 % definition, FITTED)`, unit: "V", bench: `V1 in 0 ${fmt(top)}\nXDUT in out 0 {model}\n.nodeset v(out)=${fmt(vnom)}\nI1 out 0 ${fmt(io)}`, analysis: `dc V1 ${fmt(sig(top, 4))} ${fmt(sig(vnom * 0.8, 4))} -0.002`, measure: { kind: "x_at_level", vector: "v(out)", level }, points: [{ expect: sig(level + ys[k]!, 6), abs: sig(Math.max(0.05 * ys[k]!, 2e-3), 4), rel: 0, from: "datasheet", where: `figure "${f.title}" page ${f.page}, point ${k + 1}` }] });
    });
    out.used.push({ row: f.id, check: `${f.id}_*` });
  }
  return out;
}

// ---------- Op-amp ----------

const OPAMP_SECTION = (name: string) => `.subckt ${name}_sec inp inn vcc vee out
* Zhinü: op-amp section fitted to its datasheet (D0136), behavioural: one pole, slew-limited input stage, rail clamp.
Rin inp inn 1e12
Bmid zmid 0 V = 0.5*(v(vcc)+v(vee))
Bg 0 zn1 I = {isr}*tanh(({aol}/1e6)*(v(inp,inn)+{vos})/{isr})
R1 zn1 zmid 1e6
C1 zn1 zmid {c1}
Bo zo 0 V = min(max(v(zn1), v(vee)+{vsat}), v(vcc)-{vsat})
Ro zo out {rout}
Bq vcc vee I = {iq}*tanh(v(vcc,vee)/0.5)
.ends ${name}_sec`;

export function opampTemplate(doc: Pick<DatasheetDoc, "part" | "pins" | "characteristics">): ModelTemplate {
  const sigNames = doc.pins.map((p) => p.name).filter((n) => /IN|OUT/i.test(n));
  const ch = findChannels(sigNames);
  const chans = ch ? [...new Set(ch.values())].sort() : [""];
  const name = `zh_${doc.part.mpn.replace(/[^A-Za-z0-9]+/g, "_").toLowerCase()}`.slice(0, 40);
  const find = (re: RegExp, base: string) => doc.characteristics.map((r) => ({ r, v: charValues(r) })).find((x) => re.test(text(x.r)) && (x.v.base === base || base === "*"));
  const gbw = find(/gain[- ]?bandwidth|\bgbw\b|\bgbp\b|unity[- ]gain (bandwidth|frequency)/, "Hz");
  const sr = find(/slew/, "V/s");
  const aolRow = find(/open[- ]loop|large[- ]signal (voltage )?gain|\ba_?(ol|vol|vd)\b/, "*");
  const iqRow = find(/quiescent|supply current|\bi_?(q|cc|dd|s)\b/, "A");
  const vosRow = find(/offset voltage|\bv_?(os|io)\b/, "V");
  const aolOf = (x: NonNullable<typeof aolRow>) => {
    const t = x.v.typ ?? x.v.min;
    if (t === undefined) return undefined;
    return x.v.base === "dB" ? 10 ** (t / 20) : x.v.base === "V/V" ? t : x.v.base === "V/mV" ? t * 1e3 : undefined;
  };
  const perAmp = (x: typeof iqRow) => !!x && /per (amplifier|channel|amp|op[- ]?amp)/i.test(`${x.r.parameter} ${x.r.conditions}`);
  const nCh = chans.length;
  const aol = (aolRow && aolOf(aolRow)) ?? 1e5;
  const gbwV = gbw ? (gbw.v.typ ?? gbw.v.min ?? 1e6) : 1e6;
  const srV = sr ? (sr.v.typ ?? sr.v.min ?? 1e6) : Math.max(gbwV * 0.5, 1e5);
  const iqV = iqRow ? (iqRow.v.typ ?? (iqRow.v.max ?? 1e-3) * 0.7) / (perAmp(iqRow) ? 1 : nCh) : 1e-3;
  const vosV = vosRow?.v.typ ?? 0;
  const p = (name: string, value: number, min: number, max: number, log: boolean, row: { r: DsCharRow } | undefined, fallback: string, unit?: string, fixed?: boolean): FitParam => ({ name, value, min, max, log, from: row ? "datasheet" : "FITTED", where: row ? rowWhere(row.r) : fallback, ...(unit ? { unit } : {}), ...(fixed ? { fixed } : {}) });
  // Port names per channel ("inp", or "inp_a"), and the symbol pins they take.
  const sfx = (c: string) => (c ? `_${c.toLowerCase()}` : "");
  const ports = [...chans.flatMap((c) => [`inp${sfx(c)}`, `inn${sfx(c)}`, `out${sfx(c)}`]), "vcc", "vee"];
  const pins: Record<string, string> = {};
  for (const pin of doc.pins) {
    const n = pin.name.trim().toUpperCase().replace(/\s+/g, "");
    const c = ch?.get(pin.name) ?? "";
    if (/^(V\+|VCC|VDD|\+VS|VS\+|V\+S)$/.test(n)) pins[pin.name] ??= "vcc";
    else if (/^(V-|VEE|VSS|-VS|VS-|GND)$/.test(n)) pins[pin.name] ??= "vee";
    else if (/(\+IN|IN\+|NONINV)/.test(n)) pins[pin.name] = `inp${sfx(c)}`;
    else if (/(-IN|IN-|INV)/.test(n)) pins[pin.name] = `inn${sfx(c)}`;
    else if (/OUT/.test(n)) pins[pin.name] = `out${sfx(c)}`;
  }
  const body = chans.map((c, i) => `X${i + 1} inp${sfx(c)} inn${sfx(c)} vcc vee out${sfx(c)} ${name}_sec`).join("\n");
  return {
    cls: "opamp",
    form: "behavioural",
    name,
    ports,
    pins,
    text: `${OPAMP_SECTION(name)}\n.subckt ${name} ${ports.join(" ")}\n* ${nCh} section(s)\n${body}\n.ends ${name}`,
    params: [
      p("aol", aol, aol / 30, aol * 30, true, aolRow, "typical 100 dB", "V/V"),
      p("c1", aol / (2 * Math.PI * 1e6 * gbwV), 1e-15, 1, true, gbw, "typical 1 MHz", "F"),
      p("isr", srV * (aol / (2 * Math.PI * 1e6 * gbwV)), 1e-12, 1, true, sr, "half the GBW in V/s", "A"),
      p("iq", iqV, iqV / 20, iqV * 20, true, iqRow, "typical 1 mA", "A"),
      p("vos", vosV, -0.1, 0.1, false, vosRow, "zero", "V", true),
      p("vsat", 0.1, 0, 2, false, undefined, "typical rail-to-rail headroom", "V", true),
      p("rout", 50, 1, 1e4, true, undefined, "typical open-loop output resistance", "Ω", true),
    ],
    method: `Template op-amp (D0136): ${nCh > 1 ? `${nCh} identical sections, ` : ""}single pole (GBW = aol / (2π·1MΩ·c1)), slew-limited input stage (SR = isr / c1), clamp at the rails, supply current per section; fitted to the datasheet's characteristics by Levenberg–Marquardt in ngspice.`,
    limits: "One pole (no phase margin, second poles or zeros), no input bias or common-mode limits, no CMRR/PSRR, no noise, no output current limit, offset fixed at the datasheet's typical value.",
  };
}

function opampChecks(doc: Pick<DatasheetDoc, "characteristics" | "figures" | "pins">, t: ModelTemplate): AutoChecks {
  const out: AutoChecks = { checks: [], used: [], skipped: [] };
  // Supplies: VS = ±x, or VDD/VCC = x split around ground; FITTED ±2.5 V when the rows don't say.
  let vp = 2.5, vn = -2.5, said = false;
  for (const r of doc.characteristics) {
    const m = `${r.conditions}`.match(/V_?S\s*=\s*±\s*(\d+\.?\d*)\s*V/i);
    const c = conditionValues(r.conditions);
    if (m) [vp, vn, said] = [Number(m[1]), -Number(m[1]), true];
    else if (c["VDD"] ?? c["VCC"] ?? c["VS"] ?? c["V+"]) {
      const v = (c["VDD"] ?? c["VCC"] ?? c["VS"] ?? c["V+"])!;
      [vp, vn, said] = [v / 2, -v / 2, true];
    }
    if (said) break;
  }
  const supplies = `VCC vcc 0 ${fmt(vp)}\nVEE vee 0 ${fmt(vn)}`;
  const note = said ? "" : " (FITTED supplies ±2.5 V: no supply in the rows)";
  // The DUT line: section A wired, other sections as followers to ground.
  const firstSfx = t.ports[0]!.slice(3); // "" or "_a"
  const xdut = (w: { inp: string; inn: string; out: string }) =>
    `XDUT ${t.ports.map((p) => {
      const m = p.match(/^(inp|inn|out)(_\w+)?$/);
      if (!m) return p;
      const s = m[2] ?? "";
      if (s === firstSfx) return w[m[1] as "inp" | "inn" | "out"];
      return m[1] === "inp" ? "0" : `zf${s}`;
    }).join(" ")} {model}`;
  const open = `${supplies}\nVIN inp 0 DC 0 AC 1\nRF out inn 1G\nCF inn 0 1\n${xdut({ inp: "inp", inn: "inn", out: "out" })}`;
  const gbwF = t.params.find((p) => p.name === "aol")!.value / (2 * Math.PI * 1e6 * t.params.find((p) => p.name === "c1")!.value);
  const acSweep = `ac dec 40 1m ${fmt(sig(Math.max(gbwF * 30, 1e6), 2))}`;
  const nCh = t.ports.filter((p) => /^out/.test(p)).length;
  for (const r of doc.characteristics) {
    const v = charValues(r), tx = text(r);
    const add = (c: SimCheck) => {
      out.checks.push(c);
      out.used.push({ row: r.id, check: c.id });
    };
    const pts = (rel: number) => pointsOf(v, r, rel);
    if (/gain[- ]?bandwidth|\bgbw\b|\bgbp\b|unity[- ]gain (bandwidth|frequency)/.test(tx) && v.base === "Hz" && pts(0.05).length) {
      add({ id: "gbw", quantity: `gain-bandwidth: open-loop gain crosses 0 dB${note}`, unit: "Hz", bench: open, analysis: acSweep, measure: { kind: "x_at_level", vector: "db(v(out))", level: 0 }, points: pts(0.05) });
    } else if (/open[- ]loop|large[- ]signal (voltage )?gain|\ba_?(ol|vol|vd)\b/.test(tx) && ["dB", "V/V", "V/mV"].includes(v.base)) {
      const toDb = (x: number) => (v.base === "dB" ? x : 20 * Math.log10(v.base === "V/mV" ? x * 1e3 : x));
      const p = pts(0.1).map((q) => ({ ...q, expect: sig(toDb(q.expect), 5), ...(q.abs !== undefined ? { abs: q.abs } : {}), rel: q.bound ? 0 : 0.03 }));
      if (p.length) add({ id: "aol", quantity: `open-loop gain at 1 mHz, dB${note}`, unit: "dB", bench: open, analysis: acSweep, measure: { kind: "at", vector: "db(v(out))" }, points: p.map((q) => ({ ...q, x: 1e-3 })) });
    } else if (/slew/.test(tx) && v.base === "V/s" && pts(0.1).length) {
      const a = Math.min(vp, -vn) / 2;
      const tr = (2 * a) / (v.typ ?? v.min ?? 1e6);
      add({ id: "sr", quantity: `slew rate, follower, ${fmt(2 * a)} V step${note}`, unit: "V/s", bench: `${supplies}\nVIN inp 0 PULSE(${fmt(-a)} ${fmt(a)} ${fmt(sig(tr, 3))} 1n 1n ${fmt(sig(tr * 10, 3))} ${fmt(sig(tr * 20, 3))})\n${xdut({ inp: "inp", inn: "out", out: "out" })}`, analysis: `tran ${fmt(sig(tr / 200, 3))} ${fmt(sig(tr * 6, 3))}`, measure: { kind: "max", vector: "deriv(v(out))" }, points: pts(0.1) });
    } else if (/quiescent|supply current|\bi_?(q|cc|dd|s)\b/.test(tx) && v.base === "A") {
      const per = /per (amplifier|channel|amp|op[- ]?amp)/i.test(`${r.parameter} ${r.conditions}`);
      const p = pts(0.1).map((q) => ({ ...q, expect: per ? sig(q.expect * nCh) : q.expect, ...(q.abs !== undefined ? { abs: per ? q.abs * nCh : q.abs } : {}) }));
      if (p.length) add({ id: "iq", quantity: `supply current${per && nCh > 1 ? `, all ${nCh} sections (the row is per amplifier)` : ""}${note}`, unit: "A", bench: `${supplies}\n${xdut({ inp: "0", inn: "out", out: "out" })}`, analysis: "op", measure: { kind: "at", vector: "-i(vcc)" }, points: p });
    } else if (/offset voltage|\bv_?(os|io)\b/.test(tx) && v.base === "V" && v.max !== undefined) {
      add({ id: "vos", quantity: `input offset voltage, follower at 0 V${note}`, unit: "V", bench: `${supplies}\n${xdut({ inp: "0", inn: "out", out: "out" })}`, analysis: "op", measure: { kind: "at", vector: "abs(v(out))" }, points: [{ expect: Math.abs(v.max), bound: "max", from: "datasheet", where: rowWhere(r) }] });
    } else out.skipped.push({ row: r.id, why: `no op-amp check for "${r.parameter}"${v.base ? ` (${v.base})` : ""}` });
  }
  for (const f of doc.figures.filter((f) => f.quantity === "gain-frequency" && f.points.length)) {
    const id = f.id;
    out.checks.push({ id, quantity: `open-loop gain vs frequency, from the figure "${f.title}"${note}`, unit: "dB", bench: open, analysis: acSweep, measure: { kind: "at", vector: "db(v(out))" }, points: f.points.map((p, k) => ({ x: p.x * scaleOf(f.x.unit), expect: p.y, abs: 3, from: "datasheet" as const, where: `figure "${f.title}" page ${f.page}, point ${k + 1}` })) });
    out.used.push({ row: f.id, check: id });
  }
  return dedupe(out);
}

// ---------- Diode ----------

const DIODE_SUBCKT = (name: string) => `.subckt ${name} a k
* Zhinü: diode fitted to its datasheet (D0136): SPICE's own junction diode.
D1 a k ${name}_d
.model ${name}_d D(is={is} n={n} rs={rs} cjo={cjo} m=0.333 vj=0.7 tt={tt} bv={bv} ibv=1u)
.ends ${name}`;

export function diodeTemplate(doc: Pick<DatasheetDoc, "part" | "pins" | "characteristics">): ModelTemplate {
  const name = `zh_${doc.part.mpn.replace(/[^A-Za-z0-9]+/g, "_").toLowerCase()}`.slice(0, 40);
  const rows = doc.characteristics.map((r) => ({ r, v: charValues(r), c: conditionValues(r.conditions) }));
  const vf = rows.filter((x) => /forward voltage|\bv_?f\b/.test(text(x.r)) && x.v.base === "V" && (x.c["IF"] ?? x.c["I"]) !== undefined);
  const cj = rows.find((x) => /capacitance|\bc_?(j|d|t)\b/.test(text(x.r)) && x.v.base === "F");
  const bvRow = rows.find((x) => /breakdown|reverse voltage|\bv_?(br|r|rrm|z)\b/.test(text(x.r)) && x.v.base === "V" && !/forward/.test(text(x.r)));
  const trr = rows.find((x) => /reverse recovery|\bt_?rr\b/.test(text(x.r)) && x.v.base === "s");
  // Start from two VF points when there are two: n·Vt·ln(I2/I1) = V2 − V1.
  const pts = vf.map((x) => ({ i: (x.c["IF"] ?? x.c["I"])!, v: x.v.typ ?? (x.v.max !== undefined ? x.v.max * 0.9 : undefined) })).filter((p): p is { i: number; v: number } => p.v !== undefined).sort((a, b) => a.i - b.i);
  let n = 1.8, is = 2e-9;
  const vt = 0.02585;
  if (pts.length >= 2) {
    const a = pts[0]!, b = pts[pts.length - 1]!;
    n = Math.min(Math.max((b.v - a.v) / (vt * Math.log(b.i / a.i)), 1), 3);
    is = a.i / Math.exp(a.v / (n * vt));
  } else if (pts.length === 1) is = pts[0]!.i / Math.exp(pts[0]!.v / (n * vt));
  const p = (name: string, value: number, min: number, max: number, log: boolean, from: "datasheet" | "FITTED", where: string, unit?: string, fixed?: boolean): FitParam => ({ name, value, min, max, log, from, where, ...(unit ? { unit } : {}), ...(fixed ? { fixed } : {}) });
  const cjo = cj ? (cj.v.typ ?? (cj.v.max ?? 2e-12) * 0.8) : 2e-12;
  const bv = bvRow ? (bvRow.v.min ?? bvRow.v.typ ?? 100) : 100;
  return {
    cls: "diode",
    form: "subckt",
    name,
    ports: ["a", "k"],
    pins: mapPins(doc, [[/^(A|AN|ANODE|1)$/, "a"], [/^(K|KA|CATHODE|C|2)$/, "k"]]),
    text: DIODE_SUBCKT(name),
    params: [
      p("is", is, is / 1e4, is * 1e4, true, pts.length ? "datasheet" : "FITTED", pts.length ? `from ${pts.length} VF row(s)` : "typical small-signal diode"),
      p("n", n, 1, 3, false, pts.length >= 2 ? "datasheet" : "FITTED", pts.length >= 2 ? "slope between the VF rows" : "typical"),
      p("rs", 0.5, 1e-3, 100, true, "FITTED", "fitted to the VF points at high current", "Ω"),
      p("cjo", cjo, 1e-15, 1e-6, true, cj ? "datasheet" : "FITTED", cj ? rowWhere(cj.r) : "typical", "F", !cj),
      p("tt", trr ? (trr.v.typ ?? trr.v.max ?? 4e-9) : 4e-9, 1e-12, 1e-3, true, trr ? "datasheet" : "FITTED", trr ? `${rowWhere(trr.r)} (tt ≈ trr)` : "typical", "s", true),
      p("bv", bv, 1, 1e4, true, bvRow ? "datasheet" : "FITTED", bvRow ? rowWhere(bvRow.r) : "typical", "V", true),
    ],
    method: "SPICE junction diode (D0136): is, n, rs fitted to the forward voltage rows and figure points by Levenberg–Marquardt in ngspice; cjo from the capacitance row; tt ≈ trr; bv from the reverse voltage rating.",
    limits: "No temperature dependence beyond the SPICE diode's own, no reverse-recovery shape beyond tt, breakdown as SPICE's bv/ibv only.",
  };
}

function diodeChecks(doc: Pick<DatasheetDoc, "characteristics" | "figures">): AutoChecks {
  const out: AutoChecks = { checks: [], used: [], skipped: [] };
  const vfPoints: SimCheck["points"] = [];
  let imax = 0.1;
  for (const r of doc.characteristics) {
    const v = charValues(r), c = conditionValues(r.conditions), tx = text(r);
    const at = c["IF"] ?? c["I"];
    if (/forward voltage|\bv_?f\b/.test(tx) && v.base === "V" && at !== undefined) {
      imax = Math.max(imax, at);
      for (const q of pointsOf(v, r, 0.03)) vfPoints.push({ ...q, x: at });
      out.used.push({ row: r.id, check: "vf" });
    } else if (/reverse (leakage )?current|\bi_?r\b/.test(tx) && v.base === "A" && (c["VR"] ?? c["V"]) !== undefined && v.max !== undefined) {
      const id = `ir${out.checks.filter((x) => x.id.startsWith("ir")).length + 1}`;
      out.checks.push({ id, quantity: `reverse current at ${fmt((c["VR"] ?? c["V"])!)} V`, unit: "A", bench: `V1 k 0 DC ${fmt((c["VR"] ?? c["V"])!)}\nXDUT 0 k {model}`, analysis: "op", measure: { kind: "at", vector: "abs(i(v1))" }, points: [{ expect: v.max, bound: "max", from: "datasheet", where: rowWhere(r) }] });
      out.used.push({ row: r.id, check: id });
    } else if (/capacitance|\bc_?(j|d|t)\b/.test(tx) && v.base === "F") {
      const vr = c["VR"] ?? c["V"] ?? 0, f = c["F"] ?? 1e6;
      // The one frequency is each point's x (the model library's lint wants an x on every point of a sweep).
      const p = pointsOf(v, r, 0.15).map((q) => ({ ...q, x: f }));
      if (p.length) {
        out.checks.push({ id: "cj", quantity: `capacitance at VR ${fmt(vr)} V, ${fmt(f)} Hz`, unit: "F", bench: `V1 k 0 DC ${fmt(vr)} AC 1\nXDUT 0 k {model}`, analysis: `ac lin 1 ${fmt(f)} ${fmt(f)}`, measure: { kind: "at", vector: "mag(i(v1))/(2*pi*frequency)" }, points: p });
        out.used.push({ row: r.id, check: "cj" });
      }
    } else out.skipped.push({ row: r.id, why: `no diode check for "${r.parameter}"${v.base ? ` (${v.base})` : ""}${/forward/.test(tx) && at === undefined ? ": no IF in the conditions" : ""}` });
  }
  // Figure: forward current vs voltage (either axis order).
  for (const f of doc.figures.filter((f) => (f.quantity === "vf-if" || f.quantity === "if-vf") && f.points.length)) {
    for (const [k, p] of f.points.entries()) {
      const [i, v] = f.quantity === "vf-if" ? [p.x * scaleOf(f.x.unit), p.y * scaleOf(f.y.unit)] : [p.y * scaleOf(f.y.unit), p.x * scaleOf(f.x.unit)];
      imax = Math.max(imax, i);
      vfPoints.push({ x: sig(i), expect: sig(v), rel: 0.03, from: "datasheet", where: `figure "${f.title}" page ${f.page}, point ${k + 1}` });
    }
    out.used.push({ row: f.id, check: "vf" });
  }
  if (vfPoints.length) {
    const lo = Math.min(...vfPoints.map((p) => Number(p.x)));
    out.checks.unshift({ id: "vf", quantity: "forward voltage vs forward current", unit: "V", bench: `I1 0 a DC ${fmt(lo)}\nXDUT a 0 {model}`, analysis: `dc I1 ${fmt(sig(lo, 3))} ${fmt(sig(imax * 1.05, 3))} ${fmt(sig((imax * 1.05 - lo) / 2000, 3))}`, measure: { kind: "at", vector: "v(a)" }, points: vfPoints });
  }
  return out;
}

// ---------- Shared ----------

/** Unit text → scale ("mA" → 1e-3); figure axes. */
const scaleOf = (u: string) => {
  const t = u.trim();
  const m = t.match(/^([fpnuµμmkKMG])(V|A|Hz|Ω|F|s|W)$/);
  const P: Record<string, number> = { f: 1e-15, p: 1e-12, n: 1e-9, u: 1e-6, "µ": 1e-6, "μ": 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6, G: 1e9 };
  return m ? P[m[1]!]! : 1;
};

/** A row's numbers as check points: typical (with a tolerance), and min / max as limits. */
function pointsOf(v: { min?: number; typ?: number; max?: number }, r: DsCharRow, rel: number): SimCheck["points"] {
  const where = rowWhere(r);
  const out: SimCheck["points"] = [];
  if (v.typ !== undefined) {
    // A typical value between printed limits: its tolerance is at most the distance to the nearer limit.
    const room = Math.min(v.min !== undefined ? v.typ - v.min : Infinity, v.max !== undefined ? v.max - v.typ : Infinity);
    const tol = Math.abs(v.typ) * rel;
    out.push({ expect: v.typ, ...(room > 0 && room < tol ? { abs: sig(room, 4), rel: 0 } : { rel }), from: "datasheet", where: `${where}, typical` });
  }
  if (v.min !== undefined) out.push({ expect: v.min, bound: "min", from: "datasheet", where: `${where}, min` });
  if (v.max !== undefined) out.push({ expect: v.max, bound: "max", from: "datasheet", where: `${where}, max` });
  return out;
}

const dedupe = (a: AutoChecks): AutoChecks => {
  const seen = new Set<string>();
  const checks = a.checks.map((c) => {
    let id = c.id, k = 2;
    while (seen.has(id)) id = `${c.id}${k++}`;
    seen.add(id);
    return { ...c, id };
  });
  return { ...a, checks };
};

/** Which figure quantities a class turns into check points. */
export const figureQuantities: Record<DsPartClass, { id: string; label: string }[]> = {
  ldo: [{ id: "dropout-iout", label: "Dropout voltage vs output current (x: IOUT, y: VDO)" }],
  opamp: [{ id: "gain-frequency", label: "Open-loop gain vs frequency (x: Hz, y: dB)" }],
  diode: [
    { id: "vf-if", label: "Forward voltage vs current (x: IF, y: VF)" },
    { id: "if-vf", label: "Forward current vs voltage (x: VF, y: IF)" },
  ],
  other: [],
};

/** The template for a reading's class (and form, where the class has several). */
export function modelTemplateFor(doc: Pick<DatasheetDoc, "part" | "pins" | "characteristics" | "partClass">, form?: SimModelForm): ModelTemplate {
  switch (doc.partClass) {
    case "ldo":
      return ldoTemplate(doc, form === "verilog-a" ? "verilog-a" : "behavioural");
    case "opamp":
      return opampTemplate(doc);
    case "diode":
      return diodeTemplate(doc);
    default:
      throw new Error(`No model template for "${doc.partClass}" parts: set the class (ldo, opamp, diode), or have an agent write the model (sim_model_write)`);
  }
}

/** The datasheet checks for a reading (characteristics rows and figure points). */
export function autoChecks(doc: Pick<DatasheetDoc, "characteristics" | "figures" | "partClass" | "pins">, t: ModelTemplate): AutoChecks {
  switch (doc.partClass) {
    case "ldo":
      return ldoChecks(doc, t);
    case "opamp":
      return opampChecks(doc, t);
    case "diode":
      return diodeChecks(doc);
    default:
      return { checks: [], used: [], skipped: doc.characteristics.map((r) => ({ row: r.id, why: "no class set" })) };
  }
}

// ---------- The fit ----------

/** Residuals of check results: each point's error over its tolerance; a limit counts only when crossed; a point with no result counts as far off. */
export function residuals(results: SimCheckResult[]): number[] {
  const out: number[] = [];
  for (const c of results) {
    for (const p of c.points) {
      const scale = p.allowed > 0 ? p.allowed : Math.max(Math.abs(p.expect) * 0.01, 1e-15);
      if (p.got === null || !Number.isFinite(p.got)) {
        out.push(30);
        continue;
      }
      const e = p.got - p.expect;
      if (p.bound === "max") out.push(Math.max(0, (e - p.allowed) / Math.max(Math.abs(p.expect) * 0.01, scale)) + (e > p.allowed ? 1 : 0));
      else if (p.bound === "min") out.push(Math.max(0, (-e - p.allowed) / Math.max(Math.abs(p.expect) * 0.01, scale)) + (-e > p.allowed ? 1 : 0));
      else out.push(e / scale);
    }
  }
  return out;
}

export interface FitStep {
  iteration: number;
  cost: number;
  passing: number;
  points: number;
  values: Record<string, number>;
}

export interface FitResult {
  values: Record<string, number>;
  start: Record<string, number>;
  results: SimCheckResult[];
  cost: number;
  pass: boolean;
  evaluations: number;
  steps: FitStep[];
  stopped: string;
}

/**
 * Levenberg–Marquardt on the template's free parameters. `evaluate` runs the
 * checks for a set of values (the host: ngspice) and returns their results.
 * Parameters move on a log scale when `log`, and stay within [min, max].
 */
export async function fitParameters(t: ModelTemplate, evaluate: (values: Record<string, number>) => Promise<SimCheckResult[]>, opts: { maxIterations?: number; onStep?: (s: FitStep) => void } = {}): Promise<FitResult> {
  const free = t.params.filter((p) => !p.fixed);
  const start = Object.fromEntries(t.params.map((p) => [p.name, p.value]));
  const toU = (p: FitParam, v: number) => (p.log ? Math.log(Math.max(v, 1e-300)) : v);
  const fromU = (p: FitParam, u: number) => {
    const v = p.log ? Math.exp(u) : u;
    return Math.min(Math.max(v, p.min), p.max);
  };
  const valuesOf = (u: number[]) => ({ ...start, ...Object.fromEntries(free.map((p, i) => [p.name, sig(fromU(p, u[i]!), 8)])) });
  let evaluations = 0;
  const run = async (u: number[]) => {
    evaluations++;
    const results = await evaluate(valuesOf(u));
    const r = residuals(results);
    return { results, r, cost: r.reduce((s, x) => s + x * x, 0) };
  };
  let u = free.map((p) => toU(p, p.value));
  let cur = await run(u);
  const steps: FitStep[] = [];
  const record = (i: number) => {
    const pts = cur.results.flatMap((c) => c.points);
    const s = { iteration: i, cost: sig(cur.cost, 4), passing: pts.filter((p) => p.pass).length, points: pts.length, values: valuesOf(u) };
    steps.push(s);
    opts.onStep?.(s);
  };
  record(0);
  const allPass = () => cur.results.every((c) => c.pass);
  let lambda = 1e-2;
  let stopped = "iteration limit";
  const maxIt = opts.maxIterations ?? 12;
  for (let it = 1; it <= maxIt; it++) {
    if (allPass() && cur.cost < 0.05 * cur.r.length) {
      stopped = "every point passes";
      break;
    }
    if (!free.length) {
      stopped = "nothing to fit";
      break;
    }
    // Jacobian by forward differences (one evaluation per free parameter, run together).
    const h = free.map((p, i) => (p.log ? 0.03 : Math.max(Math.abs(u[i]!) * 0.01, (p.max - p.min) * 1e-4)));
    const cols = await Promise.all(free.map(async (_, i) => {
      const du = [...u];
      du[i]! += h[i]!;
      const e = await run(du);
      return e.r.map((x, k) => (x - cur.r[k]!) / h[i]!);
    }));
    const m = cur.r.length, n = free.length;
    // Normal equations (JᵀJ + λ·diag(JᵀJ)) δ = −Jᵀr.
    const JtJ = Array.from({ length: n }, (_, a) => Array.from({ length: n }, (_, b) => {
      let s = 0;
      for (let k = 0; k < m; k++) s += cols[a]![k]! * cols[b]![k]!;
      return s;
    }));
    const Jtr = Array.from({ length: n }, (_, a) => {
      let s = 0;
      for (let k = 0; k < m; k++) s += cols[a]![k]! * cur.r[k]!;
      return s;
    });
    let improved = false;
    for (let tries = 0; tries < 6; tries++) {
      const A = JtJ.map((row, a) => row.map((x, b) => (a === b ? x + lambda * Math.max(x, 1e-9) : x)));
      const delta = solve(A, Jtr.map((x) => -x));
      if (!delta) {
        lambda *= 10;
        continue;
      }
      // Keep steps sane: at most a factor e per parameter on log scales, a tenth of the range otherwise.
      const nu = u.map((x, i) => {
        const p = free[i]!;
        const lim = p.log ? 1 : (p.max - p.min) / 10;
        const d = Math.max(-lim, Math.min(lim, delta[i]!));
        return toU(p, fromU(p, x + d));
      });
      const next = await run(nu);
      if (next.cost < cur.cost) {
        u = nu;
        cur = next;
        lambda = Math.max(lambda / 5, 1e-7);
        improved = true;
        break;
      }
      lambda *= 8;
    }
    record(it);
    if (!improved) {
      stopped = allPass() ? "every point passes" : "no further improvement";
      break;
    }
  }
  if (allPass() && stopped === "iteration limit") stopped = "every point passes";
  return { values: valuesOf(u), start, results: cur.results, cost: cur.cost, pass: allPass(), evaluations, steps, stopped };
}

/** Gaussian elimination with partial pivoting; undefined when singular. */
function solve(A: number[][], b: number[]): number[] | undefined {
  const n = b.length;
  const M = A.map((r, i) => [...r, b[i]!]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[p]![c]!)) p = r;
    if (Math.abs(M[p]![c]!) < 1e-300) return undefined;
    [M[c], M[p]] = [M[p]!, M[c]!];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r]![c]! / M[c]![c]!;
      for (let k = c; k <= n; k++) M[r]![k]! -= f * M[c]![k]!;
    }
  }
  return M.map((r, i) => r[n]! / r[i]!);
}

/** The model's `numbers` for the library sidecar: each parameter with where its value came from. */
export function fittedNumbers(t: ModelTemplate, fit: Pick<FitResult, "values" | "start">, points: number): { name: string; value: string; unit?: string; from: "datasheet" | "FITTED"; where: string }[] {
  return t.params.map((p) => {
    const v = fit.values[p.name]!, s = fit.start[p.name]!;
    const moved = !p.fixed && Math.abs(v - s) > Math.abs(s) * 1e-6;
    return {
      name: p.name,
      value: fmt(v),
      ...(p.unit ? { unit: p.unit } : {}),
      from: "FITTED" as const,
      where: p.fixed ? `held: ${p.where}` : `${moved ? `fitted to ${points} datasheet point(s), from ${fmt(s)}` : "unchanged by the fit"}; start: ${p.where}${p.from === "datasheet" ? " (datasheet)" : ""}`,
    };
  });
}

export type { DsFigure };
