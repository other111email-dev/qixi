/**
 * Command engine (D0004): the only way to change a design. The UI, agents
 * (MCP), the CLI and tests all call `dispatch` with an actor and commands.
 *
 * - Every transaction is all-or-nothing, validated (zod), and logged with its
 *   actor, time, reason, and the patches needed to undo it.
 * - Provenance (D0016) is updated as a side effect: created objects get a
 *   provenance record; changed objects get modifiedBy/At, and a verified
 *   object is marked stale.
 * - Undo/redo are transactions too, so the log shows who undid what.
 * - Portable (D0019): time and ids come from the host.
 */
import { CHECK_MARKS } from "./check-marks.ts";
import { anchored, readKnowledge } from "./knowledge-jsonl.ts";
import { writeKnowledgeFile } from "@zhinu/kb";
import { FMEA_KIND, fmeaId, hasJudgement } from "./fmea.ts";
import { fmeaCommands, foldFaultNote } from "./fmea-commands.ts";
import { autoplaceFields } from "./autoplace.ts";
import { showTexts } from "./shown-texts.ts";
import { powerNamesToMove } from "./text-clear.ts";
import { applyPatches, current, type Draft, enablePatches, type Patch, produceWithPatches } from "immer";
import { z } from "zod";
import { computeNetlist, type NetlistResult, sheetInstances } from "./connectivity.ts";
import { type OrientOp, reorient, turnLabel } from "./geometry.ts";
import { busEntryEnd, junctionNeeded, pinPoints, segmentJunctions, tidyJunctions } from "./junctions.ts";
import { followWires, type MovingPoints, movingPointsOf } from "./drag.ts";
import { factBasisNow, membersBasis, targetBasis } from "./enrich.ts";
import { checkTree, Conclusion, DEBUG_SCHEMA_VERSION, DebugTree, Expectation, Fault, hypothesisFor, Hypothesis, When } from "./debug.ts";
import { designHash } from "./debug-sim.ts";
import { DesignDecision, Equation, Expected, type Fact, FactKind, FactTarget, factReading, Member, Probe, probeOf, ProbeSource, ReleaseRules } from "./knowledge.ts";
import { OBJECT_LISTS, PROPOSAL_LISTS, ProposalChange } from "./proposals.ts";
import { busAt, busMembersOf, nearestOnSegment } from "./bus-edit.ts";
import { BUS_ENTRY_SIZE, Label, LibSymbol, Point, type Project, type SymbolInstance, Rotation, SHEET_PIN_ANGLE, SheetDoc, type SheetSide } from "./model.ts";
import { mergeKicad } from "./reimport.ts";
import { placedLibPins, SCHEMATIC_FIELD, viewPinName } from "./symbol-views.ts";
import { firstPageOf, cellPages, nextSheetRef, pageIsEmpty, pageNumber } from "./pages.ts";
import { Anchor, isOrphaned, Overlay, OverlayColor, OverlayKind, Lifetime, ProbeExpected, ProbeInfo, ProbeInstrument, StepMark, stepGroup, stepOfGroup, Walkthrough, WalkthroughStep } from "./overlays.ts";
import { SketchShape, Stroke } from "./sketch.ts";
import { moveSketchShapes } from "./board-sketch.ts";
import { inkSpaceKey } from "./ink-places.ts";
import { simCommands } from "./sim-commands.ts";
import { plotCommands } from "./plot-commands.ts";
import { noteCommands } from "./note-commands.ts";
import { chainCommands } from "./chain-commands.ts";
import { answerCommands } from "./answer-commands.ts";
import { liftSheetText } from "./sheet-notes.ts";
import { bindCommands } from "./library-bind.ts";
import { isPowerFlag } from "./power-nets.ts";
import { flaggedNets } from "./power-flags.ts";
import { applyStyle } from "./style-switch.ts";
import { SymbolStyle } from "./symbol-style.ts";
import { LayoutSettings, PlacedPart } from "./layout.ts";
import { defaultLibraries, keepPartFootprint, normalizeStack, numbersVouched, NumberFor, PartBinding, StackEntry } from "./library-stack.ts";
import { PartFootprint } from "./part-footprint.ts";
import { type Capability, capabilityOf, DEFAULT_ROLE, refusalMessage, type Role, roleAllows } from "./roles.ts";
import { describe } from "./history.ts";
import { applyRevert, plan, snapshots } from "./undo-own.ts";
import { Actor, actorLabel, type HumanActor, isOwnWork, originOf, type Provenance, settleVerification, type VerificationLevel, VerificationHow, verdictEvent } from "./provenance.ts";

enablePatches();

export interface Host {
  /** ISO 8601 timestamp. */
  now(): string;
  /** A new unique id (UUID). */
  newId(): string;
  /** Asked before the project is changed: throws when whoever asked may not any more (Qixi Q0572). */
  still?(): void;
}

export interface CommandCall {
  type: string;
  args: unknown;
}

export interface Transaction {
  seq: number;
  at: string;
  actor: Actor;
  /** "import": a whole design was brought in from a file (not undoable). */
  kind: "do" | "undo" | "redo" | "import";
  /** For undo/redo: the transaction being undone or redone (the original change). */
  target?: number;
  /**
   * For an "undo anyway" (D0362): the later transactions by others it took with it, newest first.
   * In memory only, like the patches: saved history keeps the words (D0022).
   */
  also?: number[];
  why?: string;
  proposalId?: string;
  commands: CommandCall[];
  patches: Patch[];
  inversePatches: Patch[];
}

export interface DispatchOptions {
  why?: string;
  proposalId?: string;
  /**
   * D0491: whether another agent answers in the same chat as this one (the session knows which chat each agent
   * connection works in). An agent may then change and clear the overlays those agents made for the same person, not
   * only its own process's: each chat turn may be its own process (Claude Code), so "own" alone missed earlier turns.
   */
  sameChat?: (other: Actor) => boolean;
}

export interface DispatchResult {
  txn: Transaction;
  /** Ids of objects created by this transaction, in order. */
  created: string[];
}

export class CommandError extends Error {}

/** One change an undo or redo acted on (D0362): whose, and in words. */
export interface Undone {
  seq: number;
  actor: Actor;
  changes: string[];
}

export interface UndoResult extends DispatchResult {
  /** The actor's own change first, then anything taken with it ("anyway"). */
  undone: Undone[];
}

/** Undo or redo refused: later changes by others sit on this one (D0362). `anyway` takes them too. */
export class UndoRefused extends CommandError {
  kind: "undo" | "redo";
  own: Undone;
  blocking: Undone[];
  constructor(kind: "undo" | "redo", own: Undone, blocking: Undone[]) {
    super(refusalText(kind, own, blocking));
    this.kind = kind;
    this.own = own;
    this.blocking = blocking;
  }
}

/** Who, in a short note: a person by name, a Claude model as "Claude", another model by its id. */
export function shortActor(a: Actor, me?: Actor): string {
  if (me && actorKey(a) === actorKey(me)) return "you";
  if (a.kind === "human") return a.id;
  return /^claude/i.test(a.model) ? "Claude" : a.model;
}

/**
 * The actor's own undo stack is keyed by this (D0362): a person by id, an agent by its session id and whom it works for
 * (batch 43 rs: another person's agent that connects later under the same id isn't it).
 */
export function actorKey(a: Actor): string {
  return a.kind === "human" ? `h:${a.id}` : `a:${a.id}${a.onBehalfOf ? `\n${a.onBehalfOf}` : ""}`;
}

const changesText = (u: Undone) => u.changes.join("; ") || "a change";

function refusalText(kind: "undo" | "redo", own: Undone, blocking: Undone[]): string {
  const who = [...new Set(blocking.map((b) => shortActor(b.actor, own.actor)))].join(" and ");
  return `Can't ${kind} ${changesText(own)}: ${who} ${who === "you" ? "have" : "has"} since ${blocking.map(changesText).join("; ")}. Drop ${blocking.length === 1 ? "that change" : "those changes"} first, or ${kind} anyway (takes ${blocking.length === 1 ? "both" : "all of them"} in one step).`;
}

/** The note after an undo or redo (D0362): "Undid: moved R3 (you)", for `me`. */
export function undoNote(kind: "undo" | "redo", undone: readonly Undone[], me?: Actor): string {
  const verb = kind === "undo" ? "Undid" : "Redid";
  return `${verb}: ${undone.map((u) => `${changesText(u)} (${shortActor(u.actor, me)})`).join(", and with it ")}`;
}

/** The actor's role doesn't allow this command (D0069). */
export class RoleError extends CommandError {
  role: Role;
  capability: Capability;
  constructor(role: Role, type: string, capability: Capability) {
    super(refusalMessage(role, type, capability));
    this.role = role;
    this.capability = capability;
  }
}

/** Refuse a command the actor's role doesn't allow (D0069). */
function checkRole(actor: Actor, type: string, declared?: Capability): void {
  const role = actor.role ?? DEFAULT_ROLE;
  const cap = capabilityOf(type, declared);
  if (!roleAllows(role, cap)) throw new RoleError(role, type, cap);
}

interface Ctx {
  actor: Actor;
  now: string;
  txn: number;
  why?: string;
  newId(): string;
  created(uuid: string): void;
  touched(uuid: string): void;
  /** Where a created object's content comes from (provenance `source`, D0016), e.g. a simulation run. */
  sourced?(uuid: string, source: NonNullable<Provenance["source"]>): void;
  /** DispatchOptions.sameChat (D0491). */
  sameChat?: (other: Actor) => boolean;
}

interface CommandDef<A> {
  args: z.ZodType<A, unknown>;
  /** Only human actors may run this command (D0016; Q0040 keeps it for a person's own say: acknowledge, reconfirm, retire). */
  humanOnly?: boolean;
  /** A verdict on provenance only (Q0040): it doesn't change content, so it doesn't make verifications stale. */
  verdict?: boolean;
  /**
   * Annotation only (overlays, walkthroughs): logged, but not on the design's undo stack.
   * A function decides per call (D0170: a person removing one note can undo it).
   */
  annotation?: boolean | ((args: A, actor: Actor) => boolean);
  /** Capability class for roles (D0069); undeclared = see COMMAND_CAPABILITIES, else "edit_design". */
  capability?: Capability;
  apply(draft: Draft<Project>, args: A, ctx: Ctx): void;
}

// ---------- Finding objects ----------

type Found =
  | { sheet: Draft<SheetDoc>; kind: "symbol"; index: number }
  | { sheet: Draft<SheetDoc>; kind: "wire"; index: number }
  | { sheet: Draft<SheetDoc>; kind: "label"; index: number }
  | { sheet: Draft<SheetDoc>; kind: "bus"; index: number }
  | { sheet: Draft<SheetDoc>; kind: "busEntry"; index: number };

function find(draft: Draft<Project>, uuid: string): Found {
  for (const sheet of Object.values(draft.sheets)) {
    for (const [kind, list] of OBJECT_LISTS) {
      const i = (sheet[list] as { uuid?: string }[]).findIndex((o) => o.uuid === uuid);
      if (i >= 0) return { sheet, kind, index: i } as Found;
    }
  }
  throw new CommandError(`No object with id ${uuid}`);
}

/** The points of an object that move with it: a part's anchor, a label's spot, both ends of a wire or bus, a bus entry's start. */
function objectPoints(f: Found): Draft<Point>[] {
  switch (f.kind) {
    case "label": return [f.sheet.labels[f.index]!.at];
    case "wire": return [f.sheet.wires[f.index]!.a, f.sheet.wires[f.index]!.b];
    case "bus": return [f.sheet.buses[f.index]!.a, f.sheet.buses[f.index]!.b];
    case "busEntry": return [f.sheet.busEntries[f.index]!.at];
    case "symbol": return [f.sheet.symbols[f.index]!.at];
  }
}

const Size45 = z.object({ x: z.number(), y: z.number() }).refine((s) => s.x !== 0 || s.y !== 0, "A bus entry needs a size");

function symbolAt(draft: Draft<Project>, uuid: string) {
  const f = find(draft, uuid);
  if (f.kind !== "symbol") throw new CommandError(`${uuid} is a ${f.kind}, not a symbol`);
  return f.sheet.symbols[f.index]!;
}

/** Place an auto-placed part's fields again after it turned (D0048). */
function replaceFields(draft: Draft<Project>, s: Draft<Project>["sheets"][string]["symbols"][number]) {
  if (!s.fieldsAutoplaced) return;
  const lib = Object.values(draft.sheets).find((d) => d.symbols.includes(s))?.libSymbols[s.libId];
  if (lib) s.fieldStyles = autoplaceFields(lib as LibSymbol, s as never);
}

/** Edits after which a power symbol's net name may have to step aside (D0584): drawing and moving, never an import. */
const MAKES_ROOM: ReadonlySet<string> = new Set([
  "symbol.place", "libraries.place", "symbol.move", "symbol.transform", "symbol.rotate", "symbol.mirror", "symbol.autoplaceFields", "symbol.showTexts",
  "objects.move", "objects.drag", "objects.rotate", "wire.add", "bus.add", "busEntry.add", "bus.unfold", "label.add", "label.move", "label.transform", "sheet.add",
]);
/** Part of the same step, so one undo takes both back; the symbol isn't marked as changed by this person (only its text stepped aside). */
function clearPowerNames(before: Project, draft: Draft<Project>, list: readonly CommandCall[]): void {
  const room = list.filter((c) => MAKES_ROOM.has(c.type));
  if (!room.length) return;
  const again = new Set(room.flatMap((c) => (c.type === "symbol.autoplaceFields" ? [(c.args as { uuid: string }).uuid] : [])));
  const now = current(draft.sheets) as Project["sheets"];
  for (const [file, doc] of Object.entries(now)) {
    if (doc === before.sheets[file]) continue;
    for (const m of powerNamesToMove(before.sheets[file], doc, again)) draft.sheets[file]!.symbols[m.index]!.fieldStyles = m.fieldStyles;
  }
}

/**
 * Strokes as stored (D0128): `by` is whoever sent them (it can't be claimed), and a stroke anchored
 * to a part or pin remembers where the part is now, so it can follow the part later.
 */
function stampStrokes(d: Draft<Project>, strokes: Stroke[], actor: Actor): Stroke[] {
  const by = actor.kind === "human" ? { kind: "human" as const, id: actor.id } : { kind: "agent" as const, id: actor.id, model: actor.model };
  return strokes.map((st) => {
    const out: Stroke = { ...st, by };
    const to = st.anchor?.to;
    if (to && to.type !== "net") {
      const sym = Object.values(d.sheets).flatMap((doc) => doc.symbols).find((x) => x.uuid === to.id);
      if (!sym) throw new CommandError(`Stroke ${st.id}: no part ${to.id} to anchor to`);
      out.anchor = { to, at: st.anchor!.at ?? { x: sym.at.x, y: sym.at.y } };
    }
    return out;
  });
}

function sketchOf(draft: Draft<Project>, id: string): Draft<Project>["sketches"][string] {
  const k = draft.sketches[id];
  if (!k) throw new CommandError(`No sketch ${id}`);
  return k;
}

/**
 * A new sheet's file: a plain path below the cell. Exports write a file by this name, so `../../x.kicad_sch` wrote one
 * anywhere on the computer (batch 43 rs). Sheets that came with a KiCad project keep whatever they were called.
 */
function newSheetFile(file: string): string {
  const parts = file.split("/");
  // eslint-disable-next-line no-control-regex
  if (/[\\:\u0000-\u001f]/.test(file) || parts.some((p) => p === "" || p === "." || p === "..")) throw new CommandError(`${JSON.stringify(file)} can't be a sheet file: give a name like power.kicad_sch, or a folder and a name`);
  return file;
}

function sheetOf(draft: Draft<Project>, file: string): Draft<SheetDoc> {
  const s = draft.sheets[file];
  if (!s) throw new CommandError(`No sheet ${file}`);
  return s;
}

const Uuid = z.string().min(1);

/** Same actor: same kind and id (agents: also the same model, and not another person's). */
function sameActor(a: Actor, b: Actor): boolean {
  return a.kind === b.kind && a.id === b.id && (a.kind === "human" || (b.kind === "agent" && a.model === b.model && (!a.onBehalfOf || !b.onBehalfOf || a.onBehalfOf === b.onBehalfOf)));
}

function isOwn(d: Draft<Project>, uuid: string, actor: Actor): boolean {
  const p = d.provenance[uuid];
  return !!p && sameActor(p.createdBy as Actor, actor);
}

/**
 * Whether an agent may change or clear an overlay (D0491, amending D0067's "agents only their own"): its own, or one an
 * agent made for the same person in the same chat (`ctx.sameChat`), across turns and processes. A person's overlays,
 * and other chats' agents', stay theirs. People may change any.
 */
export function mayChangeOverlay(createdBy: Actor | undefined, actor: Actor, sameChat?: (other: Actor) => boolean): boolean {
  if (actor.kind === "human") return true;
  if (!createdBy) return false;
  if (sameActor(createdBy, actor)) return true;
  return createdBy.kind === "agent" && !!actor.onBehalfOf && createdBy.onBehalfOf === actor.onBehalfOf && !!sameChat?.(createdBy);
}
const mayChange = (d: Draft<Project>, uuid: string, ctx: Ctx) => mayChangeOverlay(d.provenance[uuid]?.createdBy as Actor | undefined, ctx.actor, ctx.sameChat);

/** An overlay the actor may change: humans may change any; agents their own and their chat's (D0491). */
function ownOverlay(d: Draft<Project>, uuid: string, ctx: Ctx) {
  const o = d.overlays[uuid];
  if (!o) throw new CommandError(`No overlay ${uuid}`);
  if (!mayChange(d, uuid, ctx)) throw new CommandError("Agents can only change overlays they or their chat's agents made");
  return o;
}

/**
 * An agent removing its person's own overlays, because the person asked (D0491: "clear everything"): only with the
 * person's words, recorded as the reason. Returns whether the overlay may go.
 */
function personAsked(d: Draft<Project>, uuid: string, ctx: Ctx, quote: string | undefined): boolean {
  if (ctx.actor.kind === "human" || !quote?.trim()) return false;
  const by = d.provenance[uuid]?.createdBy as Actor | undefined;
  return by?.kind === "human" && !!ctx.actor.onBehalfOf && by.id === ctx.actor.onBehalfOf;
}

/** Remove probe overlays (one pair, or all): agents their own and their chat's (D0491); the person's only when asked (`quote`). */
function clearProbes(d: Draft<Project>, ctx: Ctx, pairId: string | undefined, quote?: string) {
  for (const o of Object.values(d.overlays)) {
    if (o.kind !== "probe" || (pairId !== undefined && o.probe?.pairId !== pairId)) continue;
    if (!mayChange(d, o.uuid, ctx) && !personAsked(d, o.uuid, ctx, quote)) continue;
    delete d.overlays[o.uuid];
    ctx.touched(o.uuid);
  }
}

/**
 * Remove the marks of step cards (e9, D0493): every plan's, or one's. A person removes any; an agent those it may
 * change (its chat's, D0491) and those its person showed by pressing Where to probe (they are the steps' marks, not
 * the person's own pills); another chat's steps stay.
 */
function clearSteps(d: Draft<Project>, ctx: Ctx, plan: string | undefined) {
  for (const o of Object.values(d.overlays)) {
    const g = stepOfGroup(o.group);
    if (!g || (plan !== undefined && g.plan !== plan)) continue;
    const by = d.provenance[o.uuid]?.createdBy as Actor | undefined;
    if (ctx.actor.kind !== "human" && !mayChange(d, o.uuid, ctx) && !(by?.kind === "human" && by.id === ctx.actor.onBehalfOf)) continue;
    delete d.overlays[o.uuid];
    ctx.touched(o.uuid);
  }
}

/** A fact the actor may change: humans may change any; agents only their own. */
function ownFact(d: Draft<Project>, uuid: string, ctx: Ctx) {
  const f = d.knowledge[uuid];
  if (!f) throw new CommandError(`No fact ${uuid}`);
  if (ctx.actor.kind !== "human" && !isOwn(d, uuid, ctx.actor)) throw new CommandError("Agents can only change their own facts");
  return f;
}

/** One netlist per transaction draft, for fact snapshots (computing it per fact would be slow on big designs). */
const netCache = new WeakMap<object, NetlistResult>();
function draftNetlist(d: Draft<Project>): NetlistResult {
  let n = netCache.get(d);
  if (!n) netCache.set(d, (n = computeNetlist(d as Project)));
  return n;
}

const FactArgs = z.object({
  target: FactTarget,
  kind: FactKind,
  text: z.string().min(1),
  expected: Expected.optional(),
  /** For kind "probe" (Qixi Q0042): what to measure and its source; or give `expected` and `source`. */
  probe: Probe.optional(),
  /** Where a probe's value comes from (a run and its .meas, a capture); with `expected` (Qixi Q0042). */
  source: ProbeSource.optional(),
  equation: Equation.optional(),
  block: z.string().optional(),
  sources: z.array(z.string()).default([]),
  /** Precedence topic (D0086): a member's own fact on the same topic replaces an inherited one. */
  topic: z.string().min(1).optional(),
  /** For kind "decision" (PLAN §3.6). */
  decision: DesignDecision.optional(),
  /** Decision facts behind this one (uuids). */
  because: z.array(z.string()).default([]),
});

/** A fact or a group, for re-confirm / retire / suggest (D0086). */
function factOrGroup(d: Draft<Project>, uuid: string) {
  const f = d.knowledge[uuid];
  const g = d.groups[uuid];
  if (!f && !g) throw new CommandError(`No fact or group ${uuid}`);
  return { f, g };
}

// ---------- Debug trees (D0068) ----------

function debugOf(d: Draft<Project>) {
  return (d.debug ??= { trees: {}, runs: {} });
}

function treeAt(d: Draft<Project>, uuid: string) {
  const t = debugOf(d).trees[uuid];
  if (!t) throw new CommandError(`No debug tree ${uuid}`);
  return t;
}

/** Who made a reading or finding: a person, or the person an agent records it for. */
function personOf(ctx: Ctx, by: string | undefined): { by: string; recordedBy?: string } {
  if (ctx.actor.kind === "human") return { by: ctx.actor.id };
  const who = by ?? ctx.actor.onBehalfOf;
  if (!who) throw new CommandError("Readings and findings are a person's: say who measured (by), or act on someone's behalf");
  return { by: who, recordedBy: `${ctx.actor.model} (${ctx.actor.id})` };
}

type RawNode = Record<string, unknown> & { branches?: Record<string, unknown>[] };

/** New branches get fresh ids (provenance keys, so unique across trees); `keep` are ids that already exist. */
function withBranchIds(nodes: RawNode[], keep: Set<string>, ctx: Ctx): { nodes: RawNode[]; created: string[] } {
  const created: string[] = [];
  const out = nodes.map((n) => ({
    ...n,
    branches: (n.branches ?? []).map((b) => {
      if (typeof b["id"] === "string" && keep.has(b["id"])) return b;
      const id = ctx.newId();
      created.push(id);
      return { ...b, id };
    }),
  }));
  return { nodes: out, created };
}

function parseTree(raw: unknown): DebugTree {
  const r = DebugTree.safeParse(raw);
  if (!r.success) throw new CommandError(`Invalid debug tree: ${r.error.message}`);
  const errs = checkTree(r.data);
  if (errs.length) throw new CommandError(`Debug tree doesn't hold together: ${errs.join("; ")}`);
  return r.data;
}

const ReadingArgs = z.object({
  tree: Uuid,
  node: z.string().min(1),
  value: z.union([z.number(), z.string().min(1)]),
  unit: z.string().optional(),
  /** Run to add to; default: the tree's latest open run, or a new one. */
  run: z.string().optional(),
  newRun: z.boolean().default(false),
  /** Unit serial / traveler id (D0070). */
  serial: z.string().optional(),
  /** The person who measured (agents recording a technician's reading). */
  by: z.string().optional(),
});

const FindingArgs = z.object({
  tree: Uuid,
  fault: Fault,
  repaired: z.boolean(),
  run: z.string().optional(),
  by: z.string().optional(),
  note: z.string().optional(),
});

const BranchAddArgs = z.object({
  tree: Uuid,
  node: z.string().min(1),
  when: When,
  next: z.union([z.string(), z.array(z.string()).min(1)]).optional(),
  conclusion: z.string().optional(),
  note: z.string().optional(),
  /** New steps, conclusions and hypotheses the branch leads to. */
  nodes: z.array(z.record(z.string(), z.unknown())).default([]),
  conclusions: z.array(Conclusion).default([]),
  hypotheses: z.array(Hypothesis).default([]),
  /** Expectations to add to the step the branch hangs off, by hypothesis id. */
  expected: z.record(z.string(), Expectation).default({}),
});

// ---------- Commands ----------

/**
 * A verdict on one item (Q0040, superseding D0016's "only humans verify"): people and models verify and dispute; an
 * agent never its own work (`isOwnWork`); `acknowledged` (a bulk approval) stays a person's. The item's level is what
 * the verdicts settle to (`settleVerification`: a person's word is final).
 */
function verifyCommand(level: Exclude<VerificationLevel, "unverified">): CommandDef<{ target: string; note?: string | undefined; how?: VerificationHow | undefined }> {
  return {
    args: z.object({ target: Uuid, note: z.string().optional(), how: VerificationHow.optional() }),
    humanOnly: level === "acknowledged",
    verdict: true,
    apply(d, a, ctx) {
      const p = d.provenance[a.target];
      if (!p) throw new CommandError(`No provenance record for ${a.target}`);
      if (ctx.actor.kind === "agent") {
        if (isOwnWork(p as Provenance, ctx.actor)) throw new CommandError(`An agent never verifies its own work (Q0040): ${ctx.actor.model} made or last changed this; another model or a person checks it`);
        if (level === "disputed" && !a.note?.trim()) throw new CommandError("Say why it's wrong (note)");
      }
      p.verification.history.push(verdictEvent(ctx.actor, level, ctx.now, { note: a.note, how: a.how ?? (ctx.actor.kind === "agent" ? "re-derived" : undefined) }));
      const settled = settleVerification(p.verification);
      p.verification.level = settled.level;
      // "Changed since it was verified" clears only when the verdict that settles the item is this one: a model's
      // verdict on an item a person settled leaves the person's verdict marked stale (fixE, batch 37).
      if (ctx.actor.kind === "human" || settled.settledBy !== "person") p.verification.stale = false;
    },
  };
}

/**
 * An agent records the verdict of the person it acts for, given in conversation
 * (D0031): "I agree with that" in chat. The verdict is the person's (`by`); the
 * agent is only the recorder, and the person's words are kept as evidence.
 */
const RecordVerdictArgs = z.object({
  target: Uuid,
  level: z.enum(["verified", "disputed"]),
  /** The person's own words that give the verdict. */
  quote: z.string().trim().min(2),
  note: z.string().optional(),
});
const recordVerdict: CommandDef<z.output<typeof RecordVerdictArgs>> = {
  args: RecordVerdictArgs,
  annotation: true,
  apply(d, a, ctx) {
    if (ctx.actor.kind !== "agent" || !ctx.actor.onBehalfOf) {
      throw new CommandError("Only an agent acting for a person can record that person's verdict; people use provenance.verify / provenance.dispute");
    }
    const p = d.provenance[a.target];
    if (!p) throw new CommandError(`No provenance record for ${a.target}`);
    p.verification.stale = false;
    p.verification.history.push({
      level: a.level,
      by: ctx.actor.onBehalfOf,
      at: ctx.now,
      recordedBy: `${ctx.actor.model} (${ctx.actor.id})`,
      quote: a.quote,
      ...(a.note ? { note: a.note } : {}),
    });
    p.verification.level = settleVerification(p.verification).level;
  },
};

/**
 * Give every part a designator on every copy of its sheet that lacks one (a sheet newly shown in
 * another place, e.g. behind a symbol, D0166): the next free one with the same prefix.
 */
function annotateNewCopies(d: Draft<Project>): void {
  const taken = new Set<string>();
  for (const inst of sheetInstances(d as Project)) {
    for (const s of d.sheets[inst.file]!.symbols) {
      if (s.annotations.some((x) => x.path === inst.path)) continue;
      const first = s.annotations[0];
      const prefix = (first?.reference ?? s.fields["Reference"] ?? "U").replace(/\d+$|\?$/, "");
      const reference = prefix.startsWith("#") && first ? first.reference : nextReference(d, prefix, taken);
      taken.add(reference);
      s.annotations.push({ path: inst.path, reference, unit: first?.unit ?? s.unit });
      if (s.annotations.length === 1) s.fields["Reference"] = reference;
    }
  }
}

/** Next free designator for a prefix across the whole project, e.g. "R" → "R4". */
function nextReference(d: Draft<Project>, prefix: string, taken: Set<string>): string {
  // Sheet boxes' designators (A1…, D0469) share the namespace: a placed board ("A" prefix) never gets a box's A1.
  for (const sheet of Object.values(d.sheets)) {
    for (const s of sheet.symbols) for (const a of s.annotations) taken.add(a.reference);
    for (const b of sheet.sheets) if (b.ref) taken.add(b.ref);
  }
  for (let n = 1; ; n++) if (!taken.has(`${prefix}${n}`)) return `${prefix}${n}`;
}

const PlaceArgs = z.object({
  sheet: z.string(),
  /** The library definition (hosts load libraries; the core has no file access). */
  libSymbol: LibSymbol,
  /** KiCad text of the definition, kept for export. */
  kicad: z.string().optional(),
  at: Point,
  rotation: Rotation.default(0),
  mirror: z.enum(["x", "y"]).nullable().default(null),
  unit: z.number().int().min(1).default(1),
  /** Designator; if omitted, the next free one is used (one per copy of a reused sheet). */
  reference: z.string().optional(),
  /** Field values overriding the library defaults (e.g. Value "4k7"). */
  fields: z.record(z.string(), z.string()).default({}),
  /**
   * On the board (default) or not: an off-board part (a solenoid, a panel; Qixi Q0023) is placed with KiCad's "Exclude
   * from board" (`(on_board no)`, SCH_SYMBOL::GetExcludedFromBoard, eeschema/sch_symbol.cpp; the board netlist leaves it
   * out, netlist_exporter_xml.cpp makeSymbols `forBoard`). Additive.
   */
  onBoard: z.boolean().optional(),
  /** Texts put by hand on the part this is a copy of (D0584): each one's offset from the part, and how it is justified. */
  texts: z.record(z.string(), z.object({ by: Point, h: z.enum(["left", "center", "right"]), v: z.enum(["top", "center", "bottom"]), angle: z.number() })).optional(),
  /** The maker's footprint, kept with the design (D0556). */
  footprint: PartFootprint.optional(),
  /** A copy of a part whose order numbers were given for another value: still to be checked (D0557). */
  orderFor: z.record(z.string(), NumberFor).optional(),
});

const symbolPlace = {
  args: PlaceArgs,
  apply(d, a, ctx) {
    const sheet = sheetOf(d, a.sheet);
    const lib = a.libSymbol;
    if (a.unit > lib.unitCount) throw new CommandError(`${lib.libId} has ${lib.unitCount} unit(s); can't place unit ${a.unit}`);
    sheet.libSymbols[lib.libId] ??= lib;
    // A window has no KiCad text (zhinu/v3, D0204): placing a part the design already uses takes its text from the sheet that has it.
    const kicadText = a.kicad ?? (sheet.kicad?.libSymbols[lib.libId] ? undefined : Object.values(d.sheets).map((s) => s.kicad?.libSymbols[lib.libId]).find((t) => t !== undefined));
    if (kicadText) {
      sheet.kicad ??= { head: [], libSymbols: {}, items: {}, passthrough: [] };
      sheet.kicad.libSymbols[lib.libId] ??= kicadText;
    }
    const paths = sheetInstances(d as Project).filter((i) => i.file === a.sheet).map((i) => i.path);
    if (paths.length === 0) throw new CommandError(`Sheet ${a.sheet} isn't used anywhere in the design`);
    const prefix = (lib.fields["Reference"] ?? "U").replace(/\?$/, "");
    const taken = new Set<string>();
    const annotations = paths.map((path, i) => {
      const reference = a.reference && i === 0 ? a.reference : nextReference(d, prefix, taken);
      taken.add(reference);
      return { path, reference, unit: a.unit };
    });
    const uuid = ctx.newId();
    sheet.symbols.push({
      uuid,
      libId: lib.libId,
      at: a.at,
      rotation: a.rotation,
      mirror: a.mirror,
      unit: a.unit,
      bodyStyle: 1,
      fields: { ...lib.fields, ...a.fields, Reference: annotations[0]!.reference },
      // Reference above, Value below, others hidden (KiCad's defaults for a new part look similar).
      fieldStyles: Object.fromEntries(
        Object.keys({ ...lib.fields, ...a.fields }).map((name) => {
          // A power symbol shows its net name (its Value), as KiCad's do; its #PWR reference stays hidden (batch 14 item 19).
          const visible = lib.power === "none" ? name === "Reference" || name === "Value" : name === "Value" && !isPowerFlag(lib);
          const dy = name === "Reference" ? -5.08 : name === "Value" ? 5.08 : 0;
          return [name, { at: { x: a.at.x + (visible ? 2.54 : 0), y: a.at.y + dy }, style: { size: 1.27, angle: 0, h: "left" as const, v: "center" as const, hidden: !visible, bold: false, italic: false } }];
        }),
      ),
      inBom: true,
      onBoard: a.onBoard ?? true,
      dnp: false,
      fieldsAutoplaced: true,
      annotations,
    });
    // Fields go beside the part as KiCad places them (D0048).
    const placed = sheet.symbols.at(-1)!;
    placed.fieldStyles = autoplaceFields(lib, placed);
    for (const [name, t] of Object.entries(a.texts ?? {})) {
      const f = Object.hasOwn(placed.fieldStyles, name) ? placed.fieldStyles[name] : undefined;
      if (!f) continue;
      f.at = { x: Math.round((a.at.x + t.by.x) * 1e4) / 1e4, y: Math.round((a.at.y + t.by.y) * 1e4) / 1e4 };
      Object.assign(f.style, { h: t.h, v: t.v, angle: t.angle });
      placed.fieldsAutoplaced = false;
    }
    if (a.footprint) keepPartFootprint((d.libraries ??= defaultLibraries()), a.footprint);
    if (a.orderFor) ((d.libraries ??= defaultLibraries()).orderFor ??= {})[uuid] = a.orderFor;
    ctx.created(uuid);
  },
} satisfies CommandDef<z.output<typeof PlaceArgs>>;


/**
 * A page's smallest and biggest paper side in mm, as KiCad's page settings allow them (include/page_info.h
 * MIN_PAGE_SIZE_MILS 1000 and MAX_PAGE_SIZE_EESCHEMA_MILS 120000; batch 32 review, Y finding 7).
 */
export const PAPER_MIN_MM = 25.4;
export const PAPER_MAX_MM = 3048;

/**
 * Where the sender had each part and label when it picked them up (D0524). Optional: with it, what someone else moved
 * meanwhile goes back there first, so the drop lands where the sender put it and the later of two moves wins, instead
 * of the two offsets adding up.
 */
const From = z.record(z.string(), Point).optional();
function backTo(type: "objects.move" | "objects.drag", d: Draft<Project>, a: { uuids: string[]; from?: Record<string, Point> | undefined }, ctx: Ctx): void {
  if (!a.from) return;
  // Those that went the same way go back together, so the wires between them go with them.
  const groups = new Map<string, { uuids: string[]; delta: Point }>();
  for (const uuid of new Set(a.uuids)) {
    const was = Object.hasOwn(a.from, uuid) ? a.from[uuid] : undefined;
    if (!was) continue;
    const now = objectPoints(find(d, uuid))[0]!;
    const delta = { x: Math.round((was.x - now.x) * 1e4) / 1e4, y: Math.round((was.y - now.y) * 1e4) / 1e4 };
    if (!delta.x && !delta.y) continue;
    const key = `${delta.x},${delta.y}`;
    (groups.get(key) ?? groups.set(key, { uuids: [], delta }).get(key)!).uuids.push(uuid);
  }
  for (const g of groups.values()) commands[type].apply(d, g, ctx);
}

export const commands = {
  "symbol.place": symbolPlace,

  // --- Part libraries (D0206, D0207): the design's library stack and which library cell each part is. ---

  /**
   * Place a library cell: symbol.place with what the host built from the cell (library.ts placeCell:
   * symbol, fields, KiCad text), and the part's binding to that cell, in one step.
   */
  "libraries.place": {
    args: PlaceArgs.extend({ binding: PartBinding.omit({ by: true, at: true }) }),
    apply(d, a, ctx) {
      const { binding, ...place } = a;
      let made: string | undefined;
      symbolPlace.apply(d, place, { ...ctx, created: (u) => { made = u; ctx.created(u); } });
      d.libraries ??= defaultLibraries();
      d.libraries.bindings[made!] = { ...binding, by: actorLabel(ctx.actor), at: ctx.now, ...(ctx.why && !binding.why ? { why: ctx.why } : {}) };
    },
  } satisfies CommandDef<z.output<typeof PlaceArgs> & { binding: Omit<PartBinding, "by" | "at"> }>,

  /** The design's library stack, in priority order, each prefer / fallback / never; the generic library is always in it (added last when left out). */
  "libraries.setStack": {
    args: z.object({ stack: z.array(StackEntry) }),
    apply(d, a) {
      d.libraries ??= defaultLibraries();
      d.libraries.stack = normalizeStack(a.stack);
    },
  } satisfies CommandDef<{ stack: StackEntry[] }>,

  /**
   * Record which library cell a placed part is (D0206 rule 7). Binding a part that was bound to
   * another cell keeps that one as `from` (a generic R bound to a real 0603 part), unless `from` is
   * given. This records the binding only; changing the part's symbol and fields to the new cell's
   * is the host's (D0214).
   */
  "libraries.bind": {
    args: z.object({ uuid: Uuid, binding: PartBinding.omit({ by: true, at: true }) }),
    apply(d, a, ctx) {
      const f = find(d, a.uuid);
      if (f.kind !== "symbol") throw new CommandError(`${a.uuid} isn't a part`);
      d.libraries ??= defaultLibraries();
      const old = d.libraries.bindings[a.uuid];
      const from = a.binding.from ?? (old && (old.library !== a.binding.library || old.cell !== a.binding.cell) ? { library: old.library, cell: old.cell, ...(old.package ? { package: old.package } : {}) } : old?.from);
      d.libraries.bindings[a.uuid] = { ...a.binding, ...(from ? { from } : {}), by: actorLabel(ctx.actor), at: ctx.now };
      numbersVouched(d.libraries, a.uuid, a.binding.gave);
      ctx.touched(a.uuid);
    },
  } satisfies CommandDef<{ uuid: string; binding: Omit<PartBinding, "by" | "at"> }>,

  /**
   * "Powered from outside" on a net (batch 14 item 20, D0332): ERC counts the net as driven, the net's
   * card shows it, the KiCad export writes a PWR_FLAG. Taking it off also removes the net's PWR_FLAG
   * symbols (imported ones aren't drawn, so they'd otherwise keep it powered unseen).
   */
  "net.setPowered": {
    args: z.object({ net: z.string().min(1), powered: z.boolean(), source: z.string().optional(), why: z.string().optional() }),
    apply(d, a, ctx) {
      d.nets ??= {};
      if (a.powered) {
        d.nets[a.net] = { ...(d.nets[a.net] ?? {}), powered: { by: actorLabel(ctx.actor), at: ctx.now, ...(a.why ?? ctx.why ? { why: (a.why ?? ctx.why)! } : {}), ...(a.source ? { source: a.source } : {}) } };
      } else {
        const flags = new Set(flaggedNets(current(d) as Project).get(a.net) ?? []);
        for (const doc of Object.values(d.sheets)) doc.symbols = doc.symbols.filter((s) => !flags.has(s.uuid) || (ctx.touched(s.uuid), false));
        const rest = { ...(d.nets[a.net] ?? {}) };
        delete rest.powered;
        if (Object.keys(rest).length) d.nets[a.net] = rest;
        else delete d.nets[a.net];
        if (!Object.keys(d.nets).length) delete d.nets;
      }
    },
  } satisfies CommandDef<{ net: string; powered: boolean; source?: string; why?: string }>,

  /**
   * The design's symbol style (batch 14 item 19, D0331), and, with `switch`, every placed part of a cell
   * that has that style redrawn in it, in this one undoable step. Wires stay on their pins: a style keeps
   * the cell's pins where they are. `adopt` also turns KiCad parts whose pins match a generic cell exactly
   * (Device:R, power:+5V, …) into that cell (bound, marked inferred); power symbols are set upright
   * (rotation 0, their pin is their origin so nothing moves) with their net name shown. style-switch.ts.
   */
  "libraries.setStyle": {
    args: z.object({ style: SymbolStyle, switch: z.boolean().default(true), adopt: z.boolean().default(false) }),
    apply(d, a, ctx) {
      d.libraries ??= defaultLibraries();
      const style = Object.keys(a.style).length ? a.style : undefined;
      if (style) d.libraries.style = style;
      else delete d.libraries.style;
      if (a.switch || a.adopt) for (const u of applyStyle(d as Project, style ?? {}, { adopt: a.adopt, by: actorLabel(ctx.actor), at: ctx.now })) ctx.touched(u);
    },
  } satisfies CommandDef<{ style: SymbolStyle; switch: boolean; adopt: boolean }>,

  /** Which value a part's order numbers were given for, where they stayed when it changed (D0557); null: checked. */
  "libraries.orderFor": {
    args: z.object({ uuid: Uuid, numbers: z.record(z.string(), NumberFor).nullable() }),
    apply(d, a, ctx) {
      if (find(d, a.uuid).kind !== "symbol") throw new CommandError(`${a.uuid} isn't a part`);
      if (a.numbers) ((d.libraries ??= defaultLibraries()).orderFor ??= {})[a.uuid] = a.numbers;
      else if (d.libraries?.orderFor) delete d.libraries.orderFor[a.uuid];
      ctx.touched(a.uuid);
    },
  } satisfies CommandDef<{ uuid: string; numbers: Record<string, NumberFor> | null }>,

  "libraries.unbind": {
    args: z.object({ uuid: z.string().min(1) }),
    apply(d, a, ctx) {
      if (!d.libraries?.bindings[a.uuid]) throw new CommandError(`${a.uuid} isn't bound to a library cell`);
      delete d.libraries.bindings[a.uuid];
      ctx.touched(a.uuid);
    },
  } satisfies CommandDef<{ uuid: string }>,


  /** Fields move with the symbol (KiCad 9.0.8 sch_symbol.h SCH_SYMBOL::Move). */
  "symbol.move": {
    args: z.object({ uuid: Uuid, at: Point }),
    apply(d, a, ctx) {
      const s = symbolAt(d, a.uuid);
      const dx = a.at.x - s.at.x, dy = a.at.y - s.at.y;
      s.at = a.at;
      for (const f of Object.values(s.fieldStyles)) f.at = { x: f.at.x + dx, y: f.at.y + dy };
      ctx.touched(a.uuid);
    },
  } satisfies CommandDef<{ uuid: string; at: Point }>,

  /**
   * Rotate or mirror a placed symbol as KiCad's R / X / Y hotkeys do (see
   * geometry.ts reorient). Parts whose fields were auto-placed get them placed
   * again (sch_edit_tool.cpp SCH_EDIT_TOOL::Rotate / Mirror → AutoplaceFields,
   * D0048); others keep their field positions.
   */
  "symbol.transform": {
    args: z.object({ uuid: Uuid, op: z.enum(["rotateCCW", "rotateCW", "mirrorX", "mirrorY"]) }),
    apply(d, a, ctx) {
      const s = symbolAt(d, a.uuid);
      Object.assign(s, reorient(s.rotation, s.mirror, a.op));
      replaceFields(d, s);
      ctx.touched(a.uuid);
    },
  } satisfies CommandDef<{ uuid: string; op: OrientOp }>,

  /**
   * Bring edits made in KiCad into the design (D0052): `sheets` is a fresh
   * import of the KiCad files, merged object by object with what was done in
   * Zhinü (reimport.ts). New objects from KiCad are marked imported. One undo step.
   */
  "kicad.reimport": {
    args: z.object({ sheets: z.record(z.string(), SheetDoc), ref: z.string() }),
    apply(d, a, ctx) {
      const before = current(d) as Project;
      const { sheets } = mergeKicad(before, { ...before, sheets: a.sheets });
      d.sheets = sheets as never;
      const known = new Set(Object.keys(before.provenance));
      for (const doc of Object.values(sheets))
        for (const o of [...doc.symbols, ...doc.wires, ...doc.labels, ...doc.buses, ...doc.busEntries] as { uuid?: string }[]) {
          if (!o.uuid || known.has(o.uuid)) continue;
          d.provenance[o.uuid] = { origin: "imported", createdBy: ctx.actor, createdAt: ctx.now, source: { type: "import", ref: a.ref }, verification: { level: "unverified", stale: false, history: [] } } as never;
        }
      // KiCad's text comes in as notes (Qixi Q0026): a note already here (same KiCad uuid) is kept as it is.
      liftSheetText(d as Project, () => ({ origin: "imported", createdBy: ctx.actor, createdAt: ctx.now, source: { type: "import", ref: a.ref }, verification: { level: "unverified", stale: false, history: [] } }) as Provenance);
    },
  } satisfies CommandDef<{ sheets: Record<string, SheetDoc>; ref: string }>,

  /**
   * Place a part's fields beside it now and keep doing so after it turns
   * (KiCad's Autoplace Fields, O: sch_edit_tool.cpp SCH_EDIT_TOOL::AutoplaceFields; D0048).
   */
  "symbol.autoplaceFields": {
    args: z.object({ uuid: Uuid }),
    apply(d, a, ctx) {
      const s = symbolAt(d, a.uuid);
      s.fieldsAutoplaced = true;
      replaceFields(d, s);
      ctx.touched(a.uuid);
    },
  } satisfies CommandDef<{ uuid: string }>,

  /**
   * Move one text of a part (its reference, value or another shown field; a power symbol's net name) to `at`, its anchor
   * on the sheet; the part stays. Its texts are then no longer placed automatically, all of them, as in KiCad 9.0.8
   * (sch_move_tool.cpp SCH_MOVE_TOOL::moveItem: a field moved without its parent sets AUTOPLACE_NONE on the parent);
   * symbol.autoplaceFields is the way back (D0584). `partAt`: where the sender saw the part; when somebody has moved
   * it since, the text goes as far (as `from` of objects.move, D0524).
   */
  "symbol.moveField": {
    args: z.object({ uuid: Uuid, name: z.string().min(1), at: Point, partAt: Point.optional() }),
    apply(d, a, ctx) {
      const s = symbolAt(d, a.uuid);
      const f = Object.hasOwn(s.fieldStyles, a.name) ? s.fieldStyles[a.name] : undefined;
      if (!f) throw new CommandError(`${s.fields["Reference"] ?? a.uuid} has no text ${a.name}`);
      if (f.style.hidden) throw new CommandError(`${s.fields["Reference"] ?? a.uuid}'s ${a.name} isn't shown`);
      const r4 = (v: number) => Math.round(v * 1e4) / 1e4, since = a.partAt ?? s.at;
      f.at = { x: r4(a.at.x + s.at.x - since.x), y: r4(a.at.y + s.at.y - since.y) };
      s.fieldsAutoplaced = false;
      ctx.touched(a.uuid);
    },
  } satisfies CommandDef<{ uuid: string; name: string; at: Point; partAt?: Point | undefined }>,

  /**
   * Show or hide texts of parts on the sheet (D0600): any field they carry ("Value", "Footprint", "MPN", the person's
   * own). A part without the field is left as it is; what a field says never changes.
   */
  "symbol.showTexts": {
    args: z.object({ uuids: z.array(Uuid).min(1), show: z.record(z.string().min(1).max(100), z.boolean()) }),
    apply(d, a, ctx) {
      const want = new Set(a.uuids), found = new Set<string>();
      for (const doc of Object.values(d.sheets)) for (const s of doc.symbols) {
        if (!want.has(s.uuid)) continue;
        found.add(s.uuid);
        const next = JSON.parse(JSON.stringify(current(s))) as SymbolInstance;
        if (!showTexts(next, current(doc).libSymbols[s.libId] as LibSymbol | undefined, a.show)) continue;
        s.fieldStyles = next.fieldStyles;
        ctx.touched(s.uuid);
      }
      const gone = a.uuids.find((u) => !found.has(u));
      if (gone) throw new CommandError(`No part ${gone}`);
    },
  } satisfies CommandDef<{ uuids: string[]; show: Record<string, boolean> }>,

  /**
   * Show a part's connector pins as their contacts on this sheet, or one square each again (D0508: Show contacts /
   * Collapse contacts, Expand all / Collapsed). A view of the part only: what is connected doesn't change.
   */
  "symbol.setExpanded": {
    args: z.object({ uuids: z.array(Uuid).min(1), expanded: z.boolean() }),
    apply(d, a, ctx) {
      for (const id of a.uuids) {
        const s = symbolAt(d, id);
        if (a.expanded) s.expanded = true;
        else delete s.expanded;
        ctx.touched(id);
      }
    },
  } satisfies CommandDef<{ uuids: string[]; expanded: boolean }>,

  "symbol.rotate": {
    args: z.object({ uuid: Uuid, rotation: Rotation }),
    apply(d, a, ctx) {
      const s = symbolAt(d, a.uuid);
      s.rotation = a.rotation;
      replaceFields(d, s);
      ctx.touched(a.uuid);
    },
  } satisfies CommandDef<{ uuid: string; rotation: Rotation }>,

  "symbol.mirror": {
    args: z.object({ uuid: Uuid, mirror: z.enum(["x", "y"]).nullable() }),
    apply(d, a, ctx) {
      const s = symbolAt(d, a.uuid);
      s.mirror = a.mirror;
      replaceFields(d, s);
      ctx.touched(a.uuid);
    },
  } satisfies CommandDef<{ uuid: string; mirror: "x" | "y" | null }>,

  /**
   * Set a field. The designator (Reference) is per sheet copy in KiCad
   * (SCH_SYMBOL::SetRef on the current sheet path): `path` picks the copy,
   * default the first; the Reference field follows the first copy.
   */
  "symbol.setField": {
    args: z.object({ uuid: Uuid, name: z.string().min(1), value: z.string(), path: z.string().optional() }),
    apply(d, a, ctx) {
      const s = symbolAt(d, a.uuid);
      if (a.name === "Reference" && s.annotations.length) {
        const ann = s.annotations.find((x) => x.path === a.path) ?? s.annotations[0]!;
        ann.reference = a.value;
        s.fields["Reference"] = s.annotations[0]!.reference;
      } else s.fields[a.name] = a.value;
      ctx.touched(a.uuid);
    },
  } satisfies CommandDef<{ uuid: string; name: string; value: string; path?: string | undefined }>,

  /**
   * Use this part (part search, D0101): set a symbol's MPN, Manufacturer,
   * Datasheet and distributor part numbers from a search result, in one
   * undoable step. `source` (which APIs, fetched when) stays in the command
   * log, so the history says where the values came from (D0016). Reference,
   * Value and Footprint aren't set this way: they're the designer's choice.
   */
  "symbol.usePart": {
    args: z.object({
      uuid: Uuid,
      fields: z.record(z.string().min(1).max(100), z.string().max(2000)),
      source: z.object({ providers: z.array(z.string()).min(1), fetchedAt: z.string(), url: z.string().optional() }),
    }),
    apply(d, a, ctx) {
      const s = symbolAt(d, a.uuid);
      const names = Object.keys(a.fields);
      if (!names.length) throw new CommandError("symbol.usePart: no fields to set");
      for (const n of names) if (["reference", "value", "footprint"].includes(n.toLowerCase())) throw new CommandError(`symbol.usePart doesn't set ${n}: use symbol.setField`);
      for (const [k, v] of Object.entries(a.fields)) s.fields[k] = v;
      ctx.touched(a.uuid);
    },
  } satisfies CommandDef<{ uuid: string; fields: Record<string, string>; source: { providers: string[]; fetchedAt: string; url?: string | undefined } }>,

  /**
   * Replace a library definition everywhere it is used (D0114): a system's
   * block after its board's connectors changed. `fields` are set on every
   * placed copy (e.g. the new interface hash). Wires stay where they are; pins
   * that moved show as unconnected until rewired.
   */
  "symbol.updateLibrary": {
    args: z.object({ libSymbol: LibSymbol, kicad: z.string().optional(), fields: z.record(z.string(), z.string()).default({}) }),
    apply(d, a, ctx) {
      const id = a.libSymbol.libId;
      let used = 0;
      for (const sheet of Object.values(d.sheets)) {
        if (!sheet.libSymbols[id]) continue;
        sheet.libSymbols[id] = a.libSymbol;
        if (a.kicad && sheet.kicad) sheet.kicad.libSymbols[id] = a.kicad;
        for (const s of sheet.symbols) {
          if (s.libId !== id) continue;
          for (const [k, v] of Object.entries(a.fields)) s.fields[k] = v;
          ctx.touched(s.uuid);
          used++;
        }
      }
      if (!used) throw new CommandError(`No part uses ${id}`);
    },
  } satisfies CommandDef<{ libSymbol: LibSymbol; kicad?: string | undefined; fields: Record<string, string> }>,

  /**
   * Adds junction dots where KiCad would after drawing it: at its ends and where something already ends on it
   * (junctions.ts segmentJunctions; sch_line_wire_bus_tool.cpp finishSegments). Before batch 33 x1 only its
   * ends were checked, so a wire drawn through another wire's end left a T with no dot, which doesn't connect.
   */
  "wire.add": {
    args: z.object({ sheet: z.string(), a: Point, b: Point, junctions: z.boolean().default(true) }),
    apply(d, a, ctx) {
      const uuid = ctx.newId();
      const sheet = sheetOf(d, a.sheet);
      sheet.wires.push({ uuid, a: a.a, b: a.b });
      if (a.junctions) sheet.junctions.push(...segmentJunctions(sheet as SheetDoc, a.a, a.b));
      ctx.created(uuid);
    },
  } satisfies CommandDef<{ sheet: string; a: Point; b: Point; junctions: boolean }>,

  "junction.add": {
    args: z.object({ sheet: z.string(), at: Point }),
    apply(d, a) {
      sheetOf(d, a.sheet).junctions.push(a.at);
    },
  } satisfies CommandDef<{ sheet: string; at: Point }>,

  /** Remove a junction dot (KiCad deletes SCH_JUNCTION items like any other: sch_edit_tool.cpp DoDelete; batch 14, D0328). */
  "junction.remove": {
    args: z.object({ sheet: z.string(), at: Point }),
    apply(d, a) {
      const doc = sheetOf(d, a.sheet);
      const i = doc.junctions.findIndex((j) => Math.abs(j.x - a.at.x) < 1e-6 && Math.abs(j.y - a.at.y) < 1e-6);
      if (i < 0) throw new CommandError(`No junction at (${a.at.x}, ${a.at.y}) on ${a.sheet}`);
      doc.junctions.splice(i, 1);
    },
  } satisfies CommandDef<{ sheet: string; at: Point }>,

  /**
   * A bus wire segment (KiCad's B: sch_line_wire_bus_tool.cpp, LAYER_BUS).
   * Junction dots where it makes a bus T or meets three bus ends (junctions.ts).
   * What it carries comes from the bus labels on it (label.add with a name like
   * D[0..7] or {SDA SCL}; D0089).
   */
  "bus.add": {
    args: z.object({ sheet: z.string(), a: Point, b: Point, junctions: z.boolean().default(true) }),
    apply(d, a, ctx) {
      if (a.a.x === a.b.x && a.a.y === a.b.y) throw new CommandError("A bus segment needs two different ends");
      const uuid = ctx.newId();
      const sheet = sheetOf(d, a.sheet);
      sheet.buses.push({ uuid, a: a.a, b: a.b });
      if (a.junctions) sheet.junctions.push(...segmentJunctions(sheet as SheetDoc, a.a, a.b));
      ctx.created(uuid);
    },
  } satisfies CommandDef<{ sheet: string; a: Point; b: Point; junctions: boolean }>,

  /**
   * A wire-to-bus entry (KiCad's Z, SCH_BUS_WIRE_ENTRY): from `at` on the bus
   * to `at + size`, where the wire attaches. Default 2.54 mm both ways (down
   * and right); KiCad turns it with R and flips the size's signs.
   */
  "busEntry.add": {
    args: z.object({ sheet: z.string(), at: Point, size: Size45.default({ x: BUS_ENTRY_SIZE, y: BUS_ENTRY_SIZE }) }),
    apply(d, a, ctx) {
      const uuid = ctx.newId();
      sheetOf(d, a.sheet).busEntries.push({ uuid, at: a.at, size: a.size });
      ctx.created(uuid);
    },
  } satisfies CommandDef<{ sheet: string; at: Point; size: Point }>,

  /**
   * Break one member out of a bus (KiCad's "Unfold from Bus", C:
   * sch_line_wire_bus_tool.cpp SCH_LINE_WIRE_BUS_TOOL::doUnfoldBus): a bus
   * entry on the bus at the point nearest `at`, a local label with the
   * member's name, and the wire from the entry's end along `wire`. KiCad puts
   * the label where the first wire segment ends (the first click); with no
   * wire, on the entry's end. The member must be one the bus carries (its bus
   * labels), as KiCad's menu offers only those.
   */
  "bus.unfold": {
    args: z.object({
      sheet: z.string(),
      at: Point,
      member: z.string().min(1),
      size: Size45.default({ x: BUS_ENTRY_SIZE, y: BUS_ENTRY_SIZE }),
      wire: z.array(Point).default([]),
      labelAt: Point.optional(),
    }),
    apply(d, a, ctx) {
      const sheet = sheetOf(d, a.sheet);
      const i = busAt(sheet as SheetDoc, a.at, 2.54);
      if (i === undefined) throw new CommandError(`No bus at (${a.at.x}, ${a.at.y}) on ${a.sheet}`);
      const members = busMembersOf(d as Project, sheet as SheetDoc, i);
      if (!members.length) throw new CommandError("This bus has no bus label yet, so it carries nothing to unfold. Label it first, e.g. D[0..7] or {SDA SCL}.");
      if (!members.includes(a.member)) throw new CommandError(`${a.member} isn't on this bus. It carries ${members.slice(0, 12).join(", ")}${members.length > 12 ? ", …" : ""}.`);
      const bus = sheet.buses[i]!;
      const at = nearestOnSegment(a.at, bus.a, bus.b);
      const entry = ctx.newId();
      sheet.busEntries.push({ uuid: entry, at, size: a.size });
      ctx.created(entry);
      const end = busEntryEnd({ at, size: a.size });
      const pts = [end, ...a.wire.filter((p, k, all) => !(p.x === (k ? all[k - 1]! : end).x && p.y === (k ? all[k - 1]! : end).y))];
      const label = ctx.newId();
      sheet.labels.push({ uuid: label, kind: "local", text: a.member, at: a.labelAt ?? pts[1] ?? end, angle: 0, size: 1.27 });
      ctx.created(label);
      const pins = pinPoints(sheet as SheetDoc);
      for (let k = 1; k < pts.length; k++) {
        const uuid = ctx.newId();
        sheet.wires.push({ uuid, a: pts[k - 1]!, b: pts[k]! });
        ctx.created(uuid);
      }
      for (const p of pts) if (junctionNeeded(sheet as SheetDoc, p, pins)) sheet.junctions.push({ x: p.x, y: p.y });
    },
  } satisfies CommandDef<{ sheet: string; at: Point; member: string; size: Point; wire: Point[]; labelAt?: Point | undefined }>,

  /**
   * Add a hierarchical sheet to a parent sheet (D0042): a box pointing at a
   * sheet file, new (created empty) or existing (a reused sheet). Pins are
   * added with sheetPin.add and match hierarchical labels inside by name.
   */
  "sheet.add": {
    args: z.object({ parent: z.string(), name: z.string().min(1), file: z.string().regex(/\.kicad_sch$/), at: Point, size: Point.default({ x: 25.4, y: 20.32 }), uuid: Uuid.optional(), ref: z.string().regex(/^[A-Za-z]+\d+$/).optional() }),
    apply(d, a, ctx) {
      const parent = sheetOf(d, a.parent);
      if (parent.sheets.some((x) => x.name === a.name)) throw new CommandError(`A sheet named "${a.name}" is already on ${a.parent}`);
      // A uuid given by the caller lets one batch add the box and its pins (the image reader's modules, item 23).
      if (a.uuid && Object.values(d.sheets).some((s) => s.sheets.some((x) => x.uuid === a.uuid))) throw new CommandError(`A sheet ${a.uuid} already exists`);
      const target = d.sheets[a.file];
      if (target?.pageOf) throw new CommandError(`${a.file} is page ${target.page ?? 2} of ${target.pageOf}; place ${target.pageOf} (its first page) and every page comes with it`);
      if (!d.sheets[a.file]) {
        newSheetFile(a.file);
        d.sheets[a.file] = { file: a.file, uuid: ctx.newId(), libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } };
      }
      const uuid = a.uuid ?? ctx.newId();
      // Its designator (D0469): the one given, else the next free A<n> on the parent sheet.
      if (a.ref && (parent.sheets.some((x) => x.ref === a.ref) || parent.symbols.some((x) => x.annotations.some((n) => n.reference === a.ref)))) throw new CommandError(`${a.ref} is already used on ${a.parent}`);
      const ref = a.ref ?? nextSheetRef(parent);
      parent.sheets.push({ uuid, name: a.name, file: a.file, ref, pins: [], at: a.at, size: a.size });
      ctx.created(uuid);
    },
  } satisfies CommandDef<{ parent: string; name: string; file: string; at: Point; size: Point; uuid?: string | undefined; ref?: string | undefined }>,

  /**
   * A pin on a sheet's box edge, connecting to the hierarchical label of the same name inside.
   * Left and right pins are offset from the top edge, top and bottom pins from the left edge.
   * Angles as KiCad 9.0.8 stores them (sch_io_kicad_sexpr_parser.cpp parseSchSheetPin reads the
   * `(at x y angle)` of a sheet pin as its side: 0 right, 90 top, 180 left, 270 bottom;
   * sch_sheet_pin.cpp SCH_SHEET_PIN::SetSide puts the pin on that edge of the box).
   */
  "sheetPin.add": {
    args: z.object({ sheet: Uuid, name: z.string().min(1), side: z.enum(["left", "right", "top", "bottom"]), offset: z.number().min(0), shape: z.enum(["input", "output", "bidirectional", "tri_state", "passive"]).default("passive") }),
    apply(d, a, ctx) {
      for (const doc of Object.values(d.sheets)) {
        const sh = doc.sheets.find((x) => x.uuid === a.sheet);
        if (!sh) continue;
        if (sh.pins.some((p) => p.name === a.name)) throw new CommandError(`Sheet ${sh.name} already has a pin ${a.name}`);
        const across = a.side === "top" || a.side === "bottom";
        if (!across && a.offset > sh.size.y) throw new CommandError(`Offset ${a.offset} is below the sheet box (height ${sh.size.y})`);
        if (across && a.offset > sh.size.x) throw new CommandError(`Offset ${a.offset} is past the sheet box's right edge (width ${sh.size.x})`);
        const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
        const at = across ? { x: r4(sh.at.x + a.offset), y: r4(a.side === "top" ? sh.at.y : sh.at.y + sh.size.y) } : { x: r4(a.side === "left" ? sh.at.x : sh.at.x + sh.size.x), y: r4(sh.at.y + a.offset) };
        if (sh.pins.some((p) => Math.abs(p.at.x - at.x) < 1e-4 && Math.abs(p.at.y - at.y) < 1e-4)) throw new CommandError(`Sheet ${sh.name} already has a pin at that spot`);
        sh.pins.push({ name: a.name, at, angle: SHEET_PIN_ANGLE[a.side], shape: a.shape });
        ctx.touched(a.sheet);
        return;
      }
      throw new CommandError(`No sheet ${a.sheet}`);
    },
  } satisfies CommandDef<{ sheet: string; name: string; side: SheetSide; offset: number; shape: string }>,

  /**
   * Add a page to a cell (D0461): a new, empty sheet file that is the next page of the cell whose
   * page `cell` is (any page of it names the cell). Local and hierarchical labels on it join the
   * same names on the cell's other pages, per instance; a hierarchical label on it is a pin of the
   * cell. `file` defaults to "<first page>_p<n>.kicad_sch".
   */
  "page.add": {
    args: z.object({ cell: z.string(), file: z.string().regex(/\.kicad_sch$/, "a sheet file ends in .kicad_sch").optional(), name: z.string().min(1).optional() }),
    apply(d, a, ctx) {
      sheetOf(d, a.cell);
      const first = firstPageOf(d as Project, a.cell);
      const pages = cellPages(d as Project, first);
      const n = Math.max(1, ...pages.map((pg) => pageNumber(pg))) + 1;
      const file = a.file ?? (() => {
        const base = first.replace(/\.kicad_sch$/, "");
        let f = `${base}_p${n}.kicad_sch`;
        for (let k = 2; d.sheets[f]; k++) f = `${base}_p${n}_${k}.kicad_sch`;
        return f;
      })();
      if (d.sheets[file]) throw new CommandError(`${file} already exists`);
      if (a.file) newSheetFile(file);
      const uuid = ctx.newId();
      d.sheets[file] = {
        file, uuid, libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [],
        paper: { ...d.sheets[first]!.paper }, pageOf: first, page: n, ...(a.name ? { pageName: a.name } : {}),
      };
      ctx.created(uuid);
    },
  } satisfies CommandDef<{ cell: string; file?: string | undefined; name?: string | undefined }>,

  /**
   * A page's paper size in mm (batch 32 g11, D0509): a port lands at the original's true scale, so its page
   * takes the original's size (A3, B, a User size). Only the paper changes; nothing on the page moves.
   */
  "page.paper": {
    args: z.object({ file: z.string(), x: z.number().min(PAPER_MIN_MM).max(PAPER_MAX_MM), y: z.number().min(PAPER_MIN_MM).max(PAPER_MAX_MM) }),
    apply(d, a) {
      const doc = sheetOf(d, a.file);
      doc.paper = { x: Math.round(a.x * 100) / 100, y: Math.round(a.y * 100) / 100 };
    },
  } satisfies CommandDef<{ file: string; x: number; y: number }>,

  /** Remove an empty extra page from its cell (D0461); later pages move up a number. A first page can't be removed this way. */
  "page.remove": {
    args: z.object({ file: z.string() }),
    apply(d, a, ctx) {
      const doc = sheetOf(d, a.file);
      if (!doc.pageOf) throw new CommandError(`${a.file} is the first page of its cell, not an extra page`);
      if (!pageIsEmpty(doc as SheetDoc)) throw new CommandError(`Page ${doc.page ?? 2} (${a.file}) isn't empty; move or delete what's on it first`);
      const n = doc.page ?? 2;
      const cell = doc.pageOf;
      delete d.sheets[a.file];
      for (const pg of Object.values(d.sheets)) if (pg.pageOf === cell && (pg.page ?? 2) > n) pg.page = (pg.page ?? 2) - 1;
      ctx.touched(doc.uuid);
    },
  } satisfies CommandDef<{ file: string }>,

  /**
   * Put a schematic behind a symbol (D0166, Cadence's symbol view + schematic view): its
   * `Zhinu_Schematic` field names the sheet file, and each of its pins joins the hierarchical label
   * of the same name inside. A new file is made with one hierarchical label per pin (inputs on the
   * left, the rest on the right); an existing one is used as it is. The symbol stops being a part:
   * out of the BOM and the board (its contents are the parts). Parts inside get a designator on
   * the new copy, as for a sheet box placed again.
   */
  "symbol.linkSchematic": {
    args: z.object({ uuid: Uuid, file: z.string().regex(/\.kicad_sch$/, "a sheet file ends in .kicad_sch") }),
    apply(d, a, ctx) {
      const s = symbolAt(d, a.uuid);
      const doc = Object.values(d.sheets).find((x) => x.symbols.some((y) => y.uuid === a.uuid))!;
      const lib = doc.libSymbols[s.libId];
      if (!lib) throw new CommandError(`${s.fields["Reference"] ?? a.uuid} has no library symbol`);
      if (lib.power !== "none") throw new CommandError("A power symbol can't have a schematic behind it");
      if (a.file === doc.file) throw new CommandError("A symbol can't have its own sheet behind it");
      const target = d.sheets[a.file];
      if (target?.pageOf) throw new CommandError(`${a.file} is page ${target.page ?? 2} of ${target.pageOf}; put ${target.pageOf} (its first page) behind the symbol and every page comes with it`);
      if (!d.sheets[a.file]) {
        newSheetFile(a.file);
        const pins = placedLibPins(lib as LibSymbol, s as SymbolInstance);
        const names = [...new Set(pins.map((p) => viewPinName(p.pin)))];
        const left = names.filter((n) => pins.find((p) => viewPinName(p.pin) === n)!.pin.type === "input");
        const right = names.filter((n) => !left.includes(n));
        const shapeOf = (n: string) => ({ input: "input", output: "output", bidirectional: "bidirectional", tri_state: "tri_state" } as Record<string, string>)[pins.find((p) => viewPinName(p.pin) === n)!.pin.type] ?? "passive";
        d.sheets[a.file] = {
          file: a.file, uuid: ctx.newId(), libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 }, sheets: [],
          labels: [
            ...left.map((text, i) => ({ uuid: ctx.newId(), kind: "hierarchical" as const, text, at: { x: 50.8, y: 50.8 + i * 5.08 }, angle: 180, size: 1.27, shape: shapeOf(text) })),
            ...right.map((text, i) => ({ uuid: ctx.newId(), kind: "hierarchical" as const, text, at: { x: 152.4, y: 50.8 + i * 5.08 }, angle: 0, size: 1.27, shape: shapeOf(text) })),
          ],
        };
        for (const l of d.sheets[a.file]!.labels) ctx.created(l.uuid!);
      }
      s.fields[SCHEMATIC_FIELD] = a.file;
      s.fieldStyles[SCHEMATIC_FIELD] ??= { at: { ...s.at }, style: { size: 1.27, angle: 0, h: "left", v: "center", hidden: true, bold: false, italic: false } };
      s.inBom = false;
      s.onBoard = false;
      if (!sheetInstances(d as Project).some((i) => i.path.endsWith(`/${a.uuid}`))) throw new CommandError(`${a.file} contains this symbol's own sheet, so it can't be behind it`);
      annotateNewCopies(d);
      ctx.touched(a.uuid);
    },
  } satisfies CommandDef<{ uuid: string; file: string }>,

  /** Take the schematic from behind a symbol: it is a plain part again (the sheet file stays in the design). */
  "symbol.unlinkSchematic": {
    args: z.object({ uuid: Uuid }),
    apply(d, a, ctx) {
      const s = symbolAt(d, a.uuid);
      if (!(SCHEMATIC_FIELD in s.fields)) throw new CommandError(`${s.fields["Reference"] ?? a.uuid} has no schematic behind it`);
      delete s.fields[SCHEMATIC_FIELD];
      delete s.fieldStyles[SCHEMATIC_FIELD];
      s.inBom = true;
      s.onBoard = true;
      ctx.touched(a.uuid);
    },
  } satisfies CommandDef<{ uuid: string }>,

  "label.add": {
    args: z.object({ sheet: z.string(), kind: Label.shape.kind, text: z.string().min(1), at: Point, shape: z.enum(["input", "output", "bidirectional", "tri_state", "passive"]).optional(), angle: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).default(0) }),
    apply(d, a, ctx) {
      const uuid = ctx.newId();
      // Global and hierarchical labels have a shape in KiCad; passive unless said.
      sheetOf(d, a.sheet).labels.push({ uuid, kind: a.kind, text: a.text, at: a.at, angle: a.angle, size: 1.27, ...(a.kind !== "local" ? { shape: a.shape ?? "passive" } : {}) });
      ctx.created(uuid);
    },
  } satisfies CommandDef<{ sheet: string; kind: Label["kind"]; text: string; at: Point; shape?: string | undefined; angle: 0 | 90 | 180 | 270 }>,

  "label.move": {
    args: z.object({ uuid: Uuid, at: Point }),
    apply(d, a, ctx) {
      const f = find(d, a.uuid);
      if (f.kind !== "label") throw new CommandError(`${a.uuid} is a ${f.kind}, not a label`);
      f.sheet.labels[f.index]!.at = a.at;
      ctx.touched(a.uuid);
    },
  } satisfies CommandDef<{ uuid: string; at: Point }>,

  /**
   * Turn or flip a label about its own anchor, like KiCad's R / X / Y on one
   * label: the anchor stays on its wire and the label points the other way.
   * Ported from KiCad 9.0.8 sch_label.cpp SPIN_STYLE::RotateCCW / MirrorX /
   * MirrorY and sch_edit_tool.cpp SCH_EDIT_TOOL::Mirror (a lone text item gets
   * MirrorSpinStyle, not a move). `angle` is the direction the label runs from
   * its anchor (0 right, 90 up, 180 left, 270 down).
   */
  "label.transform": {
    args: z.object({ uuid: Uuid, op: z.enum(["rotateCCW", "rotateCW", "mirrorX", "mirrorY"]) }),
    apply(d, a, ctx) {
      const f = find(d, a.uuid);
      if (f.kind !== "label") throw new CommandError(`${a.uuid} is a ${f.kind}, not a label`);
      const l = f.sheet.labels[f.index]!;
      l.angle = turnLabel(l.angle, a.op);
      ctx.touched(a.uuid);
    },
  } satisfies CommandDef<{ uuid: string; op: OrientOp }>,

  /**
   * Drag (KiCad's G): move the objects and keep the wires attached to them. The wires' rule is drag.ts
   * (followWires, after KiCad 9.0.8 sch_move_tool.cpp SCH_MOVE_TOOL::orthoLineDrag), shared with the
   * editor's live preview (e15, D0487). Junction dots are tidied afterwards.
   */
  "objects.drag": {
    args: z.object({ uuids: z.array(Uuid).min(1), delta: Point, from: From }),
    apply(d, a, ctx) {
      backTo("objects.drag", d, a, ctx);
      const ids = new Set(a.uuids);
      // The sheets holding the objects, and their moving points, read before anything moves.
      const sheets = new Map<string, MovingPoints>();
      for (const uuid of a.uuids) {
        const f = find(d, uuid);
        const file = Object.keys(d.sheets).find((k) => d.sheets[k] === f.sheet)!;
        if (!sheets.has(file)) sheets.set(file, movingPointsOf(current(d.sheets[file]!) as SheetDoc, ids));
      }
      // Move the objects themselves (as objects.move).
      commands["objects.move"].apply(d, { uuids: a.uuids, delta: a.delta }, ctx);
      for (const [file, moving] of sheets) {
        const doc = d.sheets[file]!;
        const r = followWires(doc as SheetDoc, ids, moving, a.delta, () => ctx.newId());
        for (const u of r.touched) ctx.touched(u);
        for (const u of r.created) ctx.created(u);
        tidyJunctions(doc as SheetDoc);
      }
    },
  } satisfies CommandDef<{ uuids: string[]; delta: Point; from?: Record<string, Point> | undefined }>,

  /** A no-connect flag on a pin (KiCad's Q), or off again if there is one. */
  "noconnect.toggle": {
    args: z.object({ sheet: z.string(), at: Point }),
    apply(d, a) {
      const doc = sheetOf(d, a.sheet);
      const i = doc.noConnects.findIndex((n) => Math.abs(n.x - a.at.x) < 1e-6 && Math.abs(n.y - a.at.y) < 1e-6);
      if (i >= 0) doc.noConnects.splice(i, 1);
      else doc.noConnects.push(a.at);
    },
  } satisfies CommandDef<{ sheet: string; at: Point }>,

  /** Move several objects (parts with their fields, labels, wires) by the same offset: one undo step. */
  "objects.move": {
    args: z.object({ uuids: z.array(Uuid).min(1), delta: Point, from: From }),
    apply(d, a, ctx) {
      backTo("objects.move", d, a, ctx);
      const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
      const mv = (p: { x: number; y: number }) => ({ x: r4(p.x + a.delta.x), y: r4(p.y + a.delta.y) });
      for (const uuid of a.uuids) {
        const f = find(d, uuid);
        if (f.kind === "symbol") {
          const s = f.sheet.symbols[f.index]!;
          s.at = mv(s.at);
          for (const fs of Object.values(s.fieldStyles)) fs.at = mv(fs.at);
        } else for (const p of objectPoints(f)) Object.assign(p, mv(p));
        ctx.touched(uuid);
      }
      // KiCad tidies junction dots after a move (SchematicCleanUp).
      for (const doc of Object.values(d.sheets)) if (a.uuids.some((u) => OBJECT_LISTS.some(([, list]) => (doc[list] as { uuid?: string }[]).some((o) => o.uuid === u)))) tidyJunctions(doc as SheetDoc);
    },
  } satisfies CommandDef<{ uuids: string[]; delta: Point; from?: Record<string, Point> | undefined }>,

  /**
   * Rotate several objects 90° about a point, as KiCad does for a multi-item
   * selection (sch_edit_tool.cpp SCH_EDIT_TOOL::Rotate; sch_symbol.cpp
   * SCH_SYMBOL::Rotate: the part's anchor turns about the point, its fields
   * move with it, its orientation turns). Labels keep their text direction
   * (KiCad also turns their spin style; not ported yet).
   */
  "objects.rotate": {
    args: z.object({ uuids: z.array(Uuid).min(1), center: Point, ccw: z.boolean().default(true) }),
    apply(d, a, ctx) {
      const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
      // On screen (y down): counter-clockwise maps an offset (dx, dy) to (dy, -dx).
      const rot = (p: { x: number; y: number }) => {
        const dx = p.x - a.center.x, dy = p.y - a.center.y;
        return a.ccw ? { x: r4(a.center.x + dy), y: r4(a.center.y - dx) } : { x: r4(a.center.x - dy), y: r4(a.center.y + dx) };
      };
      for (const uuid of a.uuids) {
        const f = find(d, uuid);
        if (f.kind === "symbol") {
          const s = f.sheet.symbols[f.index]!;
          const to = rot(s.at), dx = to.x - s.at.x, dy = to.y - s.at.y;
          s.at = to;
          for (const fs of Object.values(s.fieldStyles)) fs.at = { x: r4(fs.at.x + dx), y: r4(fs.at.y + dy) };
          Object.assign(s, reorient(s.rotation, s.mirror, a.ccw ? "rotateCCW" : "rotateCW"));
          replaceFields(d, s);
        } else if (f.kind === "busEntry") {
          // The entry turns about the point too (sch_bus_entry.cpp SCH_BUS_ENTRY_BASE::Rotate: position and size).
          const e = f.sheet.busEntries[f.index]!;
          e.at = rot(e.at);
          e.size = a.ccw ? { x: r4(e.size.y), y: r4(-e.size.x) } : { x: r4(-e.size.y), y: r4(e.size.x) };
        } else if (f.kind === "label") {
          // The label spins as it goes round (sch_label.cpp SCH_LABEL_BASE::Rotate → Rotate90).
          const l = f.sheet.labels[f.index]!;
          l.at = rot(l.at);
          l.angle = turnLabel(l.angle, a.ccw ? "rotateCCW" : "rotateCW");
        } else for (const p of objectPoints(f)) Object.assign(p, rot(p));
        ctx.touched(uuid);
      }
    },
  } satisfies CommandDef<{ uuids: string[]; center: Point; ccw: boolean }>,

  "object.delete": {
    args: z.object({ uuid: Uuid }),
    apply(d, a, ctx) {
      // A sub-sheet box (batch 14 items 12, 17; D0328): the box goes, as KiCad's Delete on a sheet symbol does
      // (sch_edit_tool.cpp SCH_EDIT_TOOL::DoDelete removes the SCH_SHEET item); its sheet file stays in the design.
      for (const doc of Object.values(d.sheets)) {
        const i = doc.sheets.findIndex((x) => x.uuid === a.uuid);
        if (i < 0) continue;
        doc.sheets.splice(i, 1);
        ctx.touched(a.uuid);
        return;
      }
      const f = find(d, a.uuid);
      (f.sheet[OBJECT_LISTS.find(([k]) => k === f.kind)![1]] as unknown[]).splice(f.index, 1);
      if (f.kind === "symbol" && d.libraries) {
        delete d.libraries.bindings[a.uuid];
        if (d.libraries.orderFor) delete d.libraries.orderFor[a.uuid];
      }
      if (f.kind === "bus" || f.kind === "busEntry") tidyJunctions(f.sheet as SheetDoc);
      ctx.touched(a.uuid);
    },
  } satisfies CommandDef<{ uuid: string }>,

  // --- Whiteboards (D0142; D0073's sketches, still `sketch.*` commands): on the undo stack like drawing. ---

  /**
   * A new whiteboard, named (names are unique in the design: they're its file name). `id` may come from
   * the drawer (like stroke ids), so the first stroke can go in the same batch; `sheet` ties it to the
   * sheet its blocks are drawn on (D0077, one per sheet); `board` makes it the board's (D0142, drawn
   * over the board view; `mmPerUnit` starts it to scale). `kind` is accepted from format ≤ 15 callers
   * and only means `board` when it is "board" and the design has no board's whiteboard yet.
   */
  "sketch.create": {
    args: z.object({ name: z.string().trim().min(1), kind: z.enum(["schematic", "board", "scratch"]).optional(), id: z.string().min(1).optional(), sheet: z.string().optional(), mmPerUnit: z.number().positive().optional(), board: z.boolean().optional() }),
    apply(d, a, ctx) {
      const id = a.id ?? ctx.newId();
      if (d.sketches[id]) throw new CommandError(`Sketch ${id} already exists`);
      const all = Object.values(d.sketches);
      if (all.some((k) => k.name.toLowerCase() === a.name.toLowerCase())) throw new CommandError(`There is already a whiteboard called "${a.name}"`);
      if (a.sheet !== undefined) {
        const other = all.find((k) => k.sheet === a.sheet);
        if (other) throw new CommandError(`Sheet ${a.sheet} already has a sketch (${other.id})`);
      }
      const board = a.board ?? (a.kind === "board" && !all.some((k) => k.board));
      if (board) for (const k of all) delete k.board;
      d.sketches[id] = { id, name: a.name, strokes: [], shapes: [], ...(a.sheet !== undefined ? { sheet: a.sheet } : {}), ...(a.mmPerUnit !== undefined ? { mmPerUnit: a.mmPerUnit } : {}), ...(board ? { board: true } : {}) };
      ctx.created(id);
    },
  } satisfies CommandDef<{ name: string; kind?: "schematic" | "board" | "scratch" | undefined; id?: string; sheet?: string; mmPerUnit?: number; board?: boolean | undefined }>,

  /** Rename a whiteboard (its file is renamed on the next save); undoable. */
  "sketch.rename": {
    args: z.object({ sketch: z.string(), name: z.string().trim().min(1) }),
    apply(d, a, ctx) {
      const k = sketchOf(d, a.sketch);
      if (Object.values(d.sketches).some((x) => x.id !== k.id && x.name.toLowerCase() === a.name.toLowerCase())) throw new CommandError(`There is already a whiteboard called "${a.name}"`);
      k.name = a.name;
      ctx.touched(a.sketch);
    },
  } satisfies CommandDef<{ sketch: string; name: string }>,

  /** Make a whiteboard the board's (D0142), or not: drawn over the board view and read first by placement. One at a time. */
  "sketch.setBoard": {
    args: z.object({ sketch: z.string(), board: z.boolean().default(true) }),
    apply(d, a, ctx) {
      const k = sketchOf(d, a.sketch);
      for (const x of Object.values(d.sketches)) if (x.board && (x.id !== k.id || !a.board)) (delete x.board, ctx.touched(x.id));
      if (a.board) k.board = true;
      ctx.touched(a.sketch);
    },
  } satisfies CommandDef<{ sketch: string; board: boolean }>,

  "sketch.remove": {
    args: z.object({ sketch: z.string() }),
    apply(d, a, ctx) {
      sketchOf(d, a.sketch);
      delete d.sketches[a.sketch];
      // Its provenance too (batch 36 f2): a board's lives in the design's `prov` lines (schematic.jsonl), and a removed
      // board's would stay there naming nothing. Undo brings it back with the board (the patches hold both).
      delete d.provenance[a.sketch];
      // The ink drawn on the whiteboard goes with it (D0128, D0142).
      for (const o of Object.values(d.overlays)) if (o.ink?.space.type === "scratch" && o.ink.space.page === a.sketch) delete d.overlays[o.uuid];
      ctx.touched(a.sketch);
    },
  } satisfies CommandDef<{ sketch: string }>,

  /** Ink as drawn. Stroke ids come from the drawer (so a page can show them before the server answers); duplicates are refused. */
  "sketch.strokes.add": {
    args: z.object({ sketch: z.string(), strokes: z.array(Stroke).min(1) }),
    apply(d, a, ctx) {
      const k = sketchOf(d, a.sketch);
      const have = new Set(k.strokes.map((x) => x.id));
      for (const st of stampStrokes(d, a.strokes, ctx.actor)) {
        if (have.has(st.id)) throw new CommandError(`Stroke ${st.id} is already in the sketch`);
        k.strokes.push(st);
      }
      ctx.touched(a.sketch);
    },
  } satisfies CommandDef<{ sketch: string; strokes: Stroke[] }>,

  /** Erase strokes; shapes made only of them go too, others just forget them. */
  "sketch.strokes.remove": {
    args: z.object({ sketch: z.string(), ids: z.array(z.string()).min(1) }),
    apply(d, a, ctx) {
      const k = sketchOf(d, a.sketch);
      const gone = new Set(a.ids);
      k.strokes = k.strokes.filter((x) => !gone.has(x.id));
      k.shapes = k.shapes.flatMap((sh) => {
        if (!sh.strokes.length) return [sh];
        const left = sh.strokes.filter((x) => !gone.has(x));
        return left.length ? [{ ...sh, strokes: left }] : [];
      });
      ctx.touched(a.sketch);
    },
  } satisfies CommandDef<{ sketch: string; ids: string[] }>,

  /** Add or replace shapes by id: what the strokes mean, recognised by a model or typed (provenance records which). */
  "sketch.shapes.put": {
    args: z.object({ sketch: z.string(), shapes: z.array(SketchShape).min(1) }),
    apply(d, a, ctx) {
      const k = sketchOf(d, a.sketch);
      for (const sh of a.shapes) {
        if (sh.kind === "link" && !k.shapes.some((x) => x.id === sh.from) && !a.shapes.some((x) => x.id === sh.from)) throw new CommandError(`Link ${sh.id}: no shape ${sh.from}`);
        if (sh.kind === "link" && !k.shapes.some((x) => x.id === sh.to) && !a.shapes.some((x) => x.id === sh.to)) throw new CommandError(`Link ${sh.id}: no shape ${sh.to}`);
        const i = k.shapes.findIndex((x) => x.id === sh.id);
        if (i >= 0) k.shapes[i] = sh;
        else k.shapes.push(sh);
      }
      ctx.touched(a.sketch);
    },
  } satisfies CommandDef<{ sketch: string; shapes: SketchShape[] }>,

  /** Remove shapes (their strokes stay); links to a removed shape go with it. */
  "sketch.shapes.remove": {
    args: z.object({ sketch: z.string(), ids: z.array(z.string()).min(1) }),
    apply(d, a, ctx) {
      const k = sketchOf(d, a.sketch);
      const gone = new Set(a.ids);
      k.shapes = k.shapes.filter((x) => !gone.has(x.id) && !(x.kind === "link" && (gone.has(x.from) || gone.has(x.to))));
      ctx.touched(a.sketch);
    },
  } satisfies CommandDef<{ sketch: string; ids: string[] }>,

  /** Drag shapes by (dx, dy) sketch units, with their ink; connectors slide along the board's edge (D0085, D0077). */
  "sketch.shapes.move": {
    args: z.object({ sketch: z.string(), ids: z.array(z.string()).min(1), dx: z.number(), dy: z.number() }),
    apply(d, a, ctx) {
      const k = sketchOf(d, a.sketch);
      for (const id of a.ids) if (!k.shapes.some((x) => x.id === id)) throw new CommandError(`Sketch ${a.sketch} has no shape ${id}`);
      const r = moveSketchShapes(k, a.ids, a.dx, a.dy);
      k.shapes = r.shapes;
      k.strokes = r.strokes;
      ctx.touched(a.sketch);
    },
  } satisfies CommandDef<{ sketch: string; ids: string[]; dx: number; dy: number }>,

  /** A whiteboard's scale for its board shapes, from one real dimension the person typed. */
  "sketch.scale": {
    args: z.object({ sketch: z.string(), mmPerUnit: z.number().positive() }),
    apply(d, a, ctx) {
      const k = sketchOf(d, a.sketch);
      k.mmPerUnit = a.mmPerUnit;
      ctx.touched(a.sketch);
    },
  } satisfies CommandDef<{ sketch: string; mmPerUnit: number }>,

  /** A review comment on a part, pin, net or place, or a reply in its thread (D0056). Not on the undo stack. */
  "comment.add": {
    args: z.object({ text: z.string().trim().min(1), anchor: Anchor.optional(), replyTo: z.string().optional() }),
    annotation: true,
    apply(d, a, ctx) {
      if (!a.anchor && !a.replyTo) throw new CommandError("A comment needs something it's about (anchor) or a thread to reply to");
      const root = a.replyTo ? d.comments[a.replyTo] : undefined;
      if (a.replyTo && !root) throw new CommandError(`No comment ${a.replyTo}`);
      const uuid = ctx.newId();
      // Replies always join the thread's first comment.
      d.comments[uuid] = { uuid, text: a.text, ...(a.anchor && !root ? { anchor: a.anchor } : {}), ...(root ? { replyTo: root.replyTo ?? root.uuid } : {}) };
      ctx.created(uuid);
    },
  } satisfies CommandDef<{ text: string; anchor?: Anchor | undefined; replyTo?: string | undefined }>,

  /** Mark a comment thread resolved (or open again). An agent does it for its person. */
  "comment.resolve": {
    args: z.object({ uuid: z.string(), resolved: z.boolean().default(true) }),
    annotation: true,
    apply(d, a, ctx) {
      const c = d.comments[a.uuid];
      if (!c) throw new CommandError(`No comment ${a.uuid}`);
      const root = c.replyTo ? d.comments[c.replyTo]! : c;
      const by = ctx.actor.kind === "human" ? ctx.actor.id : `${ctx.actor.onBehalfOf ?? "?"} (via ${ctx.actor.model})`;
      if (a.resolved) root.resolved = { by, at: ctx.now };
      else delete root.resolved;
      ctx.touched(root.uuid);
    },
  } satisfies CommandDef<{ uuid: string; resolved: boolean }>,

  "overlay.add": {
    args: Overlay.omit({ uuid: true }),
    annotation: true,
    apply(d, a, ctx) {
      if ((a.kind === "probe") !== !!a.probe) throw new CommandError("Probe overlays need `probe`, and only probes may have it (D0067)");
      if ((a.kind === "ink") !== !!a.ink) throw new CommandError("Ink overlays need `ink` strokes, and only ink may have them (D0073)");
      if (a.ink?.space.type === "scratch" && !d.sketches[a.ink.space.page]) throw new CommandError(`No whiteboard ${a.ink.space.page}`);
      // Ink on a 3D view is kept in a knowledge base (kb.ink.*, D0224 §5), never in a design: the design format stays v20 (D0227).
      if (a.ink?.space.type === "view") throw new CommandError("Ink on a 3D view is kept in the knowledge base (kb.ink.put), not in a design");
      const uuid = ctx.newId();
      d.overlays[uuid] = { uuid, ...a, ...(a.ink ? { ink: { ...a.ink, strokes: stampStrokes(d, a.ink.strokes, ctx.actor) } } : {}) };
      ctx.created(uuid);
    },
  } satisfies CommandDef<Omit<Overlay, "uuid">>,

  /**
   * Show one step of a step card (e9, D0493): its marks as overlays in the group `step:<plan>:<n>` (so they are
   * pills, D0491), after taking away the step marks shown before (`clearSteps`) and the probes the actor may clear
   * (an agent: its chat's; a person: the agents'; the person's own probes stay). `marks` are this cell's only, their anchors in this cell. One step's
   * probes at a time, on the schematic and the layout alike.
   */
  "step.show": {
    args: z.object({ plan: z.string(), n: z.number().int().positive(), marks: z.array(StepMark), blackOnly: z.array(z.number().int()).default([]), lifetime: Lifetime.default("session") }),
    annotation: true,
    apply(d, a, ctx) {
      clearSteps(d, ctx, undefined);
      for (const o of Object.values(d.overlays)) {
        if (o.kind !== "probe") continue;
        const by = d.provenance[o.uuid]?.createdBy as Actor | undefined;
        if (ctx.actor.kind === "human" ? by?.kind !== "agent" : !mayChange(d, o.uuid, ctx)) continue;
        delete d.overlays[o.uuid];
        ctx.touched(o.uuid);
      }
      const group = stepGroup(a.plan, a.n);
      const add = (o: Omit<Overlay, "uuid">) => {
        const uuid = ctx.newId();
        d.overlays[uuid] = { uuid, ...o };
        ctx.created(uuid);
      };
      for (const [i, m] of a.marks.entries()) {
        if (m.type === "probe") {
          const pairId = ctx.newId();
          // `blackOnly`: the black end of a pair whose red is on another cell (its `red` holds the black end).
          const ends = a.blackOnly.includes(i) ? ([["black", m.red]] as const) : ([["red", m.red], ["black", m.black]] as const);
          for (const [polarity, end] of ends) {
            if (!end) continue;
            const probe: ProbeInfo = { polarity, pairId, instrument: m.instrument, conditions: m.conditions, ...(m.expected ? { expected: m.expected } : {}), ...(m.label ? { note: m.label } : {}), ...(end.board ? { board: end.board } : {}) };
            add({ kind: "probe", anchor: end.anchor, color: "auto", lifetime: a.lifetime, group, probe });
          }
        } else if (m.type === "arrow") add({ kind: "arrow", anchor: m.from.anchor, to: m.to.anchor, color: m.color ?? "auto", lifetime: a.lifetime, group, ...(m.label ? { text: m.label } : {}) });
        else add({ kind: m.type === "circle" ? "region" : "highlight", anchor: m.at.anchor, color: m.color ?? "auto", lifetime: a.lifetime, group, ...(m.label ? { text: m.label } : {}) });
      }
    },
  } satisfies CommandDef<{ plan: string; n: number; marks: StepMark[]; blackOnly: number[]; lifetime: z.infer<typeof Lifetime> }>,

  /** Take a step card's marks away (e9, D0493): one plan's, or every plan's (an agent: its chat's and its person's, `clearSteps`). */
  "step.clear": {
    args: z.object({ plan: z.string().optional() }),
    annotation: true,
    apply(d, a, ctx) {
      clearSteps(d, ctx, a.plan);
    },
  } satisfies CommandDef<{ plan?: string | undefined }>,

  /**
   * Show a red/black probe pair (D0067): two probe overlays sharing a
   * `pairId` and the group `probe:<pairId>`. `replace` (default) first clears
   * the actor's own probes, so an agent shows one measurement at a time.
   */
  "probe.show": {
    args: z.object({
      red: z.object({ anchor: Anchor, board: ProbeInfo.shape.board }),
      black: z.object({ anchor: Anchor, board: ProbeInfo.shape.board }).optional(),
      instrument: ProbeInstrument,
      expected: ProbeExpected.optional(),
      conditions: z.array(z.string()).default([]),
      note: z.string().optional(),
      lifetime: Lifetime.default("session"),
      replace: z.boolean().default(true),
    }),
    annotation: true,
    apply(d, a, ctx) {
      if (a.replace) clearProbes(d, ctx, undefined);
      const pairId = ctx.newId();
      for (const [polarity, end] of [["red", a.red], ["black", a.black]] as const) {
        if (!end) continue;
        const uuid = ctx.newId();
        const probe: ProbeInfo = { polarity, pairId, instrument: a.instrument, conditions: a.conditions, ...(a.expected ? { expected: a.expected } : {}), ...(a.note ? { note: a.note } : {}), ...(end.board ? { board: end.board } : {}) };
        d.overlays[uuid] = { uuid, kind: "probe", anchor: end.anchor, color: "auto", lifetime: a.lifetime, group: `probe:${pairId}`, probe };
        ctx.created(uuid);
      }
    },
  } satisfies CommandDef<{
    red: { anchor: Anchor; board?: ProbeInfo["board"] };
    black?: { anchor: Anchor; board?: ProbeInfo["board"] } | undefined;
    instrument: ProbeInstrument;
    expected?: ProbeExpected | undefined;
    conditions: string[];
    note?: string | undefined;
    lifetime: z.infer<typeof Lifetime>;
    replace: boolean;
  }>,

  /**
   * Remove probes: one pair, or all. Agents clear their own and their chat's (D0491); `person` also takes the
   * person's own probes, which an agent may do only when the person asked, with their words in `quote`.
   */
  "probe.clear": {
    args: z.object({ pairId: z.string().optional(), person: z.boolean().default(false), quote: z.string().optional() }),
    annotation: true,
    apply(d, a, ctx) {
      if (a.person && ctx.actor.kind !== "human" && (!ctx.actor.onBehalfOf || !a.quote?.trim())) throw new CommandError("An agent clears its person's own probes only when they asked, with their words (quote)");
      clearProbes(d, ctx, a.pairId, a.person ? a.quote : undefined);
    },
  } satisfies CommandDef<{ pairId?: string | undefined; person: boolean; quote?: string | undefined }>,

  "overlay.update": {
    args: z.object({
      uuid: Uuid,
      anchor: Anchor.optional(),
      to: Anchor.optional(),
      label: z.string().optional(),
      text: z.string().optional(),
      color: OverlayColor.optional(),
      lifetime: Lifetime.optional(),
      kind: OverlayKind.optional(),
    }),
    annotation: true,
    apply(d, a, ctx) {
      const o = ownOverlay(d, a.uuid, ctx);
      const { uuid: _, ...changes } = a;
      for (const [k, v] of Object.entries(changes)) if (v !== undefined) (o as Record<string, unknown>)[k] = v;
      ctx.touched(a.uuid);
    },
  } satisfies CommandDef<{ uuid: string } & Partial<Omit<Overlay, "uuid" | "group">>>,

  /**
   * Change one stroke of an ink overlay in place (D0175): a text stroke's words, or remove the stroke
   * (an empty text removes it too; the overlay goes with its last stroke). The changed stroke becomes
   * the editor's (`by`); the other strokes and the overlay's creator stay as they were. Not an
   * annotation-only command on purpose: it goes on the design's undo stack, so Undo restores the
   * stroke exactly as it was, its author included (D0175). People may edit anyone's ink; agents only their own.
   */
  "ink.stroke.edit": {
    args: z.object({ uuid: Uuid, id: z.string(), text: z.string().optional(), remove: z.boolean().default(false) }),
    apply(d, a, ctx) {
      const o = ownOverlay(d, a.uuid, ctx);
      if (!o.ink) throw new CommandError(`Overlay ${a.uuid} is not ink`);
      const i = o.ink.strokes.findIndex((s) => s.id === a.id);
      if (i < 0) throw new CommandError(`No stroke ${a.id} in overlay ${a.uuid}`);
      const s = o.ink.strokes[i]!;
      const remove = a.remove || (a.text !== undefined && !a.text.trim());
      if (!remove && a.text === undefined) throw new CommandError("Give `text` or `remove`");
      if (!remove && s.shape !== "text") throw new CommandError(`Stroke ${a.id} is not text`);
      if (remove) {
        o.ink.strokes.splice(i, 1);
        if (!o.ink.strokes.length) delete d.overlays[a.uuid];
      } else {
        const by = ctx.actor.kind === "human" ? { kind: "human" as const, id: ctx.actor.id } : { kind: "agent" as const, id: ctx.actor.id, model: ctx.actor.model };
        o.ink.strokes[i] = { ...s, text: a.text!, by };
      }
      ctx.touched(a.uuid);
    },
  } satisfies CommandDef<{ uuid: string; id: string; text?: string | undefined; remove: boolean }>,

  /** A person's removal is on the undo stack (D0170: the × on a note card, then Ctrl+Z); an agent's isn't. */
  "overlay.remove": {
    args: z.object({ uuid: Uuid }),
    annotation: (_a, actor) => actor.kind !== "human",
    apply(d, a, ctx) {
      ownOverlay(d, a.uuid, ctx);
      delete d.overlays[a.uuid];
      ctx.touched(a.uuid);
    },
  } satisfies CommandDef<{ uuid: string }>,

  /**
   * Remove overlays matching all given filters. Agents only ever clear their own.
   * `orphaned`: only overlays pointing at something that was deleted (D0083).
   */
  "overlay.clear": {
    args: z.object({
      group: z.string().optional(),
      mine: z.boolean().default(false),
      kind: OverlayKind.optional(),
      orphaned: z.boolean().default(false),
      /** Ink in one place only (its inkSpaceKey, e.g. "sheet:/root", "scratch:<id>"). */
      place: z.string().optional(),
      /** Overlays anchored on one page only (its sheet path, the anchor's `path`; batch 33 review: one page's readability marks). */
      page: z.string().optional(),
      /** Ink drawn by agents only (D0128: "clear all agent ink"); a person may clear any agent's. */
      agentInk: z.boolean().default(false),
      /** An agent also takes its person's own overlays, because they asked (D0491): their words in `quote`. */
      person: z.boolean().default(false),
      quote: z.string().optional(),
      /** Only these, each a mark of one of Qixi's own checks whose problem is gone (`resolvedMarks`). */
      resolved: z.array(Uuid).optional(),
    }),
    annotation: true,
    apply(d, a, ctx) {
      if (a.resolved) {
        for (const id of a.resolved) {
          const o = d.overlays[id];
          if (!o || !CHECK_MARKS.has(o.group ?? "") || d.provenance[id]?.createdBy.kind !== "agent") continue;
          delete d.overlays[id];
          ctx.touched(id);
        }
        return;
      }
      // A check's marks are the check's, whichever agent ran it: a new run replaces them all.
      const marksOfCheck = a.group !== undefined && CHECK_MARKS.has(a.group);
      if (a.person && ctx.actor.kind !== "human" && (!ctx.actor.onBehalfOf || !a.quote?.trim())) throw new CommandError("An agent clears its person's own overlays only when they asked, with their words (quote)");
      for (const o of Object.values(d.overlays)) {
        // A person's `mine`: what they made; an agent: its own and its chat's (D0491), and its person's when asked.
        const own = ctx.actor.kind === "human" ? isOwn(d, o.uuid, ctx.actor) : (marksOfCheck && d.provenance[o.uuid]?.createdBy.kind === "agent") || mayChange(d, o.uuid, ctx) || (a.person && personAsked(d, o.uuid, ctx, a.quote));
        if ((a.mine || ctx.actor.kind !== "human") && !own) continue;
        if (a.group !== undefined && o.group !== a.group) continue;
        if (a.kind !== undefined && o.kind !== a.kind) continue;
        if (a.place !== undefined && (!o.ink || inkSpaceKey(o.ink.space) !== a.place)) continue;
        if (a.page !== undefined && (o.anchor as { path?: string }).path !== a.page) continue;
        if (a.agentInk && (o.kind !== "ink" || d.provenance[o.uuid]?.createdBy.kind !== "agent")) continue;
        if (a.orphaned && !isOrphaned(d as Project, o)) continue;
        delete d.overlays[o.uuid];
        ctx.touched(o.uuid);
      }
    },
  } satisfies CommandDef<{ group?: string | undefined; mine: boolean; kind?: OverlayKind | undefined; orphaned: boolean; place?: string | undefined; page?: string | undefined; agentInk: boolean; person: boolean; quote?: string | undefined; resolved?: string[] | undefined }>,

  /** Attach a knowledge fact to a part, pin or net (D0028). Its basis is snapshotted so later changes mark it out of date. */
  "knowledge.add": {
    args: FactArgs,
    annotation: true,
    apply(d, a, ctx) {
      const basis = targetBasis(d as Project, a.target, draftNetlist(d));
      if (basis === "missing") throw new CommandError(`Nothing to attach to: ${JSON.stringify(a.target)}`);
      if (a.kind === "decision" && !a.decision) throw new CommandError('A "decision" fact needs `decision` (title, context, alternatives)');
      for (const id of a.because) if (d.knowledge[id]?.kind !== "decision") throw new CommandError(`because: ${id} is not a decision fact`);
      // A reading to take is a probe (Qixi Q0042): `expected` (the older word) is taken as one. No copied numbers: an
      // agent's value needs a source (probeOf says why when it has none).
      let fact: Record<string, unknown> = { ...a };
      delete fact.source;
      if (a.kind === "expected" || a.kind === "probe") {
        const human = ctx.actor.kind === "human";
        let probe = a.probe;
        if (!probe && a.expected) {
          const r = probeOf(a.expected, { human, id: ctx.actor.id }, a.source);
          if (r.refused) throw new CommandError(r.refused);
          probe = r.probe;
        }
        if (!probe) throw new CommandError("A probe needs what to measure: `probe` (quantity, unit, condition, source) or `expected`");
        if (probe.source?.person && !human) throw new CommandError("Only a person enters a value as their own (source.person); an agent names a run, a capture or the datasheet");
        fact = { ...fact, kind: "probe", probe };
        const reading = factReading({ kind: "probe", probe });
        if (reading) fact.expected = reading;
        else delete fact.expected;
      }
      const uuid = ctx.newId();
      // A net fact is anchored to a pin on the net (e19, Qixi Q0012): it follows the net through renames.
      d.knowledge[uuid] = { uuid, ...(fact as typeof a), target: anchored(d as Project, a.target, draftNetlist(d)), basis, reconfirmed: [] };
      ctx.created(uuid);
    },
  } satisfies CommandDef<z.output<typeof FactArgs>>,

  /**
   * A person says an out-of-date fact or group still holds after the change
   * (D0086): its basis becomes the design as it is now, the old one is kept in
   * `reconfirmed`, and it counts as verified by them (they checked this item).
   * Agents can't: they use knowledge.suggest.
   */
  "knowledge.reconfirm": {
    args: z.object({ target: Uuid, note: z.string().optional() }),
    humanOnly: true,
    annotation: true,
    apply(d, a, ctx) {
      const by = (ctx.actor as HumanActor).id;
      const { f, g } = factOrGroup(d, a.target);
      const now = f ? factBasisNow(d as Project, f as Fact, draftNetlist(d)) : membersBasis(d as Project, g!.members as Member[], draftNetlist(d));
      if (now === "missing") throw new CommandError("What it is about no longer exists; retire or remove it instead");
      const item = (f ?? g)!;
      if (item.basis === now) throw new CommandError("It isn't out of date");
      item.reconfirmed.push({ by, at: ctx.now, from: item.basis, ...(a.note ? { note: a.note } : {}) });
      item.basis = now;
      delete item.suggestion;
      const p = d.provenance[a.target];
      if (p) {
        p.verification.level = "verified";
        p.verification.stale = false;
        p.verification.history.push({ level: "verified", by, at: ctx.now, note: `re-confirmed after a change${a.note ? `: ${a.note}` : ""}` });
      }
      ctx.touched(a.target);
    },
  } satisfies CommandDef<{ target: string; note?: string | undefined }>,

  /** A person retires a fact (D0086): kept for the record, hidden by default, not counted. `restore` brings it back. */
  "knowledge.retire": {
    args: z.object({ target: Uuid, note: z.string().optional(), restore: z.boolean().default(false) }),
    humanOnly: true,
    annotation: true,
    apply(d, a, ctx) {
      const f = d.knowledge[a.target];
      if (!f) throw new CommandError(`No fact ${a.target} (groups are removed, not retired)`);
      if (a.restore) delete f.retired;
      else f.retired = { by: (ctx.actor as HumanActor).id, at: ctx.now, ...(a.note ? { note: a.note } : {}) };
      delete f.suggestion;
      ctx.touched(a.target);
    },
  } satisfies CommandDef<{ target: string; note?: string | undefined; restore: boolean }>,

  /**
   * An agent suggests re-confirming or retiring a fact (or re-confirming a
   * group) (D0086); a person decides in chat (D0137). `clear` takes the
   * suggestion back (its agent) or dismisses it (a person).
   */
  "knowledge.suggest": {
    args: z.object({ target: Uuid, action: z.enum(["reconfirm", "retire", "clear"]), why: z.string().optional() }),
    annotation: true,
    apply(d, a, ctx) {
      const { f, g } = factOrGroup(d, a.target);
      const item = (f ?? g)!;
      if (a.action === "clear") {
        if (!item.suggestion) return;
        if (ctx.actor.kind !== "human" && !item.suggestion.by.endsWith(`(${ctx.actor.id})`)) throw new CommandError("Only a person or the agent that made the suggestion can clear it");
        delete item.suggestion;
      } else {
        if (ctx.actor.kind !== "agent") throw new CommandError("People re-confirm or retire directly (knowledge.reconfirm, knowledge.retire)");
        if (!a.why?.trim()) throw new CommandError("Say why (why)");
        if (g && a.action === "retire") throw new CommandError("Groups can't be retired; suggest re-confirming, or remove your own group");
        item.suggestion = { action: a.action, by: `${ctx.actor.model} (${ctx.actor.id})`, at: ctx.now, why: a.why.trim() };
      }
      // Not ctx.touched: a suggestion doesn't change what the fact says, so its verification stays.
    },
  } satisfies CommandDef<{ target: string; action: "reconfirm" | "retire" | "clear"; why?: string | undefined }>,

  /**
   * Interconnect table (D0126, D0016): verify or dispute one row. The check sticks to the row's content (`hash`);
   * if the net or pin changes, the row is unverified again. Only people verify; agents can only dispute.
   */
  "interconnect.check": {
    args: z.object({ key: z.string().min(1), hash: z.string().min(1), level: z.enum(["verified", "disputed"]), note: z.string().optional() }),
    capability: "review_verify",
    annotation: true,
    apply(d, a, ctx) {
      if (a.level === "verified" && ctx.actor.kind !== "human") throw new CommandError("Only a person can verify an interconnect row; agents can dispute it");
      const ic = (d.interconnect ??= { checks: {} });
      const by = ctx.actor.kind === "human" ? ctx.actor.id : `${ctx.actor.model} (${ctx.actor.id})`;
      const prev = ic.checks[a.key];
      const history = [...(prev?.history ?? []), { level: a.level, by, at: ctx.now, ...(a.note ? { note: a.note } : {}) }];
      ic.checks[a.key] = { level: a.level, by, kind: ctx.actor.kind === "human" ? "human" : "agent", at: ctx.now, ...(a.note ? { note: a.note } : {}), hash: a.hash, history };
    },
  } satisfies CommandDef<{ key: string; hash: string; level: "verified" | "disputed"; note?: string | undefined }>,

  /** Release rules (D0087): critical parts and groups, and whether blockers stop exports. People only. */
  "release.rules.set": {
    // No defaults here: a field left out keeps its current value (zod's partial() would fill in the
    // defaults, so `{ block: true }` used to empty the critical list).
    args: z.object({ critical: ReleaseRules.shape.critical.unwrap().optional(), block: z.boolean().optional() }),
    humanOnly: true,
    annotation: true,
    apply(d, a) {
      const cur = d.release ?? { critical: [], block: false };
      for (const c of a.critical ?? []) {
        if (c.type === "group" ? !d.groups[c.id] : targetBasis(d as Project, c, draftNetlist(d)) === "missing") throw new CommandError(`No ${c.type} ${c.id}`);
      }
      d.release = { critical: a.critical ?? cur.critical, block: a.block ?? cur.block };
    },
  } satisfies CommandDef<Partial<z.output<typeof ReleaseRules>>>,

  /**
   * The board facts the layout rules use (D0093): copper weight, temperature
   * rise, stackup, coating, smallest track and clearance. Knowledge, not
   * circuit: off the undo stack; who set what is in the command log.
   */
  "layout.settings.set": {
    args: LayoutSettings.partial().strict(),
    annotation: true,
    capability: "edit_design",
    apply(d, a) {
      d.layout ??= { placements: {} };
      d.layout.settings = LayoutSettings.parse({ ...(d.layout.settings ?? {}), ...a });
    },
  } satisfies CommandDef<Partial<z.output<typeof LayoutSettings>>>,

  /**
   * A placement proposal for a board sketch (D0094), as planned by plain code
   * (placement.ts) or an agent: every part pending. Replaces the sketch's
   * earlier proposal. Knowledge, not circuit: off the undo stack, with
   * provenance (who proposed it) like D0041's proposals.
   */
  "layout.placement.propose": {
    args: z.object({ sketch: z.string(), parts: z.array(PlacedPart.omit({ status: true, by: true, decidedAt: true, quote: true, recordedBy: true, moved: true })), unplaced: z.array(z.object({ ref: z.string(), why: z.string() })).default([]), warnings: z.array(z.string()).default([]) }),
    annotation: true,
    capability: "edit_design",
    apply(d, a, ctx) {
      const k = d.sketches[a.sketch];
      if (!k) throw new CommandError(`No whiteboard ${a.sketch}`);
      const seen = new Set<string>();
      for (const p of a.parts) {
        if (seen.has(p.ref)) throw new CommandError(`${p.ref} is placed twice`);
        seen.add(p.ref);
      }
      const uuid = ctx.newId();
      d.layout ??= { placements: {} };
      d.layout.placements[a.sketch] = { uuid, sketch: a.sketch, parts: a.parts.map((p) => ({ ...p, status: "pending" as const })), unplaced: a.unplaced, warnings: a.warnings };
      ctx.created(uuid);
    },
  } satisfies CommandDef<{ sketch: string; parts: Omit<z.output<typeof PlacedPart>, "status" | "by" | "decidedAt" | "quote" | "recordedBy" | "moved">[]; unplaced: { ref: string; why: string }[]; warnings: string[] }>,

  /** Keep or drop placed parts (D0094). People decide; an agent records its person's decision with their words, as for proposal.decide. */
  "layout.placement.decide": {
    args: z.object({ sketch: z.string(), refs: z.union([z.literal("all"), z.array(z.string()).min(1)]), decision: z.enum(["accepted", "rejected", "pending"]), quote: z.string().optional() }),
    annotation: true,
    capability: "review_verify",
    apply(d, a, ctx) {
      const pl = d.layout?.placements[a.sketch];
      if (!pl) throw new CommandError(`No placement proposal for board sketch ${a.sketch}`);
      let person: string, recordedBy: string | undefined;
      if (ctx.actor.kind === "human") person = ctx.actor.id;
      else {
        if (!ctx.actor.onBehalfOf || !a.quote?.trim()) throw new CommandError("An agent can only record its person's decision, with their words (quote)");
        person = ctx.actor.onBehalfOf;
        recordedBy = `${ctx.actor.model} (${ctx.actor.id})`;
      }
      const which = a.refs === "all" ? pl.parts.filter((p) => p.status === "pending") : a.refs.map((r) => {
        const p = pl.parts.find((x) => x.ref.toUpperCase() === r.toUpperCase());
        if (!p) throw new CommandError(`${r} isn't in this placement`);
        return p;
      });
      for (const p of which) {
        p.status = a.decision;
        if (a.decision === "pending") {
          delete p.by, delete p.decidedAt, delete p.quote, delete p.recordedBy;
          continue;
        }
        p.by = person;
        p.decidedAt = ctx.now;
        if (a.quote) p.quote = a.quote;
        else delete p.quote;
        if (recordedBy) p.recordedBy = recordedBy;
        else delete p.recordedBy;
      }
    },
  } satisfies CommandDef<{ sketch: string; refs: "all" | string[]; decision: "accepted" | "rejected" | "pending"; quote?: string | undefined }>,

  /**
   * Move or turn a placed part (D0094). A person's move keeps the part (it's
   * their placement now); an agent's move stays pending for the person. The
   * proposed spot is kept in \`moved\`.
   */
  "layout.placement.move": {
    args: z.object({ sketch: z.string(), ref: z.string(), at: Point, rotation: z.number().optional() }),
    annotation: true,
    capability: "edit_design",
    apply(d, a, ctx) {
      const p = d.layout?.placements[a.sketch]?.parts.find((x) => x.ref.toUpperCase() === a.ref.toUpperCase());
      if (!p) throw new CommandError(`${a.ref} isn't in the placement for board sketch ${a.sketch}`);
      p.moved ??= { from: { ...p.at }, rotation: p.rotation };
      p.at = { x: a.at.x, y: a.at.y };
      if (a.rotation !== undefined) p.rotation = ((a.rotation % 360) + 360) % 360;
      if (ctx.actor.kind === "human") Object.assign(p, { status: "accepted", by: ctx.actor.id, decidedAt: ctx.now });
      else {
        p.status = "pending";
        delete p.by, delete p.decidedAt;
      }
      ctx.touched(d.layout!.placements[a.sketch]!.uuid);
    },
  } satisfies CommandDef<{ sketch: string; ref: string; at: Point; rotation?: number | undefined }>,

  "layout.placement.remove": {
    args: z.object({ sketch: z.string() }),
    annotation: true,
    capability: "edit_design",
    apply(d, a) {
      if (!d.layout?.placements[a.sketch]) throw new CommandError(`No placement proposal for board sketch ${a.sketch}`);
      delete d.layout.placements[a.sketch];
    },
  } satisfies CommandDef<{ sketch: string }>,

  /**
   * A knowledge node of another kind in the schematic view's knowledge.jsonl (e19, Qixi Q0012): an observation, a
   * doubt, an attempt, a fault-note, a decision, or any word (the vocabulary is open). `about`: subjects (`part:<id>`,
   * `net:<id>.<pin>`, `instrument:A-0412`, …) or node ids. Nothing is edited into what it is about: a doubt is added,
   * never written into the node it doubts. Kept off the undo stack, like facts.
   */
  "knowledge.node.add": {
    args: z.object({
      kind: z.string().min(1).regex(/^[a-z][a-z0-9-]*$/, "a plain lower-case word"),
      about: z.array(z.object({ subject: z.string().optional(), ref: z.string().optional(), alias: z.string().optional() })).default([]),
      title: z.string().optional(),
      text: z.string().min(1),
      fields: z.record(z.string(), z.unknown()).default({}),
      links: z.array(z.object({ rel: z.string().min(1), to: z.string().min(1) })).default([]),
    }),
    annotation: true,
    apply(d, a, ctx) {
      const reserved = ["id", "kind", "about", "title", "text", "links", "prov", "provenance", "judgedBy", "status", "statusHistory", "basis"];
      const bad = Object.keys(a.fields).filter((k) => reserved.includes(k));
      if (bad.length) throw new CommandError(`fields can't set ${bad.join(", ")}`);
      if (["role", "behaviour", "expected", "probe", "failure", "note", "equation", "group", "walkthrough"].includes(a.kind)) throw new CommandError(`A "${a.kind}" is added with knowledge.add / knowledge.group.create`);
      const uuid = ctx.newId();
      d.knowledgeNodes ??= {};
      d.knowledgeNodes[uuid] = { id: uuid, kind: a.kind, ...(a.about.length ? { about: a.about } : {}), ...(a.title ? { title: a.title } : {}), text: a.text, ...a.fields, ...(a.links.length ? { links: a.links } : {}) };
      ctx.created(uuid);
    },
  } satisfies CommandDef<{ kind: string; about: { subject?: string | undefined; ref?: string | undefined; alias?: string | undefined }[]; title?: string | undefined; text: string; fields: Record<string, unknown>; links: { rel: string; to: string }[] }>,

  /**
   * Restore a knowledge record to an earlier version (Qixi Q0043, batch 38 b6: the wiki's History, "Restore this
   * version"): the record as it was (`node`, from the folder's `knowledge/history/`) replaces the record of that id. A new
   * change in the caller's name; nothing is erased (the history keeps every version). The record's kind can't change.
   */
  "knowledge.node.restore": {
    args: z.object({ node: z.record(z.string(), z.unknown()), from: z.string().optional() }),
    annotation: true,
    apply(d, a, ctx) {
      const id = typeof a.node.id === "string" ? a.node.id : "";
      const kind = typeof a.node.kind === "string" ? a.node.kind : "";
      if (!id || !kind) throw new CommandError("The version to restore has no id or kind");
      const maps = [d.knowledge, d.groups, d.walkthroughs, d.comments, d.knowledgeNodes ?? {}] as Record<string, unknown>[];
      const nowIn = maps.findIndex((m) => m[id] !== undefined);
      const now = nowIn >= 0 ? (maps[nowIn]![id] as { kind?: unknown }) : undefined;
      // Talk is append-only (Q0043, fixK6): a post that is there is never rewritten, by a restore or anyone.
      if (now && (now.kind === "talk" || now.kind === "talk-reply" || kind === "talk" || kind === "talk-reply")) throw new CommandError(`${id} is a Talk post; Talk is never rewritten (reply instead)`);
      if ((nowIn === 0 || nowIn === 4) && typeof now?.kind === "string" && now.kind !== kind) throw new CommandError(`${id} is a ${now.kind} now; a record's kind never changes`);
      // Read the version as the cell's load reads its file (a role is a fact, a group a group, …), so it lands where
      // the record lives now and the cell's save writes it back as one line. Its own `prov` is dropped: who restored it
      // is the provenance (fixK6: a version can't bring in an author or a verdict).
      const { prov: _prov, ...version } = a.node as Record<string, unknown>;
      const read = readKnowledge(writeKnowledgeFile([{ ...version, id, kind } as never]));
      const landsIn = read.knowledge[id] ? 0 : read.groups[id] ? 1 : read.walkthroughs[id] ? 2 : read.comments[id] ? 3 : 4;
      if (nowIn >= 0 && nowIn !== landsIn) throw new CommandError(`${id} is another kind of record now; a record's kind never changes`);
      for (const m of maps) delete m[id];
      if (landsIn === 0) d.knowledge[id] = read.knowledge[id] as never;
      else if (landsIn === 1) d.groups[id] = read.groups[id] as never;
      else if (landsIn === 2) d.walkthroughs[id] = read.walkthroughs[id] as never;
      else if (landsIn === 3) d.comments[id] = read.comments[id] as never;
      else {
        d.knowledgeNodes ??= {};
        d.knowledgeNodes[id] = (read.knowledgeNodes[id] ?? { ...version, id, kind }) as never;
      }
      // A new change in the restorer's name (fixK6): the record's provenance says who restored it, and a verdict on
      // the version it replaces goes stale; a record that was deleted comes back as theirs.
      if (d.provenance[id]) ctx.touched(id);
      else ctx.created(id);
    },
  } satisfies CommandDef<{ node: Record<string, unknown>; from?: string | undefined }>,

  /**
   * Judgement on one FMEA row (e19, Qixi Q0012; since batch 37 H3, Q0039, the row's `failure-mode` node in the cell's
   * knowledge, id `fmea:<row>`; a fault-note of the same row is folded into it): a reasoned row, a check of the row at its
   * basis, a severity of the person's own, a note. Kept through every regeneration; clears the row's out-of-date mark.
   * Who may set which check level is the faults handler's rule.
   */
  "knowledge.faultNote": {
    args: z.object({ row: z.string().min(1), reasoned: z.record(z.string(), z.unknown()).optional(), check: z.object({ basis: z.string(), verification: z.record(z.string(), z.unknown()) }).optional(), severity: z.number().int().min(1).max(10).optional(), text: z.string().optional() }),
    annotation: true,
    apply(d, a, ctx) {
      // Only a person may say a row is verified or acknowledged (D0016; faults.verify checks it too, this holds for any caller).
      const level = (a.check?.verification as { level?: unknown } | undefined)?.level;
      if ((level === "verified" || level === "acknowledged") && ctx.actor.kind !== "human") throw new CommandError(`Only a person can mark a row ${String(level)} (D0016); an agent may dispute it with a reason`);
      d.knowledgeNodes ??= {};
      const id = fmeaId(a.row);
      const was = foldFaultNote(d.knowledgeNodes as Record<string, Record<string, unknown>>, a.row, (x) => ctx.touched(x), d.provenance as never) as Record<string, unknown> | undefined;
      if (was && was.kind !== FMEA_KIND) throw new CommandError(`${id} is a ${String(was.kind)}, not an FMEA row`);
      // A person's judgement (severity, note, reasoned row) is theirs: an agent may dispute it (`check`), not change it
      // (fixE, batch 37; fmea.write has the same rule).
      const changesJudgement = a.severity !== undefined || a.text !== undefined || a.reasoned !== undefined;
      if (was && changesJudgement && ctx.actor.kind !== "human") {
        const p = d.provenance[id];
        if ((p?.modifiedBy?.kind === "human" || typeof was.judgedBy === "string") && hasJudgement(was as never)) throw new CommandError("A person judged this row: an agent may dispute it or add a note of its own with suggest_knowledge, not change theirs");
      }
      const node: Record<string, unknown> = { ...(was ?? { title: a.row, text: `FMEA row ${a.row}.`, mode: a.row.split(".").slice(1).join(".") || a.row }), id, kind: FMEA_KIND, row: a.row };
      if (a.text !== undefined) node.note = a.text;
      if (a.reasoned) node.reasoned = a.reasoned;
      // Whose check it is, is who makes it, whatever the caller says (batch 43 rs: an editor could write someone else's verdict).
      if (a.check) node.check = { ...a.check, verification: { ...a.check.verification, by: ctx.actor.kind === "human" ? ctx.actor.id : ctx.actor.model } };
      if (a.severity !== undefined) node.severity = a.severity;
      if (changesJudgement && ctx.actor.kind === "human") node.judgedBy = ctx.actor.id;
      delete node.outOfDate;
      d.knowledgeNodes[id] = node as never;
      if (was) ctx.touched(id);
      else ctx.created(id);
    },
  } satisfies CommandDef<{ row: string; reasoned?: Record<string, unknown> | undefined; check?: { basis: string; verification: Record<string, unknown> } | undefined; severity?: number | undefined; text?: string | undefined }>,

  /** Supersede or retire a knowledge node (e19: nothing is deleted; each change an event with who, when, why). People only. */
  "knowledge.node.status": {
    args: z.object({ id: z.string(), status: z.enum(["current", "superseded", "retired"]), why: z.string().min(1), by: z.string().optional() }),
    humanOnly: true,
    annotation: true,
    apply(d, a, ctx) {
      const n = d.knowledgeNodes?.[a.id] as Record<string, unknown> | undefined;
      if (!n) throw new CommandError(`No knowledge node ${a.id}`);
      const history = [...((n.statusHistory as unknown[]) ?? []), { status: a.status, by: (ctx.actor as HumanActor).id, at: ctx.now, why: a.why }];
      n.status = a.status;
      n.statusHistory = history;
      if (a.status === "superseded" && a.by) n.links = [...((n.links as unknown[]) ?? []), { rel: "superseded-by", to: a.by }];
      ctx.touched(a.id);
    },
  } satisfies CommandDef<{ id: string; status: "current" | "superseded" | "retired"; why: string; by?: string | undefined }>,

  /** Group parts, pins and nets that form one function (D0030), optionally inside a bigger group (`parent`, D0106). */
  "knowledge.group.create": {
    args: z.object({ name: z.string().min(1), kind: z.string().min(1), description: z.string().optional(), members: z.array(Member).default([]), parent: Uuid.optional() }),
    annotation: true,
    apply(d, a, ctx) {
      if (Object.values(d.groups).some((g) => g.name === a.name)) throw new CommandError(`A group named "${a.name}" already exists`);
      if (a.parent !== undefined && !d.groups[a.parent]) throw new CommandError(`No group ${a.parent}`);
      const basis = membersBasis(d as Project, a.members, draftNetlist(d));
      if (basis === "missing") throw new CommandError("A group member doesn't exist in the design");
      const uuid = ctx.newId();
      d.groups[uuid] = { uuid, ...a, members: a.members.map((m) => anchored(d as Project, m, draftNetlist(d))), basis, reconfirmed: [] };
      if (a.parent === undefined) delete d.groups[uuid].parent;
      ctx.created(uuid);
    },
  } satisfies CommandDef<{ name: string; kind: string; description?: string | undefined; members: z.output<typeof Member>[]; parent?: string | undefined }>,

  /**
   * Put a group inside another group, or take it out (no `parent`) (D0106).
   * Groups form a tree: a group can't end up inside itself. Agents: only their own groups. Undoable.
   */
  "knowledge.group.setParent": {
    args: z.object({ uuid: Uuid, parent: Uuid.optional() }),
    // On the undo stack, unlike other knowledge commands: it reshapes what every member inherits (D0106).
    apply(d, a, ctx) {
      const g = d.groups[a.uuid];
      if (!g) throw new CommandError(`No group ${a.uuid}`);
      if (ctx.actor.kind !== "human" && !isOwn(d, a.uuid, ctx.actor)) throw new CommandError("Agents can only move their own groups");
      if (a.parent !== undefined) {
        if (!d.groups[a.parent]) throw new CommandError(`No group ${a.parent}`);
        for (let p: string | undefined = a.parent, i = 0; p !== undefined && i <= Object.keys(d.groups).length; p = d.groups[p]?.parent, i++) {
          if (p === a.uuid) throw new CommandError(`"${d.groups[a.parent]!.name}" is inside "${g.name}" already: a group can't contain itself`);
        }
        g.parent = a.parent;
      } else delete g.parent;
      ctx.touched(a.uuid);
    },
  } satisfies CommandDef<{ uuid: string; parent?: string | undefined }>,

  /** Remove a group and the facts attached to it. Agents: only their own group, and only if all its facts are theirs too. */
  "knowledge.group.remove": {
    args: z.object({ uuid: Uuid }),
    annotation: true,
    apply(d, a, ctx) {
      if (!d.groups[a.uuid]) throw new CommandError(`No group ${a.uuid}`);
      const facts = Object.values(d.knowledge).filter((f) => f.target.type === "group" && f.target.id === a.uuid);
      if (ctx.actor.kind !== "human" && (!isOwn(d, a.uuid, ctx.actor) || facts.some((f) => !isOwn(d, f.uuid, ctx.actor)))) {
        throw new CommandError("Agents can only remove their own groups, and only when every fact in them is theirs");
      }
      for (const f of facts) {
        delete d.knowledge[f.uuid];
        ctx.touched(f.uuid);
      }
      // Groups inside it move up to its parent, so they keep inheriting from further up (D0106).
      const parent = d.groups[a.uuid]!.parent;
      for (const c of Object.values(d.groups)) {
        if (c.parent !== a.uuid) continue;
        if (parent) c.parent = parent;
        else delete c.parent;
        ctx.touched(c.uuid);
      }
      delete d.groups[a.uuid];
      ctx.touched(a.uuid);
    },
  } satisfies CommandDef<{ uuid: string }>,

  "provenance.recordVerdict": recordVerdict,

  /** The session records an agent's circuit change into its open proposal (D0041). */
  "proposal.record": {
    args: z.object({ proposal: z.string().optional(), title: z.string(), change: ProposalChange.omit({ decision: true }) }),
    annotation: true,
    apply(d, a, ctx) {
      if (ctx.actor.kind !== "agent") throw new CommandError("Proposals are for agents' edits");
      const change = { ...a.change, decision: { status: "pending" as const } };
      const p = a.proposal ? d.proposals[a.proposal] : undefined;
      if (p) {
        if (p.agent !== ctx.actor.id) throw new CommandError("That proposal belongs to another agent");
        p.changes.push(change);
        ctx.touched(p.uuid);
      } else {
        const uuid = ctx.newId();
        d.proposals[uuid] = { uuid, title: a.title, agent: ctx.actor.id, changes: [change] };
        ctx.created(uuid);
      }
    },
  } satisfies CommandDef<{ proposal?: string | undefined; title: string; change: Omit<ProposalChange, "decision"> }>,

  /**
   * Keep or drop changes of a proposal. A person decides; an agent may only
   * record its person's decision with their words (as D0031). Dropping
   * restores the objects as they were before each change (newest first), and
   * refuses if one was changed again since (it would undo that too).
   */
  "proposal.decide": {
    args: z.object({
      proposal: Uuid,
      changes: z.union([z.literal("all"), z.array(z.number().int().min(0))]),
      decision: z.enum(["accepted", "rejected"]),
      quote: z.string().optional(),
    }),
    apply(d, a, ctx) {
      const p = d.proposals[a.proposal];
      if (!p) throw new CommandError(`No proposal ${a.proposal}`);
      let person: string, recordedBy: string | undefined;
      if (ctx.actor.kind === "human") person = ctx.actor.id;
      else {
        if (!ctx.actor.onBehalfOf || !a.quote?.trim()) throw new CommandError("An agent can only record its person's decision, with their words (quote)");
        person = ctx.actor.onBehalfOf;
        recordedBy = `${ctx.actor.model} (${ctx.actor.id})`;
      }
      const idx = a.changes === "all" ? p.changes.map((_, i) => i).filter((i) => p.changes[i]!.decision.status === "pending") : a.changes;
      for (const i of idx) if (!p.changes[i]) throw new CommandError(`No change #${i + 1} in this proposal`);
      const decision = { status: a.decision, by: person, at: ctx.now, ...(a.quote ? { quote: a.quote } : {}), ...(recordedBy ? { recordedBy } : {}) };
      const listOf = (sheet: string, kind: string) => {
        const s = d.sheets[sheet];
        if (!s) throw new CommandError(`No sheet ${sheet}`);
        return s[PROPOSAL_LISTS.find(([k]) => k === kind)![1]] as { uuid?: string }[];
      };
      if (a.decision === "rejected") {
        // Newest first, so later changes to the same objects come off before earlier ones.
        for (const i of [...idx].sort((x, y) => y - x)) {
          const c = p.changes[i]!;
          for (const o of c.objects) {
            const list = listOf(o.sheet, o.kind);
            const at = list.findIndex((x) => x.uuid === o.uuid);
            const now = at >= 0 ? list[at] : null;
            if (JSON.stringify(now ?? null) !== JSON.stringify(o.after ?? null)) {
              throw new CommandError(`${o.kind} ${o.uuid.slice(0, 8)} was changed after change #${i + 1}; dropping it would undo that too. Drop the later changes first, or edit it by hand.`);
            }
          }
          for (const o of c.objects) {
            const list = listOf(o.sheet, o.kind);
            const at = list.findIndex((x) => x.uuid === o.uuid);
            if (o.before === null) list.splice(at, 1);
            else if (at >= 0) list[at] = o.before as never;
            else list.push(o.before as never);
            ctx.touched(o.uuid);
          }
          for (const j of c.junctions) {
            const s = d.sheets[j.sheet];
            if (s && JSON.stringify(s.junctions) === JSON.stringify(j.after)) s.junctions = j.before;
          }
        }
        // A sub-sheet the proposal made and no box points at any more, left empty: its file goes too.
        const used = new Set(Object.values(d.sheets).flatMap((s) => s.sheets.map((x) => x.file)));
        for (const [file, s] of Object.entries(d.sheets)) {
          if (file === d.rootFile || used.has(file) || s.pageOf) continue;
          if (!s.symbols.length && !s.wires.length && !s.labels.length && !s.sheets.length && !s.buses.length && !s.notes.length) delete d.sheets[file];
        }
      } else {
        // Kept: the person vouches for what the agent made (one change: verified; all at once: acknowledged; PLAN §3.5).
        const level = a.changes === "all" && idx.length > 1 ? "acknowledged" : "verified";
        for (const i of idx) {
          for (const o of p.changes[i]!.objects) {
            const prov = d.provenance[o.uuid];
            if (!prov || o.after === null) continue;
            prov.verification.level = level;
            prov.verification.stale = false;
            prov.verification.history.push({ level, by: person, at: ctx.now, note: `kept from proposal "${p.title}"`, ...(recordedBy ? { recordedBy } : {}), ...(a.quote ? { quote: a.quote } : {}) });
          }
        }
      }
      for (const i of idx) p.changes[i]!.decision = decision;
      ctx.touched(p.uuid);
    },
  } satisfies CommandDef<{ proposal: string; changes: "all" | number[]; decision: "accepted" | "rejected"; quote?: string | undefined }>,

  "knowledge.remove": {
    args: z.object({ uuid: Uuid }),
    annotation: true,
    apply(d, a, ctx) {
      ownFact(d, a.uuid, ctx);
      delete d.knowledge[a.uuid];
      ctx.touched(a.uuid);
    },
  } satisfies CommandDef<{ uuid: string }>,

  "walkthrough.create": {
    args: Walkthrough.omit({ uuid: true }),
    annotation: true,
    apply(d, a, ctx) {
      const uuid = ctx.newId();
      d.walkthroughs[uuid] = { uuid, ...a };
      ctx.created(uuid);
    },
  } satisfies CommandDef<{ title: string; kind?: Walkthrough["kind"]; steps: WalkthroughStep[] }>,

  "walkthrough.remove": {
    args: z.object({ uuid: Uuid }),
    annotation: true,
    apply(d, a, ctx) {
      if (!d.walkthroughs[a.uuid]) throw new CommandError(`No walkthrough ${a.uuid}`);
      if (ctx.actor.kind !== "human" && !isOwn(d, a.uuid, ctx.actor)) throw new CommandError("Agents can only remove their own walkthroughs");
      delete d.walkthroughs[a.uuid];
      ctx.touched(a.uuid);
    },
  } satisfies CommandDef<{ uuid: string }>,

  /**
   * Store a debug tree (D0068): new, or replacing one with the same uuid or
   * test id. Agents may only replace their own trees (others extend them with
   * debug.branch.add). Findings already recorded are kept.
   */
  "debug.tree.put": {
    args: z.object({ tree: z.record(z.string(), z.unknown()) }),
    annotation: true,
    apply(d, a, ctx) {
      const dbg = debugOf(d);
      const raw = a.tree as Record<string, unknown> & { nodes?: RawNode[]; symptom?: { testId?: string } };
      const old = (typeof raw["uuid"] === "string" ? dbg.trees[raw["uuid"]] : undefined)
        ?? Object.values(dbg.trees).find((t) => raw.symptom?.testId !== undefined && t.symptom.testId === raw.symptom.testId);
      if (old && ctx.actor.kind !== "human" && !isOwn(d, old.uuid, ctx.actor)) {
        throw new CommandError(`Debug tree ${old.symptom.testId ?? old.uuid} was made by someone else; extend it with debug.branch.add instead`);
      }
      const keep = new Set(old ? old.nodes.flatMap((n) => n.branches.map((b) => b.id)) : []);
      const { nodes, created } = withBranchIds(Array.isArray(raw.nodes) ? raw.nodes : [], keep, ctx);
      const uuid = old?.uuid ?? ctx.newId();
      const tree = parseTree({
        debugSchemaVersion: DEBUG_SCHEMA_VERSION,
        designHash: designHash(d as Project, draftNetlist(d)),
        findings: old?.findings ?? [],
        ...raw,
        uuid,
        nodes,
      });
      dbg.trees[uuid] = tree;
      if (old) ctx.touched(uuid);
      else ctx.created(uuid);
      for (const id of created) ctx.created(id);
    },
  } satisfies CommandDef<{ tree: Record<string, unknown> }>,

  /** Add a branch to a step (D0068), e.g. the path the chat took live when a reading fitted no branch. Starts unverified. */
  "debug.branch.add": {
    args: BranchAddArgs,
    annotation: true,
    apply(d, a, ctx) {
      const t = current(treeAt(d, a.tree)) as DebugTree;
      const node = t.nodes.find((n) => n.id === a.node);
      if (!node) throw new CommandError(`No step ${a.node} in this tree`);
      const id = ctx.newId();
      const { nodes, created } = withBranchIds(a.nodes as RawNode[], new Set(), ctx);
      const next = parseTree({
        ...t,
        hypotheses: [...t.hypotheses, ...a.hypotheses],
        conclusions: [...t.conclusions, ...a.conclusions],
        nodes: [
          ...t.nodes.map((n) => (n.id !== a.node ? n : {
            ...n,
            expectedByHypothesis: { ...n.expectedByHypothesis, ...a.expected },
            branches: [...n.branches, { id, when: a.when, ...(a.next !== undefined ? { next: a.next } : {}), ...(a.conclusion ? { conclusion: a.conclusion } : {}), ...(a.note ? { note: a.note } : {}) }],
          })),
          ...nodes,
        ],
      });
      debugOf(d).trees[a.tree] = next;
      ctx.created(id);
      for (const c of created) ctx.created(c);
      ctx.touched(a.tree);
    },
  } satisfies CommandDef<z.output<typeof BranchAddArgs>>,

  /** A reading taken while debugging a unit (D0068). The reading is the person's who measured. */
  "debug.reading.record": {
    args: ReadingArgs,
    annotation: true,
    apply(d, a, ctx) {
      const t = treeAt(d, a.tree);
      if (!t.nodes.some((n) => n.id === a.node)) throw new CommandError(`No step ${a.node} in this tree`);
      const dbg = debugOf(d);
      let run = a.run ? dbg.runs[a.run] : undefined;
      if (a.run && !run) throw new CommandError(`No debug run ${a.run}`);
      if (!run && !a.newRun) run = Object.values(dbg.runs).filter((r) => r.tree === a.tree && !r.closed && (!a.serial || r.unit === a.serial)).at(-1);
      if (!run) {
        const uuid = ctx.newId();
        dbg.runs[uuid] = { uuid, tree: a.tree, ...(a.serial ? { unit: a.serial } : {}), readings: [], closed: false };
        run = dbg.runs[uuid]!;
        ctx.created(uuid);
      } else ctx.touched(run.uuid);
      run.readings.push({ node: a.node, value: a.value, ...(a.unit ? { unit: a.unit } : {}), ...personOf(ctx, a.by), at: ctx.now });
    },
  } satisfies CommandDef<z.output<typeof ReadingArgs>>,

  /**
   * What was actually wrong (D0068): kept with the tree, so the priors learn
   * from repairs (debug.ts effectivePriors). A fault the tree didn't have
   * becomes a new hypothesis. Closes the run.
   */
  "debug.finding.record": {
    args: FindingArgs,
    annotation: true,
    apply(d, a, ctx) {
      const t = treeAt(d, a.tree);
      let h = hypothesisFor(t as DebugTree, a.fault);
      if (!h) {
        let n = t.hypotheses.length + 1;
        while (t.hypotheses.some((x) => x.id === `h${n}`)) n++;
        h = { id: `h${n}`, fault: a.fault, prior: Math.min(...t.hypotheses.map((x) => x.prior)), rationale: "Found on a unit; not in the tree before" };
        t.hypotheses.push(h);
      }
      const dbg = debugOf(d);
      const run = a.run ? dbg.runs[a.run] : Object.values(dbg.runs).filter((r) => r.tree === a.tree && !r.closed).at(-1);
      if (a.run && !run) throw new CommandError(`No debug run ${a.run}`);
      if (run) {
        run.closed = true;
        ctx.touched(run.uuid);
      }
      t.findings.push({ at: ctx.now, ...personOf(ctx, a.by), fault: a.fault, hypothesis: h.id, repaired: a.repaired, ...(run ? { run: run.uuid } : {}), ...(a.note ? { note: a.note } : {}) });
      ctx.touched(a.tree);
    },
  } satisfies CommandDef<z.output<typeof FindingArgs>>,

  "debug.tree.remove": {
    args: z.object({ uuid: Uuid }),
    annotation: true,
    apply(d, a, ctx) {
      treeAt(d, a.uuid);
      if (ctx.actor.kind !== "human" && !isOwn(d, a.uuid, ctx.actor)) throw new CommandError("Agents can only remove their own debug trees");
      const dbg = debugOf(d);
      delete dbg.trees[a.uuid];
      for (const r of Object.values(dbg.runs)) if (r.tree === a.uuid) delete dbg.runs[r.uuid];
      ctx.touched(a.uuid);
    },
  } satisfies CommandDef<{ uuid: string }>,

  ...simCommands,
  ...plotCommands,
  ...noteCommands,
  ...chainCommands,
  ...fmeaCommands,
  ...answerCommands,
  ...bindCommands,

  "provenance.verify": verifyCommand("verified"),
  "provenance.acknowledge": verifyCommand("acknowledged"),
  "provenance.dispute": verifyCommand("disputed"),
// eslint-disable-next-line @typescript-eslint/no-explicit-any
} as const satisfies Record<string, CommandDef<any>>;

export type CommandType = keyof typeof commands;
export type { CommandDef, Ctx };

// ---------- Engine ----------

export type Listener = (txn: Transaction, state: Project) => void;

export class Engine {
  private _state: Project;
  private _log: Transaction[] = [];
  /** Each actor's own undo and redo stacks (D0362): seqs of the transactions to revert. */
  private undoStacks = new Map<string, number[]>();
  private redoStacks = new Map<string, number[]>();
  /** Number of log entries already written to saved history (D0022). */
  private savedCount = 0;
  private listeners = new Set<Listener>();

  private host: Host;

  constructor(project: Project, host: Host, log: readonly Transaction[] = []) {
    this.host = host;
    this._state = project;
    this._log = [...log];
  }

  /** Start from an imported design: provenance "imported", and an import entry in the log. */
  static fromImport(project: Project, actorIn: Actor, host: Host, ref: string): Engine {
    const actor = Actor.parse(actorIn);
    const at = host.now();
    const e = new Engine(markImported(project, actor, at, ref), host);
    e._log.push({ seq: 1, at, actor, kind: "import", commands: [{ type: "project.import", args: { ref } }], patches: [], inversePatches: [] });
    return e;
  }

  get state(): Project {
    return this._state;
  }
  get log(): readonly Transaction[] {
    return this._log;
  }

  /** Transactions not yet written to saved history. */
  get unsaved(): readonly Transaction[] {
    return this._log.slice(this.savedCount);
  }

  /** Call after saving: everything so far is now in the saved history. */
  markSaved(): void {
    this.savedCount = this._log.length;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  dispatch(actorIn: Actor, calls: CommandCall | CommandCall[], opts: DispatchOptions = {}): DispatchResult {
    const actor = Actor.parse(actorIn); // rule: agents must name model + provider
    const list = Array.isArray(calls) ? calls : [calls];
    if (list.length === 0) throw new CommandError("No commands");
    this.host.still?.();
    const seq = this._log.length + 1;
    const now = this.host.now();
    const created: string[] = [];
    const touched = new Set<string>();
    const sources = new Map<string, NonNullable<Provenance["source"]>>();

    // Validate everything before touching state.
    const parsed = list.map((c) => {
      const def = (commands as Record<string, CommandDef<unknown>>)[c.type];
      if (!def) throw new CommandError(`Unknown command ${c.type}`);
      checkRole(actor, c.type, def.capability);
      if (def.humanOnly && actor.kind !== "human") {
        throw new CommandError(`${c.type} can only be done by a human (D0016); ${actor.kind} ${actor.id} is not one`);
      }
      const r = def.args.safeParse(c.args);
      if (!r.success) throw new CommandError(`${c.type}: invalid arguments: ${r.error.message}`);
      return { def, args: r.data };
    });

    const [next, patches, inversePatches] = produceWithPatches(this._state, (draft) => {
      const ctx: Ctx = {
        actor,
        now,
        txn: seq,
        ...(opts.why ? { why: opts.why } : {}),
        newId: () => this.host.newId(),
        created: (uuid) => created.push(uuid),
        touched: (uuid) => touched.add(uuid),
        sourced: (uuid, src) => sources.set(uuid, src),
        ...(opts.sameChat ? { sameChat: opts.sameChat } : {}),
      };
      for (const { def, args } of parsed) def.apply(draft, args, ctx);
      clearPowerNames(this._state, draft, list);

      for (const uuid of created) {
        draft.provenance[uuid] = {
          origin: originOf(actor),
          createdBy: actor,
          createdAt: now,
          ...(opts.why ? { why: opts.why } : {}),
          ...(sources.has(uuid) ? { source: sources.get(uuid)! } : {}),
          txn: seq,
          verification: { level: "unverified", stale: false, history: [] },
        } satisfies Provenance;
      }
      for (const uuid of touched) {
        const p = draft.provenance[uuid];
        if (!p || created.includes(uuid)) continue;
        p.modifiedBy = actor;
        p.modifiedAt = now;
        if (sources.has(uuid)) p.source = sources.get(uuid)!;
        // Verification commands touch provenance only, not content.
        const verifying = parsed.every(({ def }) => def.humanOnly || def.verdict);
        if (!verifying && p.verification.level !== "unverified") p.verification.stale = true;
      }
    });

    // Annotation-only transactions are logged but stay off the design's undo stack.
    const annotationOnly = parsed.every(({ def, args }) => (typeof def.annotation === "function" ? def.annotation(args, actor) : def.annotation));
    return this.commit({ seq, at: now, actor, kind: "do", ...this.optFields(opts), commands: list, patches, inversePatches }, next, created, !annotationOnly);
  }

  /**
   * Undo the actor's own newest change (D0362): each actor has its own stack, and the change is
   * reverted by object, so changes others made since stay. If a later change by someone else sits
   * on it (moved the same part, wired the part it placed), this throws `UndoRefused` naming them;
   * `anyway` takes those too, in one step (`also` in the log).
   */
  undo(actor: Actor, opts: { anyway?: boolean } = {}): UndoResult | undefined {
    return this.replay(actor, "undo", opts.anyway ?? false);
  }

  /** Redo the actor's own newest undo (D0362), with the same check. */
  redo(actor: Actor, opts: { anyway?: boolean } = {}): UndoResult | undefined {
    return this.replay(actor, "redo", opts.anyway ?? false);
  }

  /** Whether this actor has a change of their own to undo, and one to redo (D0362): what the buttons say before a press. */
  undoable(actor: Actor): { undo: boolean; redo: boolean } {
    return { undo: this.stackOf(this.undoStacks, actor).length > 0, redo: this.stackOf(this.redoStacks, actor).length > 0 };
  }

  /**
   * As `undo` / `redo`, for a run of the actor's own changes that belong together (a circuit an AI drew in one call,
   * Qixi Q0210): when their newest change is in one of `runs`, the run goes whole, never further back than its first,
   * or not at all: it is tried on a copy first, so a refusal by somebody's work on it leaves everything as it was.
   */
  replayRun(actor: Actor, kind: "undo" | "redo", runs: readonly { first: number; last: number }[], opts: { anyway?: boolean } = {}): UndoResult[] {
    const top = (e: Engine) => e.stackOf(kind === "undo" ? e.undoStacks : e.redoStacks, actor).at(-1);
    const newest = top(this), run = newest === undefined ? undefined : runs.find((r) => newest >= r.first && newest <= r.last);
    const all = (e: Engine) => {
      const out: UndoResult[] = [];
      do {
        const r = e.replay(actor, kind, opts.anyway ?? false);
        if (!r) break;
        out.push(r);
      } while (run && (top(e) ?? 0) >= run.first);
      return out;
    };
    if (run) {
      const copy = new Engine(this._state, this.host, this._log);
      for (const [from, to] of [[this.undoStacks, copy.undoStacks], [this.redoStacks, copy.redoStacks]] as const) {
        to.clear();
        for (const [k, s] of from) to.set(k, [...s]);
      }
      all(copy);
    }
    return all(this);
  }

  private stackOf(stacks: Map<string, number[]>, actor: Actor): number[] {
    const k = actorKey(actor);
    let s = stacks.get(k);
    if (!s) stacks.set(k, (s = []));
    return s;
  }

  /** The original change a transaction does or redoes (an undo's: what it undid). */
  private origin(seq: number): Transaction {
    const t = this._log[seq - 1]!;
    return (t.kind === "redo" || t.kind === "undo") && t.target !== undefined ? this._log[t.target - 1]! : t;
  }

  /** In words; `at` gives the design after a transaction (a deletion is described from before it, where its parts still are). */
  private undone(seq: number, at: (k: number) => Project): Undone {
    const o = this.origin(seq);
    const t = this._log[seq - 1]!;
    const deletes = o.commands.some((c) => /delete|remove|clear/i.test(c.type));
    // A deletion's parts are there before the deletion: before `seq` when it does it, after `seq` when it undoes it.
    const state = deletes === (t.kind !== "undo") ? at(seq - 1) : at(seq);
    return { seq, actor: o.actor, changes: describe(o, state, this._log) };
  }

  /** The proposal records written for transaction `seq` (only for a plain change). */
  private recordsOf(seq: number): number[] {
    if (this._log[seq - 1]?.kind !== "do") return [];
    const out: number[] = [];
    for (let k = seq + 1; k <= this._log.length; k++) {
      const t = this._log[k - 1]!;
      if (t.kind === "do" && t.commands.length && t.commands.every((c) => c.type === "proposal.record" && (c.args as { change?: { seq?: number } }).change?.seq === seq)) out.push(k);
    }
    return out;
  }

  private replay(actorIn: Actor, kind: "undo" | "redo", anyway: boolean): UndoResult | undefined {
    this.host.still?.();
    const actor = Actor.parse(actorIn);
    checkRole(actor, kind);
    const stack = this.stackOf(kind === "undo" ? this.undoStacks : this.redoStacks, actor);
    const targetSeq = stack.at(-1);
    if (targetSeq === undefined) return undefined;
    const target = this._log[targetSeq - 1]!;
    const at = snapshots(this._log, this._state, targetSeq);
    const own = plan(this._log, at, targetSeq, this._state);
    // Everything it would break, and what those would break in turn.
    const blamed = new Set<number>();
    const queue = [...own.blame];
    while (queue.length) {
      const k = queue.shift()!;
      if (blamed.has(k)) continue;
      blamed.add(k);
      queue.push(...plan(this._log, at, k, this._state).blame);
    }
    const others = [...blamed].sort((a, b) => b - a);
    if (others.length && !anyway) {
      throw new UndoRefused(kind, this.undone(targetSeq, at), others.map((k) => this.undone(k, at)));
    }
    // An agent's change comes with its proposal record (an annotation right after it, session.ts
    // dispatchFrom): reverting the change takes its record too, so no proposal is left pointing at nothing.
    const records = [targetSeq, ...others].flatMap((k) => this.recordsOf(k));
    const [next, patches, inversePatches] = produceWithPatches(this._state, (draft) => {
      for (const k of [...new Set([...others, ...records])].sort((x, y) => y - x)) applyRevert(draft, plan(this._log, at, k, this._state).units, true);
      applyRevert(draft, own.units, others.length > 0);
    });
    // Redoing an undo anyway (or undoing its redo) brings back, or takes, what it took with it too.
    const carried = (target.kind === "do" ? [] : (target.also ?? [])).map((k): Undone => {
      const o = this.origin(k);
      return { seq: k, actor: o.actor, changes: describe(o, target.kind === "undo" ? at(targetSeq - 1) : at(targetSeq), this._log) };
    });
    const undone = [this.undone(targetSeq, at), ...others.map((k) => this.undone(k, at)), ...carried];
    const orig = target.kind === "do" ? target.seq : (target.target ?? target.seq);
    const txn: Transaction = {
      seq: this._log.length + 1, at: this.host.now(), actor, kind, target: orig,
      ...(others.length || carried.length ? { also: [...others, ...carried.map((c) => c.seq)] } : {}),
      commands: [], patches, inversePatches,
    };
    stack.pop();
    // What it took with it is no longer theirs to undo.
    for (const k of others) for (const st of [...this.undoStacks.values(), ...this.redoStacks.values()]) {
      const i = st.indexOf(k);
      if (i >= 0) st.splice(i, 1);
    }
    this.stackOf(kind === "undo" ? this.redoStacks : this.undoStacks, actor).push(txn.seq);
    return { ...this.commit(txn, next, [], false), undone };
  }

  private optFields(opts: DispatchOptions) {
    return { ...(opts.why ? { why: opts.why } : {}), ...(opts.proposalId ? { proposalId: opts.proposalId } : {}) };
  }

  private commit(txn: Transaction, next: Project, created: string[], newEdit = true): DispatchResult {
    this._state = next;
    this._log.push(txn);
    if (newEdit) {
      this.stackOf(this.undoStacks, txn.actor).push(txn.seq);
      this.redoStacks.set(actorKey(txn.actor), []);
    }
    for (const fn of this.listeners) fn(txn, next);
    return { txn, created };
  }
}

/**
 * Record provenance for everything in a freshly imported project:
 * origin "imported", created by whoever ran the import.
 */
export function markImported(project: Project, actor: Actor, at: string, ref: string): Project {
  const provenance: Record<string, Provenance> = { ...project.provenance };
  for (const sheet of Object.values(project.sheets)) {
    const ids = [...sheet.symbols.map((s) => s.uuid), ...sheet.wires.map((w) => w.uuid), ...sheet.labels.map((l) => l.uuid)];
    for (const id of ids) {
      if (!id || provenance[id]) continue;
      provenance[id] = {
        origin: "imported",
        createdBy: actor,
        createdAt: at,
        source: { type: "import", ref },
        verification: { level: "unverified", stale: false, history: [] },
      };
    }
  }
  // Sheet text becomes notes: knowledge nodes shown on their page (v30, Qixi Q0026), imported like the rest.
  const out: Project = {
    ...project,
    provenance,
    sheets: Object.fromEntries(Object.entries(project.sheets).map(([k, d]) => [k, { ...d, ...(d.kicad ? { kicad: { ...d.kicad } } : {}) }])),
    ...(project.knowledgeNodes ? { knowledgeNodes: { ...project.knowledgeNodes } } : {}),
  };
  liftSheetText(out, () => ({ origin: "imported", createdBy: actor, createdAt: at, source: { type: "import", ref }, verification: { level: "unverified", stale: false, history: [] } }));
  return out;
}
