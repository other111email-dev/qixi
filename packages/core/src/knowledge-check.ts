/**
 * The knowledge check (Qixi Q0592): what in the open cell has no knowledge yet, for the agent that drew it. Plain code,
 * no model, and it stores nothing: it reads the facts, groups and nodes that are there, and the provenance that says
 * whose each part is.
 *
 * It leans to silence. Words that say anything at all about the circuit count as knowledge, since a wrong "that says
 * nothing" makes an agent write for the check instead of for a reader. Portable (D0019).
 */
import { computeNetlist, type NetlistResult } from "./connectivity.ts";
import { DESIGN_BASIS, factBasisNow, groupsOf, refOfSymbol } from "./enrich.ts";
import { netNameOf } from "./knowledge-jsonl.ts";
import type { Fact, KnowledgeGroup } from "./knowledge.ts";
import type { LibSymbol, Project, SymbolInstance } from "./model.ts";
import { isGroundRail } from "./power-nets.ts";
import { type Provenance, settleVerification } from "./provenance.ts";
import { isAutoNetName } from "./signal-names.ts";

export type GapKind = "overview" | "stale" | "part" | "decision" | "source" | "net" | "group";

export interface KnowledgeGap {
  kind: GapKind;
  /** The same gap has the same key from one look to the next. */
  key: string;
  /** What it is about, as the agent writes it: "R4", "fb", or several designators for a group. */
  of: string;
  /** Its value, for a part. */
  value?: string;
  /** The reason given when it was placed, where that says something about the circuit: a draft to check, not a fact. */
  draft?: string;
  /** The fact (stale, source): its id and its words. `again`: the agent may replace it (its own, a role or a choice, not settled by a person). */
  fact?: { id: string; text: string; again: boolean };
}

/** Most important first: what the cell is for, what is no longer true, then what each thing is for. */
const ORDER: GapKind[] = ["overview", "stale", "part", "decision", "source", "net", "group"];

/** Words that only name what a part is, how it was drawn, or nothing. What is left after them has to say what it does here. */
const EMPTY = new Set(
  `a an and are as at be been by for from has have here in into is it its no of on or that the then there these this to was were which will with
   i me my we you your
   resistor resistors resistance capacitor capacitors capacitance cap caps inductor inductors coil diode diodes led leds zener transistor transistors bjt mosfet fet npn pnp nmos pmos
   op amp opamp op-amp op-amps ic chip connector connectors header socket switch button fuse battery potentiometer crystal ceramic electrolytic film smd tht generic dual quad single
   part parts component components device devices element symbol net nets wire wires label labels pin pins node signal value values unit units package footprint type kind
   circuit schematic sheet page cell design drawing board used uses use using needed need needs required requires
   add added adding place placed placing places put draw drew drawn drawing move moved moving again back row rows column columns grid layout tidy tidied tidier neat align aligned spacing space spaced beside next near
   connect connected connecting connects join joined wired wiring name named naming set rename renamed swap swapped replace replaced new first second third another other same
   library libraries stack preferred prefer match matched matches fallback
   ohm ohms farad farads henry volt volts amp amps k m u n p r f h v w`.split(/\s+/),
);
const DESIGNATOR = /^[a-z]{1,4}\d+[a-z]?$/;
const words = (s: string): string[] => s.toLowerCase().match(/[\p{L}\p{N}µμΩ][\p{L}\p{N}\p{M}µμΩ+\-]*/gu) ?? [];
/** "USB_C_Receptacle", "TwinAxial" → their words, for a name that is repeated in parts. */
const nameWords = (s: string): string[] => [...words(s), ...words(s.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_\-:/.+]+/g, " "))];

/**
 * Whether a text only repeats what the schematic shows anyway ("R4 is a 10k resistor", "Placed again in its row").
 * `names`: the thing's own value, library id, net name. One word of any other kind, in any language, is enough to pass.
 */
export function saysNothing(text: string, names: readonly string[] = []): boolean {
  const own = new Set(names.flatMap(nameWords));
  return !words(text.replace(QUANTITY, " ")).some((w) => !EMPTY.has(w) && !own.has(w) && !DESIGNATOR.test(w) && !/^[\d+\-]/.test(w));
}

/** "+5V", "-12V", "3V3", "+3.3V": a supply whose name says what it carries. */
const VOLTAGE_NAME = /^[+\-±]?\d+(?:[.,]\d+)?V\d*$/i;

/** The reason a placing tool writes itself when the agent gives none: "placed generic:C for Device:C (…)". */
const TOOLS_WORDS = /^placed (?:\d+ × )?[^\s:]+:\S/;

/** A reason given in a role: then nobody has to write a decision beside it. */
const REASON = /\b(because|chosen|chose|instead of|rather than|asked for|so that|in order to|since)\b/i;

const UNIT = String.raw`(?:mV|kV|µV|uV|V|mA|µA|uA|nA|A|mW|µW|kW|W|[kMG]?Hz|[pnuµm]F|[nuµm]H|[mkM]?Ω|[kM]?ohms?|dB|°C|[nuµm]s)`;
const QUANTITY = new RegExp(String.raw`(?<![\w.])(\d+(?:[.,]\d+)?)\s?(${UNIT})(?![\w])`, "g");
/** The text itself says where a number is from, or works it out in front of the reader. */
const SHOWS_SOURCE = /data ?sheet|\bpage\b|\bp\. ?\d|simulat|measur|\bruns?\b|asked|said|person|calculat|comput|works? out|standard|specif|[=≈×*]|\bspec\b/i;
const numberOf = (s: string) => s.toLowerCase().replace(",", ".").replace(/[μµ]/g, "u").replace(/ohms?|ω|\s/g, "");

/** Numbers with a unit that are neither on the schematic nor explained in the text. */
export function unexplainedNumbers(text: string, shown: ReadonlySet<string>): string[] {
  if (SHOWS_SOURCE.test(text)) return [];
  return [...text.matchAll(QUANTITY)].filter((m) => !shown.has(numberOf(m[0])) && !shown.has(numberOf(m[0]).replace(/[a-z]$/, ""))).map((m) => m[0]);
}

interface Part {
  ref: string;
  ids: Set<string>;
  symbols: SymbolInstance[];
  lib: LibSymbol;
  value: string;
}

/** The circuit's parts, a part with several units once; no power symbols, flags or drawings without pins. */
function partsOf(project: Project): Part[] {
  const byRef = new Map<string, Part>();
  for (const doc of Object.values(project.sheets)) {
    for (const s of doc.symbols) {
      const lib = doc.libSymbols[s.libId], ref = s.annotations[0]?.reference;
      if (!lib || !ref || ref.startsWith("#") || (lib.power ?? "none") !== "none" || !lib.pins.length) continue;
      const there = byRef.get(ref);
      if (there && !ref.endsWith("?")) {
        there.ids.add(s.uuid);
        there.symbols.push(s);
      } else byRef.set(there ? `${ref} ${s.uuid}` : ref, { ref, ids: new Set([s.uuid]), symbols: [s], lib, value: s.fields["Value"] ?? "" });
    }
  }
  return [...byRef.values()];
}

/** A part somebody picked among others: an IC, a transistor, a relay with a type number. A generic NPN isn't a choice yet. */
const isChoice = (p: Part) => /^(U|IC|Q|M|V|K|T|Y|PS|REG)\d/i.test(p.ref) && (/\d/.test(p.value) || p.symbols.some((s) => !!s.fields["MPN"]));

export interface KnowledgeCheckOptions {
  /** Whose work is looked at, by its provenance; without it everybody's (the whole cell). */
  mine?: (p: Provenance | undefined) => boolean;
  netlist?: NetlistResult;
}

/** What the cell doesn't say yet, the most important first. */
export function knowledgeGaps(project: Project, opts: KnowledgeCheckOptions = {}): KnowledgeGap[] {
  const made = (id: string | undefined) => (opts.mine ? opts.mine(id === undefined ? undefined : project.provenance[id]) : true);
  /** Changed by this agent, whoever made it: then what it broke is its business. */
  const changed = (id: string) => {
    const p = project.provenance[id];
    return !opts.mine || (!!p?.modifiedBy && opts.mine({ ...p, createdBy: p.modifiedBy, createdAt: p.modifiedAt ?? p.createdAt }));
  };
  const all = partsOf(project), parts = all.filter((p) => [...p.ids].some(made));
  const facts = Object.values(project.knowledge ?? {}).filter((f) => !f.retired);
  const labels = Object.values(project.sheets).flatMap((d) => [
    ...d.labels.map((l) => ({ id: l.uuid, name: l.text })),
    ...d.symbols.filter((s) => (d.libSymbols[s.libId]?.power ?? "none") !== "none").map((s) => ({ id: s.uuid, name: s.fields["Value"] ?? "" })),
  ]);
  const named = labels.filter((l) => made(l.id));
  // An agent that only looked at the cell, or changed nothing in it: nothing to ask, and no netlist to work out.
  const ownFacts = facts.filter((f) => made(f.uuid)), touched = all.some((p) => [...p.ids].some(changed));
  if (!parts.length && !named.length && !ownFacts.length && !touched) return [];
  const nl = opts.netlist ?? computeNetlist(project);
  const gaps: KnowledgeGap[] = [];

  const tells = (f: Fact, names: readonly string[]) => (f.kind === "role" || f.kind === "behaviour" || f.kind === "decision") && !saysNothing(`${f.text} ${f.decision?.title ?? ""}`, names);
  const ofGroup = (g: KnowledgeGroup) => facts.filter((f) => f.target.type === "group" && f.target.id === g.uuid);
  const described = (g: KnowledgeGroup) => (!!g.description && !saysNothing(g.description, [g.name])) || ofGroup(g).some((f) => tells(f, [g.name]));
  const onPart = (p: Part) => facts.filter((f) => (f.target.type === "symbol" || f.target.type === "pin") && p.ids.has(f.target.id));
  const inGroups = (p: Part) => groupsOf(project, { type: "symbol", ids: p.ids });
  // Parts that share one reason have the reason of the whole drawing, not each its own.
  const whys = new Map<string, number>();
  for (const p of all) {
    const w = project.provenance[p.symbols[0]!.uuid]?.why;
    if (w) whys.set(w, (whys.get(w) ?? 0) + 1);
  }

  if (parts.length >= 3 && parts.length * 2 >= all.length && !Object.values(project.knowledgeNodes ?? {}).some((n) => n.kind === "overview")) gaps.push({ kind: "overview", key: "overview", of: project.name });

  for (const f of facts) {
    // A result of a simulation goes with the whole circuit: running it again renews it, not words.
    if (f.basis.startsWith(DESIGN_BASIS) || f.suggestion) continue;
    const now = factBasisNow(project, f, nl);
    // About something deleted: there is nothing left to say it of again.
    if (now === f.basis || now === "missing") continue;
    const t = f.target;
    const mine = made(f.uuid);
    if (!mine && !(t.type !== "net" && t.type !== "group" && changed(t.id))) continue;
    const settled = settleVerification(project.provenance[f.uuid]?.verification ?? { level: "unverified", stale: false, history: [] }).settledBy === "person";
    gaps.push({ kind: "stale", key: `stale:${f.uuid}:${f.basis}`, of: t.type === "net" ? shortNet(netNameOf(project, t, nl) ?? t.name) : t.type === "group" ? `group: ${project.groups[t.id]?.name ?? "?"}` : refOfSymbol(project, t.id), fact: { id: f.uuid, text: f.text, again: mine && !settled && (f.kind === "role" || f.kind === "decision") } });
  }

  for (const p of parts) {
    const own = onPart(p), names = [p.value, p.lib.libId, ...(p.symbols[0]!.fields["MPN"] ? [p.symbols[0]!.fields["MPN"]!] : [])], groups = inGroups(p);
    // Alike parts in one described group (decoupling capacitors) share their purpose; any other member has its own.
    const shared = () => groups.some((g) => described(g) && all.some((q) => q !== p && q.value === p.value && q.lib.libId === p.lib.libId && groupsOf(project, { type: "symbol", ids: q.ids }).includes(g)));
    if (!own.some((f) => tells(f, names)) && !shared()) {
      const why = project.provenance[p.symbols[0]!.uuid]?.why;
      const draft = why && whys.get(why) === 1 && !TOOLS_WORDS.test(why) && !saysNothing(why, names) ? why : undefined;
      gaps.push({ kind: "part", key: `part:${p.symbols[0]!.uuid}`, of: p.ref, ...(p.value ? { value: p.value } : {}), ...(draft ? { draft } : {}) });
    }
    const reasoned = (fs: Fact[]) => fs.some((f) => f.kind === "decision" || f.because.length > 0 || REASON.test(f.text));
    if (isChoice(p) && !reasoned(own) && !groups.some((g) => reasoned(ofGroup(g)))) gaps.push({ kind: "decision", key: `decision:${p.symbols[0]!.uuid}`, of: p.ref, value: p.value });
  }

  // Numbers the reader sees on the sheet need no source: values, ratings, supply names ("+5V", "v3v3").
  const shown = new Set<string>();
  const show = (s: string) => {
    shown.add(numberOf(s));
    for (const m of s.matchAll(QUANTITY)) shown.add(numberOf(m[0]));
    for (const m of s.matchAll(/(\d+)([vrkmunp])(\d+)/gi)) shown.add(`${m[1]}.${m[3]}${m[2]!.toLowerCase().replace("r", "")}`);
    for (const m of s.matchAll(/(\d+(?:\.\d+)?)\s?([vrkmunp])/gi)) shown.add(`${m[1]}${m[2]!.toLowerCase()}`);
  };
  for (const p of all) for (const s of p.symbols) for (const v of Object.values(s.fields)) if (v && v.length < 80) show(v);
  for (const l of labels) show(l.name);
  for (const f of ownFacts) {
    if (f.kind === "equation" || f.kind === "probe" || f.kind === "expected" || f.sources.length || f.because.length) continue;
    const odd = unexplainedNumbers(`${f.text} ${f.decision?.context ?? ""}`, shown);
    if (odd.length) gaps.push({ kind: "source", key: `source:${f.uuid}`, of: odd.slice(0, 3).join(", "), fact: { id: f.uuid, text: f.text, again: true } });
  }

  const names = new Set(named.map((l) => l.name));
  for (const n of nl.nets) {
    const name = shortNet(n.name);
    if (!names.has(name) || isAutoNetName(n.name) || isGroundRail(name) || VOLTAGE_NAME.test(name) || !n.nodes.some((x) => !x.ref.startsWith("#"))) continue;
    const told = facts.some((f) => f.target.type === "net" && netNameOf(project, f.target, nl) === n.name && tells(f, [name])) || groupsOf(project, { type: "net", name: n.name }).some(described);
    if (!told) gaps.push({ kind: "net", key: `net:${n.name}`, of: name });
  }

  const loose = parts.filter((p) => !inGroups(p).length && !onPart(p).some((f) => f.block));
  if (loose.length >= 4 && loose.some((p) => /^(U|IC|Q|V|M)\d/i.test(p.ref))) gaps.push({ kind: "group", key: `group:${loose.map((p) => p.ref).sort().join(",")}`, of: loose.map((p) => p.ref).join(", ") });

  return gaps.map((g, i) => ({ g, i })).sort((a, b) => ORDER.indexOf(a.g.kind) - ORDER.indexOf(b.g.kind) || a.i - b.i).map((x) => x.g);
}

/** "/amp/fb" → "fb": as its label says it. */
const shortNet = (name: string): string => name.replace(/^.*\/(?=[^/]+$)/, "");
