/**
 * Bring-up checklist (D0121, PLAN §5.19): from a design and its knowledge,
 * the steps for powering a new board for the first time, in the order a
 * careful engineer would: inspect → unpowered (each rail's resistance to
 * ground, to catch shorts before they burn anything) → power (rails in power
 * tree order, with the bench supply's volts and current limit) → clocks →
 * resets → interfaces. Each step's checks are D0117 predictions of a good
 * unit, so a failed step drops straight into the diagnosis.
 *
 * Step ids are the D0117 `BringupStep` convention, because the fault
 * generator lists them in `detection.by`: `inspect.visual`,
 * `unpowered.<NET>`, `rail.<NET>`, `clock.<REF>`, `reset.<NET>`,
 * `iface.<KIND>` (net names without the leading "/").
 *
 * Where the numbers come from, strongest first: an `expected` fact on the net
 * (datasheet, calculation, simulation: Zhinü's simulation writes them, D0098),
 * then the net's name ("+3V3" → 3.3 V), then rules of thumb. The last two are
 * `method: "estimated"` (FITTED, AGENTS.md rule 7): a person should check them
 * before the first power-on. Recognising regulators, crystals and resets from
 * names and pins is heuristic too. Plain code (D0009), portable (D0019).
 */
import { UNITS_DIR } from "@zhinu/kb";
import { z } from "zod";
import { computeNetlist, type Net, type NetlistResult } from "./connectivity.ts";
import { type Expectation, expectationText } from "./debug.ts";
import { designHash } from "./debug-sim.ts";
import { type BringupPlan, type BringupStep, FaultLibrary, FAULTS_SCHEMA_VERSION, migrateFaults, Observable, type Observation, OperatingState, type Prediction } from "./faults.ts";
import { checkPasses, isGround } from "./diagnosis.ts";
import type { Fact } from "./knowledge.ts";
import type { Project } from "./model.ts";

// ---------- Recognising the power tree ----------


/** Voltage from a rail name: "+3V3" 3.3, "1V8" 1.8, "+5V" 5, "VCC_3.3V" 3.3, "+12V" 12, "-5V" −5. */
export function voltageFromName(net: string): number | undefined {
  const n = net.replace(/^\//, "").toUpperCase();
  let m = n.match(/(^|[^0-9A-Z])?([+-]?)(\d+)V(\d+)(?![0-9])/);
  if (m) return (m[2] === "-" ? -1 : 1) * Number(`${m[3]}.${m[4]}`);
  m = n.match(/([+-]?)(\d+(?:\.\d+)?)V(?![A-Z0-9])/);
  if (m) return (m[1] === "-" ? -1 : 1) * Number(m[2]);
  return undefined;
}

const REGULATOR = /regulator|ldo|ams1117|lm1117|ld1117|ncp1117|\b78[0-9]{2}|lm317|lm337|tps7|tps6|tps5|tlv7|tlv1117|mcp17|ap2112|ap7361|xc6206|rt9013|mic5|lt30|lt17|lm25|buck|boost|dc-?dc|ht7/i;
const CRYSTAL = /crystal|xtal|resonator/i;
const OSCILLATOR = /oscillator|\bxo\b|tcxo|\bosc\b/i;
const RESET = /^(\/)?(~?\{?)?(N_?)?(RST|RESET|MCLR|POR|NRST|XRES)(_?N|\})?$/i;
const IN_PIN = /^(VIN|VI|IN|VIN\d|PVIN|VCC_IN|INPUT)$/i;
const OUT_PIN = /^(VOUT|VO|OUT|VOUT\d|OUTPUT|SW)$/i;
const EN_PIN = /^(EN|ENABLE|SHDN|~?\{?SHDN\}?|ON|CE)$/i;

export interface Rail {
  net: string;
  expect: Expectation;
  /** Where the number came from, in words. */
  source: string;
  /** The rail that feeds it (through `regulator`), or none for a rail the bench supply drives. */
  parent?: string;
  regulator?: string;
  /** An enable pin on the regulator, and its net. */
  enable?: { pin: string; net: string };
  /** Current limit for the supply step, when a fact gives the expected draw. */
  current?: { max: number; source: string };
}

export interface PowerTree {
  rails: Rail[];
  /** Rails driven from outside (the bench supply), in order. */
  roots: string[];
  /** Text lines on what was recognised and how, for the plan's notes. */
  notes: string[];
}

const plain = (net: string) => net.replace(/^\//, "");

function netFacts(project: Project, net: string): Fact[] {
  const n = plain(net);
  return Object.values(project.knowledge ?? {}).filter((f) => !f.retired && f.target.type === "net" && plain(f.target.name) === n);
}

const methodOf = (m: NonNullable<Fact["expected"]>["method"]): Expectation["method"] => (m === "datasheet" ? "calculated" : m);

/** An expected DC voltage on a net from its facts, else from its name (estimated, ±5 %). */
export function railExpectation(project: Project, net: string): { expect: Expectation; source: string } | undefined {
  const f = netFacts(project, net).find((x) => x.expected && /volt|dc/i.test(x.expected.quantity) && x.expected.unit.toUpperCase() === "V");
  if (f?.expected) {
    const e = f.expected;
    const nominal = e.nominal ?? (e.min !== undefined && e.max !== undefined ? (e.min + e.max) / 2 : undefined);
    return {
      expect: { ...(nominal !== undefined ? { value: nominal } : {}), ...(e.min !== undefined ? { min: e.min } : {}), ...(e.max !== undefined ? { max: e.max } : {}), unit: "V", method: methodOf(e.method) },
      source: `fact on ${plain(net)} (${e.method}${f.sources.length ? `: ${f.sources.join(", ")}` : ""})`,
    };
  }
  const v = voltageFromName(net);
  if (v === undefined) return undefined;
  const tol = Math.max(Math.abs(v) * 0.05, 0.05);
  return { expect: { value: v, min: round(v - tol), max: round(v + tol), unit: "V", method: "estimated" }, source: `the net's name (±5 %, estimated)` };
}

const round = (x: number) => Math.round(x * 1000) / 1000;

function currentFact(project: Project, net: string): { max: number; source: string } | undefined {
  const f = netFacts(project, net).find((x) => x.expected && /current/i.test(x.expected.quantity) && /^m?A$/i.test(x.expected.unit));
  const e = f?.expected;
  if (!e) return undefined;
  const k = e.unit.toLowerCase() === "ma" ? 1e-3 : 1;
  const max = (e.max ?? e.nominal ?? 0) * k;
  return max > 0 ? { max, source: `fact on ${plain(net)} (${e.method})` } : undefined;
}

interface PartInfo {
  ref: string;
  value: string;
  libId: string;
  pins: { pin: string; name: string; net: string }[];
}

function partsOf(project: Project, nl: NetlistResult): PartInfo[] {
  const byRef = new Map<string, PartInfo>();
  for (const doc of Object.values(project.sheets)) {
    for (const s of doc.symbols) {
      const lib = doc.libSymbols[s.libId];
      if (!lib || lib.power !== "none") continue;
      const ref = s.annotations[0]?.reference ?? s.fields["Reference"] ?? "";
      if (!ref || byRef.has(ref)) continue;
      byRef.set(ref, { ref, value: s.fields["Value"] ?? "", libId: s.libId, pins: [] });
    }
  }
  for (const n of nl.nets) for (const x of n.nodes) {
    const p = byRef.get(x.ref) ?? { ref: x.ref, value: "", libId: "", pins: [] };
    byRef.set(x.ref, p);
    if (!p.pins.some((q) => q.pin === x.pin)) p.pins.push({ pin: x.pin, name: x.pinName, net: plain(n.name) });
  }
  return [...byRef.values()].sort((a, b) => a.ref.localeCompare(b.ref, undefined, { numeric: true }));
}

/** Rails, which regulator makes which, and which rails the bench supply drives. */
export function powerTree(project: Project, nl: NetlistResult = computeNetlist(project)): PowerTree {
  const notes: string[] = [];
  const isRail = (n: Net) => !isGround(n.name) && (n.power || voltageFromName(n.name) !== undefined || !!railExpectation(project, n.name) && netFacts(project, n.name).some((f) => f.expected && /volt/i.test(f.expected.quantity) && (f.expected.nominal ?? f.expected.min ?? 0) > 0.5 && /^(V|VCC|VDD|\+|PWR|VBAT|VBUS|VSYS|VMOT)/i.test(plain(n.name))));
  const railNets = nl.nets.filter(isRail).map((n) => plain(n.name));
  const rails = new Map<string, Rail>();
  for (const net of railNets) {
    const ex = railExpectation(project, net);
    if (!ex) {
      notes.push(`${plain(net)}: a power net with no voltage in its name or facts; add an expected DC voltage fact so bring-up can check it.`);
      continue;
    }
    const cur = currentFact(project, net);
    rails.set(net, { net, expect: ex.expect, source: ex.source, ...(cur ? { current: cur } : {}) });
  }
  const parts = partsOf(project, nl);
  for (const p of parts) {
    if (!REGULATOR.test(`${p.libId} ${p.value}`)) continue;
    const pinRails = p.pins.filter((x) => rails.has(x.net));
    let input = pinRails.find((x) => IN_PIN.test(x.name))?.net;
    let output = pinRails.find((x) => OUT_PIN.test(x.name))?.net;
    if (!input || !output) {
      // No pin names to go by: the higher-voltage rail is the input.
      const vs = [...new Set(pinRails.map((x) => x.net))].map((n) => ({ n, v: rails.get(n)!.expect.value ?? 0 })).sort((a, b) => b.v - a.v);
      if (vs.length >= 2) {
        input ??= vs[0]!.n;
        output ??= vs.find((x) => x.n !== input)!.n;
        notes.push(`${p.ref}: input ${plain(input)} and output ${plain(output)} guessed from the rail voltages (no VIN/VOUT pin names).`);
      }
    }
    if (!input || !output || input === output) continue;
    const r = rails.get(output)!;
    if (r.regulator) continue;
    r.parent = input;
    r.regulator = p.ref;
    const en = p.pins.find((x) => EN_PIN.test(x.name.replace(/[~{}]/g, "")));
    if (en) r.enable = { pin: `${p.ref}.${en.pin}`, net: en.net };
  }
  const roots = [...rails.values()].filter((r) => !r.parent).map((r) => r.net);
  // Power tree order: depth first from each root, higher voltage first among siblings.
  const order: Rail[] = [];
  const visit = (net: string, seen: Set<string>) => {
    if (seen.has(net)) return;
    seen.add(net);
    const r = rails.get(net);
    if (r) order.push(r);
    const kids = [...rails.values()].filter((x) => x.parent === net).sort((a, b) => (b.expect.value ?? 0) - (a.expect.value ?? 0));
    for (const k of kids) visit(k.net, seen);
  };
  const seen = new Set<string>();
  for (const root of roots.sort((a, b) => (rails.get(b)!.expect.value ?? 0) - (rails.get(a)!.expect.value ?? 0))) visit(root, seen);
  for (const r of rails.values()) if (!seen.has(r.net)) order.push(r);
  if (roots.length > 1) notes.push(`Several rails have no regulator feeding them (${roots.map(plain).join(", ")}); each needs a supply, or a regulator wasn't recognised.`);
  return { rails: order, roots: order.filter((r) => !r.parent).map((r) => r.net), notes };
}

// ---------- The plan ----------

/** Current limit for the first power-on when no fact gives the expected draw: low, so a short can't burn much. FITTED. */
export const DEFAULT_CURRENT_LIMIT = 0.1;
/** A rail reading below this to ground (unpowered) is a short; good rails read far higher once their caps charge. FITTED. */
export const SHORT_OHMS = 10;
const GOOD_RAIL_OHMS = 100;

const est = (e: Omit<Expectation, "method">): Expectation => ({ ...e, method: "estimated" });

function frequencyFromValue(v: string): number | undefined {
  const m = v.replace(/\s+/g, "").match(/(\d+(?:\.\d+)?)(k|M|G)?Hz/i);
  if (!m) return undefined;
  const k = { k: 1e3, m: 1e6, g: 1e9 }[(m[2] ?? "").toLowerCase() as "k" | "m" | "g"] ?? 1;
  return Number(m[1]) * k;
}

const INTERFACES: { kind: string; nets: RegExp; idleHigh?: RegExp; what: string }[] = [
  { kind: "I2C", nets: /(^|[_/])(I2C\d?_)?(SDA|SCL)\d?$/i, idleHigh: /(SDA|SCL)/i, what: "an I²C scan finds every device at its address" },
  { kind: "UART", nets: /(^|[_/])(UART\d?_|USART\d?_)?(TX|RX|TXD|RXD)\d?$/i, idleHigh: /(TX|TXD)\d?$/i, what: "the console prints / echoes at the right baud rate" },
  { kind: "SPI", nets: /(^|[_/])(SPI\d?_)?(MOSI|MISO|SCK|SCLK|CS|NSS|SDI|SDO)\d?$/i, idleHigh: /(CS|NSS)\d?$/i, what: "reading a device ID over SPI returns the datasheet value" },
  { kind: "USB", nets: /(^|[_/])(USB_)?(D[+-]|DP|DM|D_P|D_N)$/i, what: "the host enumerates the device" },
  { kind: "CAN", nets: /(^|[_/])CAN_?(H|L)$/i, what: "frames are received on the bus" },
  { kind: "SWD", nets: /(^|[_/])(SWDIO|SWCLK|TMS|TCK|TDI|TDO)$/i, idleHigh: /(SWDIO)$/i, what: "the debugger connects and reads the chip ID" },
];

/** The checklist for a design. `at` is the timestamp to stamp it with. */
/**
 * Where the checklist and a fault library name the same measurement
 * differently (D0121): a pin measured for DC is its net (the generator,
 * D0117, predicts at nets; the checklist measures an enable at its pin), and a
 * crystal's other pin is the same clock (the checklist probes its output pin,
 * the generator its first signal pin). Keys: "pin:U1.4" or "net:XIN" →
 * the net to match as. Used by `rankCandidates` (`aliases`).
 */
export function observableAliases(project: Project, plan: Pick<BringupPlan, "steps"> = bringupPlan(project), nl: NetlistResult = computeNetlist(project)): Record<string, string> {
  const out: Record<string, string> = {};
  const parts = partsOf(project, nl);
  for (const p of parts) for (const x of p.pins) if (x.net) out[`pin:${p.ref}.${x.pin}`] = x.net;
  for (const s of plan.steps) {
    if (!s.id.startsWith("clock.")) continue;
    const ref = s.id.slice("clock.".length);
    const at = s.checks.map((c) => c.observable).find((o) => o.type === "waveform");
    if (!at || at.type !== "waveform" || !("net" in at.at)) continue;
    const net = plain(at.at.net);
    const p = parts.find((q) => q.ref === ref);
    for (const x of p?.pins ?? []) if (x.net && x.net !== net && !isGround(x.net)) out[`net:${x.net}`] = net;
  }
  return out;
}

export function bringupPlan(project: Project, opts: { at?: string; netlist?: NetlistResult } = {}): BringupPlan & { notes: string[] } {
  const nl = opts.netlist ?? computeNetlist(project);
  const tree = powerTree(project, nl);
  const parts = partsOf(project, nl);
  const steps: BringupStep[] = [];
  const notes = [...tree.notes];
  const gndNet = nl.nets.find((n) => isGround(n.name))?.name ?? "GND";

  // Inspect.
  const polarised = parts.filter((p) => /^(D|LED|Q|U|IC|C)\d/i.test(p.ref) && (/^(D|LED|Q|U|IC)/i.test(p.ref) || /CP|polar|elec|tant/i.test(p.libId))).map((p) => p.ref);
  steps.push({
    id: "inspect.visual", title: "Look the board over before power", phase: "inspect",
    checks: [{ observable: { type: "sense", kind: "visual" }, state: "unpowered", expect: est({ outcome: "ok" }) }],
    dependsOn: [],
    note: `Under a magnifier: missing or tombstoned parts, solder bridges on fine-pitch pins, orientation of ${polarised.length ? polarised.slice(0, 20).join(", ") + (polarised.length > 20 ? ", …" : "") : "polarised parts"}. Enter "ok" or what you saw.`,
  });

  // Unpowered: every rail to ground.
  for (const r of tree.rails) {
    steps.push({
      id: `unpowered.${plain(r.net)}`, title: `${plain(r.net)} to ground, unpowered`, phase: "unpowered",
      checks: [{ observable: { type: "resistance", at: { net: plain(r.net) } }, state: "unpowered", expect: est({ min: GOOD_RAIL_OHMS, unit: "Ω" }) }],
      dependsOn: ["inspect.visual"],
      note: `DMM ohms, red on ${plain(r.net)}, black on ${plain(gndNet)}. Below ${SHORT_OHMS} Ω is a short: don't power up. Big capacitors charge from the meter, so let the reading settle; a rail that settles at a few hundred Ω is a load, not a short.`,
    });
  }

  // Power: rails in tree order.
  const unpoweredIds = steps.filter((s) => s.phase === "unpowered").map((s) => s.id);
  for (const r of tree.rails) {
    const checks: Prediction[] = [{ observable: { type: "dc_voltage", at: { net: plain(r.net) } }, state: "powered_idle", expect: r.expect }];
    let supply: BringupStep["supply"];
    let note = `${plain(r.net)}: ${expectationText(r.expect)} (from ${r.source}).`;
    if (!r.parent) {
      const volts = r.expect.value ?? r.expect.max ?? 0;
      const limit = r.current ? Math.min(Math.max(r.current.max * 1.5, 0.01), 3) : DEFAULT_CURRENT_LIMIT;
      supply = { rail: plain(r.net), volts, currentLimit: round(limit) };
      checks.push({ observable: { type: "supply_current", rail: plain(r.net) }, state: "powered_idle", expect: r.current ? { max: r.current.max, unit: "A", method: "calculated" } : est({ max: round(limit * 0.8), unit: "A" }) });
      note = `Bench supply on ${plain(r.net)}: ${volts} V, current limit ${round(limit * 1000)} mA (${r.current ? `1.5 × the expected draw, ${r.current.source}` : "estimated: no fact gives the expected draw"}). Watch the current as you switch on: hitting the limit means a short; switch off. ` + note;
    } else {
      note += ` Made by ${r.regulator} from ${plain(r.parent)}.`;
      if (r.enable) {
        checks.push({ observable: { type: "dc_voltage", at: { pin: r.enable.pin } }, state: "powered_idle", expect: est({ min: 1.0, unit: "V" }) });
        note += ` Its enable pin ${r.enable.pin} (${plain(r.enable.net)}) must be high.`;
      }
    }
    steps.push({
      id: `rail.${plain(r.net)}`, title: `${plain(r.net)} rail`, phase: "power", checks,
      ...(supply ? { supply } : {}),
      dependsOn: r.parent ? [`rail.${plain(r.parent)}`] : unpoweredIds,
      note,
    });
  }
  const railIds = steps.filter((s) => s.phase === "power").map((s) => s.id);
  const railOfPart = (p: PartInfo) => p.pins.map((x) => x.net).find((n) => tree.rails.some((r) => r.net === n));
  const neighbours = (net: string) => parts.filter((p) => p.pins.some((x) => x.net === net));

  // Clocks.
  for (const p of parts) {
    const isXtal = /^(Y|X|XTAL)\d/i.test(p.ref) && CRYSTAL.test(`${p.libId} ${p.value}`) || CRYSTAL.test(p.libId);
    const isOsc = !isXtal && /^(Y|X|U|OSC)\d/i.test(p.ref) && OSCILLATOR.test(`${p.libId} ${p.value}`);
    if (!isXtal && !isOsc) continue;
    const signal = p.pins.filter((x) => !isGround(x.net) && !tree.rails.some((r) => r.net === x.net));
    const at = isOsc ? signal.find((x) => /OUT/i.test(x.name)) ?? signal[0] : signal.find((x) => /OUT|2/i.test(x.name || x.pin)) ?? signal[signal.length - 1];
    if (!at) continue;
    const f = frequencyFromValue(p.value);
    const checks: Prediction[] = [{ observable: { type: "waveform", at: { net: plain(at.net) }, feature: "present" }, state: "running", expect: est({ outcome: "present" }) }];
    if (f) checks.push({ observable: { type: "waveform", at: { net: plain(at.net) }, feature: "frequency" }, state: "running", expect: { value: f, min: f * 0.999, max: f * 1.001, unit: "Hz", method: "calculated" } });
    const driver = neighbours(at.net).find((x) => x.ref !== p.ref && !/^(C|R)\d/i.test(x.ref));
    const rail = driver ? railOfPart(driver) : railOfPart(p);
    steps.push({
      id: `clock.${p.ref}`, title: `${p.ref} ${isXtal ? "crystal" : "oscillator"} running${f ? ` (${p.value})` : ""}`, phase: "clocks", checks,
      dependsOn: rail ? [`rail.${plain(rail)}`] : railIds,
      note: `Scope on ${plain(at.net)}${isXtal ? " with a 10× probe (a 1× probe's capacitance can stop a crystal; the MCU's clock output pin is better if it has one)" : ""}.${f ? "" : " No frequency in the part's value, so only its presence is checked."}`,
    });
  }

  // Resets.
  for (const n of nl.nets.map((x) => ({ ...x, name: plain(x.name) }))) {
    if (!RESET.test(n.name)) continue;
    const pull = neighbours(n.name).filter((p) => /^R\d/i.test(p.ref)).map((p) => p.pins.map((x) => x.net).find((x) => x !== n.name && tree.rails.some((r) => r.net === x))).find((x) => !!x);
    const v = pull ? tree.rails.find((r) => r.net === pull)!.expect.value : undefined;
    const activeLow = /^(\/)?(~|N_?|.*_N$|NRST|MCLR)/i.test(plain(n.name)) || !/^(\/)?(RST|RESET|POR)$/i.test(plain(n.name)) || !!pull;
    steps.push({
      id: `reset.${plain(n.name)}`, title: `${plain(n.name)} released`, phase: "resets",
      checks: [{ observable: { type: "dc_voltage", at: { net: plain(n.name) } }, state: "powered_idle", expect: activeLow ? est({ min: round((v ?? 3.3) * 0.7), unit: "V" }) : est({ max: round((v ?? 3.3) * 0.3), unit: "V" }) }],
      dependsOn: pull ? [`rail.${plain(pull)}`] : railIds,
      note: `${activeLow ? "Active low: should sit high" : "Active high: should sit low"} once the rails are up${pull ? ` (pulled up to ${plain(pull)})` : ""}. Stuck in reset is a common first-power fault.`,
    });
  }

  // Interfaces.
  const ifaceNets = new Map<string, string[]>();
  for (const n of nl.nets) for (const i of INTERFACES) if (i.nets.test(plain(n.name))) ifaceNets.set(i.kind, [...(ifaceNets.get(i.kind) ?? []), plain(n.name)]);
  const after = [...steps.filter((s) => s.phase === "clocks" || s.phase === "resets").map((s) => s.id)];
  for (const i of INTERFACES) {
    const nets = ifaceNets.get(i.kind);
    if (!nets?.length) continue;
    const id = `iface.${i.kind}`;
    const checks: Prediction[] = [];
    for (const net of nets) {
      if (!i.idleHigh?.test(net)) continue;
      const rail = neighbours(net).flatMap((p) => p.pins.map((x) => x.net)).find((x) => tree.rails.some((r) => r.net === x));
      const v = rail ? tree.rails.find((r) => r.net === rail)!.expect.value : undefined;
      checks.push({ observable: { type: "dc_voltage", at: { net } }, state: "powered_idle", expect: est({ min: round((v ?? 3.3) * 0.7), unit: "V" }) });
    }
    checks.push({ observable: { type: "test", id }, state: "running", expect: est({ outcome: "pass" }) });
    steps.push({ id, title: `${i.kind} (${nets.join(", ")})`, phase: "interfaces", checks, dependsOn: after.length ? after : railIds, note: `Idle levels first, then: ${i.what}.` });
  }
  if (!tree.rails.length) notes.push("No power rails recognised: name rails by voltage (+3V3, +5V) or add expected DC voltage facts.");
  return { faultsSchemaVersion: FAULTS_SCHEMA_VERSION, design: project.name, designHash: designHash(project, nl), steps, generatedAt: opts.at ?? new Date().toISOString(), notes };
}

/** Every check of a plan, as the good unit's values for the diagnosis. */
export const planChecks = (plan: Pick<BringupPlan, "steps">): Prediction[] => plan.steps.flatMap((s) => s.checks);

// ---------- Runs on units ----------

/** v1 (2026-11-19): first version (D0121). */
export const BRINGUP_RUN_SCHEMA_VERSION = 1;

export const StepValue = z.object({
  /** Index into the step's `checks`. */
  check: z.number().int().nonnegative(),
  value: z.union([z.number(), z.string()]),
  unit: z.string().optional(),
  by: z.string().min(1),
  recordedBy: z.string().optional(),
  at: z.string(),
  /** Unit log event id or capture path (D0115, D0116). */
  source: z.string().optional(),
  /** "manual", "instrument <id>", "capture". */
  via: z.string().optional(),
});
export type StepValue = z.infer<typeof StepValue>;

export const StepResult = z.object({
  step: z.string().min(1),
  status: z.enum(["pass", "fail", "skipped"]),
  values: z.array(StepValue).default([]),
  note: z.string().optional(),
  by: z.string().min(1),
  at: z.string(),
  /** A person set a status the values don't support (judged from the checks): who, what the values said, and why. */
  override: z.object({ judged: z.enum(["pass", "fail"]), by: z.string().min(1), note: z.string().min(1) }).optional(),
});
export type StepResult = z.infer<typeof StepResult>;

/** One bring-up of one unit: the plan as it was, and the results in order. */
export const BringupRun = z.object({
  bringupRunSchemaVersion: z.literal(BRINGUP_RUN_SCHEMA_VERSION),
  id: z.string().min(1),
  unit: z.string().min(1),
  item: z.string().optional(),
  plan: z.preprocess(migrateFaults, z.object({ faultsSchemaVersion: z.literal(FAULTS_SCHEMA_VERSION), design: z.string(), designHash: z.string(), steps: z.array(z.any()), generatedAt: z.string() })),
  results: z.array(StepResult).default([]),
  /** Values entered for steps whose checks aren't all done yet (until the step is judged). */
  partial: z.record(z.string(), z.array(StepValue)).default({}),
  /** A fault library given when the run started (tests, a library from elsewhere); else the design's is used. */
  library: FaultLibrary.optional(),
  /** Diagnoses opened from failed steps. */
  diagnoses: z.array(z.object({ step: z.string(), id: z.string() })).default([]),
  startedBy: z.string(),
  at: z.string(),
  closed: z.boolean().default(false),
});
export type BringupRun = z.infer<typeof BringupRun>;

export const bringupRunPath = (serial: string, id: string) => `${UNITS_DIR}/${serial}/bringup/${id}.json`;

/** Pass or fail for a step from the values entered: every check that has a value must pass; none = undecided. */
export function judgeStep(step: BringupStep, values: readonly Pick<StepValue, "check" | "value">[]): "pass" | "fail" | undefined {
  if (!values.length) return undefined;
  const latest = new Map(values.map((v) => [v.check, v.value]));
  for (const [i, v] of latest) {
    const c = step.checks[i];
    if (c && !checkPasses(c, v)) return "fail";
  }
  return latest.size >= step.checks.length ? "pass" : undefined;
}

/** The latest result per step. */
export const latestResults = (run: Pick<BringupRun, "results">) => new Map(run.results.map((r) => [r.step, r]));

/** The next step to do: the first one without a result whose dependencies passed. */
export function nextStep(run: Pick<BringupRun, "results"> & { plan: { steps: BringupStep[] } }): { step?: BringupStep; blocked: { step: string; by: string[] }[] } {
  const res = latestResults(run);
  const blocked: { step: string; by: string[] }[] = [];
  for (const s of run.plan.steps) {
    if (res.has(s.id)) continue;
    const failed = s.dependsOn.filter((d) => res.get(d)?.status === "fail");
    if (failed.length) {
      blocked.push({ step: s.id, by: failed });
      continue;
    }
    if (s.dependsOn.every((d) => res.get(d)?.status === "pass" || res.get(d)?.status === "skipped" || !run.plan.steps.some((x) => x.id === d))) return { step: s, blocked };
  }
  return { blocked };
}

/** A run's values and results as diagnosis observations (each step is also a test, D0117). */
export function runObservations(run: Pick<BringupRun, "results"> & { plan: { steps: BringupStep[] } }): Observation[] {
  const steps = new Map(run.plan.steps.map((s) => [s.id, s]));
  const out: Observation[] = [];
  for (const r of run.results) {
    const s = steps.get(r.step);
    if (!s) continue;
    for (const v of r.values) {
      const c = s.checks[v.check];
      if (!c) continue;
      out.push({ observable: Observable.parse(c.observable), state: OperatingState.parse(c.state), value: v.value, ...(v.unit ? { unit: v.unit } : {}), by: v.by, ...(v.recordedBy ? { recordedBy: v.recordedBy } : {}), at: v.at, ...(v.source ? { source: v.source } : {}) });
    }
    if (r.status !== "skipped") out.push({ observable: { type: "test", id: r.step }, state: s.checks[0]?.state ?? "powered_idle", value: r.status, by: r.by, at: r.at, source: `bringup ${r.step}` });
  }
  return out;
}

/**
 * Steps that must pass before a rail is powered from the bench (its
 * `dependsOn`, transitively: the unpowered resistance checks and the
 * inspection), and haven't. A skipped check doesn't count as passed.
 */
export function supplyBlockers(plan: Pick<BringupPlan, "steps">, results: ReadonlyMap<string, Pick<StepResult, "status">>, rail: string): string[] {
  const steps = new Map(plan.steps.map((s) => [s.id, s]));
  const start = plan.steps.find((s) => s.supply && plain(s.supply.rail) === plain(rail));
  if (!start) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  const walk = (id: string) => {
    for (const d of steps.get(id)?.dependsOn ?? []) {
      if (seen.has(d)) continue;
      seen.add(d);
      if (results.get(d)?.status !== "pass") out.push(d);
      walk(d);
    }
  };
  walk(start.id);
  return out;
}

/**
 * Limits for an agent driving the bench supply (D0118 hook): never above the
 * plan's volts for the rail (+2 %) or its current limit, and only for a rail
 * the plan powers from the bench. Returns why not, or undefined when allowed.
 */
export function checkSupplyRequest(plan: Pick<BringupPlan, "steps">, req: { rail: string; volts: number; currentLimit: number }): string | undefined {
  const step = plan.steps.find((s) => s.supply && plain(s.supply.rail) === plain(req.rail));
  if (!step?.supply) return `the bring-up plan doesn't power ${req.rail} from the bench supply`;
  if (req.volts > step.supply.volts * 1.02 + 1e-9) return `${req.volts} V is above the plan's ${step.supply.volts} V for ${req.rail}`;
  if (req.currentLimit > step.supply.currentLimit + 1e-9) return `${req.currentLimit} A is above the plan's ${step.supply.currentLimit} A limit for ${req.rail}`;
  if (req.volts < 0 || req.currentLimit <= 0) return "volts and current limit must be positive";
  return undefined;
}
