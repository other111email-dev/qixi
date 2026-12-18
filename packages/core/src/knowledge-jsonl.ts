/**
 * The schematic view's knowledge file (Qixi Q0012, batch 27 e19): `views/schematic/knowledge/knowledge.jsonl`, key
 * `knowledge/knowledge.jsonl` in the design's file map. One node per line (Q0011's writer), in the shape every level
 * shares (`@zhinu/kb` knowledge.ts): facts, groups, walkthroughs and the release rules of the design, plus the other
 * nodes written beside them (observations, doubts, attempts, fault-notes, unknown kinds), kept as they are.
 *
 * Replaces `knowledge/facts.json`, `knowledge/groups.json`, `knowledge/release.json` and `walkthroughs.json` (still
 * read, D0013), and the provenance of those ids that F1 kept as `prov` lines in `schematic.jsonl`: each node carries
 * its own `prov`.
 *
 * Subjects by id: `part:<symbol uuid>`, `pin:<symbol uuid>.<pin>`, `group:<uuid>`, and a net by a pin on it,
 * `net:<symbol uuid>.<pin>` with its name as `alias`; on load the net is the one holding that pin now (its name may
 * have changed), or, when the pin went, the net with the most pins in common with the fact's basis (Niulang D0003's
 * way). A split or merge changes the net's pins, so its facts show out of date (their basis no longer matches).
 *
 * In memory nothing changes (Project.knowledge / groups / walkthroughs / release, provenance by id), so every reader
 * and command works as before. Portable (D0019).
 */
import { type KnowledgeNode, parsePinKey, readKnowledgeFile, reanchorNet, writeKnowledgeFile } from "@zhinu/kb";
import { computeNetlist, type NetlistResult } from "./connectivity.ts";
import { factReading, type Fact, type FactTarget, type KnowledgeGroup, type Member, type OtherKnowledgeNode, type Probe, type ReleaseRules } from "./knowledge.ts";
import type { Project } from "./model.ts";
import type { Anchor, Walkthrough } from "./overlays.ts";
import type { Comment } from "./review.ts";
import type { Provenance } from "./provenance.ts";
import { provLine, provOf } from "./schematic-jsonl.ts";

/** The file's key in the design's file map (on disk: `views/schematic/knowledge/knowledge.jsonl`). */
export const KNOWLEDGE_JSONL_KEY = "knowledge/knowledge.jsonl";
/** Files it replaces (read when it isn't there; a v25 save removes them). */
export const OLD_KNOWLEDGE_KEYS = ["knowledge/facts.json", "knowledge/groups.json", "knowledge/release.json", "walkthroughs.json"] as const;
export const RELEASE_RULES_ID = "release-rules";
/** A net with no pin to anchor it (labels only): named, reported by the migration. */
const NET_NAME = "net-name:";

type Ctx = {
  project: Project;
  netlist(): NetlistResult;
  /** pin key → net name now */
  netOfPin(pin: string): string | undefined;
  pinsOfNet(net: string): string[];
  /** "R4", "1" → its pin key, for reading a net basis written in designators. */
  pinOfRef(ref: string, pin: string): string | undefined;
  refOf(id: string): string | undefined;
};

/**
 * Pin keys of a design (e19): `<symbol uuid>.<pin>`, or `<symbol uuid>.<pin>@<sheet path>` when the symbol is placed
 * more than once (a repeated sheet: four channel strips share their parts' uuids, each on its own nets), so an anchor
 * names one instance's net, never the first instance's.
 */
export function pinKeys(netlist: NetlistResult): { netOfPin: Map<string, string>; pinsOfNet: Map<string, string[]>; key(uuid: string, pin: string, path: string): string } {
  const paths = new Map<string, Set<string>>();
  const items: [string, string, string, string][] = [];
  for (const [k, net] of netlist.itemNets) {
    const parts = k.split("|");
    if (parts.length !== 3) continue;
    const [path, uuid, pin] = parts as [string, string, string];
    (paths.get(uuid) ?? paths.set(uuid, new Set()).get(uuid)!).add(path);
    items.push([path, uuid, pin, net]);
  }
  const key = (uuid: string, pin: string, path: string) => ((paths.get(uuid)?.size ?? 0) > 1 ? `${uuid}.${pin}@${path}` : `${uuid}.${pin}`);
  const netOfPin = new Map<string, string>(), pinsOfNet = new Map<string, string[]>();
  for (const [path, uuid, pin, net] of items) {
    const k = key(uuid, pin, path);
    if (!netOfPin.has(k)) netOfPin.set(k, net);
    const l = pinsOfNet.get(net) ?? pinsOfNet.set(net, []).get(net)!;
    if (!l.includes(k)) l.push(k);
  }
  for (const l of pinsOfNet.values()) l.sort();
  return { netOfPin, pinsOfNet, key };
}

function context(project: Project, given?: NetlistResult): Ctx {
  let n = given;
  let keys: ReturnType<typeof pinKeys> | undefined;
  const netlist = () => (n ??= computeNetlist(project));
  const index = () => (keys ??= pinKeys(netlist()));
  // Designators: each instance's own (a repeated sheet's R1 is R101, R201, …), with its sheet path.
  const refs = new Map<string, { uuid: string; path: string }>(), ids = new Map<string, string>();
  for (const doc of Object.values(project.sheets)) for (const s of doc.symbols) for (const a of s.annotations) {
    if (!refs.has(a.reference)) refs.set(a.reference, { uuid: s.uuid, path: a.path });
    if (!ids.has(s.uuid)) ids.set(s.uuid, a.reference);
  }
  return {
    project,
    netlist,
    netOfPin: (p) => index().netOfPin.get(p),
    pinsOfNet: (net) => index().pinsOfNet.get(net) ?? [],
    pinOfRef: (ref, pin) => {
      const r = refs.get(ref);
      return r ? index().key(r.uuid, pin, r.path) : undefined;
    },
    refOf: (id) => ids.get(id),
  };
}

/** The pins (as pin keys) a net basis names ("R1.1 R2.2"); unknown designators are left out. */
function basisPins(ctx: Ctx, basis: string | undefined): string[] {
  if (!basis || basis === "missing") return [];
  return basis.split(" ").flatMap((x) => {
    const m = /^(.+)\.([^.]+)$/.exec(x);
    const k = m ? ctx.pinOfRef(m[1]!, m[2]!) : undefined;
    return k ? [k] : [];
  });
}

/**
 * Where a net member is now: the net holding its anchor pin (any rename followed), else by overlap with the pins in
 * `basis`, else by its name. A member without an anchor gets the first pin of its net (in id order).
 */
export function resolveNetMember(ctx: Ctx, m: Extract<Member, { type: "net" }>, basis?: string): Extract<Member, { type: "net" }> {
  if (m.anchor) {
    const r = reanchorNet(m.anchor, basisPins(ctx, basis), ctx.netOfPin, ctx.pinsOfNet);
    if (r.net !== undefined) return { type: "net", name: r.net, ...(r.anchor ? { anchor: r.anchor } : {}) };
  }
  const pin = ctx.pinsOfNet(m.name)[0];
  if (pin) return { type: "net", name: m.name, anchor: pin };
  // No net of that name any more (a KiCad auto-name like "Net-(U1A-G)" changed with an edit): the net holding most of
  // the pins the fact was written about (its basis), as for a lost anchor pin. The basis comparison then says whether
  // the fact is out of date.
  const was = basisPins(ctx, basis);
  if (was.length) {
    const r = reanchorNet("", was, ctx.netOfPin, ctx.pinsOfNet);
    if (r.net !== undefined) return { type: "net", name: r.net, ...(r.anchor ? { anchor: r.anchor } : {}) };
  }
  return { type: "net", name: m.name };
}

/** Refresh every net member's name (and anchor) from the design as it is (after a load). Returns how many changed. */
export function refreshNetAnchors(project: Project, netlist?: NetlistResult): number {
  const hasNet = Object.values(project.knowledge).some((f) => f.target.type === "net") || Object.values(project.groups).some((g) => g.members.some((m) => m.type === "net"));
  if (!hasNet) return 0;
  const ctx = context(project, netlist);
  let changed = 0;
  const fix = (m: Extract<Member, { type: "net" }>, basis?: string) => {
    const r = resolveNetMember(ctx, m, basis);
    if (r.name !== m.name || r.anchor !== m.anchor) changed++;
    return r;
  };
  for (const f of Object.values(project.knowledge)) if (f.target.type === "net") f.target = fix(f.target, f.basis);
  for (const g of Object.values(project.groups)) g.members = g.members.map((m) => (m.type === "net" ? fix(m) : m));
  return changed;
}

// ---------------------------------------------------------------------------------------------------------------------
// Writing

function about(ctx: Ctx, m: Member | FactTarget, basis?: string): Record<string, unknown> {
  switch (m.type) {
    case "symbol": return { subject: `part:${m.id}`, ...(ctx.refOf(m.id) ? { alias: ctx.refOf(m.id) } : {}), ...(m.path ? { path: m.path } : {}) };
    case "pin": return { subject: `pin:${m.id}.${m.pin}`, ...(ctx.refOf(m.id) ? { alias: `${ctx.refOf(m.id)}.${m.pin}` } : {}), ...(m.path ? { path: m.path } : {}) };
    case "group": {
      const g = ctx.project.groups[m.id];
      return { subject: `group:${m.id}`, ...(g ? { alias: g.name } : {}) };
    }
    case "net": {
      const r = resolveNetMember(ctx, m, basis);
      // `net:<part id>.<pin>` (with `@<sheet path>` for a part placed more than once).
      return r.anchor ? { subject: `net:${r.anchor}`, alias: r.name } : { subject: `${NET_NAME}${m.name}`, alias: m.name };
    }
  }
}

const nonEmpty = <T>(a: T[] | undefined) => (a && a.length ? a : undefined);
const def = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
const provOfId = (project: Project, id: string) => (project.provenance[id] ? { prov: provLine(project.provenance[id]!) } : {});

function factNode(ctx: Ctx, f: Fact): KnowledgeNode {
  const d = f.decision;
  return def({
    id: f.uuid,
    kind: f.kind,
    about: [about(ctx, f.target, f.basis)],
    text: f.text,
    ...(d ? { title: d.title, context: d.context, alternatives: nonEmpty(d.alternatives), consequences: d.consequences } : {}),
    // A probe holds its source, never the number (Qixi Q0042): its reading is derived on reading.
    expected: f.kind === "probe" ? undefined : f.expected,
    probe: f.kind === "probe" ? f.probe : undefined,
    equation: f.equation,
    block: f.block,
    sources: nonEmpty(f.sources),
    topic: f.topic,
    ...(f.retired ? { status: "retired", statusHistory: [def({ status: "retired", by: f.retired.by, at: f.retired.at, why: f.retired.note })] } : {}),
    basis: { snapshot: f.basis },
    links: nonEmpty(f.because.map((to) => ({ rel: "because", to }))),
    reconfirmed: nonEmpty(f.reconfirmed),
    suggestion: f.suggestion,
    place: f.place,
    audience: f.audience,
    ...provOfId(ctx.project, f.uuid),
  }) as KnowledgeNode;
}

function groupNode(ctx: Ctx, g: KnowledgeGroup): KnowledgeNode {
  return def({
    id: g.uuid,
    kind: "group",
    about: g.members.map((m) => about(ctx, m)),
    title: g.name,
    function: g.kind,
    text: g.description,
    parent: g.parent,
    basis: { snapshot: g.basis },
    links: g.parent ? [{ rel: "parent", to: g.parent }] : undefined,
    reconfirmed: nonEmpty(g.reconfirmed),
    suggestion: g.suggestion,
    ...provOfId(ctx.project, g.uuid),
  }) as KnowledgeNode;
}

function walkthroughNode(ctx: Ctx, w: Walkthrough): KnowledgeNode {
  // `about`: what its steps point at (for the index); the steps keep their anchors as they are.
  const seen = new Set<string>();
  const subjects: Record<string, unknown>[] = [];
  for (const s of w.steps) {
    const a = s.anchor;
    const m: Member | undefined = a.type === "symbol" ? { type: "symbol", id: a.id } : a.type === "pin" ? { type: "pin", id: a.id, pin: a.pin } : a.type === "net" ? { type: "net", name: a.name } : undefined;
    if (!m) continue;
    const x = about(ctx, m);
    if (seen.has(String(x.subject))) continue;
    seen.add(String(x.subject));
    subjects.push(x);
  }
  return def({ id: w.uuid, kind: "walkthrough", about: nonEmpty(subjects), title: w.title, ...(w.kind ? { flavour: w.kind } : {}), ...(w.chain ? { chain: w.chain } : {}), steps: w.steps, ...provOfId(ctx.project, w.uuid) }) as KnowledgeNode;
}

/**
 * Review comments as knowledge nodes (Qixi Q0024, batch 33 m2; amends D0056): a thread's first comment is a node of
 * kind `question` about what it is on (its `anchor` kept as it is, for places that aren't subjects), `state` `open` or
 * `resolved` (with who and when); each reply is a node of kind `reply` linked to it (`reply-to`). Shared like the rest
 * of the cell's knowledge, so a review is seen by everyone and a resolved thread keeps the why.
 */
export const QUESTION_KIND = "question";
export const REPLY_KIND = "reply";

/** A comment's `about` entry when its anchor is a subject (part, pin, net); undefined for a place. */
export function aboutOfAnchor(project: Project | undefined, a: Anchor | undefined, netlist?: NetlistResult): Record<string, unknown> | undefined {
  if (!a) return undefined;
  const m: Member | undefined = a.type === "symbol" ? { type: "symbol", id: a.id, ...(a.path ? { path: a.path } : {}) } : a.type === "pin" ? { type: "pin", id: a.id, pin: a.pin, ...(a.path ? { path: a.path } : {}) } : a.type === "net" ? { type: "net", name: a.name } : undefined;
  if (!m) return undefined;
  // Without the design (a knowledge base migration): the subject by id, a net by its name.
  if (!project) return m.type === "symbol" ? { subject: `part:${m.id}`, ...(m.path ? { path: m.path } : {}) } : m.type === "pin" ? { subject: `pin:${m.id}.${m.pin}`, ...(m.path ? { path: m.path } : {}) } : { subject: `${NET_NAME}${(m as { name: string }).name}`, alias: (m as { name: string }).name };
  return about(context(project, netlist), m);
}
const aboutOfAnchorIn = (ctx: Ctx, a: Anchor | undefined) =>
  a && (a.type === "symbol" || a.type === "pin" || a.type === "net") ? about(ctx, a.type === "symbol" ? { type: "symbol", id: a.id, ...(a.path ? { path: a.path } : {}) } : a.type === "pin" ? { type: "pin", id: a.id, pin: a.pin, ...(a.path ? { path: a.path } : {}) } : { type: "net", name: a.name }) : undefined;

/** One comment as its knowledge node (provenance added by the caller). */
export function commentNode(c: Comment, aboutEntry?: Record<string, unknown>): KnowledgeNode {
  if (c.replyTo) return def({ id: c.uuid, kind: REPLY_KIND, text: c.text, links: [{ rel: "reply-to", to: c.replyTo }] }) as KnowledgeNode;
  return def({
    id: c.uuid,
    kind: QUESTION_KIND,
    about: aboutEntry ? [aboutEntry] : undefined,
    text: c.text,
    anchor: c.anchor,
    state: c.resolved ? "resolved" : "open",
    resolved: c.resolved,
  }) as KnowledgeNode;
}

/** A `question` or `reply` node as the comment it holds (undefined when it isn't one). */
export function commentOfNode(n: Record<string, unknown>): Comment | undefined {
  if (typeof n.id !== "string" || typeof n.text !== "string") return undefined;
  if (n.kind === REPLY_KIND) {
    const to = Array.isArray(n.links) ? (n.links as { rel?: unknown; to?: unknown }[]).find((l) => l.rel === "reply-to" && typeof l.to === "string")?.to : undefined;
    return typeof to === "string" ? { uuid: n.id, text: n.text, replyTo: to } : undefined;
  }
  if (n.kind !== QUESTION_KIND) return undefined;
  const r = n.resolved as { by?: unknown; at?: unknown } | undefined;
  const resolved = n.state === "resolved" ? { by: typeof r?.by === "string" ? r.by : "?", at: typeof r?.at === "string" ? r.at : "" } : undefined;
  return def({ uuid: n.id, text: n.text, anchor: n.anchor && typeof n.anchor === "object" ? n.anchor : undefined, resolved }) as unknown as Comment;
}

/** Every node of the design's knowledge file. */
export function knowledgeNodesOf(project: Project, netlist?: NetlistResult): KnowledgeNode[] {
  const ctx = context(project, netlist);
  const out: KnowledgeNode[] = [];
  for (const f of Object.values(project.knowledge ?? {})) out.push(factNode(ctx, f));
  for (const g of Object.values(project.groups ?? {})) out.push(groupNode(ctx, g));
  for (const w of Object.values(project.walkthroughs ?? {})) out.push(walkthroughNode(ctx, w));
  if (project.release) out.push({ id: RELEASE_RULES_ID, kind: "release-rules", ...(project.release as unknown as Record<string, unknown>) } as KnowledgeNode);
  for (const n of Object.values(project.knowledgeNodes ?? {})) {
    const { prov: _p, ...rest } = n as Record<string, unknown>;
    out.push({ ...rest, ...provOfId(project, n.id) } as KnowledgeNode);
  }
  // Review comments (Q0024): questions and their replies, beside the rest.
  for (const c of Object.values(project.comments ?? {})) {
    const a = c.replyTo ? undefined : aboutOfAnchorIn(ctx, c.anchor);
    out.push({ ...commentNode(c, a), ...provOfId(project, c.uuid) } as KnowledgeNode);
  }
  return out;
}

/** The ids whose provenance is on a knowledge line (F1's `schematic.jsonl` skips them). */
export function knowledgeIds(project: Project): Set<string> {
  return new Set([...Object.keys(project.knowledge ?? {}), ...Object.keys(project.groups ?? {}), ...Object.keys(project.walkthroughs ?? {}), ...Object.keys(project.knowledgeNodes ?? {}), ...Object.keys(project.comments ?? {})]);
}

/** The file's text, or undefined when the design has no knowledge. */
export function writeKnowledge(project: Project, netlist?: NetlistResult): string | undefined {
  const nodes = knowledgeNodesOf(project, netlist);
  return nodes.length ? writeKnowledgeFile(nodes) : undefined;
}

// ---------------------------------------------------------------------------------------------------------------------
// Reading

export interface ReadKnowledge {
  knowledge: Record<string, Fact>;
  groups: Record<string, KnowledgeGroup>;
  walkthroughs: Record<string, Walkthrough>;
  release?: ReleaseRules;
  knowledgeNodes: Record<string, OtherKnowledgeNode>;
  /** Review comments (Q0024): the `question` and `reply` nodes. */
  comments: Record<string, Comment>;
  provenance: Record<string, Provenance>;
}

type Raw = Record<string, unknown>;

function memberOf(a: Raw): Member | FactTarget | undefined {
  const s = typeof a.subject === "string" ? a.subject : "";
  const path = typeof a.path === "string" ? { path: a.path } : {};
  const i = s.indexOf(":");
  const kind = s.slice(0, i), v = s.slice(i + 1);
  switch (kind) {
    case "part": return { type: "symbol", id: v, ...path };
    case "pin": { const p = parsePinKey(v); return p ? { type: "pin", id: p.id, pin: p.pin, ...path } : undefined; }
    case "group": return { type: "group", id: v };
    case "net": return { type: "net", name: String(a.alias ?? v), anchor: v };
    case "net-name": return { type: "net", name: v };
    default: return undefined;
  }
}

const ZHINU_KINDS = new Set(["role", "behaviour", "expected", "probe", "failure", "note", "equation", "decision"]);

/** Read the file into the design's knowledge (net names as written: `refreshNetAnchors` then follows the pins). */
export function readKnowledge(text: string): ReadKnowledge {
  const out: ReadKnowledge = { knowledge: {}, groups: {}, walkthroughs: {}, knowledgeNodes: {}, comments: {}, provenance: {} };
  // As written (no defaults filled in), so a node of another kind saves back to the same line.
  // Open merge conflict records (Q0011) are kept as they are (other nodes) until someone decides them.
  for (const n of readKnowledgeFile(text, { fill: false, conflicts: true }).nodes) {
    const r = n as Raw;
    const prov = r.prov as Raw | undefined;
    const target = Array.isArray(n.about) && n.about.length ? memberOf(n.about[0] as Raw) : undefined;
    const basis = (n.basis?.snapshot as string | undefined) ?? "missing";
    // A fact always has its basis snapshot; a node of the same word added beside the facts (a decision recorded with
    // knowledge.node.add) has none and stays a node of its own, its fields kept.
    if (ZHINU_KINDS.has(n.kind) && target && typeof n.text === "string" && typeof n.basis?.snapshot === "string") {
      const retired = n.status === "retired" ? [...(n.statusHistory ?? [])].reverse().find((e) => e.status === "retired") : undefined;
      const fact = def({
        uuid: n.id,
        target,
        kind: n.kind,
        text: n.text,
        // A probe's reading (Qixi Q0042): the person's or datasheet's figure, else none until a run's is read live.
        expected: n.kind === "probe" ? factReading({ kind: "probe", probe: r.probe as Probe | undefined }) : r.expected,
        probe: n.kind === "probe" ? r.probe : undefined,
        equation: r.equation,
        block: r.block,
        sources: (r.sources as string[]) ?? [],
        basis,
        topic: r.topic,
        decision: n.kind === "decision" && n.title ? def({ title: n.title, context: r.context, alternatives: (r.alternatives as string[]) ?? [], consequences: r.consequences }) : undefined,
        because: (n.links ?? []).filter((l) => l.rel === "because").map((l) => l.to),
        reconfirmed: (r.reconfirmed as unknown[]) ?? [],
        retired: n.status === "retired" ? def({ by: retired?.by ?? "?", at: retired?.at ?? "", note: retired?.why }) : undefined,
        suggestion: r.suggestion,
        place: r.place && typeof r.place === "object" ? r.place : undefined,
        audience: typeof r.audience === "string" ? r.audience : undefined,
      }) as unknown as Fact;
      out.knowledge[n.id] = fact;
    } else if (n.kind === "group" && typeof n.title === "string") {
      out.groups[n.id] = def({
        uuid: n.id,
        name: n.title,
        kind: String(r.function ?? "group"),
        description: n.text,
        members: (n.about ?? []).map((a) => memberOf(a as Raw)).filter((m): m is Member => !!m && m.type !== "group"),
        parent: r.parent,
        basis,
        reconfirmed: (r.reconfirmed as unknown[]) ?? [],
        suggestion: r.suggestion,
      }) as unknown as KnowledgeGroup;
    } else if (n.kind === "walkthrough" && Array.isArray(r.steps)) {
      const flavour = r.flavour === "debug" || r.flavour === "probe" || r.flavour === "explain" ? r.flavour : undefined;
      out.walkthroughs[n.id] = { uuid: n.id, title: String(n.title ?? ""), ...(flavour ? { kind: flavour } : {}), ...(typeof r.chain === "string" ? { chain: r.chain } : {}), steps: r.steps as Walkthrough["steps"] };
    } else if ((n.kind === QUESTION_KIND || n.kind === REPLY_KIND) && commentOfNode(r)) {
      out.comments[n.id] = commentOfNode(r)!;
    } else if (n.kind === "release-rules" && n.id === RELEASE_RULES_ID) {
      const { id: _i, kind: _k, prov: _p, ...rest } = r;
      out.release = rest as unknown as ReleaseRules;
      continue;
    } else {
      const { prov: _p, ...rest } = r;
      out.knowledgeNodes[n.id] = rest as OtherKnowledgeNode;
    }
    if (prov) out.provenance[n.id] = provOf(prov);
  }
  return out;
}

/** A pin on the named net to anchor a fact to (e19): the first in id order; undefined for a net with no pins. */
export function netAnchor(project: Project, name: string, netlist?: NetlistResult): string | undefined {
  return context(project, netlist).pinsOfNet(name)[0];
}

/** A member with its net anchored (unchanged when it isn't a net or already has one). */
export function anchored<M extends Member | FactTarget>(project: Project, m: M, netlist?: NetlistResult): M {
  if (m.type !== "net" || m.anchor) return m;
  const anchor = netAnchor(project, m.name, netlist);
  return anchor ? { ...m, anchor } : m;
}

/** A part, pin, net or group as a knowledge `about` entry (`part:<id>` "R4", `net:<id>.<pin>` "VIN", …), e19. */
export function aboutOfTarget(project: Project, target: Member | FactTarget, netlist?: NetlistResult): { subject: string; alias?: string } {
  return about(context(project, netlist), target) as { subject: string; alias?: string };
}

/** For hosts that read nodes beside the facts (agent tools): the shared shape and the doubt rule (e19). */
export { doubtsOf, nodeFromKnowledgeLine, nodeToKnowledgeLine, readKnowledgeFile, writeKnowledgeFile, type KnowledgeNode } from "@zhinu/kb";
/** The knowledge folder by kind (Qixi Q0042): which file a kind is in, one text split into the files. */
export { knowledgeFileOf, splitKnowledgeText } from "@zhinu/kb";

const keysCache = new WeakMap<NetlistResult, ReturnType<typeof pinKeys>>();
const netlistCache = new WeakMap<object, NetlistResult>();

/**
 * A net member's name now (e19 review fix): the net its anchor pin is on, so a net renamed in this session keeps its
 * facts and groups at once (the file already writes the new name; a reopen refreshes the member). Without an anchor,
 * or when the pin is gone, its name as written.
 */
export function netNameOf(project: Project, m: { name: string; anchor?: string | undefined }, netlist?: NetlistResult): string {
  if (!m.anchor) return m.name;
  let nl = netlist ?? netlistCache.get(project.sheets);
  if (!nl) netlistCache.set(project.sheets, (nl = computeNetlist(project)));
  let keys = keysCache.get(nl);
  if (!keys) keysCache.set(nl, (keys = pinKeys(nl)));
  return keys.netOfPin.get(m.anchor) ?? m.name;
}
