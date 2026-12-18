/**
 * Enriched netlist (PLAN §5.10, D0028): connectivity plus the knowledge facts
 * about each part and net, with who wrote them and whether a person checked
 * them. Also: whether a fact is out of date (its part or net changed since).
 */
import { computeNetlist, type NetlistResult } from "./connectivity.ts";
import { netNameOf } from "./knowledge-jsonl.ts";
import type { Fact, FactTarget, KnowledgeGroup, Member } from "./knowledge.ts";
import type { Project } from "./model.ts";
import type { Provenance } from "./provenance.ts";
import { designHash } from "./debug-sim.ts";
import { factTopic, type ResolvedFact, resolveKnowledge, staleReason, type Subject } from "./knowledge-resolve.ts";

function symbolById(project: Project, id: string) {
  for (const doc of Object.values(project.sheets)) {
    const s = doc.symbols.find((x) => x.uuid === id);
    if (s) return s;
  }
  return undefined;
}

/**
 * What a fact depends on, as a string: a part's library symbol and value, or a
 * net's pins. Moving a part doesn't change it; changing its value or wiring does.
 */
export function targetBasis(project: Project, target: FactTarget, netlist?: NetlistResult): string {
  switch (target.type) {
    case "group": {
      const g = project.groups?.[target.id];
      return g ? membersBasis(project, g.members, netlist) : "missing";
    }
    case "symbol":
    case "pin": {
      const s = symbolById(project, target.id);
      if (!s) return "missing";
      const base = `${s.libId}|${s.fields["Value"] ?? ""}`;
      if (target.type === "symbol") return base;
      const net = (netlist ?? computeNetlist(project)).itemNets.get(`${target.path ?? s.annotations[0]?.path ?? ""}|${s.uuid}|${target.pin}`);
      return `${base}|pin ${target.pin}|net ${net ?? "?"}`;
    }
    case "net": {
      const nl = netlist ?? computeNetlist(project);
      const name = netNameOf(project, target, nl);
      const n = nl.nets.find((x) => x.name === name);
      return n ? n.nodes.map((x) => `${x.ref}.${x.pin}`).sort().join(" ") : "missing";
    }
  }
}

/** Basis of a set of members (a group): every member's basis, order-independent. */
export function membersBasis(project: Project, members: Member[], netlist?: NetlistResult): string {
  const n = netlist ?? computeNetlist(project);
  const parts = members.map((m) => targetBasis(project, m, n));
  if (parts.includes("missing")) return "missing";
  return parts.sort().join(" ; ");
}

export const isGroupStale = (project: Project, g: KnowledgeGroup, netlist?: NetlistResult) => membersBasis(project, g.members, netlist) !== g.basis;

/** Designator of a symbol id ("U1"), for display. */
export function refOfSymbol(project: Project, id: string): string {
  return symbolById(project, id)?.annotations[0]?.reference ?? id.slice(0, 8);
}

/** "R1", "U1.3", "net GND". */
export function memberText(project: Project, m: Member): string {
  return m.type === "net" ? `net ${m.name}` : m.type === "pin" ? `${refOfSymbol(project, m.id)}.${m.pin}` : refOfSymbol(project, m.id);
}

/** Groups a part, pin or net belongs to (a part also belongs to groups that list one of its pins). */
export function groupsOf(project: Project, m: { type: "symbol"; ids: Set<string> } | { type: "net"; name: string }): KnowledgeGroup[] {
  return Object.values(project.groups ?? {}).filter((g) =>
    g.members.some((x) => (m.type === "net" ? x.type === "net" && netNameOf(project, x) === m.name : (x.type === "symbol" || x.type === "pin") && m.ids.has(x.id))),
  );
}

/**
 * A fact whose basis is "design <hash>" depends on the whole design, not just
 * its target (simulation results, D0099): any change to a value, a part or the
 * wiring anywhere makes it out of date.
 */
export const DESIGN_BASIS = "design ";
export const designBasisNow = (project: Project, netlist?: NetlistResult) => `${DESIGN_BASIS}${designHash(project, netlist)}`;

/** What a fact's basis would be now (its target's, or the design's for design-wide facts). */
export const factBasisNow = (project: Project, fact: Pick<Fact, "target" | "basis">, netlist?: NetlistResult) =>
  fact.basis.startsWith(DESIGN_BASIS) ? designBasisNow(project, netlist) : targetBasis(project, fact.target, netlist);

export const isStale = (project: Project, fact: Fact, netlist?: NetlistResult) => factBasisNow(project, fact, netlist) !== fact.basis;

export interface EnrichedFact {
  uuid: string;
  kind: Fact["kind"];
  text: string;
  expected?: Fact["expected"];
  equation?: Fact["equation"];
  block?: string;
  sources: string[];
  /** Out of date: the part or net changed after this was written. */
  stale: boolean;
  /** Who wrote it, and whether a person has checked it. */
  by?: string;
  origin?: Provenance["origin"];
  verification?: Provenance["verification"]["level"];
  /** Inherited facts (D0086): where from, e.g. "group U3 decoupling" or "part U1". Own facts have none. */
  from?: string;
  /** Out of date, in words ("value changed: 100n → 1u"). */
  staleWhy?: string;
  /** Precedence (D0086): a more specific fact on the same topic replaces this one here. */
  overriddenBy?: string;
  topic?: string;
}

export interface EnrichedNetlist {
  format: "zhinu-enriched-netlist";
  /** 1: inherited facts (`inherited` on parts, pins and nets), staleWhy, topic, precedence (D0086); retired facts left out. */
  version: 2;
  design: string;
  parts: { ref: string; value: string; libId: string; footprint?: string; blocks: string[]; groups: string[]; facts: EnrichedFact[]; inherited: EnrichedFact[]; pins: { pin: string; name: string; net: string; facts: EnrichedFact[]; inherited: EnrichedFact[] }[] }[];
  nets: { name: string; power: boolean; nodes: string[]; blocks: string[]; groups: string[]; facts: EnrichedFact[]; inherited: EnrichedFact[] }[];
  /** Functions made of several parts/nets, with their facts and equations (D0030). */
  /** `parent`: the group it is inside (version 2, D0106). */
  groups: { name: string; kind: string; description?: string; parent?: string; members: string[]; stale: boolean; by?: string; verification?: Provenance["verification"]["level"]; facts: EnrichedFact[] }[];
}

function describeActor(p: Provenance | undefined): string | undefined {
  const a = p?.createdBy;
  if (!a) return undefined;
  return a.kind === "agent" ? `${a.model} (${a.provider})${a.onBehalfOf ? ` for ${a.onBehalfOf}` : ""}` : a.id;
}

export function enrichedNetlist(project: Project, netlist: NetlistResult = computeNetlist(project)): EnrichedNetlist {
  const facts = Object.values(project.knowledge ?? {}).filter((f) => !f.retired);
  /** Inherited facts of a subject, from the resolver (D0086). */
  const inheritedOf = (subject: Subject, keep: (r: ResolvedFact) => boolean = () => true): EnrichedFact[] =>
    resolveKnowledge(project, subject, netlist).facts.filter((r) => r.source.via !== "own" && !r.retired && keep(r)).map((r) => ({
      ...view(r.fact),
      from: r.source.via === "part" ? `part ${r.source.ref}` : r.source.via === "group" ? `group ${r.source.name}` : "",
      ...(r.overriddenBy ? { overriddenBy: r.overriddenBy } : {}),
    }));
  const view = (f: Fact): EnrichedFact => {
    const p = project.provenance[f.uuid];
    const by = describeActor(p);
    return {
      uuid: f.uuid,
      kind: f.kind,
      text: f.text,
      ...(f.expected ? { expected: f.expected } : {}),
      ...(f.equation ? { equation: f.equation } : {}),
      ...(f.block ? { block: f.block } : {}),
      sources: f.sources,
      stale: isStale(project, f, netlist),
      ...(() => { const w = staleReason(project, f.target, f.basis, netlist); return w ? { staleWhy: w } : {}; })(),
      ...(f.topic || factTopic(f) ? { topic: factTopic(f)! } : {}),
      ...(by ? { by } : {}),
      ...(p ? { origin: p.origin, verification: p.verification.level } : {}),
    };
  };
  const blocksOf = (fs: Fact[]) => [...new Set(fs.map((f) => f.block).filter((b): b is string => !!b))];

  const netOf = new Map<string, string>();
  for (const n of netlist.nets) for (const x of n.nodes) netOf.set(`${x.ref}.${x.pin}`, n.name);
  // One entry per designator; a multi-unit part (e.g. both triodes of U1) is several symbols.
  const byRef = new Map<string, { sym: (typeof project.sheets)[string]["symbols"][number]; lib: (typeof project.sheets)[string]["libSymbols"][string] | undefined; unit: number }[]>();
  for (const doc of Object.values(project.sheets)) {
    for (const s of doc.symbols) {
      const lib = doc.libSymbols[s.libId];
      if (lib?.power !== "none") continue;
      for (const ann of s.annotations) {
        const list = byRef.get(ann.reference) ?? [];
        if (!list.some((x) => x.sym.uuid === s.uuid && x.unit === ann.unit)) list.push({ sym: s, lib, unit: ann.unit });
        byRef.set(ann.reference, list);
      }
    }
  }
  const parts: EnrichedNetlist["parts"] = [];
  for (const [ref, units] of byRef) {
    const ids = new Set(units.map((u) => u.sym.uuid));
    const mine = facts.filter((f) => f.target.type === "symbol" && ids.has(f.target.id));
    const pinFacts = facts.filter((f) => f.target.type === "pin" && ids.has(f.target.id));
    const first = units[0]!.sym;
    // Facts from groups that list the part itself (a group listing one pin is on that pin).
    const partInherited = inheritedOf({ type: "symbol", id: first.uuid }, (r) => r.source.via === "group" && r.source.memberType === "symbol");
    const pins = new Map<string, EnrichedNetlist["parts"][number]["pins"][number]>();
    for (const u of units) {
      for (const p of u.lib?.pins ?? []) {
        if ((p.unit !== 0 && p.unit !== u.unit) || pins.has(p.number)) continue;
        pins.set(p.number, {
          pin: p.number,
          name: p.name,
          net: netOf.get(`${ref}.${p.number}`) ?? "",
          facts: pinFacts.filter((f) => f.target.type === "pin" && f.target.pin === p.number).map(view),
          // Facts from groups that list this pin; the part's facts and its groups' are on the part.
          inherited: inheritedOf({ type: "pin", id: u.sym.uuid, pin: p.number }, (r) => r.source.via === "group" && r.source.memberType === "pin"),
        });
      }
    }
    parts.push({
      ref,
      value: first.fields["Value"] ?? "",
      libId: first.libId,
      ...(first.fields["Footprint"] ? { footprint: first.fields["Footprint"] } : {}),
      blocks: blocksOf([...mine, ...pinFacts]),
      groups: groupsOf(project, { type: "symbol", ids }).map((g) => g.name),
      facts: mine.map(view),
      inherited: partInherited,
      pins: [...pins.values()].sort((a, b) => a.pin.localeCompare(b.pin, "en", { numeric: true })),
    });
  }
  parts.sort((a, b) => a.ref.localeCompare(b.ref, "en", { numeric: true }));
  const nets = netlist.nets.map((n) => {
    const mine = facts.filter((f) => f.target.type === "net" && netNameOf(project, f.target, netlist) === n.name);
    return { name: n.name, power: n.power, nodes: n.nodes.map((x) => `${x.ref}.${x.pin}`), blocks: blocksOf(mine), groups: groupsOf(project, { type: "net", name: n.name }).map((g) => g.name), facts: mine.map(view), inherited: inheritedOf({ type: "net", name: n.name }) };
  });
  const groups = Object.values(project.groups ?? {}).map((g) => {
    const p = project.provenance[g.uuid];
    const by = describeActor(p);
    return {
      name: g.name,
      kind: g.kind,
      ...(g.description ? { description: g.description } : {}),
      ...(g.parent && project.groups?.[g.parent] ? { parent: project.groups[g.parent]!.name } : {}),
      members: g.members.map((m) => memberText(project, m)),
      stale: isGroupStale(project, g, netlist),
      ...(by ? { by } : {}),
      ...(p ? { verification: p.verification.level } : {}),
      facts: facts.filter((f) => f.target.type === "group" && f.target.id === g.uuid).map(view),
    };
  });
  return { format: "zhinu-enriched-netlist", version: 2, design: project.name, parts, nets, groups };
}
