/**
 * Knowledge resolver (PLAN §5.10, Phase 4, D0086): everything known about a
 * part, pin, net or group, its own facts plus the ones it inherits, each with
 * where it came from, whether it's out of date (and why), and which fact wins
 * when two say the same thing.
 *
 * Inheritance:
 * - a part's own facts include facts on any of its units and its pins (D0028);
 * - a pin inherits its part's facts;
 * - every member of a knowledge group inherits the group's facts (D0030); a part
 *   is a member when the group lists it or one of its pins, a pin when the group
 *   lists it or its part;
 * - groups nest (D0106): a group inside another group inherits that group's
 *   facts, so members inherit through every level (C1 → decoupling → power
 *   supply). A group's size counts its own members and those of every group
 *   inside it.
 *
 * Precedence (only between facts on the same topic, see `factTopic`): own fact >
 * the part's fact (for a pin) > a group's fact. Between groups (D0106): the
 * nearer group wins (fewer levels up from the subject), and at the same level
 * the smaller (more specific) one. Equal rank: both stay. Retired facts never win.
 * Losing facts are kept and marked `overriddenBy`, so nothing is hidden silently.
 *
 * Plain code, portable (D0019), no AI.
 */
import { localDay, localMinute } from "./local-time.ts";
import { computeNetlist, type NetlistResult } from "./connectivity.ts";
import { netNameOf } from "./knowledge-jsonl.ts";
import { DESIGN_BASIS, designBasisNow, memberText, refOfSymbol, targetBasis } from "./enrich.ts";
import type { Fact, FactTarget, KnowledgeGroup, Member } from "./knowledge.ts";
import { isProbeFact } from "./knowledge.ts";
import type { Project } from "./model.ts";
import { actorLabel, type Origin, type Provenance, settleVerification, type VerificationLevel, verdictsOf } from "./provenance.ts";

/** What to resolve knowledge for. */
export type Subject =
  | { type: "symbol"; id: string }
  | { type: "pin"; id: string; pin: string }
  | { type: "net"; name: string }
  | { type: "group"; id: string };

/** Where a resolved fact comes from. */
export type FactSource =
  /** Recorded on the subject itself (for a part: on any unit or one of its pins). */
  | { via: "own" }
  /** A pin inherits its part's facts. */
  | { via: "part"; ref: string }
  /** Inherited from a knowledge group the subject is a member of; `member` is how (e.g. "C1", "U1.3"). */
  | {
      via: "group"; group: string; name: string; kind: string; member: string; memberType: Member["type"]; size: number;
      /** Levels up from the subject: 1 = a group it is in directly, 2 = the group that one is inside, … (D0106). */
      depth: number;
      /** Group names from the nearest to this one, e.g. ["decoupling", "power supply"]. */
      chain: string[];
    };

export interface ResolvedFact {
  fact: Fact;
  source: FactSource;
  /** Precedence topic, if any (`factTopic`). */
  topic?: string;
  /** Out of date: the value, part or wiring it was based on changed (D0028). */
  stale: boolean;
  /** In words, e.g. "value changed: 100n → 1u". */
  staleWhy?: string;
  /** Short, for the info card and /stale (D0229), e.g. "value now 1u (was 100n)", "30 pins joined GND". */
  staleShort?: string;
  /** A fact with more precedence on the same topic (its uuid). */
  overriddenBy?: string;
  retired: boolean;
  origin?: Origin;
  level?: VerificationLevel;
  /** Who verified it, in words (Q0040): "verified by Ben", "2 models agree, no person yet". */
  verifiedBy?: string;
  /** The level a person gave (Q0040): what gates that need a person read ("unverified" when only models said). */
  personLevel?: VerificationLevel;
  /** Who wrote it, e.g. "Ben" or "claude-opus-5-5 via anthropic (cloud) (chat-1)". */
  by?: string;
  at?: string;
}

export interface ResolvedGroup {
  group: KnowledgeGroup;
  /** How the subject is in it, e.g. "C1" or "U1.3". */
  member: string;
  /** 1 = directly; more = through the groups in `chain` (D0106). */
  depth: number;
  /** Group names from the nearest to this one. */
  chain: string[];
  stale: boolean;
  staleWhy?: string;
  staleShort?: string;
}

export interface ResolvedKnowledge {
  subject: Subject;
  /** "C1", "U1.3", "net +3V3", "group U3 decoupling". */
  title: string;
  /** Own first, then inherited; within each, active before overridden. */
  facts: ResolvedFact[];
  groups: ResolvedGroup[];
}

/**
 * The precedence topic of a fact: its own `topic`, or for an `expected` value
 * its quantity and condition ("expected:dc voltage|no signal"). Other facts
 * have none: they add up instead of replacing each other.
 */
export function factTopic(f: Fact): string | undefined {
  if (f.topic) return f.topic.trim().toLowerCase();
  if (isProbeFact(f) && f.expected) return `expected:${f.expected.quantity.trim().toLowerCase()}${f.expected.condition ? `|${f.expected.condition.trim().toLowerCase()}` : ""}`;
  return undefined;
}

/** Every symbol id that is the same part as `id` (all units; every reference it has in reused sheets). */
export function partIds(project: Project, id: string): Set<string> {
  const refs = new Set<string>();
  for (const doc of Object.values(project.sheets)) for (const s of doc.symbols) if (s.uuid === id) for (const a of s.annotations) refs.add(a.reference);
  const ids = new Set([id]);
  if (!refs.size) return ids;
  for (const doc of Object.values(project.sheets)) for (const s of doc.symbols) if (s.annotations.some((a) => refs.has(a.reference))) ids.add(s.uuid);
  return ids;
}

/** KiCad's net names in words (D0229): "unconnected-(U1C-F2-Pad9)" → "not connected", "Net-(U1A-G)" → "the net at U1A.G", "/GND" → "GND". */
export function netInWords(name: string): string {
  const base = /\/(?:Net|unconnected)-\(/.test(name) ? name.slice(name.lastIndexOf("/", name.indexOf("-(")) + 1) : name;
  if (/^unconnected-\(/.test(base)) return "not connected";
  const m = /^Net-\((.+)-([^-()]+)\)$/.exec(base);
  if (m) return `the net at ${m[1]}.${m[2]!.replace(/^Pad(?=\w)/, "")}`;
  // A local net on the top sheet: KiCad writes "/GND"; people say GND.
  return /^\/[^/]+$/.test(name) ? name.slice(1) : name;
}

/** "a, b, c" for up to `max` items; more are counted: "30 pins" (D0229). */
function countedList(items: string[], noun: string, max = 3): string {
  return items.length <= max ? items.join(", ") : `${items.length} ${noun}`;
}

/** The first sentence of a fact (first line, up to ". "), cut at a word with an ellipsis when longer than `max` (D0229). */
export function factHeadline(text: string, max = 60): string {
  const line = (text.split("\n")[0] ?? "").trim();
  const dot = line.search(/[.!?。](\s|$)/);
  const first = dot > 0 ? line.slice(0, dot + 1) : line;
  if (first.length <= max) return first;
  const cut = first.slice(0, max + 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : first.slice(0, max)).replace(/[\s,;:–—-]+$/, "")}…`;
}

function describeChange(old: string, now: string, target: Member | FactTarget): string {
  if (target.type === "net") {
    const o = new Set(old.split(" ")), n = new Set(now.split(" "));
    const added = [...n].filter((x) => x && !o.has(x)), removed = [...o].filter((x) => x && !n.has(x));
    return `wiring changed:${added.length ? ` now also ${added.join(", ")}` : ""}${added.length && removed.length ? ";" : ""}${removed.length ? ` no longer ${removed.join(", ")}` : ""}`;
  }
  const [ol, ov, , onet] = old.split("|");
  const [nl, nv, , nnet] = now.split("|");
  const out: string[] = [];
  if (ol !== nl) out.push(`part changed: ${ol} → ${nl}`);
  if (ov !== nv) out.push(`value changed: ${ov || "(none)"} → ${nv || "(none)"}`);
  if (onet !== nnet) out.push(`wiring changed: ${onet ?? "?"} → ${nnet ?? "?"}`);
  return out.join("; ") || "changed";
}

/**
 * The short form of `describeChange` (D0229), for the info card and /stale: net names in words, long member lists
 * counted. "pin 9 now not connected", "30 pins joined GND", "value now 1u (was 100n)". `who` names the pin
 * ("U1.9") when it is said as a group's member.
 */
function describeChangeShort(old: string, now: string, target: Member | FactTarget, who?: string): string {
  if (target.type === "net") {
    const o = new Set(old.split(" ")), n = new Set(now.split(" "));
    const added = [...n].filter((x) => x && !o.has(x)), removed = [...o].filter((x) => x && !n.has(x));
    const net = netInWords(target.name);
    const out: string[] = [];
    if (added.length) out.push(`${countedList(added, "pins")} joined ${net}`);
    if (removed.length) out.push(`${countedList(removed, "pins")} left ${net}`);
    return out.join("; ") || "wiring changed";
  }
  const [ol, ov, opin, onet] = old.split("|");
  const [nl, nv, , nnet] = now.split("|");
  const out: string[] = [];
  const lib = (x: string | undefined) => (x ?? "?").split(":").pop() || "?";
  if (ol !== nl) out.push(`part now ${lib(nl)} (was ${lib(ol)})`);
  if (ov !== nv) out.push(`value now ${nv || "empty"}${ov ? ` (was ${ov})` : ""}`);
  if (onet !== nnet) {
    const net = (x: string | undefined) => (x === undefined || x === "net ?" ? "?" : netInWords(x.replace(/^net /, "")));
    const to = net(nnet);
    out.push(`${who ?? opin ?? "pin"} now ${to === "not connected" ? to : to === "?" ? "on no net" : `on ${to}`}`);
  }
  return out.join("; ") || "changed";
}

/** Why it is out of date, long (agents, /why, explain) and short (card, /stale) (D0229). */
interface Reasons { long: string; short: string }
const same = (s: string): Reasons => ({ long: s, short: s });

function staleReasons(project: Project, target: FactTarget, basis: string, n: NetlistResult): Reasons | undefined {
  // Design-wide facts (simulation results, D0099).
  if (basis.startsWith(DESIGN_BASIS)) return basis === designBasisNow(project, n) ? undefined : { long: "the design changed since it was simulated", short: "design changed since it was simulated" };
  const now = targetBasis(project, target, n);
  if (now === basis) return undefined;
  if (target.type === "group") {
    const g = project.groups?.[target.id];
    if (!g) return { long: "the group was removed", short: "group removed" };
    // Multiset: two members may have the same basis (two 100n caps).
    const unmatched = basis.split(" ; ");
    const changed: { label: string; m: Member; now: string }[] = [];
    for (const m of g.members) {
      const b = targetBasis(project, m, n);
      const i = unmatched.indexOf(b);
      if (i >= 0) unmatched.splice(i, 1);
      else changed.push({ label: memberText(project, m), m, now: b });
    }
    const gone = changed.filter((c) => c.now === "missing").map((c) => c.label);
    if (gone.length) {
      // A deleted part's reference is gone with it (memberText falls back to its id): count those, name the others.
      const named = changed.filter((c) => c.now === "missing" && c.m.type !== "net" && c.label !== c.m.id.slice(0, 8)).map((c) => c.label);
      const net = changed.filter((c) => c.now === "missing" && c.m.type === "net").map((c) => c.label);
      const known = [...named, ...net];
      const short = known.length === gone.length ? `${countedList(known, "members")} deleted` : gone.length === 1 ? "a member was deleted" : `${gone.length} members deleted`;
      return { long: `a member was deleted (${gone.join(", ")})`, short };
    }
    if (changed.length === 1 && unmatched.length === 1) {
      const c = changed[0]!;
      const short = describeChangeShort(unmatched[0]!, c.now, c.m, c.m.type === "pin" ? c.label : undefined);
      return { long: `${c.label}: ${describeChange(unmatched[0]!, c.now, c.m)}`, short: c.m.type === "pin" ? short : `${c.label}: ${short}` };
    }
    if (changed.length) {
      const labels = changed.map((c) => c.label);
      return { long: `members changed: ${labels.join(", ")}`, short: labels.length <= 3 ? `${labels.join(", ")} changed` : `${labels.slice(0, 2).join(", ")} and ${labels.length - 2} more changed` };
    }
    return same("members changed");
  }
  if (now === "missing") return target.type === "net" ? { long: `net ${target.name} no longer exists`, short: `net ${netInWords(target.name)} is gone` } : { long: "the part was deleted", short: "part deleted" };
  if (basis === "missing") return { long: "it was recorded about something that didn't exist", short: "was about something that didn't exist" };
  return { long: describeChange(basis, now, target), short: describeChangeShort(basis, now, target) };
}

/**
 * Why a fact or group based on `basis` is out of date, in words; undefined
 * when it isn't. For a group, names the member that changed. `short`: the
 * card's and /stale's form (D0229), net names in words and long lists counted.
 */
export function staleReason(project: Project, target: FactTarget, basis: string, netlist?: NetlistResult, form: "long" | "short" = "long"): string | undefined {
  return staleReasons(project, target, basis, netlist ?? computeNetlist(project))?.[form];
}

function provenanceView(p: Provenance | undefined) {
  if (!p) return {};
  const settled = settleVerification(p.verification);
  return { origin: p.origin, level: p.verification.level, verifiedBy: settled.label, personLevel: settled.settledBy === "person" ? settled.level : "unverified", by: actorLabel(p.createdBy), at: p.createdAt };
}

const sourceRank = (s: FactSource) => (s.via === "own" ? 0 : s.via === "part" ? 1 : 2);

/** Apply precedence: within a topic, the best-ranked active fact wins; equal rank keeps both. */
function applyPrecedence(list: ResolvedFact[]): void {
  const byTopic = new Map<string, ResolvedFact[]>();
  for (const r of list) if (r.topic && !r.retired) byTopic.set(r.topic, [...(byTopic.get(r.topic) ?? []), r]);
  for (const rs of byTopic.values()) {
    const score = (r: ResolvedFact) => [sourceRank(r.source), r.source.via === "group" ? r.source.depth : 0, r.source.via === "group" ? r.source.size : 0] as const;
    const cmp = (a: ResolvedFact, b: ResolvedFact) => {
      const x = score(a), y = score(b);
      return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
    };
    const best = [...rs].sort(cmp)[0]!;
    for (const r of rs) if (cmp(r, best) > 0) r.overriddenBy = best.fact.uuid;
  }
}

/** The groups a group is inside, nearest first (D0106). Stops at a cycle, which commands refuse anyway. */
export function groupAncestors(project: Project, id: string): KnowledgeGroup[] {
  const out: KnowledgeGroup[] = [];
  const seen = new Set([id]);
  for (let p = project.groups?.[id]?.parent; p !== undefined && !seen.has(p); p = project.groups?.[p]?.parent) {
    const g = project.groups?.[p];
    if (!g) break;
    seen.add(p);
    out.push(g);
  }
  return out;
}

/** A group and every group inside it, at any depth (D0106). */
export function groupDescendants(project: Project, id: string): KnowledgeGroup[] {
  const all = Object.values(project.groups ?? {});
  const out: KnowledgeGroup[] = [];
  const seen = new Set<string>();
  const walk = (gid: string) => {
    const g = project.groups?.[gid];
    if (!g || seen.has(gid)) return;
    seen.add(gid);
    out.push(g);
    for (const c of all) if (c.parent === gid) walk(c.uuid);
  };
  walk(id);
  return out;
}

/** Every member of a group, its own and those of the groups inside it (D0106). */
export function allMembers(project: Project, id: string): Member[] {
  const out: Member[] = [];
  const keys = new Set<string>();
  for (const g of groupDescendants(project, id)) {
    for (const m of g.members) {
      const k = JSON.stringify(m);
      if (keys.has(k)) continue;
      keys.add(k);
      out.push(m);
    }
  }
  return out;
}

interface Membership { group: KnowledgeGroup; member: Member | undefined; depth: number; chain: string[] }

/**
 * Knowledge groups the subject is in, with how: directly (depth 1) and through
 * nesting (D0106). A group reached on several paths counts at its nearest.
 * For a group subject: the groups it is inside (`member` undefined).
 */
function memberships(project: Project, subject: Subject): Membership[] {
  if (subject.type === "group") {
    const out: Membership[] = [];
    const chain: string[] = [];
    for (const a of groupAncestors(project, subject.id)) {
      chain.push(a.name);
      out.push({ group: a, member: undefined, depth: chain.length, chain: [...chain] });
    }
    return out;
  }
  const ids = subject.type === "net" ? new Set<string>() : partIds(project, subject.id);
  const best = new Map<string, Membership>();
  const offer = (x: Membership) => {
    const cur = best.get(x.group.uuid);
    if (!cur || x.depth < cur.depth) best.set(x.group.uuid, x);
  };
  for (const g of Object.values(project.groups ?? {})) {
    const m = g.members.find((x) => {
      if (subject.type === "net") return x.type === "net" && netNameOf(project, x) === subject.name;
      if (x.type === "symbol") return ids.has(x.id);
      if (x.type === "pin") return ids.has(x.id) && (subject.type === "symbol" || x.pin === subject.pin);
      return false;
    });
    if (!m) continue;
    const chain = [g.name];
    offer({ group: g, member: m, depth: 1, chain: [...chain] });
    for (const a of groupAncestors(project, g.uuid)) {
      chain.push(a.name);
      offer({ group: a, member: m, depth: chain.length, chain: [...chain] });
    }
  }
  return [...best.values()];
}

/** Display name of a subject. */
export function subjectTitle(project: Project, s: Subject): string {
  switch (s.type) {
    case "symbol": return refOfSymbol(project, s.id);
    case "pin": return `${refOfSymbol(project, s.id)}.${s.pin}`;
    case "net": return `net ${s.name}`;
    case "group": return `group ${project.groups?.[s.id]?.name ?? s.id.slice(0, 8)}`;
  }
}

/** Own and inherited facts of a part, pin, net or group, with sources, out-of-date reasons and precedence. */
export function resolveKnowledge(project: Project, subject: Subject, netlist?: NetlistResult): ResolvedKnowledge {
  const n = netlist ?? computeNetlist(project);
  const facts = Object.values(project.knowledge ?? {});
  const out: ResolvedFact[] = [];
  const add = (f: Fact, source: FactSource) => {
    const why = staleReasons(project, f.target, f.basis, n);
    const topic = factTopic(f);
    out.push({
      fact: f,
      source,
      ...(topic ? { topic } : {}),
      stale: why !== undefined,
      ...(why ? { staleWhy: why.long, staleShort: why.short } : {}),
      retired: !!f.retired,
      ...provenanceView(project.provenance[f.uuid]),
    });
  };

  if (subject.type === "group") {
    for (const f of facts) if (f.target.type === "group" && f.target.id === subject.id) add(f, { via: "own" });
  } else if (subject.type === "net") {
    for (const f of facts) if (f.target.type === "net" && netNameOf(project, f.target) === subject.name) add(f, { via: "own" });
  } else {
    const ids = partIds(project, subject.id);
    for (const f of facts) {
      const t = f.target;
      if (t.type === "symbol" && ids.has(t.id)) add(f, subject.type === "symbol" ? { via: "own" } : { via: "part", ref: refOfSymbol(project, subject.id) });
      else if (t.type === "pin" && ids.has(t.id) && (subject.type === "symbol" || t.pin === subject.pin)) add(f, { via: "own" });
    }
  }
  const groups: ResolvedGroup[] = [];
  for (const { group, member, depth, chain } of memberships(project, subject)) {
    const why = staleReasons(project, { type: "group", id: group.uuid }, group.basis, n);
    const how = member ? memberText(project, member) : subjectTitle(project, subject);
    groups.push({ group, member: how, depth, chain, stale: why !== undefined, ...(why ? { staleWhy: why.long, staleShort: why.short } : {}) });
    const size = allMembers(project, group.uuid).length;
    for (const f of facts) {
      if (f.target.type === "group" && f.target.id === group.uuid) add(f, { via: "group", group: group.uuid, name: group.name, kind: group.kind, member: how, memberType: member?.type ?? "symbol", size, depth, chain });
    }
  }
  applyPrecedence(out);
  const order = (r: ResolvedFact) => sourceRank(r.source) * 4 + (r.retired ? 2 : r.overriddenBy ? 1 : 0);
  out.sort((a, b) => order(a) - order(b) || (a.source.via === "group" && b.source.via === "group" ? a.source.depth - b.source.depth || a.source.name.localeCompare(b.source.name) : 0));
  groups.sort((a, b) => a.depth - b.depth || a.group.name.localeCompare(b.group.name));
  return { subject, title: subjectTitle(project, subject), facts: out, groups };
}

// ---------- Provenance filter (PLAN §5.13) ----------

/** Show or hide facts by origin and verification level. Empty lists mean "all". */
export interface KnowledgeFilter {
  /** "human", "ai", "imported" ("joint" passes when either human or ai is shown). */
  origins: ("human" | "ai" | "imported")[];
  levels: VerificationLevel[];
  /** Show facts a person retired. */
  retired: boolean;
  /** Only out-of-date facts. */
  staleOnly?: boolean;
}

export const DEFAULT_FILTER: KnowledgeFilter = { origins: [], levels: [], retired: false };

export function passesFilter(r: Pick<ResolvedFact, "origin" | "level" | "retired" | "stale">, f: KnowledgeFilter): boolean {
  if (r.retired && !f.retired) return false;
  if (f.staleOnly && !r.stale) return false;
  if (f.origins.length) {
    const o = r.origin ?? "human";
    const ok = o === "joint" ? f.origins.includes("human") || f.origins.includes("ai") : f.origins.includes(o);
    if (!ok) return false;
  }
  if (f.levels.length && !f.levels.includes(r.level ?? "unverified")) return false;
  return true;
}

// ---------- "Why is this here?" ----------

function verdictLine(p: Provenance | undefined): string {
  if (!p) return "No provenance recorded.";
  const settled = settleVerification(p.verification);
  if (settled.settledBy === "none") return settled.label === "unverified" ? "Not verified by anyone yet." : `${settled.label[0]!.toUpperCase()}${settled.label.slice(1)}.`;
  // Q0040: the verdict that stands (a person's is final), then what models said.
  const all = verdictsOf(p.verification).filter((v) => !v.said);
  const last = settled.settledBy === "person" ? [...all].reverse().find((v) => v.kind === "person")! : all.at(-1)!;
  const head = `${settled.label[0]!.toUpperCase()}${settled.label.slice(1)}`;
  return `${head}${last.at ? ` (latest on ${localDay(last.at)})` : ""}${last.quote ? ` ("${last.quote}"${last.recordedBy ? `, recorded from chat by ${last.recordedBy}` : ""})` : ""}${last.note ? `: ${last.note}` : ""}.`;
}

/** "#3f9a12bc" */
export const shortId = (uuid: string) => `#${uuid.slice(0, 8)}`;

/**
 * "Why is this here?" for one resolved fact: where it comes from, who wrote it
 * and why, its sources, whether a person checked it, the decisions behind it,
 * precedence, and why it's out of date. Plain sentences, for people and agents.
 */
export function explainFact(project: Project, resolved: ResolvedKnowledge, r: ResolvedFact): string[] {
  const f = r.fact;
  const p = project.provenance[f.uuid];
  const lines: string[] = [];
  const s = r.source;
  if (s.via === "own") lines.push(f.target.type === "pin" && resolved.subject.type === "symbol" ? `Recorded on pin ${refOfSymbol(project, f.target.id)}.${f.target.pin} of this part.` : `Recorded on ${resolved.title} itself.`);
  else if (s.via === "part") lines.push(`Inherited from its part ${s.ref}: facts about a whole part apply to each of its pins.`);
  else if (s.depth > 1) lines.push(`Inherited through nested groups: ${[s.member, ...s.chain].join(" → ")}. "${s.name}" (${s.kind}) has ${s.size} members counting the groups inside it, and a group's facts apply to every member at every level.`);
  else lines.push(`Inherited from group "${s.name}" (${s.kind}): ${s.member} is one of its ${s.size} members, and a group's facts apply to every member.`);
  if (r.overriddenBy) {
    const w = resolved.facts.find((x) => x.fact.uuid === r.overriddenBy);
    const where = w ? (w.source.via === "own" ? `${resolved.title}'s own fact` : w.source.via === "part" ? `part ${w.source.ref}'s fact` : `group "${w.source.name}"`) : "another fact";
    lines.push(`Replaced here by ${shortId(r.overriddenBy)} (${where}) on the same topic (${r.topic}): more specific facts take precedence (own, then part, then the nearest and smallest group).`);
  } else if (r.topic) {
    const beaten = resolved.facts.filter((x) => x.overriddenBy === f.uuid);
    if (beaten.length) lines.push(`Takes precedence over ${beaten.map((x) => shortId(x.fact.uuid)).join(", ")} on the same topic (${r.topic}).`);
  }
  if (p) {
    const a = p.createdBy;
    const who = a.kind === "agent" ? `AI ${a.model} (${a.provider})${a.onBehalfOf ? `, working for ${a.onBehalfOf}` : ""}` : a.id;
    lines.push(`${p.origin === "imported" ? "Imported" : "Written"} by ${who} on ${localMinute(p.createdAt)}.`);
    if (p.why) lines.push(`Reason given: ${p.why}`);
  }
  if (f.sources.length) lines.push(`Sources: ${f.sources.join("; ")}.`);
  else if (p?.createdBy.kind === "agent") lines.push("No sources given.");
  lines.push(verdictLine(p));
  const decisions = new Map<string, Fact>();
  for (const id of f.because ?? []) {
    const d = project.knowledge[id];
    if (d) decisions.set(id, d);
  }
  for (const d of Object.values(project.knowledge)) {
    if (d.kind === "decision" && d.uuid !== f.uuid && JSON.stringify(d.target) === JSON.stringify(f.target)) decisions.set(d.uuid, d);
  }
  for (const d of decisions.values()) {
    lines.push(`Decision behind it: "${d.decision?.title ?? d.text}" (${shortId(d.uuid)}, ${project.provenance[d.uuid]?.verification.level ?? "unverified"}).`);
  }
  if (f.kind === "decision" && f.decision) {
    if (f.decision.context) lines.push(`Context: ${f.decision.context}`);
    if (f.decision.alternatives.length) lines.push(`Alternatives considered: ${f.decision.alternatives.join("; ")}.`);
    if (f.decision.consequences) lines.push(`Consequences: ${f.decision.consequences}`);
  }
  const lastVerdict = p?.verification.history.at(-1);
  // The latest re-confirmation is already the verdict line above.
  for (const c of (f.reconfirmed ?? []).filter((c) => !(lastVerdict && lastVerdict.by === c.by && lastVerdict.at === c.at))) lines.push(`Re-confirmed by ${c.by} on ${localDay(c.at)} after a change${c.note ? `: ${c.note}` : ""}.`);
  if (r.stale) lines.push(`Out of date: ${r.staleWhy}. A person can re-confirm it if it still holds, or retire it.`);
  if (f.suggestion) lines.push(`AI ${f.suggestion.by} suggests ${f.suggestion.action === "retire" ? "retiring" : "re-confirming"} it: ${f.suggestion.why}`);
  if (f.retired) lines.push(`Retired by ${f.retired.by} on ${localDay(f.retired.at)}${f.retired.note ? `: ${f.retired.note}` : ""}.`);
  return lines;
}

// ---------- Everything out of date (schematic markers) ----------

export interface StaleSubject {
  subject: Subject;
  title: string;
  /** Active (not retired) out-of-date facts it has or inherits. */
  facts: ResolvedFact[];
}

/** Parts and nets that have or inherit active out-of-date facts (one entry per part, not per unit). */
export function staleSubjects(project: Project, netlist?: NetlistResult, filter: KnowledgeFilter = DEFAULT_FILTER): StaleSubject[] {
  const n = netlist ?? computeNetlist(project);
  const facts = Object.values(project.knowledge ?? {});
  if (!facts.length) return [];
  const out: StaleSubject[] = [];
  const seen = new Set<string>();
  const parts = new Set<string>();
  const nets = new Set<string>();
  const addMember = (m: Member) => (m.type === "net" ? nets.add(m.name) : parts.add(m.id));
  for (const f of facts) {
    if (f.target.type === "group") for (const m of allMembers(project, f.target.id)) addMember(m);
    else addMember(f.target);
  }
  for (const id of parts) {
    if (seen.has(id)) continue;
    for (const x of partIds(project, id)) seen.add(x);
    if (!Object.values(project.sheets).some((d) => d.symbols.some((s) => s.uuid === id))) continue;
    const r = resolveKnowledge(project, { type: "symbol", id }, n);
    const stale = r.facts.filter((x) => x.stale && !x.retired && passesFilter(x, filter));
    if (stale.length) out.push({ subject: r.subject, title: r.title, facts: stale });
  }
  for (const name of nets) {
    if (!n.nets.some((x) => x.name === name)) continue;
    const r = resolveKnowledge(project, { type: "net", name }, n);
    const stale = r.facts.filter((x) => x.stale && !x.retired && passesFilter(x, filter));
    if (stale.length) out.push({ subject: r.subject, title: r.title, facts: stale });
  }
  return out;
}
