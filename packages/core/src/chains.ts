/**
 * Signal chains (Qixi Q0038, batch 37 H2; layer 3 of the knowledge ladder, later.md H): the path a signal (or a supply,
 * or a control line) takes through a cell, kept as a knowledge node of kind `chain` in the cell's `knowledge.jsonl`.
 *
 * Two layers (Ben and the coordinator, 2026-12-04): the **exact path** underneath, net → part (in pin, out pin) → net,
 * with branches and shunt parts as side members; and **named stages** over spans of it ("input", "V1A gain stage").
 * Nets are anchored by a pin (Q0012), so a rename never breaks a chain; a split or merge changes a net's pins, and the
 * chain shows out of date (its basis keeps each net's pins as they were), as a fact does.
 *
 * Stored by ids (part uuids, pin keys `<uuid>.<pin>`), shown by designators and net names resolved now. A walkthrough
 * may play a chain forward (D0193: `Walkthrough.chain`, its steps the stages); diagnose walks it backward (D0121:
 * `chainWalkBack`, the earlier stages with their probe points and expected readings). Plain code, no model. Portable
 * (D0019).
 */
import { computeNetlist, type Net, type NetlistResult } from "./connectivity.ts";
import type { Fact, Member } from "./knowledge.ts";
import { factReading, isProbeFact } from "./knowledge.ts";
import { pinKeys } from "./knowledge-jsonl.ts";
import type { Project } from "./model.ts";
import type { Anchor, WalkthroughStep } from "./overlays.ts";
import type { TraceStep } from "./trace.ts";

export const CHAIN_KIND = "chain";
export const CHAIN_KINDS = ["signal", "power", "control"] as const;
export type ChainKind = (typeof CHAIN_KINDS)[number];

/** One step of a chain's path as stored: an end pin, a net (by a pin on it), or a part the signal crosses. */
export type ChainStep =
  | { pin: string; alias?: string }
  | { net: string; alias?: string }
  | { part: string; path?: string; alias?: string; in: string; out: string };
/** A part hanging off a net of the path (a grid leak, a cathode bypass cap): `at` is the net step's index. */
export interface ChainSide { part: string; path?: string; alias?: string; pin: string; at: number }
/** A branch leaving the main path at a net step (`at`), with its own steps. */
export interface ChainBranch { at: number; path: ChainStep[] }
/** A named span of the main path, steps `from`..`to` (inclusive). */
export interface ChainStage { id: string; name: string; from: number; to: number; text?: string }

/** The node as it sits in `project.knowledgeNodes` and the cell's knowledge file. */
export interface ChainNode {
  id: string;
  kind: typeof CHAIN_KIND;
  chain: ChainKind;
  title: string;
  text: string;
  path: ChainStep[];
  side?: ChainSide[];
  branches?: ChainBranch[];
  stages: ChainStage[];
  about?: { subject: string; alias?: string }[];
  /** `nets`: each net step's pins when written, keyed by `<index>` (main path) or `b<branch>.<index>`. */
  basis?: { snapshot?: string; nets?: Record<string, string[]> };
  status?: string;
  [k: string]: unknown;
}

// ---------------------------------------------------------------------------------------------------------------------
// The design's pins and designators, by id

interface Index {
  netlist: NetlistResult;
  netOfPin: Map<string, string>;
  pinsOfNet: Map<string, string[]>;
  key(uuid: string, pin: string, path: string): string;
  /** designator → part id and sheet path */
  byRef: Map<string, { uuid: string; path: string }>;
  /** `<uuid>` or `<uuid>@<path>` → designator */
  refOf(uuid: string, path?: string): string | undefined;
  netByName: Map<string, Net>;
}

function index(project: Project, given?: NetlistResult): Index {
  const netlist = given ?? computeNetlist(project);
  const k = pinKeys(netlist);
  const byRef = new Map<string, { uuid: string; path: string }>();
  const refs = new Map<string, string>();
  for (const doc of Object.values(project.sheets)) for (const s of doc.symbols) for (const a of s.annotations) {
    if (!byRef.has(a.reference)) byRef.set(a.reference, { uuid: s.uuid, path: a.path });
    refs.set(`${s.uuid}@${a.path}`, a.reference);
    if (!refs.has(s.uuid)) refs.set(s.uuid, a.reference);
  }
  return {
    netlist,
    netOfPin: k.netOfPin,
    pinsOfNet: k.pinsOfNet,
    key: k.key,
    byRef,
    refOf: (uuid, path) => (path ? refs.get(`${uuid}@${path}`) : undefined) ?? refs.get(uuid),
    netByName: new Map(netlist.nets.map((n) => [n.name, n])),
  };
}

/** Pin key `<uuid>.<pin>[@<path>]` → its parts. */
function splitKey(key: string): { uuid: string; pin: string; path?: string } {
  const at = key.indexOf("@");
  const base = at >= 0 ? key.slice(0, at) : key;
  const i = base.indexOf(".");
  return { uuid: base.slice(0, i), pin: base.slice(i + 1), ...(at >= 0 ? { path: key.slice(at + 1) } : {}) };
}

const sameKeys = (a: readonly string[], b: readonly string[]) => a.length === b.length && [...a].sort().every((x, i) => x === [...b].sort()[i]);

// ---------------------------------------------------------------------------------------------------------------------
// Building a chain from a trace

export interface ChainDraft {
  chain: ChainKind;
  title: string;
  text: string;
  path: ChainStep[];
  side: ChainSide[];
  branches: ChainBranch[];
}

/** A designator's pin as a pin key ("R4", "2" → `<uuid>.2`); undefined when there's no such part. */
function pinKeyOf(ix: Index, ref: string, pin: string): string | undefined {
  const r = ix.byRef.get(ref);
  return r ? ix.key(r.uuid, pin, r.path) : undefined;
}

/** Trace steps (designators, net names) as stored steps (ids, nets anchored by a pin). Throws on an unknown part or net. */
export function stepsFromTrace(project: Project, steps: TraceStep[], netlist?: NetlistResult): ChainStep[] {
  const ix = index(project, netlist);
  return stepsOf(ix, steps);
}

function stepsOf(ix: Index, steps: TraceStep[]): ChainStep[] {
  const out: ChainStep[] = [];
  for (const [i, s] of steps.entries()) {
    if (s.kind === "pin") {
      const k = pinKeyOf(ix, s.ref, s.pin);
      if (!k) throw new Error(`No part ${s.ref}`);
      out.push({ pin: k, alias: `${s.ref}.${s.pin}` });
    } else if (s.kind === "part") {
      const r = ix.byRef.get(s.ref);
      if (!r) throw new Error(`No part ${s.ref}`);
      const many = ix.key(r.uuid, s.in, r.path).includes("@");
      out.push({ part: r.uuid, ...(many ? { path: r.path } : {}), alias: s.ref, in: s.in, out: s.out });
    } else {
      // A net: anchored by the pin of the part beside it on the path (the one before, else after), else its first pin.
      const prev = steps[i - 1], next = steps[i + 1];
      const near = prev?.kind === "part" ? pinKeyOf(ix, prev.ref, prev.out) : prev?.kind === "pin" ? pinKeyOf(ix, prev.ref, prev.pin) : next?.kind === "part" ? pinKeyOf(ix, next.ref, next.in) : next?.kind === "pin" ? pinKeyOf(ix, next.ref, next.pin) : undefined;
      const anchor = near && ix.netOfPin.get(near) === s.name ? near : ix.pinsOfNet.get(s.name)?.[0];
      if (!anchor) throw new Error(`No net ${s.name} with a pin on it`);
      out.push({ net: anchor, alias: s.name });
    }
  }
  return out;
}

/**
 * Shunt parts of a path (side members): a part not on the path with a pin on one of its signal nets and every other
 * pin on a power net (GND, a supply) or on that same net: a grid leak resistor, a bypass capacitor, a clamp diode.
 * Power symbols (`#…`) are not parts. Plain structure; a person or agent edits the list when it's wrong.
 */
export function sideMembers(project: Project, path: ChainStep[], netlist?: NetlistResult): ChainSide[] {
  const ix = index(project, netlist);
  return sidesOf(ix, path);
}

function sidesOf(ix: Index, path: ChainStep[]): ChainSide[] {
  const onPath = new Set(path.flatMap((s) => ("part" in s ? [s.part] : [])));
  const pinsOfPart = new Map<string, { key: string; net: string }[]>();
  for (const [k, net] of ix.netOfPin) {
    const { uuid } = splitKey(k);
    (pinsOfPart.get(uuid) ?? pinsOfPart.set(uuid, []).get(uuid)!).push({ key: k, net });
  }
  const out: ChainSide[] = [];
  const seen = new Set<string>();
  for (const [at, s] of path.entries()) {
    if (!("net" in s)) continue;
    const net = ix.netOfPin.get(s.net);
    if (!net || ix.netByName.get(net)?.power) continue;
    for (const k of ix.pinsOfNet.get(net) ?? []) {
      const { uuid, pin, path: p } = splitKey(k);
      if (onPath.has(uuid) || seen.has(uuid)) continue;
      const ref = ix.refOf(uuid, p);
      if (!ref || ref.startsWith("#")) continue;
      const others = (pinsOfPart.get(uuid) ?? []).filter((x) => x.key !== k);
      if (!others.length || !others.every((x) => x.net === net || ix.netByName.get(x.net)?.power)) continue;
      seen.add(uuid);
      out.push({ part: uuid, ...(p && k.includes("@") ? { path: p } : {}), alias: ref, pin, at });
    }
  }
  return out;
}

/** Each net step's pins now (the basis a split or merge is seen against). */
export function chainBasis(project: Project, path: ChainStep[], branches: ChainBranch[] = [], netlist?: NetlistResult): { snapshot: string; nets: Record<string, string[]> } {
  const ix = index(project, netlist);
  return basisOf(ix, path, branches);
}

function basisOf(ix: Index, path: ChainStep[], branches: ChainBranch[]): { snapshot: string; nets: Record<string, string[]> } {
  const nets: Record<string, string[]> = {};
  const one = (key: string, s: ChainStep) => {
    if (!("net" in s)) return;
    const n = ix.netOfPin.get(s.net);
    nets[key] = n ? [...(ix.pinsOfNet.get(n) ?? [])].sort() : [];
  };
  path.forEach((s, i) => one(String(i), s));
  branches.forEach((b, j) => b.path.forEach((s, i) => one(`b${j}.${i}`, s)));
  const snapshot = path.map((s) => ("net" in s ? s.alias ?? "?" : "part" in s ? s.alias ?? "?" : s.alias ?? "?")).join(" → ");
  return { snapshot, nets };
}

/** The `about` subjects of a chain: every part (path, side, branches) and every net, each once. */
export function chainAbout(path: ChainStep[], side: ChainSide[] = [], branches: ChainBranch[] = []): { subject: string; alias?: string }[] {
  const out: { subject: string; alias?: string }[] = [];
  const seen = new Set<string>();
  const add = (subject: string, alias?: string) => {
    if (seen.has(subject)) return;
    seen.add(subject);
    out.push({ subject, ...(alias ? { alias } : {}) });
  };
  const step = (s: ChainStep) => {
    if ("part" in s) add(`part:${s.part}`, s.alias);
    else if ("net" in s) add(`net:${s.net}`, s.alias);
  };
  path.forEach(step);
  for (const b of branches) b.path.forEach(step);
  for (const x of side) add(`part:${x.part}`, x.alias);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Reading a chain against the design as it is now

export interface ResolvedStep {
  kind: "pin" | "net" | "part";
  /** Designator now (part, pin). */
  ref?: string;
  pin?: string;
  /** Net name now. */
  name?: string;
  in?: string;
  out?: string;
  /** The anchor to point at on the sheet. */
  anchor?: Anchor;
  missing?: boolean;
}
export interface ResolvedStage {
  id: string;
  name: string;
  text?: string;
  from: number;
  to: number;
  /** Parts on the path in this span, then its side members and branch parts. */
  parts: string[];
  /** Nets in this span (main path and branches). */
  nets: string[];
  /** Members, for highlighting. */
  members: Member[];
  /** Where to probe the stage's output: its last net (undefined when the span holds no net). */
  probe?: string;
}
export interface ResolvedChain {
  id: string;
  title: string;
  kind: ChainKind;
  text: string;
  steps: ResolvedStep[];
  branches: { at: number; steps: ResolvedStep[] }[];
  side: { ref?: string; pin: string; at: number; missing?: boolean }[];
  stages: ResolvedStage[];
  /** Why it is out of date (empty: current). */
  outOfDate: string[];
  retired: boolean;
}

/** Whether a knowledge node is a chain. */
export function isChainNode(n: unknown): n is ChainNode {
  const x = n as Record<string, unknown> | undefined;
  return !!x && x.kind === CHAIN_KIND && Array.isArray(x.path) && Array.isArray(x.stages);
}

/** The cell's chains (retired ones left out unless asked). */
export function chainNodes(project: Project, opts: { retired?: boolean } = {}): ChainNode[] {
  return Object.values(project.knowledgeNodes ?? {}).filter(isChainNode).filter((c) => opts.retired || c.status !== "retired") as ChainNode[];
}

function resolveSteps(ix: Index, path: ChainStep[], basis: Record<string, string[]> | undefined, prefix: string, why: string[]): ResolvedStep[] {
  const out: ResolvedStep[] = [];
  for (const [i, s] of path.entries()) {
    if ("net" in s) {
      const name = ix.netOfPin.get(s.net);
      if (name === undefined) {
        why.push(`net ${s.alias ?? s.net} lost its anchor pin`);
        out.push({ kind: "net", name: s.alias ?? "?", missing: true });
        continue;
      }
      const was = basis?.[`${prefix}${i}`];
      if (was && !sameKeys(was, ix.pinsOfNet.get(name) ?? [])) why.push(`net ${name} changed (split, merged or rewired)`);
      out.push({ kind: "net", name, anchor: { type: "net", name } });
    } else if ("part" in s) {
      const ref = ix.refOf(s.part, s.path);
      const pinIn = ix.netOfPin.get(ix.key(s.part, s.in, s.path ?? "")), pinOut = ix.netOfPin.get(ix.key(s.part, s.out, s.path ?? ""));
      if (!ref) {
        why.push(`part ${s.alias ?? s.part} is gone`);
        out.push({ kind: "part", ref: s.alias ?? "?", in: s.in, out: s.out, missing: true });
        continue;
      }
      if (pinIn === undefined || pinOut === undefined) why.push(`${ref} pin ${pinIn === undefined ? s.in : s.out} is gone`);
      out.push({ kind: "part", ref, in: s.in, out: s.out, anchor: { type: "symbol", id: s.part, ...(s.path ? { path: s.path } : {}) } });
    } else {
      const { uuid, pin, path: p } = splitKey(s.pin);
      const ref = ix.refOf(uuid, p);
      if (!ref || ix.netOfPin.get(s.pin) === undefined) {
        why.push(`end pin ${s.alias ?? s.pin} is gone`);
        out.push({ kind: "pin", ref: s.alias ?? "?", pin, missing: true });
        continue;
      }
      out.push({ kind: "pin", ref, pin, anchor: { type: "pin", id: uuid, pin, ...(p ? { path: p } : {}) } });
    }
  }
  // Continuity: a part's in pin on the net before it, its out pin on the net after it.
  for (let i = 0; i < out.length; i++) {
    const s = out[i]!, st = path[i]!;
    if (s.kind !== "part" || s.missing || !("part" in st)) continue;
    const before = out[i - 1], after = out[i + 1];
    const inNet = ix.netOfPin.get(ix.key(st.part, st.in, st.path ?? "")), outNet = ix.netOfPin.get(ix.key(st.part, st.out, st.path ?? ""));
    if (before?.kind === "net" && !before.missing && inNet !== undefined && inNet !== before.name) why.push(`${s.ref} pin ${st.in} is no longer on ${before.name}`);
    if (after?.kind === "net" && !after.missing && outNet !== undefined && outNet !== after.name) why.push(`${s.ref} pin ${st.out} is no longer on ${after.name}`);
  }
  return out;
}

const memberOfStep = (s: ResolvedStep): Member | undefined =>
  s.missing || !s.anchor ? undefined : s.anchor.type === "symbol" ? { type: "symbol", id: s.anchor.id, ...(s.anchor.path ? { path: s.anchor.path } : {}) } : s.anchor.type === "net" ? { type: "net", name: s.anchor.name } : s.anchor.type === "pin" ? { type: "pin", id: s.anchor.id, pin: s.anchor.pin, ...(s.anchor.path ? { path: s.anchor.path } : {}) } : undefined;

/** A chain read against the design now: names, designators, stage members, and why it is out of date. */
export function resolveChain(project: Project, node: ChainNode, netlist?: NetlistResult): ResolvedChain {
  return resolveWith(index(project, netlist), node);
}

function resolveWith(ix: Index, node: ChainNode): ResolvedChain {
  const why: string[] = [];
  const basis = node.basis?.nets;
  const steps = resolveSteps(ix, node.path, basis, "", why);
  const branches = (node.branches ?? []).map((b, j) => ({ at: b.at, steps: resolveSteps(ix, b.path, basis, `b${j}.`, why) }));
  const side = (node.side ?? []).map((x) => {
    const ref = ix.refOf(x.part, x.path);
    if (!ref) why.push(`side part ${x.alias ?? x.part} is gone`);
    return { ...(ref ? { ref } : { ref: x.alias }), pin: x.pin, at: x.at, ...(ref ? {} : { missing: true }) };
  });
  const stages: ResolvedStage[] = node.stages.map((st) => {
    const parts: string[] = [], nets: string[] = [], members: Member[] = [];
    const take = (s: ResolvedStep) => {
      if (s.kind === "part" && s.ref && !parts.includes(s.ref)) parts.push(s.ref);
      if (s.kind === "net" && s.name && !s.missing && !nets.includes(s.name)) nets.push(s.name);
      const m = memberOfStep(s);
      if (m && s.kind !== "pin") members.push(m);
    };
    for (let i = st.from; i <= st.to && i < steps.length; i++) take(steps[i]!);
    for (const b of branches) if (b.at >= st.from && b.at <= st.to) b.steps.forEach(take);
    for (const [k, x] of (node.side ?? []).entries()) {
      if (x.at < st.from || x.at > st.to || side[k]!.missing) continue;
      if (side[k]!.ref && !parts.includes(side[k]!.ref!)) parts.push(side[k]!.ref!);
      members.push({ type: "symbol", id: x.part, ...(x.path ? { path: x.path } : {}) });
    }
    let probe: string | undefined;
    for (let i = Math.min(st.to, steps.length - 1); i >= st.from; i--) {
      const s = steps[i]!;
      if (s.kind === "net" && !s.missing) { probe = s.name; break; }
    }
    return { id: st.id, name: st.name, ...(st.text ? { text: st.text } : {}), from: st.from, to: st.to, parts, nets, members, ...(probe ? { probe } : {}) };
  });
  return { id: node.id, title: node.title, kind: node.chain, text: node.text, steps, branches, side, stages, outOfDate: [...new Set(why)], retired: node.status === "retired" };
}

/** Every chain of the cell, resolved. */
export function resolveChains(project: Project, netlist?: NetlistResult, opts: { retired?: boolean } = {}): ResolvedChain[] {
  const nodes = chainNodes(project, opts);
  if (!nodes.length) return [];
  const ix = index(project, netlist);
  return nodes.map((n) => resolveWith(ix, n));
}

/** The chains a part (designator) or net (name) is on, with the stages it is in ("on the path", "side", "branch"). */
export function chainsOn(project: Project, target: { ref?: string; net?: string }, netlist?: NetlistResult): { chain: ResolvedChain; stages: ResolvedStage[]; role: "path" | "side" | "branch" | "net" }[] {
  const out: { chain: ResolvedChain; stages: ResolvedStage[]; role: "path" | "side" | "branch" | "net" }[] = [];
  for (const c of resolveChains(project, netlist)) {
    const stages = c.stages.filter((s) => (target.ref ? s.parts.includes(target.ref) : target.net ? s.nets.includes(target.net) : false));
    let role: "path" | "side" | "branch" | "net" | undefined;
    if (target.ref) {
      if (c.steps.some((s) => s.kind === "part" && s.ref === target.ref) || c.steps.some((s) => s.kind === "pin" && s.ref === target.ref)) role = "path";
      else if (c.side.some((s) => s.ref === target.ref)) role = "side";
      else if (c.branches.some((b) => b.steps.some((s) => s.ref === target.ref))) role = "branch";
    } else if (target.net && (c.steps.some((s) => s.kind === "net" && s.name === target.net) || c.branches.some((b) => b.steps.some((s) => s.name === target.net)))) role = "net";
    if (role) out.push({ chain: c, stages, role });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Stages from names

/** A stage asked for by its first and last part or net (designators, net names), as an agent or a person says it. */
export interface StageSpec { name: string; from: string; to: string; text?: string | undefined }

/** Step index of a designator or net name on the main path (a pin "J1.1" matches its part's pin step). */
function stepIndex(steps: ResolvedStep[], what: string): number {
  return steps.findIndex((s) => (s.kind === "part" && s.ref === what) || (s.kind === "net" && (s.name === what || s.name === `/${what}`)) || (s.kind === "pin" && (`${s.ref}.${s.pin}` === what || s.ref === what)));
}

/** Stages over the path by their end points; throws when an end isn't on the path or a stage runs backwards. */
export function stagesFrom(steps: ResolvedStep[], specs: StageSpec[], ids: () => string): ChainStage[] {
  return specs.map((sp) => {
    const from = stepIndex(steps, sp.from), to = stepIndex(steps, sp.to);
    if (from < 0) throw new Error(`Stage "${sp.name}": ${sp.from} isn't on the chain's path (${steps.map(stepLabel).join(" → ")})`);
    if (to < 0) throw new Error(`Stage "${sp.name}": ${sp.to} isn't on the chain's path (${steps.map(stepLabel).join(" → ")})`);
    if (to < from) throw new Error(`Stage "${sp.name}": ${sp.to} comes before ${sp.from} on the path`);
    return { id: ids(), name: sp.name, from, to, ...(sp.text ? { text: sp.text } : {}) };
  });
}

export const stepLabel = (s: ResolvedStep): string => (s.kind === "part" ? `${s.ref}(${s.in}→${s.out})` : s.kind === "pin" ? `${s.ref}.${s.pin}` : s.name ?? "?");

/** The steps of a fresh trace as resolved steps (for naming stages before the chain is written). */
export function resolveDraft(project: Project, path: ChainStep[], netlist?: NetlistResult): ResolvedStep[] {
  return resolveSteps(index(project, netlist), path, undefined, "", []);
}

/** A whole chain node from a draft and its stages (ids given). `basis` and `about` filled from the design now. */
export function chainNode(project: Project, id: string, d: ChainDraft, stages: ChainStage[], netlist?: NetlistResult): ChainNode {
  const ix = index(project, netlist);
  return {
    id,
    kind: CHAIN_KIND,
    chain: d.chain,
    title: d.title,
    text: d.text,
    about: chainAbout(d.path, d.side, d.branches),
    path: d.path,
    ...(d.side.length ? { side: d.side } : {}),
    ...(d.branches.length ? { branches: d.branches } : {}),
    stages,
    basis: basisOf(ix, d.path, d.branches),
  };
}

/** A draft from trace steps: ids, nets anchored, shunt parts found. */
export function draftFromTrace(project: Project, a: { chain: ChainKind; title: string; text: string; steps: TraceStep[]; branches?: TraceStep[][] }, netlist?: NetlistResult): ChainDraft {
  const ix = index(project, netlist);
  const path = stepsOf(ix, a.steps);
  const branches: ChainBranch[] = [];
  for (const b of a.branches ?? []) {
    // A branch starts on a net of the main path: its first net step names where it leaves.
    const first = b.find((s) => s.kind === "net") as Extract<TraceStep, { kind: "net" }> | undefined;
    const at = first ? path.findIndex((s) => "net" in s && ix.netOfPin.get(s.net) === first.name) : -1;
    if (at < 0) throw new Error(`A branch must start on a net of the main path${first ? ` (${first.name} isn't on it)` : ""}`);
    const rest = b.slice(b.indexOf(first!) + 1);
    if (rest.length) branches.push({ at, path: stepsOf(ix, rest) });
  }
  return { chain: a.chain, title: a.title, text: a.text, path, side: sidesOf(ix, path), branches };
}

// ---------------------------------------------------------------------------------------------------------------------
// Playing a chain: forward (walkthrough, D0193) and backward (diagnose, D0121)

/** A walkthrough's steps from a chain: one per stage, pointing at the stage's first part, its members highlighted. */
export function chainWalkSteps(c: ResolvedChain): WalkthroughStep[] {
  const out: WalkthroughStep[] = [];
  for (const [i, st] of c.stages.entries()) {
    const first = c.steps.slice(st.from, st.to + 1).find((s) => s.anchor && !s.missing && s.kind === "part") ?? c.steps.slice(st.from, st.to + 1).find((s) => s.anchor && !s.missing);
    if (!first?.anchor) continue;
    const highlight: Anchor[] = st.members.map((m) => (m.type === "symbol" ? { type: "symbol", id: m.id, ...(m.path ? { path: m.path } : {}) } : m.type === "net" ? { type: "net", name: m.name } : { type: "pin", id: m.id, pin: m.pin, ...(m.path ? { path: m.path } : {}) }));
    const where = [st.parts.length ? st.parts.join(", ") : "", st.nets.length ? `nets ${st.nets.join(", ")}` : ""].filter(Boolean).join("; ");
    out.push({ anchor: first.anchor, title: `${i + 1}. ${st.name}`, text: st.text ?? `${st.name}: ${where}.`, highlight });
  }
  return out;
}

/** An expected reading from the cell's facts, as stored (numbers from the facts, never made up here). */
export interface ChainProbePoint {
  stage: string;
  net: string;
  expected: { text: string; expected?: Fact["expected"]; fact: string; outOfDate?: boolean; missing?: boolean }[];
}

/** A probe's value read by the host from its source (Qixi Q0042: a run's `.meas`), out of date when the run is older than the circuit. */
export type LiveProbe = (f: Fact) => { value: number; outOfDate?: boolean } | undefined;

/**
 * Walking a chain backward from a stage (D0121): the earlier stages, nearest first, each with its probe point (the
 * stage's last net) and the `expected` facts on that net or on the stage's parts. With `include`, the stage itself
 * first (its input may be fine while its output is not).
 */
export function chainWalkBack(project: Project, c: ResolvedChain, stage: string, opts: { include?: boolean; live?: LiveProbe } = {}): ChainProbePoint[] {
  const i = c.stages.findIndex((s) => s.id === stage || s.name.toLowerCase() === stage.toLowerCase());
  if (i < 0) throw new Error(`No stage "${stage}" on chain "${c.title}" (stages: ${c.stages.map((s) => s.name).join(", ")})`);
  const facts = Object.values(project.knowledge ?? {}).filter((f) => isProbeFact(f) && !f.retired);
  const refOf = (id: string) => {
    for (const doc of Object.values(project.sheets)) for (const s of doc.symbols) if (s.uuid === id) return s.annotations[0]?.reference;
    return undefined;
  };
  const out: ChainProbePoint[] = [];
  for (let k = opts.include ? i : i - 1; k >= 0; k--) {
    const st = c.stages[k]!;
    if (!st.probe) continue;
    const exp = facts.filter((f) => (f.target.type === "net" && (f.target.name === st.probe || f.target.name === `/${st.probe}`)) || (f.target.type === "symbol" && st.parts.includes(refOf(f.target.id) ?? "")));
    // A probe's reading from its source (Qixi Q0042): the host's live value (a run's .meas) when it has one; no number
    // at all is said as missing, never made up.
    out.push({ stage: st.name, net: st.probe, expected: exp.map((f) => {
      const l = f.kind === "probe" ? opts.live?.(f) : undefined;
      const e = l ? factReading(f, l.value) : f.expected;
      const missing = !!e && e.nominal === undefined && e.min === undefined && e.max === undefined;
      return { text: f.text, ...(e ? { expected: e } : {}), fact: f.uuid, ...(l?.outOfDate ? { outOfDate: true } : {}), ...(missing ? { missing: true } : {}) };
    }) });
  }
  return out;
}
