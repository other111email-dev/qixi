/**
 * Zhinü's agent tools (PLAN §4), shared by the MCP bridge and the built-in
 * chat, so both offer exactly the same abilities. Written for agents: parts,
 * pins and nets by name ("R1", "R1.2", "GND"), compact text results, helpful
 * errors. Every change goes through the session's command API and carries
 * the agent's identity (D0004, D0016, D0024).
 */
import { type Actor, applyRow, applyTransform, symbolTransform, COMPANION_DEFAULTS, resolveKnowledge, DesignDecision, contextPrompt, sessionMapText, jobLine, bomRows, refRanges, reviewQueue, runErc, ercAnchor, ercMarkText, readabilityMarkText, readabilityAnchor, noteGroup, checkReadability, fieldBox, readabilityText, sheetInstances, GUIDE_ID, REAL_ID, GUIDES, findWalkthroughs, contentBox, findFreeSpot, inside, libSymbolBox, paperBox, ACTIONS_OF, APP_NAMES, DEFAULTS_OF, defaultsPatch, KEYMAP_APPS, keymapOf, overridesOf, rebindApp, showCombo, type Anchor, type LibSymbol, pinLocation, pinPoints, type Point, type SheetDoc, enrichedNetlist, Equation, Expected, type Fact, FactKind, type FactTarget, groupsOf, isGroupStale, isStale, type KnowledgeGroup, type Member, memberText, type Methods, OverlayKind, type Project, busMembers, isBusName, splitPinRef, GENERIC_LIBRARY, genericLibrary, isGroundRail, librariesOf, placeCell, powerSpot, dropStub, placingPoints, movingPoints, stubSpot, stubFixAll, onSegment, junctionNeeded, railPointsDown, styleFor, type SymbolStyle, KICAD_LIBRARY, KICAD_LIBRARY_TITLE, kicadLibrariesHowTo, partLeftovers, leftoversText, kbRootOf , renameNote, cellFolderName, projectForNew, projectOfCell, type ProjectInfo, renameOldArgs, resolveToolName, unnamedNetLabel, unnamedSignalNets, computeNetlist, netSignal, resolveSignal, settleVerification, alsoText, fileThereWords, type ShownTo, alike, isShown, showable, shownText } from "@zhinu/core";
import { BOARD_DELETE_TOOLS, DELETE_TOOLS } from "./delete-tools.ts";
import { PROJECT_COPY_TOOLS } from "./project-copy-tools.ts";
import { z } from "zod";
import { clearReport, countWords } from "./overlay-report.ts";
import { PROBE_TOOLS } from "./probe-tools.ts";
import { STEP_TOOLS, stepCardTag } from "./step-tools.ts";
import { DEBUG_TOOLS } from "./debug-tools.ts";
import { INK_TOOLS } from "./ink-tools.ts";
import { AGENT_SKETCH_TOOLS } from "./agent-sketch-tools.ts";
import { BLOCK_FIELD, blockParts, blockSpot, findBlock, SKETCH_TOOLS } from "./sketch-tools.ts";
import { BOARD_SKETCH_TOOLS } from "./board-sketch-tools.ts";
import { LAYOUT_TOOLS } from "./layout-tools.ts";
import { DRC_TOOLS } from "./drc-tools.ts";
import { POUR_TOOLS } from "./pour-tools.ts";
import { TOUCHUP_TOOLS } from "./touchup-tools.ts";
import { LAYOUT_MEASURE_TOOLS } from "./layout-measure-tools.ts";
import { PARASITICS_TOOLS } from "./parasitics-tools.ts";
import { LAYOUT_FAB_TOOLS } from "./layout-fab-tools.ts";
import { TECHNOLOGY_TOOLS } from "./technology-tools.ts";
import { ROOM_TOOLS } from "./room-tools.ts";
import { TASK_TOOLS } from "./task-tools.ts";
import { ROUTE_TOOLS } from "./route-tools.ts";
import { FAB_TOOLS } from "./fab-tools.ts";
import { WORKBENCH_TOOLS } from "./workbench-tools.ts";
import { CHAT_WINDOW_TOOLS } from "./chat-tools.ts";
import { KB_TOOLS } from "./kb-tools.ts";
import { CHAIN_TOOLS } from "./chain-tools.ts";
import { DOCUMENT_TOOLS, withRole } from "./document-tools.ts";
import { KNOWLEDGE_NODE_TOOLS, otherNodesText } from "./knowledge-node-tools.ts";
import { NOTE_TOOLS } from "./note-tools.ts";
import { SYSTEM_TOOLS } from "./system-tools.ts";
import { UNITS_TOOLS } from "./units-tools.ts";
import { CELL_TABLE_TOOLS } from "./cell-table-tools.ts";
import { WHOLE_BOM_TOOLS } from "./whole-bom-tools.ts";
import { LAB_TOOLS } from "./lab-tools.ts";
import { DIAGNOSIS_TOOLS } from "./diagnosis-tools.ts";
import { PART_TOOLS } from "./part-tools.ts";
import { choiceText, nameAsValue } from "./part-value.ts";
import { CIRCUIT_TOOLS } from "./circuit-tools.ts";
import { LIBRARY_TOOLS } from "./library-tools.ts";
import { LIBRARY_CELL_TOOLS } from "./library-cell-tools.ts";
import { MASK_TOOLS } from "./mask-tools.ts";
import { FOOTPRINT_TOOLS } from "./footprint-tools.ts";
import { SIM_TOOLS } from "./sim-tools.ts";
import { ARM_TOOLS } from "./arm-tools.ts";
import { CODE_TOOLS } from "./code-tools.ts";
import { SIM_SETUP_TOOLS } from "./sim-setup-tools.ts";
import { DATASHEET_TOOLS } from "./datasheet-tools.ts";
import { MODEL_RECORD_TOOLS } from "./model-record-tools.ts";
import { FAULT_TOOLS } from "./fault-tools.ts";
import { ANSWER_TOOLS } from "./answer-tools.ts";
import { PLOT_TOOLS } from "./plot-tools.ts";
import { COMPUTE_TOOLS } from "./compute-tools.ts";
import { FEATURE_TOOLS } from "./feature-tools.ts";
import { SERVER_TOOLS } from "./server-tools.ts";
import { SETTINGS_TOOLS } from "./settings-tools.ts";
import { HISTORY_TOOLS } from "./history-tools.ts";
import { IMAGE_TOOLS } from "./image-tools.ts";
import { PORTING_TOOLS } from "./porting-tools.ts";
import { SCHEMATIC_DRAWING_GUIDE } from "./drawing-guide.ts";
import { pointAt } from "./point-at.ts";
import { qixiTour } from "./tour.ts";
import { FilterArgs, filterOf, KNOWLEDGE_TOOLS, resolvedText } from "./knowledge-tools.ts";

/** What a tool needs: the session's RPC and the open cell. */
/** Overlay kinds that are marks (pointing at things), as opposed to drawings (ink sketches, D0128). */
const MARK_KINDS: OverlayKind[] = OverlayKind.options.filter((k) => k !== "ink");

/** Which app's hotkeys (batch 11 item 9, D0256): Zhinü's unless the person is in Niulang. */
/** Qixi Q0101: the same file twice is the same cell, unless somebody asks for a copy. */
const ANOTHER = z.boolean().optional().describe("A copy of a cell that is there already, under a name of its own (give `name`). Only when the person asked for a copy");
const APP_ARG = z.enum(KEYMAP_APPS).optional().describe('The app the person is in: "zhinu" (default), "niulang", or "layout" (Zhinü\'s layout editor, the layout view), or "draw" (the draw tool\'s keys while drawing, both apps)');

export interface ToolContext {
  call<M extends keyof Methods>(method: M, params: Methods[M]["params"]): Promise<Methods[M]["result"]>;
  /** The open cell (undefined if none). */
  project(): Promise<Project | undefined>;
  /** Re-read state after opening a cell. */
  reload?(): Promise<void>;
  /**
   * False: a tool starts no program of the computer it runs on by itself (the chat of somebody a server let in, whose
   * agent runs inside the server). What the session runs for them goes through `call`, with its checks and limits.
   */
  programs?: boolean;
  /** Who the agent is, as its changes are recorded; not said: nothing is asked of it afterwards (Qixi Q0592). */
  me?(): Actor;
}

/** A picture a tool shows the model (D0308): models that can see get it; the text always says it in words too. */
export interface ToolImage {
  mediaType: "image/png" | "image/jpeg";
  /** base64, no data: prefix */
  data: string;
}

/** What a tool can return besides plain text: text plus pictures. */
export interface ToolOutput {
  text: string;
  images?: ToolImage[];
}

export interface ToolDef {
  name: string;
  description: string;
  input: z.ZodObject<z.ZodRawShape>;
  run(args: never, ctx: ToolContext): Promise<string | ToolOutput>;
  /** The add-on it belongs to (D0127); none: the core. */
  module?: string;
  /** Other add-ons it also needs (e.g. a measurement step needs the lab bench). */
  needs?: string[];
  /** Its input as JSON Schema, when it came from the session as one (a host add-on's tool, D0225); else from `input`. */
  schema?: Record<string, unknown>;
}

/**
 * A host add-on's tool as the session lists it (`addons.tools`, D0225), run in the session as the caller
 * (`addons.tool.run`): the session checks the arguments against the tool's own schema.
 */
export function hostTool(info: { name: string; description: string; module: string; inputSchema: Record<string, unknown> }): ToolDef {
  return {
    name: info.name,
    description: info.description,
    module: info.module,
    schema: info.inputSchema,
    input: z.looseObject({}) as unknown as z.ZodObject<z.ZodRawShape>,
    run: (async (args: unknown, ctx: ToolContext) => {
      const r = await ctx.call("addons.tool.run", { name: info.name, args });
      if (r.isError) throw new Error(r.text.replace(/^Error: /, ""));
      return r.text;
    }) as ToolDef["run"],
  };
}

const Lifetime = z.enum(["session", "persisted"]).default("session").describe('"session": shown while the cell is open (default). "persisted": saved with the cell; use only when the user wants it kept.');
const Color = z.enum(["auto", "attention", "info", "good", "warn", "muted"]).default("auto");

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string>): ToolDef => ({
  name,
  description,
  input: z.object(shape) as unknown as z.ZodObject<z.ZodRawShape>,
  run: run as ToolDef["run"],
});

async function design(ctx: ToolContext): Promise<Project> {
  const p = await ctx.project();
  if (!p) throw new Error("No cell is open. Use list_cells and open_cell first (or ask the user to open one in Zhinü).");
  return p;
}
const resolve = async (ctx: ToolContext, target: string): Promise<Anchor[]> => (await ctx.call("query.resolve", { target })).anchors;
const one = async (ctx: ToolContext, target: string): Promise<Anchor> => (await resolve(ctx, target))[0]!;
const dispatch = (ctx: ToolContext, commands: unknown[], why: string) => ctx.call("dispatch", { commands: commands as never, why });

/** move_part with `text` (D0584): one text of a part to a place, or all of them back beside it. */
async function moveText(ctx: ToolContext, uuid: string, ref: string, text: string, at: Point | undefined, turn: string | undefined, why: string | undefined): Promise<string> {
  const part = async () => Object.values((await design(ctx)).sheets).flatMap((d) => d.symbols).find((s) => s.uuid === uuid)!;
  const s = await part();
  if (turn) throw new Error("Give turn in a call of its own: it turns the part, not its text");
  const shown = (x: typeof s) => Object.entries(x.fieldStyles).filter(([n, f]) => !f.style.hidden && x.fields[n]);
  const middle = (x: typeof s, n: string) => {
    const b = fieldBox(x, x.fieldStyles[n]!, shownText(n, x.fields[n]!));
    return { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2 };
  };
  if (text === "auto") {
    if (at) throw new Error('text: "auto" places the texts itself: leave at out');
    await dispatch(ctx, [{ type: "symbol.autoplaceFields", args: { uuid } }], why ?? `put ${ref}'s texts back beside it`);
  } else {
    const name = shown(s).find(([n]) => n.toLowerCase() === text.toLowerCase())?.[0];
    if (!name) throw new Error(`${ref} shows no text "${text}". It shows: ${shown(s).map(([n]) => n).join(", ") || "none"}`);
    if (!at) throw new Error(`Say where: at, in mm. ${ref}'s ${name} is at ${fmtPt(middle(s, name))} now`);
    const m = middle(s, name), a = s.fieldStyles[name]!.at;
    await dispatch(ctx, [{ type: "symbol.moveField", args: { uuid, name, at: { x: snapTextMm(a.x + at.x - m.x), y: snapTextMm(a.y + at.y - m.y) }, partAt: s.at } }], why ?? `moved ${ref}'s ${name}`);
  }
  const now = await part();
  return `${ref}'s texts: ${shown(now).map(([n]) => `${n} "${now.fields[n]}" at ${fmtPt(middle(now, n))}`).join(", ")}.`;
}
/** Texts go on half the 1.27 mm grid, as in the editor. */
const snapTextMm = (v: number) => Math.round(Math.round(v / 0.635) * 0.635 * 1e4) / 1e4;

/** Overlay ids as tools report them: the first 8 characters (clear_my_overlays takes these, D0170). */
const idsText = (ids: string[]) => (ids.length > 6 ? `${ids.slice(0, 6).map((u) => u.slice(0, 8)).join(", ")} and ${ids.length - 6} more` : ids.map((u) => u.slice(0, 8)).join(", ") || "none");
/** How a note goes away, so the agent tells the person the real way (D0170; before, it claimed a way that didn't exist). */
export /** Start a walkthrough in the person's window (view.play, D0193); says whether it did. */
async function playIn(ctx: ToolContext, uuid: string, step: number): Promise<string> {
  try {
    const r = await ctx.call("view.play", { walkthrough: uuid, step });
    return r.delivered ? "It is playing in the person's window now (Esc or × stops it)." : "Nobody has the cell open, so it isn't playing.";
  } catch (e) {
    return `It couldn't be started (${(e as Error).message}).`;
  }
}

const REMOVING = "To remove one of yours: clear_my_overlays with its id (or its group). The person removes any note with the × on its card, right-click → Remove, or Delete on a selected card (Ctrl+Z brings it back).";

/**
 * Pins a placement or move joined without a wire (D0163): connected, as in KiCad, but easy to miss.
 * The new ones (not there before), as a sentence for the tool's result; "" when none.
 */
export function pinJoinNote(before: Project, after: Project): string {
  const joins = (p: Project) => runErc(p).filter((v) => v.rule === "pin_touch" || v.rule === "same_position" || v.rule === "net_no_wire").map((v) => v.message);
  const was = new Set(joins(before));
  const now = joins(after).filter((m) => !was.has(m));
  return now.length ? ` Heads-up: ${now.join("; ")}. Pins at one point are connected (as in KiCad), so this placement joined them; move it if they shouldn't be.` : "";
}

/**
 * A part about to be placed at `at` (D0359): if a pin of it would land on a bare pin end (another
 * part's, a power symbol's, a label, a sheet pin) the part moves out by a stub, and wires join them.
 */
export function stubbedPlace(doc: SheetDoc, file: string, symbol: LibSymbol, at: Point, rotation: 0 | 90 | 180 | 270): { at: Point; wires: { type: string; args: Record<string, unknown> }[]; note: string } {
  const s = dropStub(doc, placingPoints(symbol, at, rotation));
  if (!s) return { at, wires: [], note: "" };
  const to = { x: Math.round((at.x + s.delta.x) * 1e4) / 1e4, y: Math.round((at.y + s.delta.y) * 1e4) / 1e4 };
  return { at: to, wires: s.wires.map(([a, b]) => ({ type: "wire.add", args: { sheet: file, a, b } })), note: ` A pin would have landed straight on another pin end, so it went ${fmtPt(to)} instead with ${s.wires.length === 1 ? "a short wire" : `${s.wires.length} short wires`} between them (every net has a wire to click, D0359).` };
}

/** "unverified", or "verified by Ben" with how it was recorded. */
function verdictText(p: Project["provenance"][string] | undefined): string {
  if (!p) return "?";
  // Q0040: what the verdicts settle to, people's and models' ("verified by Ben", "2 models agree, no person yet").
  const settled = settleVerification(p.verification);
  const last = [...p.verification.history].reverse().find((v) => settled.settledBy !== "person" || v.kind !== "model");
  return `${settled.label}${settled.settledBy === "person" && last?.quote ? ` ("${last.quote}")` : ""}`;
}

/** One line per fact, e.g. "- [role · Input stage] Grid leak for V1A (AI claude-opus-5-5, unverified)". */
function factLines(project: Project, facts: Fact[]): string[] {
  return facts.map((f) => {
    const p = project.provenance[f.uuid];
    const who = p ? (p.createdBy.kind === "agent" ? `AI ${p.createdBy.model}` : p.createdBy.id) : "?";
    const e = f.expected;
    const val = e ? ` [${e.quantity}: ${e.nominal ?? ""}${e.min !== undefined || e.max !== undefined ? ` (${e.min ?? "…"}–${e.max ?? "…"})` : ""} ${e.unit}${e.condition ? `, ${e.condition}` : ""}; ${e.method}]` : "";
    const eq = f.equation ? ` $$${f.equation.latex}$$${Object.keys(f.equation.where).length ? ` where ${Object.entries(f.equation.where).map(([k, v]) => `${k}: ${v}`).join(", ")}` : ""}${f.equation.model ? ` (${f.equation.model})` : ""}${f.equation.assumptions.length ? ` assuming ${f.equation.assumptions.join("; ")}` : ""}` : "";
    return `  - #${f.uuid.slice(0, 8)} [${f.kind}${f.block ? ` · ${f.block}` : ""}] ${f.text}${eq}${val} (${who}, ${verdictText(p)}${isStale(project, f) ? ", OUT OF DATE" : ""})`;
  });
}

const findGroup = (project: Project, name: string): KnowledgeGroup | undefined =>
  Object.values(project.groups).find((g) => g.name === name || g.name.toLowerCase() === name.toLowerCase());

/** "group: Output coupling" or a group's exact name → that group. */
async function groupTarget(ctx: ToolContext, target: string): Promise<KnowledgeGroup | undefined> {
  const project = await design(ctx);
  const name = target.replace(/^group:\s*/i, "");
  const g = findGroup(project, name);
  if (!g && /^group:/i.test(target)) throw new Error(`No group "${name}". Groups: ${Object.values(project.groups).map((x) => x.name).join(", ") || "none"}`);
  return g;
}

/** Turn "R1" / "R1.2" / "GND" / "group: Output coupling" into a fact target (a part fact applies to every copy of a reused sheet). */
async function factTarget(ctx: ToolContext, target: string): Promise<FactTarget> {
  const g = await groupTarget(ctx, target);
  if (g) return { type: "group", id: g.uuid };
  return memberTarget(ctx, target);
}

async function memberTarget(ctx: ToolContext, target: string): Promise<Member> {
  const a = await one(ctx, target);
  if (a.type === "symbol") return { type: "symbol", id: a.id };
  if (a.type === "pin") return { type: "pin", id: a.id, pin: a.pin };
  if (a.type === "net") return a;
  throw new Error(`Use a part (R1), a pin (R1.2), a net (GND) or a group ("group: Name"); "${target}" is a ${a.type}`);
}


// ---------- Editing helpers (Phase 2) ----------

const GRID = 1.27;
export const snapMm = (v: number) => Math.round(Math.round(v / GRID) * GRID * 1e4) / 1e4;
export const fmtPt = (p: Point) => `(${Math.round(p.x * 1e4) / 1e4}, ${Math.round(p.y * 1e4) / 1e4})`;

const DIR_WORD: Record<number, string> = { 0: "right", 90: "up", 180: "left", 270: "down" };
const ANGLE_OF: Record<string, 0 | 90 | 180 | 270> = { right: 0, up: 90, left: 180, down: 270 };

/** Labels on a sheet (or every sheet) named `name`, with where they are and which way they point. */
function findLabels(project: Project, name: string, sheet?: string) {
  const out: { file: string; label: SheetDoc["labels"][number] }[] = [];
  for (const [file, doc] of Object.entries(project.sheets)) {
    if (sheet && file !== sheet) continue;
    for (const l of doc.labels) if (l.text === name) out.push({ file, label: l });
  }
  return out;
}
const labelText = (file: string, l: SheetDoc["labels"][number]) =>
  `${l.kind} label ${l.text} on ${file} at ${fmtPt(l.at)}, pointing ${DIR_WORD[((Math.round(l.angle) % 360) + 360) % 360] ?? `${l.angle}°`} from its anchor`;

/** Does an axis-aligned segment run through the inside of a box (touching its edge doesn't count)? */
function segBox(p: Point, q: Point, b: { x0: number; x1: number; y0: number; y1: number }): boolean {
  const e = 0.01;
  if (Math.abs(p.y - q.y) < e) return p.y > b.y0 + e && p.y < b.y1 - e && Math.max(p.x, q.x) > b.x0 + e && Math.min(p.x, q.x) < b.x1 - e;
  if (Math.abs(p.x - q.x) < e) return p.x > b.x0 + e && p.x < b.x1 - e && Math.max(p.y, q.y) > b.y0 + e && Math.min(p.y, q.y) < b.y1 - e;
  return false;
}

/**
 * link_connectors between two connector pins (D0508): one line from square to square, out from each block and across,
 * with the bus label `A1_J1{P1 …}` on it naming the contacts' nets as the old one-bus-per-link drawing did. Member i
 * joins member i; a different contact order is the cable cell's business (its own schematic), not the sheet's.
 */
async function linkBundles(
  { a, b, from, to, pins, name, source, why }: { a: { block: string; conn: string; width: number }; b: { block: string; conn: string; width: number }; from: string; to: string; pins?: [string, string][] | undefined; name?: string | undefined; source?: string | undefined; why?: string | undefined },
  ctx: ToolContext,
): Promise<string> {
  const project = await design(ctx);
  if (pins && pins.some(([p, q], i) => p !== q || p !== String(i + 1))) {
    throw new Error(`${from} and ${to} are connector pins: a line joins contact 1 to 1, 2 to 2, … (D0508). A cable that crosses wires does it inside its own cell: draw the crossing on the cable's schematic, then link its ends here in order.`);
  }
  let A = await pinAt(ctx, from), B = await pinAt(ctx, to);
  if (A.file !== B.file) throw new Error("Both parts must be on one sheet");
  // A part nothing is wired to yet whose connector faces away from the other end is turned round (mirrored left to
  // right) first, so the line leaves it towards the other part instead of running back across it.
  const flipped: string[] = [];
  for (const [P, Q, ref] of [[A, B, a.block], [B, A, b.block]] as const) {
    const d0 = project.sheets[P.file]!;
    const sym = d0.symbols.find((x) => x.uuid === P.id);
    const lib = sym && d0.libSymbols[sym.libId];
    if (!sym || !lib || (P.outward === 180 ? -1 : 1) * (Q.at.x - P.at.x) >= 0) continue;
    const ends = new Set(d0.wires.flatMap((w) => [w.a, w.b]).map((q) => `${Math.round(q.x * 1e4)},${Math.round(q.y * 1e4)}`));
    const t = symbolTransform(sym.rotation, sym.mirror);
    if (lib.pins.some((p) => { const q = applyTransform(sym.at, t, p.at); return ends.has(`${Math.round(q.x * 1e4)},${Math.round(q.y * 1e4)}`); })) continue;
    await dispatch(ctx, [{ type: "symbol.mirror", args: { uuid: sym.uuid, mirror: sym.mirror === "y" ? null : "y" } }], `turn ${ref} so its connector faces the part it links to`);
    flipped.push(ref);
  }
  if (flipped.length) {
    A = await pinAt(ctx, from);
    B = await pinAt(ctx, to);
  }
  const doc = (await design(ctx)).sheets[A.file]!;
  const oa = A.outward === 180 ? -1 : 1, ob = B.outward === 180 ? -1 : 1;
  const a1 = { x: snapMm(A.at.x + oa * 12.7), y: A.at.y }, b1 = { x: snapMm(B.at.x + ob * 12.7), y: B.at.y };
  // A vertical run no other line already uses (two links leaving one side of a cable, batch 32 g5).
  const near = (p: number, q: number) => Math.abs(p - q) < 0.01;
  const taken = (xv: number, y1: number, y2: number) =>
    doc.wires.some((w) => near(w.a.x, w.b.x) && near(w.a.x, xv) && Math.max(Math.min(w.a.y, w.b.y), Math.min(y1, y2)) <= Math.min(Math.max(w.a.y, w.b.y), Math.max(y1, y2)) + 0.01);
  const step = oa < 0 && ob < 0 ? -5.08 : 5.08;
  let xm = oa > 0 && ob > 0 ? Math.max(a1.x, b1.x) : oa < 0 && ob < 0 ? Math.min(a1.x, b1.x) : snapMm((a1.x + b1.x) / 2);
  for (let i = 0; i < 40 && taken(xm, a1.y, b1.y); i++) xm = snapMm(xm + step);
  const clean = (ps: Point[]) => ps.filter((p, i, all) => i === 0 || !(near(p.x, all[i - 1]!.x) && near(p.y, all[i - 1]!.y)));
  // Across at the first end's height; else at the second's; else under (then over) everything on the sheet.
  const ys = [...pinPoints(doc).map((p) => p.y), ...doc.wires.flatMap((w) => [w.a.y, w.b.y])];
  const below = snapMm(Math.max(A.at.y, B.at.y, ...ys) + 10.16), above = snapMm(Math.min(A.at.y, B.at.y, ...ys) - 10.16);
  // Just under (over) the two parts' bodies, before going round everything on the sheet.
  const bodyY = (P: typeof A, k: 1 | -1) => {
    const sy = doc.symbols.find((x) => x.uuid === P.id), lib = sy && doc.libSymbols[sy.libId];
    const ys = lib ? lib.graphics.flatMap((g) => (g.kind === "rect" ? [g.a, g.b] : [])).map((q) => applyTransform(sy!.at, symbolTransform(sy!.rotation, sy!.mirror), q).y) : [];
    return ys.length ? (k > 0 ? Math.max(...ys) : Math.min(...ys)) : P.at.y;
  };
  const under = snapMm(Math.max(bodyY(A, 1), bodyY(B, 1)) + 5.08), over = snapMm(Math.min(bodyY(A, -1), bodyY(B, -1)) - 5.08);
  const routes = [
    [A.at, a1, { x: xm, y: a1.y }, { x: xm, y: b1.y }, b1, B.at],
    [A.at, a1, { x: a1.x, y: b1.y }, b1, B.at],
    [A.at, a1, { x: a1.x, y: under }, { x: b1.x, y: under }, b1, B.at],
    [A.at, a1, { x: a1.x, y: over }, { x: b1.x, y: over }, b1, B.at],
    [A.at, a1, { x: a1.x, y: below }, { x: b1.x, y: below }, b1, B.at],
    [A.at, a1, { x: a1.x, y: above }, { x: b1.x, y: above }, b1, B.at],
  ].map(clean);
  const block = blockers(doc);
  // No run across a part's box (a connector pin's line would otherwise cross its own block).
  const boxes = doc.symbols.flatMap((sy) => {
    const lib = doc.libSymbols[sy.libId];
    if (!lib) return [];
    const t = symbolTransform(sy.rotation, sy.mirror);
    const pts = lib.graphics.flatMap((g) => (g.kind === "rect" ? [g.a, g.b] : [])).map((q) => applyTransform(sy.at, t, q));
    if (!pts.length) return [];
    return [{ x0: Math.min(...pts.map((q) => q.x)), x1: Math.max(...pts.map((q) => q.x)), y0: Math.min(...pts.map((q) => q.y)), y1: Math.max(...pts.map((q) => q.y)) }];
  });
  const throughBox = (r: Point[]) => r.some((p, i) => {
    if (!i) return false;
    const q = r[i - 1]!;
    return boxes.some((b) => segBox(q, p, b));
  });
  const pts = routes.find((r) => !crosses(r, block) && !throughBox(r));
  if (!pts) throw new Error(`The line from ${from} to ${to} would run through ${fmtPt(crosses(routes[0]!, block)!)} and connect something else. Move the parts apart.`);
  const busName = name ?? `${a.block}_${a.conn}`;
  const memberPins = project.sheets[A.file]!.symbols.map((sy) => doc.libSymbols[sy.libId]?.pins.find((p) => p.number === a.conn && sy.annotations.some((n) => n.reference === a.block))).find(Boolean)?.members ?? [];
  const contacts = memberPins.map((m) => {
    const k = m.number.lastIndexOf(".");
    return k > 0 ? `P${m.number.slice(k + 1)}` : m.name;
  });
  const label = `${busName}{${contacts.join(" ")}}`;
  const cmds: unknown[] = [];
  for (let i = 1; i < pts.length; i++) cmds.push({ type: "wire.add", args: { sheet: A.file, a: pts[i - 1], b: pts[i] } });
  cmds.push({ type: "label.add", args: { sheet: A.file, kind: "local", text: label, at: { x: snapMm(A.at.x + oa * 6.35), y: A.at.y } } });
  checkOnPage(doc, (await pageMode(ctx)) === "bounded", { min: { x: Math.min(...pts.map((p) => p.x)), y: Math.min(...pts.map((p) => p.y)) }, max: { x: Math.max(...pts.map((p) => p.x)), y: Math.max(...pts.map((p) => p.y)) } }, `The line ${from} → ${to}`);
  await dispatch(ctx, cmds, why ?? `link ${from} to ${to} (${a.width} contacts)`);
  const firstMember = memberPins[0]?.number;
  const noteFailed = source ? await addLinkSourceNote(ctx, `${busName}.${contacts[0] ?? "P1"}`, { ref: a.block, ...(firstMember ? { pin: firstMember } : {}) }, `Link ${from} ↔ ${to} (${a.width} contacts) came from: ${source}`, source) : "";
  const mismatch = a.width !== b.width
    ? `\nWarning: ${from} has ${a.width} pins but ${to} has ${b.width}. Mating connectors have the same count, and a line between connector pins of different widths joins nothing (an error in check_cell). Link a board's connector to the cable end it plugs into (e.g. A1.J1 → W1.J1), not to another branch. If this is meant, say why to the person.`
    : "";
  return `${flipped.length ? `Turned ${flipped.join(", ")} (mirrored left to right) so the connector faces the other part. ` : ""}Line ${from} ↔ ${to} drawn on ${A.file}: one line between the two connector pins, ${a.width} contacts joined 1 to 1, 2 to 2, … (bus label ${label}; nets ${busName}.${contacts[0] ?? "P1"} …). Right-click a part → Show contacts draws them one by one; KiCad export writes the bus.\nLink ${from} ↔ ${to}: ${a.width} conductor(s); unverified${source && !noteFailed ? `, source recorded: ${source}` : ""}.${noteFailed}${mismatch}`;
}

/**
 * The netlist's own name of a link's first member net (batch 35 n2): a local bus label's members are named with the
 * sheet path ("/A1_J1.P1"), so the bare name never attached the link's source note (the error was swallowed) and the
 * cell never counted as ported (D0517). Falls back to the bare name.
 */
async function linkNoteNet(ctx: ToolContext, bare: string, near?: { ref: string; pin?: string }): Promise<string> {
  try {
    const p = await ctx.project();
    if (!p) return bare;
    return pickLinkNoteNet(computeNetlist(p).nets, bare, near);
  } catch {
    return bare;
  }
}

/**
 * Which net a link's note goes on (batch 35 fix C): the bare name, or one ending in "/<bare>". With the same label on
 * two sheets there are several such nets: prefer the one that holds the link's own connector contact (`near`), then
 * any pin of its block, then the first. Exported for its test.
 */
export function pickLinkNoteNet(nets: readonly { name: string; nodes: readonly { ref: string; pin: string }[] }[], bare: string, near?: { ref: string; pin?: string }): string {
  const named = nets.filter((n) => n.name === bare || n.name.endsWith(`/${bare}`));
  if (!named.length) return bare;
  if (near) {
    const at = (want: (x: { ref: string; pin: string }) => boolean) => named.find((n) => n.nodes.some(want));
    const hit = (near.pin !== undefined ? at((x) => x.ref === near.ref && x.pin === near.pin) : undefined) ?? at((x) => x.ref === near.ref);
    if (hit) return hit.name;
  }
  return (named.find((n) => n.name === bare) ?? named[0]!).name;
}

/**
 * Write a link's `source` note (D0517: it makes the cell count as ported). Returns "" when written, else a sentence for
 * the tool's reply: the failure used to be swallowed, so the agent believed the source was recorded. (In Manual mode,
 * D0041, the link's edits are applied and recorded as a proposal, so its nets exist and the note attaches.)
 */
async function addLinkSourceNote(ctx: ToolContext, bare: string, near: { ref: string; pin?: string }, text: string, source: string): Promise<string> {
  try {
    const name = await linkNoteNet(ctx, bare, near);
    await ctx.call("dispatch", { commands: { type: "knowledge.add", args: { target: { type: "net", name }, kind: "note", text, because: [], sources: [source] } } as never });
    return "";
  } catch (e) {
    return `\nThe source wasn't recorded (${e instanceof Error ? e.message : String(e)}): the cell won't count as ported until it is. Add it with add_knowledge on the net ${bare}.`;
  }
}

/** Draw a bus between pin groups (connect_bus, link_connectors). */
async function connectBus({ name, from, to, x, why }: { name: string; from: string[]; to?: string[] | undefined; x?: number | undefined; why?: string | undefined }, ctx: ToolContext): Promise<string> {
  const project = await design(ctx);
  if (!isBusName(name)) throw new Error(`"${name}" isn't a bus name. Use a vector like D[0..7] or a group like {SDA SCL}.`);
  const aliases = Object.assign({}, ...Object.values(project.sheets).map((d) => d.busAliases ?? {})) as Record<string, string[]>;
  const members = busMembers(name, aliases);
  if (from.length > members.length) throw new Error(`${name} has ${members.length} members (${members.join(", ")}) but ${from.length} pins were given`);
  if (to && to.length !== from.length) throw new Error(`from has ${from.length} pins but to has ${to.length}; give one pin per member on each side`);
  const pins: ({ name: string } & Awaited<ReturnType<typeof pinAt>>)[] = [];
  for (const p of [...from, ...(to ?? [])]) pins.push({ name: p, ...(await pinAt(ctx, p)) });
  const file = pins[0]!.file;
  if (pins.some((p) => p.file !== file)) throw new Error("All pins must be on one sheet; across sheets use a hierarchical bus (a pin on the sheet box and a pin inside the sheet, both with the bus name)");
  const doc = project.sheets[file]!;
  const mean = (ps: typeof pins) => ps.reduce((s, p) => s + p.at.x, 0) / ps.length;
  const left = pins.slice(0, from.length), right = pins.slice(from.length);
  const busX = snapMm(x ?? (right.length ? (mean(left) + mean(right)) / 2 : mean(left) + 15.24));
  const ys = pins.map((p) => p.at.y);
  const top = snapMm(Math.min(...ys) - 5.08), bottom = snapMm(Math.max(...ys) + 2.54);
  const blocks = blockers(doc);
  const cmds: unknown[] = [
    { type: "bus.add", args: { sheet: file, a: { x: busX, y: top }, b: { x: busX, y: bottom } } },
    { type: "label.add", args: { sheet: file, kind: "local", text: name, at: { x: busX, y: top } } },
  ];
  pins.forEach((p, i) => {
    const member = members[i < from.length ? i : i - from.length]!;
    const side = p.at.x < busX ? -1 : 1;
    if (Math.abs(p.at.x - busX) < 2.54) throw new Error(`${p.name} is too close to the bus at x ${busX}; give x so the bus runs at least 2.54 mm from every pin`);
    const end = { x: Math.round((busX + 2.54 * side) * 1e4) / 1e4, y: p.at.y };
    const hit = crosses([p.at, end], blocks);
    if (hit) throw new Error(`The wire from ${p.name} to the bus would run through ${fmtPt(hit)} and connect something else. Move the parts apart or pick another x for the bus.`);
    cmds.push({ type: "bus.unfold", args: { sheet: file, at: { x: busX, y: Math.round((p.at.y - 2.54) * 1e4) / 1e4 }, member, size: { x: 2.54 * side, y: 2.54 }, wire: [p.at], labelAt: end } });
  });
  checkOnPage(doc, (await pageMode(ctx)) === "bounded", { min: { x: Math.min(busX, ...pins.map((p) => p.at.x)), y: top }, max: { x: Math.max(busX, ...pins.map((p) => p.at.x)), y: bottom } }, `The bus ${name}`);
  await dispatch(ctx, cmds, why ?? `bus ${name}: ${from.join(", ")}${to ? ` to ${to.join(", ")}` : ""}`);
  const used = members.slice(0, from.length);
  return `Bus ${name} drawn at x ${busX} (y ${top}…${bottom}) on ${file}; ${pins.length} pins broken out: ${pins.map((p, i) => `${p.name}=${used[i < from.length ? i : i - from.length]}`).join(", ")}. Check with get_net (e.g. the net of ${pins[0]!.name}) or check_cell.`;
}

/** "R1.2" → R1 pin 2. */
export function parsePin(t: string, project?: Project): { ref: string; pin: string } {
  const sp = project ? splitPinRef(project, t) : undefined;
  if (sp) return sp;
  const m = t.match(/^(.+)\.([^.]+)$/);
  if (!m) throw new Error(`"${t}" isn't a pin; use designator.pin, e.g. R1.2`);
  return { ref: m[1]!, pin: m[2]! };
}

async function pinAt(ctx: ToolContext, t: string) {
  const project = await design(ctx);
  const { ref, pin } = parsePin(t, project);
  const loc = pinLocation(project, ref, pin);
  if (!loc) throw new Error(`No pin ${t}. Use get_part ${ref} to see its pins.`);
  return loc;
}

/** The generic library's rail cell for a net (GND, Earth, Chassis, VEE for negative rails, else VCC), in the cell's or person's rail style. */
async function genericRail(ctx: ToolContext, project: Project, net: string): Promise<{ symbol: LibSymbol; fields: Record<string, string>; binding: Record<string, unknown> } | undefined> {
  const stack = librariesOf(project).stack;
  if (stack.some((e) => e.library === GENERIC_LIBRARY && e.policy === "never")) return undefined;
  const cells = genericLibrary().cells;
  const name = /^earth$/i.test(net) ? "Earth" : /^chassis$/i.test(net) ? "Chassis" : isGroundRail(net) ? "GND" : railPointsDown(net) ? "VEE" : "VCC";
  const cell = cells[name]!;
  let person: SymbolStyle | undefined;
  try {
    person = (await ctx.call("prefs.get", {})).symbolStyle;
  } catch {
    person = undefined;
  }
  const placed = placeCell(genericLibrary(), cell, { parameters: { value: net }, style: styleFor(cell, librariesOf(project).style, person) });
  return { symbol: placed.symbol, fields: placed.fields, binding: placed.binding };
}

/** A stack cell's symbol, fields and binding, in the cell's or the person's style (D0331). */
async function stackPlacement(ctx: ToolContext, project: Project, library: string, cellName: string, value?: string) {
  const { cell } = await ctx.call("libraries.cell", { library, cell: cellName });
  let person: SymbolStyle | undefined;
  try {
    person = (await ctx.call("prefs.get", {})).symbolStyle;
  } catch {
    person = undefined;
  }
  const style = styleFor(cell, librariesOf(project).style, person);
  const unsaid = nameAsValue(cell, value);
  if (unsaid) return { ...placeCell({ name: library }, cell, { style }), unsaid };
  try {
    return placeCell({ name: library }, cell, { ...(value ? { parameters: { value } } : {}), style });
  } catch {
    // A value the cell doesn't offer as a choice (an LED's "Red LED"): placed as it is, the text in its Value field.
    const p = placeCell({ name: library }, cell, { style });
    return { ...p, fields: { ...p.fields, ...(value ? { Value: value } : {}) } };
  }
}

/** KiCad's simple parts and what to look for in the library stack instead (batch 14 item 19). */
const STACK_KINDS: [RegExp, { kind: "resistor" | "potentiometer" | "capacitor" | "inductor" | "led" | "diode" | "zener" | "crystal" | "fuse"; text?: string }][] = [
  [/^Device:R_(Potentiometer|POT|Variable|Trim)/i, { kind: "potentiometer" }],
  [/^Device:R(_Small|_US|_Small_US)?$/, { kind: "resistor" }],
  [/^Device:C_Polarized/i, { kind: "capacitor", text: "polarised" }],
  [/^Device:C(_Small)?$/, { kind: "capacitor" }],
  [/^Device:L(_Small)?$/, { kind: "inductor" }],
  [/^Device:LED(_Small)?$/, { kind: "led" }],
  [/^Device:D(_Small)?$/, { kind: "diode" }],
  [/^Device:D_Zener(_Small)?$/, { kind: "zener" }],
  [/^Device:Crystal(_Small)?$/, { kind: "crystal" }],
  [/^Device:Fuse(_Small)?$/, { kind: "fuse" }],
];

/** The library stack's first allowed cell for a simple KiCad part, when its library is `prefer`red (not a fallback). */
export async function stackCellFor(ctx: ToolContext, libId: string): Promise<{ library: string; cell: string; policy: string; title: string; values?: { values: string[]; default?: string } } | undefined> {
  const q = STACK_KINDS.find(([re]) => re.test(libId))?.[1];
  if (!q) return undefined;
  try {
    const r = await ctx.call("libraries.find", { kind: q.kind, ...(q.text ? { text: q.text } : {}), limit: 5 });
    const m = r.matches.find((x) => x.allowed && x.policy === "prefer");
    if (!m) return undefined;
    const title = (await ctx.call("libraries.list", {})).libraries.find((l) => l.name === m.library)?.title ?? m.library;
    return { library: m.library, cell: m.cell, policy: m.policy, title, ...(m.choices?.["value"] ? { values: m.choices["value"] } : {}) };
  } catch {
    return undefined; // no part libraries here (offline tests): KiCad's symbol as before
  }
}

/** The parts of the knowledge base's own libraries that fit the words, also of libraries the open cell doesn't use. */
async function ownParts(ctx: ToolContext, text: string, limit: number): Promise<string[]> {
  try {
    const { libraries, stack } = await ctx.call("libraries.list", {}), names = libraries.map((l) => l.name).filter((n) => n !== KICAD_LIBRARY && n !== GENERIC_LIBRARY && stack.find((e) => e.library === n)?.policy !== "never");
    if (!names.length || !text.trim()) return [];
    const { matches } = await ctx.call("libraries.find", { text, limit: limit + 20, stack: names.map((library) => ({ library, policy: "prefer" as const })) });
    return matches.filter((m) => names.includes(m.library)).slice(0, limit).map((m) => `${m.library}:${m.cell} — ${m.description ? `${m.description}, ` : ""}from this knowledge base's library ${m.library} (draw_circuit, or place_library_part with library and cell)`);
  } catch {
    return []; // no part libraries here (offline tests)
  }
}

/** A symbol from this cell or the KiCad libraries. */
async function loadPart(ctx: ToolContext, libId: string): Promise<{ symbol: LibSymbol; kicad?: string; fromKicad?: boolean }> {
  for (const doc of Object.values((await design(ctx)).sheets)) {
    const symbol = doc.libSymbols[libId];
    if (symbol) return { symbol, ...(doc.kicad?.libSymbols[libId] ? { kicad: doc.kicad.libSymbols[libId] } : {}) };
  }
  const r = await ctx.call("library.get", { libId });
  return { ...r, fromKicad: !libId.startsWith("Zhinu_") };
}

/**
 * The place command for a part (D0335): a symbol from KiCad's libraries is placed bound to
 * "KiCad 9" with its KiCad libId as the cell, so its card says where it came from.
 */
function placeCommand(file: string, part: string, loaded: { symbol: LibSymbol; kicad?: string; fromKicad?: boolean }, rest: Record<string, unknown>): { type: string; args: Record<string, unknown> } {
  const args = { sheet: file, libSymbol: loaded.symbol, ...(loaded.kicad ? { kicad: loaded.kicad } : {}), ...rest };
  if (!loaded.fromKicad) return { type: "symbol.place", args };
  const fields = (rest["fields"] as Record<string, string> | undefined) ?? {};
  return { type: "libraries.place", args: { ...args, binding: { library: KICAD_LIBRARY, cell: part, parameters: fields["Value"] ? { value: fields["Value"] } : {}, why: `placed from KiCad's ${part.split(":")[0]} library` } } };
}
const fromText = (loaded: { fromKicad?: boolean }, part: string) => (loaded.fromKicad ? ` From ${KICAD_LIBRARY_TITLE} › ${part.split(":")[0]}.` : "");

/** Pin positions of a placed part, for the agent to lay out wires. */
export function pinsText(project: Project, ref: string): string {
  const out: string[] = [];
  for (const doc of Object.values(project.sheets)) {
    for (const s of doc.symbols) {
      if (!s.annotations.some((a) => a.reference === ref)) continue;
      for (const p of doc.libSymbols[s.libId]?.pins ?? []) {
        const loc = pinLocation(project, ref, p.number);
        if (loc) out.push(`${ref}.${p.number}${p.name && p.name !== "~" ? ` (${p.name})` : ""} at ${fmtPt(loc.at)}`);
      }
    }
  }
  return [...new Set(out)].join(", ");
}

/** Points a wire must not run through (they'd connect): pins, wire ends, labels, junctions. */
function blockers(doc: SheetDoc): Point[] {
  return [...pinPoints(doc), ...doc.wires.flatMap((w) => [w.a, w.b]), ...doc.labels.map((l) => l.at), ...doc.junctions];
}
const eq = (a: Point, b: Point) => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6;
function crosses(path: Point[], blocks: Point[]): Point | undefined {
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!, b = path[i]!;
    for (const p of blocks) {
      if (eq(p, path[0]!) || eq(p, path.at(-1)!)) continue;
      const onX = a.x === b.x && Math.abs(p.x - a.x) < 1e-6 && p.y >= Math.min(a.y, b.y) - 1e-6 && p.y <= Math.max(a.y, b.y) + 1e-6;
      const onY = a.y === b.y && Math.abs(p.y - a.y) < 1e-6 && p.x >= Math.min(a.x, b.x) - 1e-6 && p.x <= Math.max(a.x, b.x) + 1e-6;
      if (onX || onY) return p;
    }
  }
  return undefined;
}

/** The person's page mode (D0037): "infinite" (default) or "bounded". */
export async function pageMode(ctx: ToolContext): Promise<"infinite" | "bounded"> {
  return ((await ctx.call("prefs.get", {})).page ?? "infinite") as "infinite" | "bounded";
}

/** On a bounded page, refuse anything off the paper. */
export function checkOnPage(doc: SheetDoc, bounded: boolean, box: { min: Point; max: Point }, what: string) {
  if (bounded && !inside(box, paperBox(doc))) {
    throw new Error(`${what} would be off the page (${doc.paper.x}×${doc.paper.y} mm; the person's page is set to bounded). Find room with layout_info, make the circuit more compact, or ask them about another sheet or a larger page.`);
  }
}

/** Add-on tools that sit in a core list: tool name → its module (and other add-ons it needs). */
const SINGLE_TOOL_MODULES: Record<string, Pick<ToolDef, "module" | "needs">> = {
  import_altium: { module: "interop" },
  import_pads: { module: "interop" },
  import_orcad: { module: "interop" },
  get_session_map: { module: "session-map" },
  companion_settings: { module: "companion" },
  sim_model_write: { module: "sim-models" },
  sim_model_validate: { module: "sim-models" },
  sim_model_fit: { module: "sim-models" },
  sim_model_link: { module: "sim-models" },
  // Bring-up and diagnosis steps that read or drive an instrument also need the lab bench.
  bringup_read: { module: "bringup", needs: ["lab"] },
  bringup_supply: { module: "bringup", needs: ["lab"] },
  diagnose_measure: { module: "bringup", needs: ["lab"] },
};

/** Tag a list of tools as an add-on's (D0127). */
const inModule = (module: string, tools: ToolDef[]): ToolDef[] => tools.map((t) => ({ ...t, module }));

/**
 * What a cell opened or made by an agent comes to for the person (batch 55 item 7). An agent follows a window that has a
 * cell open (D0190); one that found none works on the cell by itself, and saying "opened" then sent people looking.
 */
const notShown = (shown: ShownTo | undefined, made?: string): string =>
  !shown || shown.window ? ""
  : ` It is open for you only: the person doesn't see it yet. ${shown.windows
      ? made ? !shown.line ? "It is listed in the Workspace (left) of their Qixi window, and a click opens it: tell them." : `Their Qixi says "Your agent made ${made}" with a Show it button, and lists it in the Workspace (left): tell them.` : "Tell them to open it in Qixi: a click on it in the Workspace (left), or its name in Find a cell… there."
      : `They have no Qixi window open: tell them ${made ? "it will be in the Workspace (left) when they open Qixi, and a click opens it" : "to open Qixi and pick it in the Workspace (left), or by its name in Find a cell… there"}.`}`;

export const TOOLS: ToolDef[] = [
  tool("list_cells", "List cells that can be opened in the live Zhinü session, and which one is open now. \"design\" in tool and parameter names means a cell (D0452).", {}, async (_a, ctx) => {
    const list = await ctx.call("cells.list", {});
    const st = await ctx.call("state.get", {});
    // An empty list says why (Niulang D0084): a knowledge base with items but no schematics has no cells; its boards are items.
    if (!list.length) return `Open now: ${st?.designId ?? "(none)"}\nNo Zhinü cells in this knowledge base (it may hold Niulang cells only: if niulang_cells is among your tools, look there).`;
    // The projects too (batch 32 g5), so create_cell can put a task's cells in one.
    const projects = await ctx.call("projects.list", {}).catch(() => [] as ProjectInfo[]);
    const mine = projectOfCell(st?.designId, projects);
    return [`Open now: ${st?.designId ?? "(none)"}${mine && !projects.find((p) => p.folder === mine)?.lone ? ` (project ${mine})` : ""}`, ...list.map((d) => `${d.id}  ${d.label}`), ...(projects.some((p) => !p.lone) ? [`Projects: ${projects.filter((p) => !p.lone).map((p) => `${p.folder}${p.title && p.title !== p.folder ? ` (${p.title})` : ""}: ${p.items.join(", ")}`).join("; ")}`] : [])].join("\n");
  }),

  tool("open_cell", "Open a cell to work on: in the user's window you work with, when one has a cell open (their other windows keep their own cells), else for you alone; the answer says which. A cell with only a 3D shape is shown in 3D in the person's window. Use an id from list_cells.", { id: z.string() }, async ({ id }, ctx) => {
    const r = await ctx.call("cell.open", { id }).catch(async (e: unknown) => {
      // A cell with only a 3D shape has nothing to work on here, but it can be looked at (Ben asked for one on 2026-12-31 and got "No design").
      if (!(e instanceof Error && e.message === `No design ${id}`) || !(await ctx.call("projects.list", {})).some((p) => p.items.includes(id))) throw e;
      return ctx.call("view.openTab", { tab: "3d", cell: id });
    });
    if (r && "delivered" in r) return `${id} has no schematic. ${r.delivered ? "Its 3D view is opened in the person's window" : "Nobody has a Qixi window open to show its 3D view in"}; the cell open for you is the same as before.`;
    await ctx.reload?.();
    const now = r?.designId ?? id;
    return `Opened ${now}.${r?.guess ? ` "${id}" is an old name that no cell has now; ${now} is the one whose folder is called that. Make sure it is the cell that was meant before you change anything.` : now !== id ? ` It was called ${id} before.` : ""}${r?.saveProblem ? ` ${r.saveProblem}.` : ""}${notShown(r?.shown)}`;
  }),

  tool(
    "create_cell",
    "Start a new, empty cell (no type: any can hold a schematic, a layout and 3D) and open it in the user's window you work with; the answer says when they don't see it yet. Name it the way the person said. Cells made for one task go in ONE project named for the task (\"Y harness demo\": its boards, cables and system cell), never one project per cell: give `project` on the first cell (an existing project's folder, or a new name), and the same on the next. With no `project` it goes in the open cell's project: only when it belongs to that task; say which project you used. A cell unrelated to the open one gets `project` with a new name. A cell is for everybody: when one in the project has the name this is refused and says whose it is; ask the person whether they mean that one (open_cell) or another name, and never pick a name like amp-2 for them. When you draw its circuit, name every net that carries a signal or a supply by its function (vin, vout, fb, clk, v3v3) with add_label, never left as Net-(…) (D0502).",
    {
      name: z.string(),
      project: z.string().optional().describe('The project to put it in: an existing project\'s folder (list_cells lists them), or a new project\'s name ("Y harness demo"), made now and shared by later calls with the same name; "robot/boards" for a folder in one. Leave out to use the open cell\'s project.'),
      library: z.string().optional().describe("Instead of a project: make it inside this knowledge base library (libraries/<library>/, D0514), e.g. a reusable circuit kept with the parts. A library part's bench: use make_testbench, which names it <part>-tb-<test>"),
    },
    async ({ name, project, library }, ctx) => {
      if (library) {
        if (project) throw new Error("Give project or library, not both");
        const r = await ctx.call("cell.create", { name, library });
        await ctx.reload?.();
        return `Created${r.shown?.window === false ? "" : " and opened"} "${name}" (${r.designId}) in library ${library} (libraries/${library}/). It's empty: place parts with place_part / place_array.${notShown(r.shown, name)}${alsoText(r)}`;
      }
      // Batch 32 g5: the agent made five one-cell projects for one demo. With no project, the open cell's (as the UI's Add a cell… does).
      const before = await ctx.call("projects.list", {}).catch(() => [] as ProjectInfo[]);
      const st = await ctx.call("state.get", {}).catch(() => undefined);
      const asked = project?.trim();
      const exact = asked ? before.find((p) => !p.lone && (p.folder === asked || p.title === asked))?.folder : undefined;
      // A new name whose folder slug is an existing project's joins that project (the "next calls with the same name" rule);
      // the answer says so plainly, so an agent that meant a new project notices (batch 32 review, Y finding 1).
      const bySlug = asked && !exact ? before.find((p) => !p.lone && p.folder === cellFolderName(asked))?.folder : undefined;
      const existing = exact ?? bySlug;
      const openProject = asked ? undefined : projectForNew(st?.designId, before);
      const target = existing ?? asked ?? openProject;
      const r = await ctx.call("cell.create", { name, ...(target ? { project: target } : {}) });
      await ctx.reload?.();
      const after = await ctx.call("projects.list", {}).catch(() => [] as ProjectInfo[]);
      const inProject = projectOfCell(r.designId, after);
      const made = after.find((p) => p.folder === inProject), title = made?.title;
      const where = !inProject
        ? ""
        : existing || openProject
          ? ` in project ${inProject}${title && title !== inProject ? ` (${title})` : ""}${openProject ? ", the open cell's project" : ""}${bySlug ? `. "${asked}" names the existing project ${bySlug}, so the cell joined it; for a separate project, give a name that differs` : ""}`
          : asked
            ? ` in a new project ${inProject}; give project "${inProject}" to the next cells of this task`
            : `, straight under projects/ (no cell of theirs was open in a project). For more cells of one task, give them all one \`project\` name`;
      return `Created${r.shown?.window === false ? "" : " and opened"} "${name}" (${r.designId})${where}. It's empty: place parts with place_part / place_array.${notShown(r.shown, name)}${alsoText(r)}`;
    },
  ),

  tool(
    "open_folder",
    "Show where the cell's files are on disk and open that folder in the person's file manager: the cell's own folder in the knowledge base (once saved, \"design\"), the original KiCad folder (\"source\"), or the whole knowledge base (\"kb\"; \"workspace\", its old name, works too).",
    { which: z.enum(["design", "source", "kb", "workspace"]).default("design") },
    async ({ which }, ctx) => {
      await design(ctx);
      const r = await ctx.call("files.reveal", { root: kbRootOf(which) });
      return `Opened ${r.opened} in the file manager.`;
    },
  ),

  tool(
    "export_kicad",
    "Write the open cell as a KiCad project, for PCB layout in KiCad. If KiCad is installed, its own netlist of the export is compared with Zhinü's. Symbols with a schematic behind them (D0166) become KiCad sheet boxes with the same pins, or with `flatten` their contents are copied onto the parent sheet; the result lists each one changed. A cell with several pages (D0461) becomes one KiCad sub-sheet per extra page, joined by hierarchical labels and sheet pins. Tell the person where the files are, whether the check passed, and what was changed for KiCad.",
    { flatten: z.boolean().optional().describe("Flatten symbols with a schematic behind them instead of making sheet boxes"), row: z.string().optional().describe("A row of the cell's table (cell_table): its unfitted parts DNP, its changed values written; KiCad 9 has no variants, so one export per row") },
    async ({ flatten, row }, ctx) => {
      await design(ctx);
      const r = await ctx.call("cell.export", { ...(flatten ? { symbolViews: "flatten" as const } : {}), ...(row ? { row } : {}) });
      return [`Exported to ${r.dir}: ${r.files.join(", ")}.`, ...(r.footprintsMissing ? [`Footprints nobody here has, so KiCad won't find them: ${r.footprintsMissing.join(", ")}. Place those parts from their library again, or choose other footprints.`] : []), ...(r.checks ? [`Check before ordering config ${row} (tell the person): ${r.checks.join("; ")}.`] : []), ...(r.notes ? [`Notes on the sheet (Q0026, picked with notes_for_export): ${r.notes}.`] : []), r.check ? `${r.check.ok ? "✓" : "✗"} ${r.check.message}.` : "(kicad-cli isn't installed here, so the export wasn't checked.)", ...(r.pages ?? []).map((m) => `Changed for KiCad: ${m}`), ...(r.changed ?? []).map((c) => `Changed for KiCad: ${c.message}`), `Open ${r.files[0]} in KiCad to lay out the PCB.`].join("\n");
    },
  ),

  tool(
    "cell_items",
    "The open cell's rows in the person's Workspace (the simple tree beside Files, D0298, D0452): Schematic (its sheets), the layout (named by the technology: PCB, IC process, package substrate), Parts by kind (a part that is itself a cell, e.g. a die, is marked with its cell id), Datasheets, Simulations, Checks (ERC; DRC / LVS when run), Notes, Outputs (out of date or not), then the knowledge base's other cells. Same rows, same order as the person's Workspace tab: use it to say where something is in words the person can follow. \"design\" in tool names means a cell (D0452).",
    { all: z.boolean().optional().describe("List every row (default: the first 12 under each entry)") },
    async ({ all }, ctx) => {
      await design(ctx);
      return (await ctx.call("cell.items", { text: true, ...(all ? { all } : {}) })).text ?? "";
    },
  ),

  tool(
    "cell_summary",
    "Overview of the open cell: sheets and parts (designator, value, library symbol). Use `filter` to narrow down large cells.",
    { filter: z.string().optional().describe("Only parts whose designator, value or library id contains this text"), limit: z.number().int().default(200) },
    async ({ filter, limit }, ctx) => {
      const project = await design(ctx);
      const parts: string[] = [];
      for (const doc of Object.values(project.sheets)) {
        for (const s of doc.symbols) {
          if (doc.libSymbols[s.libId]?.power !== "none") continue;
          for (const a of s.annotations) {
            const line = `${a.reference}  ${s.fields["Value"] ?? ""}  (${s.libId})`;
            if (!filter || line.toLowerCase().includes(filter.toLowerCase())) parts.push(line);
          }
        }
      }
      const uniq = [...new Set(parts)].sort((x, y) => x.localeCompare(y, "en", { numeric: true }));
      return [
        `Design: ${project.name} (${Object.keys(project.sheets).length} sheet files), ${uniq.length} parts${filter ? ` matching "${filter}"` : ""}:`,
        ...uniq.slice(0, limit),
        ...(uniq.length > limit ? [`… ${uniq.length - limit} more (use filter)`] : []),
      ].join("\n");
    },
  ),

  tool("get_part", "A part's position, fields and every pin with where it connects (mm), its net and any labels on it, e.g. ref='U1'.", { ref: z.string() }, async ({ ref }, ctx) => {
    const project = await design(ctx);
    const nets = (await ctx.call("query.netlist", {})).nets;
    const netOf = new Map<string, string>();
    for (const n of nets) for (const node of n.nodes) netOf.set(node, n.name);
    const lines: string[] = [];
    for (const [file, doc] of Object.entries(project.sheets)) {
      for (const s of doc.symbols) {
        const ann = s.annotations.find((a) => a.reference === ref);
        if (!ann) continue;
        const lib = doc.libSymbols[s.libId];
        if (!lines.length) lines.push(`${ref}: ${s.libId}`, `  On ${file} at ${fmtPt(s.at)} (mm), rotation ${s.rotation}°${s.mirror ? `, mirrored ${s.mirror}` : ""}`, ...Object.entries(s.fields).filter(([, v]) => v).map(([k, v]) => `  ${k}: ${v}`), "Pins (number, name, type, where it connects → net; labels on it):");
        for (const p of lib?.pins ?? []) {
          if (p.unit !== 0 && p.unit !== ann.unit) continue;
          const loc = pinLocation(project, ref, p.number);
          // On the pin, or at the far end of a stub wire from it (D0359).
          const at = (q: Point) => (l: { at: Point }) => Math.abs(l.at.x - q.x) < 1e-6 && Math.abs(l.at.y - q.y) < 1e-6;
          const ends = loc ? [loc.at, ...doc.wires.flatMap((w) => (at(loc.at)({ at: w.a }) ? [w.b] : at(loc.at)({ at: w.b }) ? [w.a] : []))] : [];
          const on = doc.labels.filter((l) => ends.some((q) => at(q)(l)));
          lines.push(`  ${p.number}${p.name && p.name !== "~" ? ` ${p.name}` : ""} [${p.type}]${loc ? ` at ${fmtPt(loc.at)}` : ""} → ${netOf.get(`${ref}.${p.number}`) ?? "?"}${on.length ? `; ${on.map((l) => `${l.kind} label ${l.text} pointing ${DIR_WORD[((Math.round(l.angle) % 360) + 360) % 360] ?? l.angle}`).join(", ")}` : ""}`);
        }
      }
    }
    if (!lines.length) throw new Error(`No part ${ref}`);
    const ids = new Set(Object.values(project.sheets).flatMap((d) => d.symbols.filter((s) => s.annotations.some((a) => a.reference === ref)).map((s) => s.uuid)));
    // Own and inherited knowledge (D0086).
    const r = resolveKnowledge(project, { type: "symbol", id: [...ids][0]! });
    if (r.facts.length || r.groups.length) lines.push("Knowledge (own and inherited from groups):", ...resolvedText(project, r).split("\n").slice(1));
    return [...new Set(lines)].join("\n");
  }),

  tool("get_net", "Every pin on a net, e.g. name='GND', 'IN', '/IN', 'V(amp/FB)' (a sub-sheet's net, D0502).", { name: z.string() }, async ({ name }, ctx) => {
    await design(ctx);
    const nets = (await ctx.call("query.netlist", {})).nets;
    const resolved = () => {
      const r = resolveSignal(name, nets.map((x) => netSignal(x.name)));
      return r.found?.net ? nets.find((x) => x.name === r.found!.net) : undefined;
    };
    const n = nets.find((x) => x.name === name) ?? nets.find((x) => x.name === `/${name}`) ?? resolved();
    if (!n) throw new Error(`No net "${name}". Nets containing it: ${nets.filter((x) => x.name.includes(name)).slice(0, 10).map((x) => x.name).join(", ") || "none"}`);
    const project = await design(ctx);
    const r = resolveKnowledge(project, { type: "net", name: n.name });
    return [
      `${n.name}${n.power ? " (power)" : ""}: ${n.nodes.join(" ")}`,
      ...(r.facts.length || r.groups.length ? ["Knowledge (own and inherited from groups):", ...resolvedText(project, r).split("\n").slice(1)] : []),
    ].join("\n");
  }),

  tool(
    "check_cell",
    "Electrical rules check, the same rules and results as KiCad's ERC: unconnected pins, conflicting pin types (two outputs joined…), inputs and power inputs with nothing driving them (a power net needs a power output, or mark_powered when its supply comes from outside: never place PWR_FLAG symbols). Also Zhinü's own warnings: power symbols upside down or drawn on top of a part, connections with no wire so the net can't be clicked (add_net_wires fixes them), and supply rails made by a resistor divider feeding active parts (use a regulator, or ask the person). As info (not an error), the nets that join parts but have no name (KiCad's Net-(R1-Pad2)): name each by its function with add_label (D0502). With show=true the problems are marked on the schematic; a mark goes by itself once its problem is gone. The person can also run it without AI (its hotkey, listed under ?).",
    { show: z.boolean().default(true), why: z.string().optional() },
    async ({ show, why }, ctx) => {
      const project = await design(ctx);
      const v = runErc(project);
      const who = (x: (typeof v)[number]) => x.items.map((i) => i.text).join(" ↔ ");
      if (show) {
        const group = "erc";
        const cmds: unknown[] = [{ type: "overlay.clear", args: { group, mine: true } }];
        for (const x of v.slice(0, 60)) cmds.push({ type: "overlay.add", args: { kind: "comment", text: ercMarkText(x), color: x.severity === "error" ? "attention" : "warn", anchor: ercAnchor(project, x), group } });
        await dispatch(ctx, cmds, why ?? "electrical rules check");
      }
      // Info, not an error (D0502): nets that join parts but nobody named; a name says what a net does.
      const nl = computeNetlist(project);
      const unnamed = unnamedSignalNets(nl.nets);
      const info: string[] = unnamed.length
        ? [`Info: ${unnamed.length} unnamed net${unnamed.length === 1 ? "" : "s"} join${unnamed.length === 1 ? "s" : ""} parts (not an error; a name says what the net does, e.g. vin, vout, fb, clk, v3v3; add_label names one):`, ...unnamed.slice(0, 40).map((n) => `- ${unnamedNetLabel(n.name)}: ${n.nodes.map((x) => `${x.ref}.${x.pin}`).join(" ")}`), ...(unnamed.length > 40 ? [`- and ${unnamed.length - 40} more`] : [])]
        : [];
      // How it reads (D0512), in one line: check_readability lists the findings.
      const rd = checkReadability(project, { netlist: nl });
      const readLine = `Readability ${rd.score} / 100${rd.total ? ` (${rd.total} finding${rd.total === 1 ? "" : "s"}: check_readability lists them and what would read better)` : ""}.`;
      info.push(readLine);
      if (!v.length) return ["No problems found (KiCad's ERC rules: pin conflicts, undriven inputs, unconnected pins).", ...info].join("\n");
      const errors = v.filter((x) => x.severity === "error").length;
      return [`${errors} errors, ${v.length - errors} warnings${show ? " (marked on the schematic; clear_my_overlays removes the marks)" : ""}:`, ...v.map((x) => `- ${x.severity}: ${x.message}: ${who(x)}${x.rule === "power_pin_not_driven" && x.net ? ` (if ${x.net} comes from outside, e.g. a connector: mark_powered net "${x.net}")` : ""}${x.rule === "net_no_wire" || x.rule === "pin_touch" ? " (add_net_wires puts a short wire in)" : ""}`), ...info].join("\n");
    },
  ),

  tool("qixi_tour", "How to show your person round Qixi, step by step (Qixi Q0127). Call it when they type \"Start the Qixi tour\", ask to be shown round, or have just connected you, and follow it.", {}, async (_a, ctx) => qixiTour((await ctx.call("access.me", {}).catch(() => undefined))?.level)),
  tool("schematic_drawing_guide", "How to draw a schematic people can read (D0512): page plan, generic parts, orientation, wires vs labels, supplies, the page. Read it before drawing more than a few parts; every agent follows it, in Zhinü's chat or through MCP.", {}, async () => SCHEMATIC_DRAWING_GUIDE),

  tool(
    "check_readability",
    "The readability check (D0512): plain code looks at how the open cell's schematic reads, the same way every time. Finds texts written over parts or each other, parts on top of each other, wires across a part's body, label pairs a short wire would replace, a page joined mostly by labels with no wires, parts far from what they connect to, ground pointing up, anything off the page. Returns a score out of 100 and each finding with what would read better. Run it when you finish drawing and fix what it finds; show=true marks the findings on the schematic like the electrical check (clear_my_overlays removes them).",
    { sheet: z.string().optional().describe("One page (sheet file or path); default every page"), show: z.boolean().default(false), why: z.string().optional() },
    async ({ sheet, show, why }, ctx) => {
      const project = await design(ctx);
      const r = checkReadability(project, sheet ? { sheet } : {});
      // Earlier marks of this check are stale whatever this run shows (batch 33 review): always cleared, only the
      // checked page's when `sheet` is given, so the other pages keep theirs.
      const group = "readability";
      const pages = sheet ? sheetInstances(project).filter((i) => i.path === sheet || i.file === sheet).map((i) => i.path) : [];
      const old = Object.values(project.overlays).some((o) => o.group === group && (!sheet || pages.includes((o.anchor as { path?: string }).path ?? "")));
      if (show || old) {
        const cmds: unknown[] = sheet ? pages.map((page) => ({ type: "overlay.clear", args: { group, mine: true, page } })) : [{ type: "overlay.clear", args: { group, mine: true } }];
        if (show) for (const x of r.findings.slice(0, 60)) cmds.push({ type: "overlay.add", args: { kind: "comment", text: readabilityMarkText(x), color: "warn", anchor: readabilityAnchor(project, x), group } });
        await dispatch(ctx, cmds, why ?? (show ? "readability check" : "cleared the readability check's old marks"));
      }
      return readabilityText(r) + (show && r.findings.length ? "\n(Marked on the schematic; clear_my_overlays removes the marks.)" : "");
    },
  ),

  tool(
    "add_net_wires",
    "Put a short wire into connections made with no wire (check_cell's net_no_wire and pin_touch: a power symbol, label, sheet box's pin or part straight on a pin end), so every net has a wire to click and its card can be opened (D0359). The label, power symbol or smaller part moves out along the pin by a grid step (longer if taken) and keeps its other wires; a wire joins the two. Give `at` (mm) for one connection; without it, every one on the sheet (or every sheet). One undo step.",
    { sheet: z.string().optional().describe("Sheet file; default every sheet"), at: z.object({ x: z.number(), y: z.number() }).optional(), why: z.string().optional() },
    async ({ sheet, at, why }, ctx) => {
      const project = await design(ctx);
      const files = sheet ? [sheet] : Object.keys(project.sheets);
      const cmds: unknown[] = [];
      let n = 0;
      for (const f of files) {
        const doc = project.sheets[f];
        if (!doc) throw new Error(`No sheet ${f}`);
        const c = stubFixAll(doc, f, at ? { only: { x: snapMm(at.x), y: snapMm(at.y) } } : {});
        n += c.filter((x) => x.type === "wire.add").length;
        cmds.push(...c);
      }
      if (!cmds.length) return at ? `No connection without a wire at ${fmtPt(at)} (check_cell lists them).` : "Every connection already has a wire.";
      await dispatch(ctx, cmds, why ?? "short wires into connections that had none (D0359)");
      return `Added ${n} short wire${n === 1 ? "" : "s"}; every one of those nets now has a wire to click. One undo step.`;
    },
  ),

  tool("reimport_kicad", "Bring changes the person made in KiCad back into the open cell: from the KiCad files it came from, or from Zhinü's KiCad export if that's newer. KiCad's edits come in; changes made in Zhinü to things KiCad didn't touch stay; one undo step.", { why: z.string().optional() }, async (_a, ctx) => {
    await design(ctx);
    const r = await ctx.call("cell.reimport", {});
    return r.summary.length ? `From ${r.from}:\n${r.summary.map((x) => `- ${x}`).join("\n")}${r.keptFromZhinu ? `\nKept ${r.keptFromZhinu} object(s) made in Zhinü that the KiCad file doesn't have.` : ""}${r.notes?.length ? `\n${r.notes.join("\n")}` : ""}` : `No changes in ${r.from}.`;
  }),

  tool(
    "import_netlist",
    "Make a new cell from a netlist another EDA tool wrote: Altium (Protel netlist), OrCAD (PCB II), Allegro, PADS (PADS-PCB ASCII), CADSTAR, Cadence Virtuoso (CDL/SPICE) or EDIF 2 0 0. The format is detected. A netlist has parts and connections but no drawing, so each part becomes a box with its pins and every connected pin a label with its net name; tidy it up afterwards if the person wants. Give `path` (a file on this computer) or `text`.",
    { path: z.string().optional(), text: z.string().optional(), name: z.string().optional(), another: ANOTHER },
    async ({ path, text, name, another }, ctx) => {
      const r = await ctx.call("cell.importNetlist", { ...(path ? { path } : {}), ...(text ? { text } : {}), ...(name ? { name } : {}), ...(another ? { another } : {}) });
      await ctx.reload?.();
      if (r.there) return `${fileThereWords(r.there)}. Tell the person.${notShown(r.shown)}`;
      return `${r.shown?.window === false ? "Made" : "Opened"} ${r.designId}: ${r.parts} parts, ${r.nets} nets from a ${r.format} netlist.${r.warnings.length ? `\nWarnings:\n${r.warnings.slice(0, 10).map((w) => `- ${w}`).join("\n")}` : ""}${notShown(r.shown, name ?? "…")}${alsoText(r)}`;
    },
  ),

  tool(
    "import_altium",
    "Make a new cell from Altium Designer schematics (.SchDoc files on this computer; give all sheets of a multi-sheet project). Parts keep their drawing and position; wires, net labels, power ports, ports, sheet symbols, junctions, no-ERC markers, buses, signal harnesses and repeated (multi-channel) sheets come along; older ASCII .SchDoc files too. Tell the person about the warnings.",
    { paths: z.array(z.string()).min(1), name: z.string().optional(), another: ANOTHER },
    async ({ paths, name, another }, ctx) => {
      const r = await ctx.call("cell.importAltium", { paths, ...(name ? { name } : {}), ...(another ? { another } : {}) });
      await ctx.reload?.();
      if (r.there) return `${fileThereWords(r.there)}. Tell the person.${notShown(r.shown)}`;
      return `${r.shown?.window === false ? "Made" : "Opened"} ${r.designId}: ${r.parts} parts.${r.warnings.length ? `\nWarnings:\n${r.warnings.slice(0, 15).map((w) => `- ${w}`).join("\n")}` : ""}${notShown(r.shown, name ?? "…")}${alsoText(r)}`;
    },
  ),

  tool(
    "import_pads",
    "Make a new cell from a PADS Logic schematic: its ASCII export (.txt starting *PADS-LOGIC…; in PADS Logic: File » Export, all sections). The native .sch is binary and can't be read: ask for the ASCII export. Parts keep their drawing and position; wires, junctions, power and off-page symbols and net names come along; several sheets get a top sheet holding them. Tell the person about the warnings.",
    { path: z.string(), name: z.string().optional(), another: ANOTHER },
    async ({ path, name, another }, ctx) => {
      const r = await ctx.call("cell.importPads", { path, ...(name ? { name } : {}), ...(another ? { another } : {}) });
      await ctx.reload?.();
      if (r.there) return `${fileThereWords(r.there)}. Tell the person.${notShown(r.shown)}`;
      return `${r.shown?.window === false ? "Made" : "Opened"} ${r.designId}: ${r.parts} parts.${r.warnings.length ? `\nWarnings:\n${r.warnings.slice(0, 15).map((w) => `- ${w}`).join("\n")}` : ""}${notShown(r.shown, name ?? "…")}${alsoText(r)}`;
    },
  ),

  tool(
    "import_orcad",
    "Make a new cell from an OrCAD Capture design (.DSN on this computer). Experimental: Capture 16 and later only; parts come with their library drawings (a box where one can't be read), wires and net names, and the connections match OrCAD's. Older cells are refused: then ask the person for a netlist from OrCAD (Tools » Create Netlist, PCB II or Allegro) and use import_netlist. Tell the person about the warnings.",
    { path: z.string(), name: z.string().optional(), another: ANOTHER },
    async ({ path, name, another }, ctx) => {
      const r = await ctx.call("cell.importOrcad", { path, ...(name ? { name } : {}), ...(another ? { another } : {}) });
      await ctx.reload?.();
      if (r.there) return `${fileThereWords(r.there)}. Tell the person.${notShown(r.shown)}`;
      return `${r.shown?.window === false ? "Made" : "Opened"} ${r.designId}: ${r.parts} parts.${r.warnings.length ? `\nWarnings:\n${r.warnings.slice(0, 15).map((w) => `- ${w}`).join("\n")}` : ""}${notShown(r.shown, name ?? "…")}${alsoText(r)}`;
    },
  ),

  tool(
    "export_netlist",
    "Write the open cell as a netlist another tool reads: protel (Altium), orcadpcb2 (OrCAD and most PCB tools), allegro (Cadence Allegro PCB), edif (EDIF 2 0 0 netlist: OrCAD Capture, Virtuoso, Altium), pads (PADS Layout), cadstar, cdl (Cadence Virtuoso, LVS). Saved in the cell's exports folder. For KiCad (and Altium's KiCad import), use export_kicad instead.",
    { format: z.enum(["protel", "orcadpcb2", "allegro", "pads", "cadstar", "cdl", "edif"]), row: z.string().optional().describe("A row of the cell's table (cell_table): its unfitted parts are left out") },
    async ({ format, row }, ctx) => {
      await design(ctx);
      const r = await ctx.call("cell.exportNetlist", { format, ...(row ? { row } : {}) });
      return `Wrote ${r.file} (${r.text.split("\n").length} lines).`;
    },
  ),

  tool(
    "get_review_queue",
    "What waits for the person to check: your and other agents' pending proposals, parts/wires/labels and knowledge facts agents made that nobody verified, anything disputed, and open comment threads. Use it when they ask what to review; go through items with them and record their verdicts (record_verdict, decide_proposal, resolve_comment).",
    {},
    async (_a, ctx) => {
      const project = await design(ctx);
      const q = reviewQueue(project);
      if (!q.length) return "Nothing waiting for review.";
      const comments = project.comments ?? {};
      return q.map((i) => {
        const id = `#${i.id.slice(0, 8)}`;
        switch (i.kind) {
          case "proposal": return `- proposal ${id} "${i.title}" by ${i.by}: ${i.changes} pending change(s)`;
          case "comment": return `- comment thread ${id} by ${i.by}: "${i.title}"${i.replies ? ` (${i.replies} repl${i.replies > 1 ? "ies" : "y"}: ${Object.values(comments).filter((c) => c.replyTo === i.id).map((c) => `"${c.text}"`).join(", ")})` : ""}`;
          case "fact": return `- fact ${id} by ${i.by}${i.stale ? " (OUT OF DATE)" : ""}: ${i.title}`;
          case "edit": return `- ${i.title} ${id}, made by ${i.by}, not verified`;
          case "disputed": return `- DISPUTED ${id}: ${i.title}`;
        }
      }).join("\n");
    },
  ),

  tool(
    "add_comment",
    "Start a review comment thread about a part, pin, net or the cell (shown on the schematic and in get_review_queue / the person's /review), or reply to one with `thread` (an id from get_review_queue). Use for questions and concerns the person should look at, not for explanations (use overlays for those).",
    { about: z.string().optional().describe('A part "R1", pin "U1.3" or net "GND"; omit when replying'), thread: z.string().optional(), text: z.string() },
    async ({ about, thread, text }, ctx) => {
      const project = await design(ctx);
      const root = thread ? Object.keys(project.comments ?? {}).find((id) => id.startsWith(thread.replace(/^#/, ""))) : undefined;
      if (thread && !root) throw new Error(`No comment thread ${thread}`);
      const anchor = about ? await one(ctx, about) : undefined;
      if (!root && !anchor) throw new Error("Say what the comment is about (about) or which thread it answers (thread)");
      const r = await dispatch(ctx, [{ type: "comment.add", args: { text, ...(root ? { replyTo: root } : { anchor }) } }], root ? "reply to a comment" : `comment on ${about}`);
      return `${root ? "Replied" : "Comment added"} (#${(root ?? r.created[0]!).slice(0, 8)}).`;
    },
  ),

  tool(
    "resolve_comment",
    "Mark a comment thread resolved when the person says it's settled (or open it again with resolved=false).",
    { thread: z.string(), resolved: z.boolean().default(true) },
    async ({ thread, resolved }, ctx) => {
      const project = await design(ctx);
      const id = Object.keys(project.comments ?? {}).find((x) => x.startsWith(thread.replace(/^#/, "")));
      if (!id) throw new Error(`No comment thread ${thread}`);
      await dispatch(ctx, [{ type: "comment.resolve", args: { uuid: id, resolved } }], resolved ? "resolved a comment thread" : "reopened a comment thread");
      return resolved ? "Resolved." : "Open again.";
    },
  ),

  tool(
    "set_kicad_link",
    "For a cell copied from KiCad: linked=false cuts Zhinü's copy loose from the KiCad original (re-import refused, the original never read again; the copy stands on its own, e.g. when the person moves the cell to Zhinü for good); linked=true allows bringing KiCad's changes in again.",
    { linked: z.boolean() },
    async ({ linked }, ctx) => {
      await design(ctx);
      await ctx.call("cell.setLinked", { linked });
      return linked ? "Linked: reimport_kicad can bring the original's changes in." : "Unlinked: Zhinü won't read the KiCad original any more; its copy is complete on its own.";
    },
  ),

  tool("get_bom", "Bill of materials, grouped by value and footprint, the same as KiCad's (kicad-cli sch export bom --group-by Value,Footprint): what the person's BOM & configs window shows and its Export BOM… CSV writes. Zhinü also keeps it as exports/bom.csv in the cell's folder. config (or row, its old name): one of the cell's configs (see cell_configs): its unfitted parts are left out (as --exclude-dnp) and its changed values used; a Simulation only config has no BOM.", { config: z.string().optional(), row: z.string().optional().describe("The config's old name (row); use config") }, async ({ config, row: oldRow }, ctx) => {
    const row = config ?? oldRow;
    const p = await design(ctx);
    const t = row ? (await ctx.call("cell.table", {})).table : null;
    const applied = row ? applyRow(p, t ?? undefined, row) : undefined;
    if (applied?.row?.kind === "simulation") return `${row} is Simulation only: it has no BOM (Export BOM… and the release check refuse it).`;
    const rows = bomRows(applied?.project ?? p, applied?.row ? { excludeDnp: true, configs: applied.partConfigs } : {});
    if (!rows.length) return "No parts yet.";
    return [...(applied?.row ? [`Config ${applied.row.row}${applied.row.partNumber ? ` (${applied.row.partNumber})` : ""}${applied.applied.length ? `: ${applied.applied.join(", ")}` : ""}`] : []), "Refs | Value | Footprint | Qty", ...rows.map((r) => `${refRanges(r.refs)} | ${r.value} | ${r.footprint || "(none)"} | ${r.qty}${r.dnp ? " | DNP" : ""}${r.offBoard ? " | off-board" : ""}`), ...(applied?.checks.length ? ["Check before ordering (tell the person):", ...applied.checks.map((w) => `- ${w}`)] : [])].join("\n");
  }),

  tool(
    "trace_signal_path",
    "Find the signal path between two points (pins like 'J1.3', parts like 'U5', or net names), crossing parts but not power nets. It is structural (shortest wiring route); it does not know which pins are inputs or outputs inside a part. With draw=true (default) it is shown to the user as highlighted nets and numbered steps. When the open cell is a board placed in a system (or is a system), it continues across connectors and cables into other boards: name a point on another board as 'A2:U9', 'A2:U9.1' or 'A2:VIN' (instance path, colon, point); if the board is in several systems, pass `system` (a folder from system_cells).",
    { from: z.string(), to: z.string(), draw: z.boolean().default(true), why: z.string().optional().describe("Why you're tracing it (shown in the history)"), system: z.string().optional().describe("The system to trace in, when the board is in more than one") },
    async ({ from, to, draw, why, system }, ctx) => {
      await design(ctx);
      await ctx.call("presence.set", { status: `tracing ${from} → ${to}` });
      const qualified = from.includes(":") || to.includes(":") || !!system;
      let r = qualified ? null : await ctx.call("query.trace", { from, to });
      let across: { trace: NonNullable<Awaited<ReturnType<typeof ctx.call<"system.trace">>>["trace"]>; viewPath: string; text: string } | undefined;
      if (!r) {
        // Not on this board: perhaps on another board of the system (D0120).
        const x = await ctx.call("system.trace", { from, to, ...(system ? { system } : {}) }).catch(() => undefined);
        if (x?.trace) {
          r = x.trace;
          across = { trace: x.trace, viewPath: x.chosen?.paths[0] ?? "", text: x.text };
        } else if (x && (qualified || (x.systems.length > 1 && !x.chosen))) {
          // Asked about another board, or the board is in several systems: say so (the answer names the systems to choose from).
          await ctx.call("presence.set", { status: `no path ${from} → ${to}` });
          return x.text;
        }
      }
      if (!r) {
        await ctx.call("presence.set", { status: `no path ${from} → ${to}` });
        return `No path from ${from} to ${to} without crossing power nets.`;
      }
      if (across) {
        const x = { text: across.text };
        const myNets = new Set(across.trace.crossings.flatMap((c) => c.members.filter((m) => m.path === across!.viewPath).map((m) => m.net)));
        if (draw) {
          const group = `trace:${from}→${to}`;
          const cmds: unknown[] = [{ type: "overlay.clear", args: { group, mine: true } }];
          let n = 1;
          for (const net of myNets) cmds.push({ type: "overlay.add", args: { kind: "highlight", anchor: { type: "net", name: net }, group } });
          // Parts of this board carry its instance path ("A1:R1"); other boards' parts are in the text only.
          const mine = (ref: string) => (across!.viewPath ? (ref.startsWith(`${across!.viewPath}:`) ? ref.slice(across!.viewPath.length + 1) : undefined) : ref.includes(":") ? undefined : ref);
          for (const s of across.trace.steps) {
            const ref = s.kind === "part" ? mine(s.ref) : undefined;
            if (ref) cmds.push({ type: "overlay.add", args: { kind: "step", label: String(n++), anchor: await one(ctx, ref), group } });
          }
          await dispatch(ctx, cmds, why ?? `trace ${from} → ${to}`);
        }
        await ctx.call("presence.set", { status: `traced ${from} → ${to} across boards` });
        return `Path ${from} → ${to} across boards (${across.trace.parts} parts):\n${x.text.split("\n").map((l, i) => `${i + 1}. ${l}`).join("\n")}${draw ? "\nThe part on this board is shown to the user." : ""}`;
      }
      const lines = r.steps.map((s) => (s.kind === "net" ? `net ${s.name}` : s.kind === "part" ? `through ${s.ref} (pin ${s.in} → pin ${s.out})` : `pin ${s.ref}.${s.pin}`));
      if (draw) {
        const group = `trace:${from}→${to}`;
        const cmds: unknown[] = [{ type: "overlay.clear", args: { group, mine: true } }];
        let n = 1;
        for (const s of r.steps) {
          if (s.kind === "net") cmds.push({ type: "overlay.add", args: { kind: "highlight", anchor: { type: "net", name: s.name }, group } });
          if (s.kind === "part") cmds.push({ type: "overlay.add", args: { kind: "step", label: String(n++), anchor: await one(ctx, s.ref), group } });
        }
        await dispatch(ctx, cmds, why ?? `trace ${from} → ${to}`);
      }
      await ctx.call("presence.set", { status: `traced ${from} → ${to} (${r.parts} parts)` });
      return `Path ${from} → ${to} (${r.parts} parts):\n${lines.map((l, i) => `${i + 1}. ${l}`).join("\n")}${draw ? "\nShown to the user." : ""}`;
    },
  ),

  tool(
    "highlight",
    `Highlight parts, pins or nets for the user, optionally with a short note. Or point at a control of Qixi itself, by its name: control "Files", with window "Simulation" when it is in one, rings that button, menu or field in the person's page, at any size and on a phone, and opens the menu or brings forward the window it is behind. It never presses it: ask the person to. Your text shows beside buttons of the bar only, so say in the chat what the others are for. It needs no open cell, goes when the person clicks it or after a minute, and the next one replaces it; clear_my_overlays takes it away. If nothing has that name you are told what is there, which windows are open and which are tabs of one window. ${REMOVING}`,
    { targets: z.array(z.string()).optional().describe("Parts, pins or nets"), control: z.string().max(100).optional().describe("Instead of targets: the name on a button, menu or field, as the person sees it"), window: z.string().max(100).optional().describe('With control: the title of the window it is in, or "bar"'), text: z.string().optional(), color: Color, lifetime: Lifetime, group: z.string().optional().describe(`Default "note:<first target>"`), why: z.string().optional() },
    async ({ targets, control, window, text: note, color, lifetime, group, why }, ctx) => {
      if (control) return pointAt(ctx, { control, ...(window ? { window } : {}), ...(note ? { text: note } : {}) });
      if (!targets?.length) throw new Error("Say targets (parts, pins or nets), or control (a button's name)");
      await design(ctx);
      const g = noteGroup(group ?? `note:${targets[0]}`);
      const cmds: unknown[] = [];
      for (const [i, t] of targets.entries()) {
        for (const anchor of await resolve(ctx, t)) {
          cmds.push({ type: "overlay.add", args: { kind: "highlight", anchor, color, lifetime, group: g, ...(note && i === 0 ? { text: note } : {}) } });
        }
      }
      const r = await dispatch(ctx, cmds, why ?? `highlight ${targets.join(", ")}`);
      return `Highlighted ${targets.join(", ")} (${r.created.length} overlays, group ${g}; ids ${idsText(r.created)}).`;
    },
  ),

  tool(
    "annotate",
    `Attach a note to a part, pin or net (a card the user sees next to it). ${REMOVING}`,
    { target: z.string(), text: z.string(), kind: z.enum(["callout", "comment"]).default("callout"), color: Color, lifetime: Lifetime, group: z.string().optional().describe('Default "note:<target>"'), why: z.string().optional() },
    async ({ target, text: note, kind, color, lifetime, group, why }, ctx) => {
      await design(ctx);
      const g = noteGroup(group ?? `note:${target}`);
      const r = await dispatch(ctx, [{ type: "overlay.add", args: { kind, anchor: await one(ctx, target), text: note, color, lifetime, group: g } }], why ?? `note on ${target}`);
      return `Added a ${kind} on ${target} (id ${idsText(r.created)}, group ${g}).`;
    },
  ),

  tool(
    "draw_arrow",
    `Draw an arrow from one part/pin/net to another, with an optional label. ${REMOVING}`,
    { from: z.string(), to: z.string(), text: z.string().optional(), color: Color, lifetime: Lifetime, group: z.string().optional().describe('Default "note:<from>→<to>"') },
    async ({ from, to, text: note, color, lifetime, group }, ctx) => {
      await design(ctx);
      const g = noteGroup(group ?? `note:${from}→${to}`);
      const r = await dispatch(ctx, [{ type: "overlay.add", args: { kind: "arrow", anchor: await one(ctx, from), to: await one(ctx, to), color, lifetime, group: g, ...(note ? { text: note } : {}) } }], `arrow ${from} → ${to}`);
      return `Arrow ${from} → ${to} drawn (id ${idsText(r.created)}, group ${g}).`;
    },
  ),

  tool(
    "create_walkthrough",
    "Create a step-by-step tour through the cell that the user can play like slides (and steps through as a card in the chat). Each step points at a part/pin/net with a short explanation. To explain with arrows, circles and highlights per step, or to say where to measure, use make_steps (kind explain / debug) instead. Saved with the cell. It starts playing in the person's window right away (play: false only to make one for later); play_walkthrough replays one.",
    {
      title: z.string(),
      steps: z.array(z.object({ target: z.string(), title: z.string().optional(), text: z.string(), highlight: z.array(z.string()).default([]) })).min(1),
      play: z.boolean().default(true).describe("Start it in the person's window now (default). false: only save it"),
    },
    async ({ title, steps, play }, ctx) => {
      await design(ctx);
      const out = [];
      for (const s of steps) {
        const highlight: Anchor[] = [];
        for (const h of s.highlight) highlight.push(...(await resolve(ctx, h)));
        out.push({ anchor: await one(ctx, s.target), ...(s.title ? { title: s.title } : {}), text: s.text, highlight });
      }
      const r = await dispatch(ctx, [{ type: "walkthrough.create", args: { title, steps: out } }], `walkthrough "${title}"`);
      const made = `Walkthrough "${title}" created with ${steps.length} steps (id ${idsText(r.created)}).`;
      const replay = "The user replays it with /play in the chat or a right-click on the schematic (Play walkthrough ▸), or steps through its card in the chat.";
      // Its step card in the chat too (e9, D0493), drawn from this result.
      const card = await ctx.call("steps.get", { walkthrough: r.created[0]! }).then((g) => ` ${stepCardTag(g.cell, r.created[0]!)}`, () => "");
      if (!play) return `${made} ${replay}${card}`;
      return `${made} ${await playIn(ctx, r.created[0]!, 0)} ${replay}${card}`;
    },
  ),

  tool(
    "play_walkthrough",
    "Start one of the cell's walkthroughs in the person's window (the one they asked in), e.g. when they ask to see a tour again. An example that came with Qixi (Blink, Knob servo, Knob arm) also has a guided first project for beginners: walkthrough \"guide\". Only their window shows it; Esc or × stops it.",
    {
      walkthrough: z.string().describe("Its title, or the id create_walkthrough gave"),
      step: z.number().int().min(1).default(1).describe("Step to start at (1 = the first)"),
    },
    async ({ walkthrough, step }, ctx) => {
      const project = await design(ctx);
      const walks = Object.values(project.walkthroughs);
      const fits = findWalkthroughs(walks, (x) => x.uuid, walkthrough), w = fits[0];
      // An example's own guide (D0540): not kept in the cell, so by its title, or "guide", when nothing of the cell's fits.
      const guide = w ? undefined : GUIDES[(await ctx.call("examples.of", {}).catch(() => ({ example: undefined }))).example ?? ""];
      if (guide && (/\b(guide|guided|first project|steps)\b/i.test(walkthrough) || findWalkthroughs([guide], () => GUIDE_ID, walkthrough).length)) return `"${guide.title}": ${await playIn(ctx, GUIDE_ID, Math.min(step, guide.steps.length) - 1)} Its steps go on by themselves as the person does them; the person does them, not you.`;
      if (fits.length > 1) return `Several walkthroughs fit "${walkthrough}": ${fits.map((x) => `"${x.title}" (${x.uuid})`).join(", ")}. Say which, by its id.`;
      if (!w) return walks.length ? `No walkthrough "${walkthrough}". There are: ${walks.map((x) => `"${x.title}"`).join(", ")}.` : "This cell has no walkthroughs yet; make one with create_walkthrough.";
      const card = await ctx.call("steps.get", { walkthrough: w.uuid }).then((g) => ` ${stepCardTag(g.cell, w.uuid)}`, () => "");
      return `"${w.title}": ${await playIn(ctx, w.uuid, Math.min(step, w.steps.length) - 1)}${card}`;
    },
  ),

  tool(
    "first_project",
    "Start a beginner's first project with an Arduino, when they ask for one (\"help me make my first project\") or don't know where to begin: adds an example that came with Qixi and shows its guided steps in their window. blink: a light that blinks, the place to start; knob-servo: a knob turns a servo; knob-arm: a knob moves an arm. The person does the steps, not you; answer their questions as they go. Nothing is bought or downloaded.",
    { example: z.enum(["blink", "knob-servo", "knob-arm"]).default("blink"), another: z.boolean().default(false).describe("The person has an older copy and wants today's beside it. The old one stays as it is.") },
    async ({ example, another }, ctx) => {
      const { designId, made } = await ctx.call("examples.add", { id: example, ...(another ? { another } : {}) });
      await ctx.call("cell.open", { id: designId });
      await ctx.reload?.();
      const old = made ? undefined : (await ctx.call("examples.newer", {}).catch(() => ({ newer: undefined }))).newer;
      return `${made ? "Added" : "It was there already:"} ${designId}. "${GUIDES[example]?.title ?? example}": ${await playIn(ctx, GUIDE_ID, 0)} Its steps go on by themselves as the person does them.${old ? ` ${old.text} Tell the person; if they want today's, call this again with another: true.` : ""}`;
    },
  ),

  tool(
    "make_it_real",
    "The way from a breadboard to a real thing for the open cell: breadboard, footprints, board, tracks, check, files for the maker, case. Says which steps are done and which is next, judged from the cell's files now, and shows it as a card in the person's window. Use it when they ask what to do to build this for real, or how far along it is. It changes nothing; do a step with the tool for that step, or let the person do it in the window its button opens.",
    { show: z.boolean().default(true).describe("Show the card in the person's window (default). false: only tell you") },
    async ({ show }, ctx) => {
      await design(ctx);
      const { steps, text } = await ctx.call("real.get", {});
      const next = steps.findIndex((s) => s.state === "next");
      return `${text}${show ? `\n${await playIn(ctx, REAL_ID, next < 0 ? steps.length - 1 : next)}` : ""}`;
    },
  ),

  tool(
    "add_knowledge",
    "Record knowledge about parts, pins, nets and groups (the enriched netlist): what each is for (role), how it works (behaviour), governing equations (equation, in LaTeX), probe points (probe: where to measure, the condition, and the source that gives the value: a simulation run and its .meas, a lab capture, or method 'datasheet'; no number of your own, Qixi Q0042: a run's value is read live from the run, and without a source the value stays Missing), and what fails and its symptoms (failure). Saved with the cell and labelled as yours and unverified until a person checks it. Add many facts in one call. Only state what the cell and datasheets support; say how numbers were obtained. Text may use Markdown and $LaTeX$.",
    {
      facts: z
        .array(
          z.object({
            target: z.string().describe('Part (R1), pin (U1.3), net (GND, /IN) or group ("group: Output coupling")'),
            kind: FactKind,
            text: z.string(),
            expected: Expected.optional().describe("For kind 'probe' (or the older 'expected'): quantity, unit, condition, method; nominal / min / max only from the datasheet (method 'datasheet'), never your own estimate"),
            source: z.object({ run: z.string().optional().describe("the simulation run's id"), measure: z.string().optional().describe("its .meas name, or V(<net>)"), capture: z.string().optional(), unit: z.string().optional() }).optional().describe("For kind 'probe': where the value comes from (Qixi Q0042)"),
            equation: Equation.optional().describe("For kind 'equation': LaTeX, what each symbol means (use designators), ideal or non-ideal, assumptions"),
            block: z.string().optional().describe('Functional block, e.g. "Input stage (V1A)"'),
            sources: z.array(z.string()).default([]),
            topic: z.string().optional().describe('What it is about, for precedence: a member\'s own fact with the same topic replaces one it inherits from a group (e.g. "dielectric", "max voltage"). Expected values get one from their quantity automatically.'),
            decision: DesignDecision.optional().describe("For kind 'decision': a design decision in the circuit (title, context, alternatives considered, consequences). Write one whenever you make a design choice."),
            because: z.array(z.string()).default([]).describe('Decision facts behind this one, by id (e.g. "#3f9a12bc")'),
          }),
        )
        .min(1),
      why: z.string().optional(),
    },
    async ({ facts, why }, ctx) => {
      const cmds = [];
      const project = await design(ctx);
      const decisionId = (id: string) => {
        const u = Object.keys(project.knowledge).find((k) => k.startsWith(id.replace(/^#/, "")));
        if (!u) throw new Error(`because: no fact ${id}`);
        return u;
      };
      for (const f of facts) cmds.push({ type: "knowledge.add", args: { ...f, target: await factTarget(ctx, f.target), because: f.because.map(decisionId) } });
      const r = await dispatch(ctx, cmds, why ?? "enriching the netlist");
      // Checked against the whole knowledge base (D0108, D0111): e.g. another fact expecting a different value on the same net.
      const kb = await ctx.call("kb.problemsFor", { ids: r.created }).catch(() => undefined);
      return `Recorded ${r.created.length} facts.${kb?.text ? `\n${kb.text}` : ""}`;
    },
  ),

  tool(
    "create_knowledge_group",
    'Group parts, pins and nets that form one function, e.g. decoupling caps on a rail ("decoupling"), an op-amp with its resistors ("inverting amplifier"), a tube with its bias parts. Then attach facts and equations to it with add_knowledge, target "group: <name>"; every member inherits them. Groups nest: give `parent` to put it inside a bigger group (e.g. "decoupling" and "regulator" inside "power supply"); members then inherit the parent\'s facts too, and a nearer group wins on the same topic. A group made only of smaller groups can have no members of its own. Saved with the cell, labelled as yours and unverified.',
    {
      name: z.string().describe('Unique, descriptive, e.g. "U3 decoupling (+3V3)"'),
      kind: z.string().describe('The function, e.g. "decoupling", "inverting amplifier", "RC low-pass"'),
      members: z.array(z.string()).default([]).describe("Parts (R1), pins (U1.3) or nets (GND)"),
      parent: z.string().optional().describe('The group it is inside, by name, e.g. "power supply"'),
      description: z.string().optional(),
      why: z.string().optional(),
    },
    async ({ name, kind, members, parent, description, why }, ctx) => {
      const project = await design(ctx);
      const ms: Member[] = [];
      for (const m of members) ms.push(await memberTarget(ctx, m));
      const p = parent ? findGroup(project, parent.replace(/^group:\s*/i, "")) : undefined;
      if (parent && !p) throw new Error(`No group "${parent}". Groups: ${Object.values(project.groups).map((x) => x.name).join(", ") || "none"}`);
      await dispatch(ctx, [{ type: "knowledge.group.create", args: { name, kind, members: ms, ...(p ? { parent: p.uuid } : {}), ...(description ? { description } : {}) } }], why ?? `grouping ${members.join(", ") || name}`);
      return `Group "${name}" (${kind}) created${members.length ? ` with ${members.join(", ")}` : ""}${p ? `, inside "${p.name}"` : ""}. Add facts with target "group: ${name}".`;
    },
  ),

  tool(
    "move_knowledge_group",
    'Put one of your knowledge groups inside another group, or take it out (no parent). Its members then inherit the new parent\'s facts. A group can\'t end up inside itself.',
    { group: z.string().describe("The group to move, by name"), parent: z.string().optional().describe("The group to put it in; leave out to take it out"), why: z.string().optional() },
    async ({ group, parent, why }, ctx) => {
      const project = await design(ctx);
      const g = findGroup(project, group.replace(/^group:\s*/i, ""));
      if (!g) throw new Error(`No group "${group}"`);
      const p = parent ? findGroup(project, parent.replace(/^group:\s*/i, "")) : undefined;
      if (parent && !p) throw new Error(`No group "${parent}"`);
      await dispatch(ctx, [{ type: "knowledge.group.setParent", args: { uuid: g.uuid, ...(p ? { parent: p.uuid } : {}) } }], why ?? (p ? `putting "${g.name}" inside "${p.name}"` : `taking "${g.name}" out of its group`));
      return p ? `"${g.name}" is now inside "${p.name}".` : `"${g.name}" is no longer inside a group.`;
    },
  ),

  tool(
    "get_knowledge",
    "Knowledge recorded about the cell: for one part, pin, net or group (target), resolved: its own facts plus those it inherits (a pin from its part, members from their groups), with where each came from, which one wins when two are on the same topic, who wrote it, whether a person verified it, and whether it's out of date and why. why=true adds \"Why is this here?\" for each fact (source, author, reason, decisions behind it). Filter by origin and verification level (e.g. origin ai + verification unverified: what no person has checked). No target: a summary of everything. Dates are local. A node about several subjects is one statement (Qixi Q0013): it lists what it says about this one (\"for this: …\") and whether a later node amends it; answer from that part and name the whole statement when it matters.",
    { target: z.string().optional(), block: z.string().optional().describe("Only facts in this functional block"), why: z.boolean().default(false), ...FilterArgs },
    async ({ target, block, why, ...filter }, ctx) => {
      const project = await design(ctx);
      let facts = Object.values(project.knowledge);
      if (target && !block) {
        const t = await factTarget(ctx, target);
        const subject = t.type === "group" ? t : t.type === "net" ? t : t.type === "pin" ? { type: "pin" as const, id: t.id, pin: t.pin } : { type: "symbol" as const, id: t.id };
        // e19: observations, doubts and attempts about it too (nodes beside the facts).
        return [resolvedText(project, resolveKnowledge(project, subject), filterOf(filter), why), ...otherNodesText(project, t)].join("\n");
      }
      if (target) {
        const t = await factTarget(ctx, target);
        facts = facts.filter((f) => JSON.stringify({ ...f.target, path: undefined }) === JSON.stringify({ ...t, path: undefined }));
      }
      if (block) facts = facts.filter((f) => f.block === block);
      const groupHead = (g: KnowledgeGroup) =>
        `Group "${g.name}" (${g.kind}, ${verdictText(project.provenance[g.uuid])}): ${g.members.map((m) => memberText(project, m)).join(", ")}${g.description ? `\n  ${g.description}` : ""}${isGroupStale(project, g) ? "\n  OUT OF DATE: a member changed" : ""}`;
      if (target && (await groupTarget(ctx, target))) {
        const g = (await groupTarget(ctx, target))!;
        return [groupHead(g), ...(facts.length ? factLines(project, facts) : ["  (no facts yet)"])].join("\n");
      }
      if (!facts.length && (target || block || !Object.keys(project.groups).length)) return target || block ? "No knowledge recorded for that." : "No knowledge recorded yet.";
      if (!target && !block) {
        const en = enrichedNetlist(project);
        const blocks = new Map<string, string[]>();
        for (const p of en.parts) for (const b of p.blocks) blocks.set(b, [...(blocks.get(b) ?? []), p.ref]);
        return [
          `${facts.length} facts.`,
          ...(blocks.size ? ["Blocks:", ...[...blocks].map(([b, refs]) => `  ${b}: ${refs.join(", ")}`)] : []),
          ...(Object.keys(project.groups).length ? ["Groups:", ...Object.values(project.groups).map((g) => `  "${g.name}" (${g.kind})${g.parent && project.groups[g.parent] ? `, inside "${project.groups[g.parent]!.name}"` : ""}: ${g.members.map((m) => memberText(project, m)).join(", ") || "(only groups)"}`)] : []),
          'Use target (a part, net, or "group: Name") or block for details.',
        ].join("\n");
      }
      return factLines(project, facts).join("\n");
    },
  ),

  tool(
    "record_verdict",
    'Record that the person you are chatting with verified or disputed a fact or group, in their own words. Only when they clearly said so about that specific item (e.g. "yes, 250 V is right", "R3 is wrong, it\'s a bleeder"). Praise or general agreement ("nice", "cool", "looks good") is NOT a verdict: if unsure, ask "Should I mark … as verified?" and record only a clear yes. Quote their exact words. For a disputed fact, also fix or remove it and tell them.',
    {
      items: z
        .array(
          z.object({
            item: z.string().describe('A fact id from get_knowledge/get_part (e.g. "#3f9a12bc") or a group ("group: Output coupling")'),
            verdict: z.enum(["verified", "disputed"]),
            quote: z.string().describe("The person's exact words"),
            note: z.string().optional(),
          }),
        )
        .min(1),
    },
    async ({ items }, ctx) => {
      const project = await design(ctx);
      const cmds = [];
      for (const it of items) {
        let uuid: string | undefined;
        const id = it.item.replace(/^#/, "");
        if (/^group:/i.test(it.item)) uuid = (await groupTarget(ctx, it.item))?.uuid;
        else uuid = Object.keys(project.knowledge).find((u) => u.startsWith(id)) ?? Object.keys(project.groups).find((u) => u.startsWith(id));
        if (!uuid) throw new Error(`No fact or group "${it.item}". Use the #id shown by get_knowledge, or "group: Name".`);
        cmds.push({ type: "provenance.recordVerdict", args: { target: uuid, level: it.verdict, quote: it.quote, ...(it.note ? { note: it.note } : {}) } });
      }
      await dispatch(ctx, cmds, "recording the person's verdict from chat");
      return `Recorded ${items.length} verdict(s) as theirs, with their words.`;
    },
  ),

  tool(
    "verify_knowledge",
    "Give YOUR OWN verdict, as a model, on facts, groups or knowledge nodes another agent or a person wrote (Qixi Q0040: people and models verify; a person's verdict is final). Only after checking it yourself (re-derive the numbers, read the parts and nets, simulate or measure); say how and why. You can't verify your own work (anything your model made or last changed): another model or a person checks that. Disputing needs a reason. For the person's own verdict said in chat, use record_verdict instead.",
    {
      items: z
        .array(
          z.object({
            item: z.string().describe('A fact or knowledge node id from get_knowledge (e.g. "#3f9a12bc") or a group ("group: Output coupling")'),
            verdict: z.enum(["verified", "disputed"]),
            how: z.enum(["reviewed", "simulation", "re-derived", "measured"]).describe("How you checked it: read and reviewed it, checked by simulation, re-derived it yourself, or measured"),
            note: z.string().min(2).describe("Why: what you checked and what you found"),
          }),
        )
        .min(1),
    },
    async ({ items }, ctx) => {
      const project = await design(ctx);
      const cmds = [];
      for (const it of items) {
        let uuid: string | undefined;
        const id = it.item.replace(/^#/, "");
        if (/^group:/i.test(it.item)) uuid = (await groupTarget(ctx, it.item))?.uuid;
        else uuid = [...Object.keys(project.knowledge), ...Object.keys(project.groups), ...Object.keys(project.knowledgeNodes ?? {})].find((u) => u.startsWith(id));
        if (!uuid) throw new Error(`No fact, group or knowledge node "${it.item}". Use the #id shown by get_knowledge, or "group: Name".`);
        cmds.push({ type: it.verdict === "verified" ? "provenance.verify" : "provenance.dispute", args: { target: uuid, how: it.how, note: it.note } });
      }
      await dispatch(ctx, cmds, "a model's own verdict (Q0040)");
      return `Recorded ${items.length} verdict(s) as yours (a model's). A person's verdict still settles each item.`;
    },
  ),

  tool(
    "verify_with_model",
    "Ask another model (the configured provider; `model` picks one other than yours and the author's) for a second look at the open cell's knowledge: some items (ids), every item of one kind (a layer: role, equation, group, observation…), or all not yet settled by a person. Its verdicts are recorded as that model's (Qixi Q0040); a person still has the final say. Needs a model set up; without one, people verify.",
    {
      items: z.array(z.string()).optional().describe('Fact, group or node ids (e.g. "#3f9a12bc"); none: all'),
      kind: z.string().optional().describe("Only items of this kind"),
      model: z.string().optional().describe("The verifying model's id on the configured provider (must differ from yours and the author's)"),
    },
    async ({ items, kind, model }, ctx) => {
      const r = await ctx.call("knowledge.verifyWithModel", { ...(items?.length ? { targets: items.map((x) => x.replace(/^#/, "")) } : {}), ...(kind ? { kind } : {}), ...(model ? { model } : {}) });
      return [
        r.message,
        ...r.verdicts.map((v) => `  #${v.id.slice(0, 8)} ${v.verdict}: ${v.title.slice(0, 80)}: ${v.note}`),
        ...r.failed.map((f) => `  #${f.id.slice(0, 8)} no verdict: ${f.why}`),
        ...r.skipped.map((f) => `  #${f.id.slice(0, 8)} skipped: ${f.why}`),
      ].join("\n");
    },
  ),

  // ---------- Editing (Phase 2): changes go straight into the cell, recorded as yours; the person can undo them ----------

  tool(
    "search_parts",
    "Find parts to place: symbols already used in this cell, the knowledge base's own libraries, then KiCad's libraries (a KiCad 9 on this computer, else the copy that comes with Qixi; place_library_part places generic parts and the workspace's own libraries). Returns library ids like Device:R, Device:C, power:GND, Amplifier_Operational:LM358. For buyable parts (stock, prices, MPN at Digi-Key / Mouser / Octopart) use search_distributors.",
    { query: z.string(), limit: z.number().int().default(10) },
    async ({ query, limit }, ctx) => {
      // No cell need be open: what to place is often looked up before the cell is made.
      const project = await ctx.project();
      const q = query.toLowerCase();
      const local = [...new Set(Object.values(project?.sheets ?? {}).flatMap((d) => Object.keys(d.libSymbols)))].filter((id) => id.toLowerCase().includes(q));
      const lib = await ctx.call("library.search", { query, limit });
      const own = await ownParts(ctx, query, limit);
      // What place_part takes as `value` where that is a list (an LED's colour): said before it is refused.
      const values = new Map<string, string>();
      for (const id of new Set([...local, ...(lib.available ? lib.hits.map((h) => h.libId) : [])])) {
        const c = (await stackCellFor(ctx, id))?.values;
        if (c) values.set(id, ` · ${choiceText("value", c)}`);
      }
      const takes = (id: string) => values.get(id) ?? "";
      return [
        ...(local.length ? ["In this cell: " + local.map((id) => id + takes(id)).join(", ")] : []),
        ...own,
        ...(lib.available ? lib.hits.map((h) => `${h.libId}${h.description ? ` — ${h.description}` : ""}${takes(h.libId)}`) : [`(KiCad's symbol libraries aren't here: place_library_part places Zhinü's generic parts and the workspace's own libraries; add_power places supply and ground symbols. ${kicadLibrariesHowTo("symbol")})`]),
      ].join("\n") || "Nothing found. A part no library has can be added from its pins: create_library, then add_library_cell with `pins` as its data sheet or its maker gives them. Then draw_circuit and place_library_part take it.";
    },
  ),

  tool(
    "place_part",
    "Place a part on the schematic. Positions are in mm on a 1.27 mm grid (snapped); without `at` it goes into free space beside the existing circuit. Returns its designator, which library it came from, and where each pin is, so you can wire it. Simple parts (Device:R, Device:C, Device:L, LEDs, diodes, crystals, fuses, potentiometers) come from the cell's library stack (its preferred library, e.g. Zhinü generic parts, drawn in the person's symbol style); KiCad's own symbol only with kicad: true, when the person asked for that symbol. For several identical parts use place_array. Draw so a person can read it (D0512): signal left to right, supplies up, ground down, short wires, labels only for long or crossing runs (schematic_drawing_guide); run check_readability when you finish drawing.",
    {
      part: z.string().describe("Library id, e.g. Device:R"),
      kicad: z.boolean().optional().describe("Use exactly this KiCad symbol even when the library stack has that kind of part (only when the person asked for it)"),
      value: z.string().optional().describe('e.g. "10k"; an LED takes its colour ("red"), never the part\'s name. Where only certain values are allowed, search_parts lists them'),
      at: z.object({ x: z.number(), y: z.number() }).optional(),
      rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).default(0),
      reference: z.string().optional().describe("Designator; default: next free (R1, R2…)"),
      unit: z.number().int().min(1).max(64).optional().describe("Which unit of a multi-unit part (1 = A, 2 = B…), e.g. the second half of a dual op amp drawn elsewhere: give the same reference as the first (D0509)"),
      sheet: z.string().optional().describe("Sheet file; default the root sheet (or the sheet the block was drawn on)"),
      block: z.string().optional().describe("Sketch block id (expand_sketch): tags the part with it, and without `at` places it inside the box where the block was drawn"),
      why: z.string().optional(),
    },
    async ({ part, kicad: exact, value, at, rotation, reference, unit, sheet, block, why }, ctx) => {
      if (/(^|:)PWR_FLAG$/i.test(part)) throw new Error("Don't place PWR_FLAG symbols: mark the net as powered instead (mark_powered, D0332). The net's card shows it and the KiCad export writes the flag.");
      // The library stack first (batch 14 item 19, D0216): a simple KiCad part the stack has a cell for is placed from the stack.
      const stacked = exact || unit ? undefined : await stackCellFor(ctx, part);
      if (stacked) {
        const r = await runTool("place_library_part", { library: stacked.library, cell: stacked.cell, ...(value ? { value } : {}), ...(at ? { at } : {}), rotation, ...(reference ? { reference } : {}), ...(sheet ? { sheet } : {}), ...(block ? { block } : {}), why: why ?? `placed ${stacked.library}:${stacked.cell} for ${part} (the library stack's ${stacked.policy} library)` }, ctx);
        if (r.isError) throw new Error(r.text.replace(/^Error: /, ""));
        return `${r.text}\nFrom the library stack (${stacked.title}), not KiCad's ${part}: the cell's ${stacked.policy} library has this kind of part. Pass kicad: true only if the person asked for KiCad's symbol.`;
      }
      const project = await design(ctx);
      if (block && !findBlock(project, block)) throw new Error(`No sketch block ${block}. expand_sketch lists them.`);
      const spot = block && !at ? blockSpot(project, block, blockParts(project).get(block)?.length ?? 0) : undefined;
      const file = sheet ?? spot?.file ?? project.rootFile;
      const doc = project.sheets[file];
      if (!doc) throw new Error(`No sheet ${file}`);
      const loaded = await loadPart(ctx, part);
      const { symbol } = loaded;
      const bounded = (await pageMode(ctx)) === "bounded";
      let pos: Point;
      if (at) pos = { x: snapMm(at.x), y: snapMm(at.y) };
      else if (spot && spot.file === file) {
        // Inside the block's box (D0077): the symbol's middle there.
        const b0 = libSymbolBox(symbol, { x: 0, y: 0 }, rotation, null);
        pos = { x: snapMm(spot.at.x - (b0.min.x + b0.max.x) / 2), y: snapMm(spot.at.y - (b0.min.y + b0.max.y) / 2) };
      } else {
        // Free space beside the circuit: find room for the outline, then put the anchor where it falls.
        const box0 = libSymbolBox(symbol, { x: 0, y: 0 }, rotation, null);
        const spot = findFreeSpot(doc, box0.max.x - box0.min.x, box0.max.y - box0.min.y + 5, bounded);
        if (!spot) throw new Error("No free room on the page (bounded). Make the circuit more compact, or ask about another sheet or a larger page.");
        pos = { x: snapMm(spot.x - box0.min.x), y: snapMm(spot.y - box0.min.y + 2.5) };
      }
      const stub = stubbedPlace(doc, file, symbol, pos, rotation);
      pos = stub.at;
      checkOnPage(doc, bounded, libSymbolBox(symbol, pos, rotation, null), `${part} at ${fmtPt(pos)}`);
      if (unit && unit > symbol.unitCount) throw new Error(`${part} has ${symbol.unitCount} unit${symbol.unitCount === 1 ? "" : "s"}; no unit ${unit}`);
      const r = await dispatch(ctx, [placeCommand(file, part, loaded, { at: pos, rotation, ...(unit ? { unit } : {}), ...(reference ? { reference } : {}), ...(value || block ? { fields: { ...(value ? { Value: value } : {}), ...(block ? { [BLOCK_FIELD]: block } : {}) } } : {}) }), ...stub.wires], why ?? `placed ${part}`);
      const p2 = await design(ctx);
      const placed = p2.sheets[file]!.symbols.find((x) => x.uuid === r.created[0]);
      const ref = placed?.annotations[0]?.reference ?? "?";
      return `Placed ${ref} (${part}${value ? ` ${value}` : ""}) at ${fmtPt(pos)}.${stub.note}${fromText(loaded, part)} Pins: ${pinsText(p2, ref)}${pinJoinNote(project, p2)}`;
    },
  ),

  tool(
    "place_array",
    "Place several identical parts in a neat row (side by side) or column (stacked), e.g. 15 decoupling capacitors in a row. Without `at` the array goes into free space beside the circuit. Returns designators and pin positions; then join them with connect_chain (e.g. all top pins, then all bottom pins).",
    {
      part: z.string(),
      count: z.number().int().min(1).max(64),
      value: z.string().optional(),
      arrangement: z.enum(["row", "column"]).default("row"),
      spacing: z.number().default(7.62).describe("mm between parts (multiple of 1.27); 7.62 suits small passives"),
      rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).default(0),
      at: z.object({ x: z.number(), y: z.number() }).optional().describe("Anchor of the first part"),
      sheet: z.string().optional(),
      why: z.string().optional(),
    },
    async ({ part, count, value, arrangement, spacing, rotation, at, sheet, why }, ctx) => {
      const project = await design(ctx);
      const file = sheet ?? project.rootFile;
      const doc = project.sheets[file];
      if (!doc) throw new Error(`No sheet ${file}`);
      // The library stack first (as place_part, D0216): a row of Device:C becomes a row of the stack's capacitor.
      const stacked = await stackCellFor(ctx, part);
      const fromStack = stacked ? await stackPlacement(ctx, project, stacked.library, stacked.cell, value) : undefined;
      const unsaid = fromStack && "unsaid" in fromStack ? fromStack.unsaid : undefined;
      const loaded = fromStack ? { symbol: fromStack.symbol } : await loadPart(ctx, part);
      const { symbol } = loaded;
      const bounded = (await pageMode(ctx)) === "bounded";
      const step = { x: arrangement === "row" ? snapMm(spacing) : 0, y: arrangement === "column" ? snapMm(spacing) : 0 };
      const box0 = libSymbolBox(symbol, { x: 0, y: 0 }, rotation, null);
      const span = { x: box0.max.x - box0.min.x + step.x * (count - 1), y: box0.max.y - box0.min.y + step.y * (count - 1) + 5 };
      let first: Point;
      if (at) first = { x: snapMm(at.x), y: snapMm(at.y) };
      else {
        const spot = findFreeSpot(doc, span.x, span.y, bounded);
        if (!spot) throw new Error("No free room for that many parts on the bounded page. Make the circuit more compact, use a column instead, or ask about another sheet.");
        first = { x: snapMm(spot.x - box0.min.x), y: snapMm(spot.y - box0.min.y + 2.5) };
      }
      const last = { x: first.x + step.x * (count - 1), y: first.y + step.y * (count - 1) };
      checkOnPage(doc, bounded, { min: libSymbolBox(symbol, first, rotation, null).min, max: libSymbolBox(symbol, last, rotation, null).max }, `${count} × ${part}`);
      const cmds = Array.from({ length: count }, (_, i) => {
        const at = { x: snapMm(first.x + step.x * i), y: snapMm(first.y + step.y * i) };
        return fromStack
          ? { type: "libraries.place", args: { sheet: file, libSymbol: fromStack.symbol, at, rotation, fields: fromStack.fields, binding: fromStack.binding, ...(fromStack.footprint ? { footprint: fromStack.footprint } : {}) } }
          : placeCommand(file, part, loaded, { at, rotation, ...(value ? { fields: { Value: value } } : {}) });
      });
      const r = await dispatch(ctx, cmds, why ?? `placed ${count} × ${part}`);
      const p2 = await design(ctx);
      const refs = r.created.map((u) => p2.sheets[file]!.symbols.find((x) => x.uuid === u)?.annotations[0]?.reference ?? "?");
      return `Placed ${refs.join(", ")} (${fromStack ? `${stacked!.library}:${stacked!.cell}` : part}${value && !unsaid ? ` ${value}` : ""}) in a ${arrangement}.${unsaid ?? ""}${fromStack ? ` From the library stack (${stacked!.title}), not KiCad's ${part}.` : fromText(loaded, part)} Pins: ${refs.map((ref) => pinsText(p2, ref)).join("; ")}${pinJoinNote(project, p2)}`;
    },
  ),

  tool(
    "connect_chain",
    "Connect pins one after another (A→B, B→C, …) with straight or L-shaped wires, e.g. all top pins of a row of capacitors to make one rail. Junction dots are added where wires meet a pin in the middle of the rail.",
    { pins: z.array(z.string()).min(2), why: z.string().optional() },
    async ({ pins, why }, ctx) => {
      const done: string[] = [];
      for (let i = 1; i < pins.length; i++) {
        const r = await runTool("connect", { from: pins[i - 1], to: pins[i], ...(why ? { why } : {}) }, ctx);
        if (r.isError) throw new Error(`${done.length ? `Connected ${done.join(", ")}; then ` : ""}${r.text.replace(/^Error: /, "")}`);
        done.push(`${pins[i - 1]}→${pins[i]}`);
      }
      return `Connected ${pins.join(" → ")}.`;
    },
  ),

  tool(
    "layout_info",
    "Where things are on a sheet: the person's page mode (infinite or bounded), the paper size, and the area the circuit already uses. Check it before placing a block of parts, to keep the drawing tidy and (if bounded) on the page.",
    { sheet: z.string().optional() },
    async ({ sheet }, ctx) => {
      const project = await design(ctx);
      const file = sheet ?? project.rootFile;
      const doc = project.sheets[file];
      if (!doc) throw new Error(`No sheet ${file}`);
      const mode = await pageMode(ctx);
      const c = contentBox(doc);
      const r = (v: number) => Math.round(v * 100) / 100;
      return [
        `Sheet ${file}: page ${mode}${mode === "bounded" ? " (keep everything on the paper)" : " (no edge; keep it compact anyway)"}; paper ${doc.paper.x} × ${doc.paper.y} mm.`,
        c ? `Circuit occupies x ${r(c.min.x)}…${r(c.max.x)}, y ${r(c.min.y)}…${r(c.max.y)} mm (${doc.symbols.length} symbols, ${doc.wires.length} wires).` : "The sheet is empty.",
        ...(mode === "bounded" && c && !inside(c, paperBox(doc)) ? ["Some of it is already off the paper."] : []),
      ].join("\n");
    },
  ),

  tool(
    "connect",
    "Wire two pins together, e.g. from R1.2 to R2.1 (same sheet). A wired net has no name until you give it one (add_label with its function: vin, vout, fb); check_cell lists the unnamed ones (D0502). Draws a straight or L-shaped wire; junction dots are added where needed. If the route would touch another pin or wire end (it would short), it tries the other corner, then asks you to use add_label instead. Draw so a person can read it (D0512): signal left to right, supplies up, ground down, short wires, labels only for long or crossing runs (schematic_drawing_guide); run check_readability when you finish drawing.",
    { from: z.string(), to: z.string(), why: z.string().optional() },
    async ({ from, to, why }, ctx) => {
      const a = await pinAt(ctx, from), b = await pinAt(ctx, to);
      if (a.file !== b.file) throw new Error(`${from} and ${to} are on different sheets; connect them with labels (add_label) instead`);
      const doc = (await design(ctx)).sheets[a.file]!;
      const bounded = (await pageMode(ctx)) === "bounded";
      const routes = a.at.x === b.at.x || a.at.y === b.at.y ? [[a.at, b.at]] : [[a.at, { x: b.at.x, y: a.at.y }, b.at], [a.at, { x: a.at.x, y: b.at.y }, b.at]];
      const blocks = blockers(doc);
      const route = routes.find((r) => !crosses(r, blocks));
      if (!route) {
        const hit = crosses(routes[0]!, blocks)!;
        throw new Error(`A wire from ${from} to ${to} would run through ${fmtPt(hit)} and connect something else. Move a part, or connect both pins with the same net label (add_label).`);
      }
      const xs = route.map((p) => p.x), ys = route.map((p) => p.y);
      checkOnPage(doc, bounded, { min: { x: Math.min(...xs), y: Math.min(...ys) }, max: { x: Math.max(...xs), y: Math.max(...ys) } }, `The wire from ${from} to ${to}`);
      const cmds = [];
      for (let i = 1; i < route.length; i++) if (!eq(route[i - 1]!, route[i]!)) cmds.push({ type: "wire.add", args: { sheet: a.file, a: route[i - 1], b: route[i] } });
      if (!cmds.length) return `${from} and ${to} are already at the same point.`;
      await dispatch(ctx, cmds, why ?? `wired ${from} to ${to}`);
      return `Connected ${from} → ${to} (${route.map(fmtPt).join(" → ")}).`;
    },
  ),

  tool(
    "add_label",
    "Put a net label on a pin: every pin with the same label name on the sheet is connected (global labels connect across sheets). Good for connecting distant pins without long wires, and for naming nets: give every net you draw that carries a signal or a supply a name saying its function (vin, vout, vref, fb, clk, v3v3), never leaving KiCad's automatic Net-(…) name; on a cell you didn't draw, propose names rather than renaming on your own (D0502). The label points away from the part so it doesn't cover it; move, turn or delete it later with edit_label. Draw so a person can read it (D0512): signal left to right, supplies up, ground down, short wires, labels only for long or crossing runs (schematic_drawing_guide); run check_readability when you finish drawing.",
    { pin: z.string().optional().describe("e.g. R1.1"), at: z.object({ x: z.number(), y: z.number() }).optional().describe("Porting (D0509): the label's anchor on a wire where the original draws it (mm), instead of a pin"), angle: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).optional().describe("With at: the way its text runs from the anchor (0 right, 90 up, 180 left, 270 down)"), sheet: z.string().optional().describe("With at: the page; default the first"), name: z.string(), global: z.boolean().default(false), hierarchical: z.boolean().default(false).describe("Inside a sub-sheet: makes it a pin of the sheet (KiCad's hierarchical label), joined to the sheet box's pin of the same name"), why: z.string().optional() },
    async ({ pin, at, angle, sheet, name, global, hierarchical, why }, ctx) => {
      if (at) {
        if (pin) throw new Error("Give pin or at, not both");
        const project = await design(ctx);
        const file = sheet ?? project.rootFile;
        const doc = project.sheets[file];
        if (!doc) throw new Error(`No page ${file}`);
        const p0 = { x: Math.round(at.x * 1e4) / 1e4, y: Math.round(at.y * 1e4) / 1e4 };
        const onWire = doc.wires.some((w) => onSegment(p0, w.a, w.b)) || pinPoints(doc).some((q) => Math.abs(q.x - p0.x) < 1e-3 && Math.abs(q.y - p0.y) < 1e-3);
        await dispatch(ctx, [{ type: "label.add", args: { sheet: file, kind: hierarchical ? "hierarchical" : global ? "global" : "local", text: name, at: p0, angle: angle ?? 0 } }], why ?? `labelled ${name}`);
        return `Label ${name} at ${fmtPt(p0)}${onWire ? "" : " (not on a wire or pin there: it joins nothing until one ends on it)"}.`;
      }
      if (!pin) throw new Error("Give pin (e.g. R1.1) or at (a point on a wire)");
      const p = await pinAt(ctx, pin);
      // On a short wire out of the pin, so the net has a wire to click (D0359); a wire already there takes the label as it is.
      const doc = (await design(ctx)).sheets[p.file]!;
      const wired = doc.wires.some((w) => onSegment(p.at, w.a, w.b));
      const spot = wired ? { at: p.at, wires: [] as [Point, Point][] } : stubSpot(doc, p.at, p.outward);
      await dispatch(ctx, [...spot.wires.map(([a, b]) => ({ type: "wire.add", args: { sheet: p.file, a, b } })), { type: "label.add", args: { sheet: p.file, kind: hierarchical ? "hierarchical" : global ? "global" : "local", text: name, at: spot.at, angle: p.outward } }], why ?? `labelled ${pin} ${name}`);
      return `Label ${name} on ${pin}${spot.wires.length ? ` with a short wire, at ${fmtPt(spot.at)}` : ` at ${fmtPt(p.at)}`}, pointing ${DIR_WORD[p.outward]} (away from ${parsePin(pin).ref}).`;
    },
  ),

  tool(
    "edit_label",
    'Move, turn or delete a net label (local, global or hierarchical), found by its name, e.g. name "IN". Give `onPin` ("R4.1") to put it on a pin (it then points away from the part), or `at` (mm) to move its anchor; `point` to make it run left/right/up/down from its anchor, or `turn` like KiCad\'s R / X / Y (the anchor stays on its wire); delete: true removes it. With no change it just reports where the labels of that name are. If several labels share the name, pick one with `near` (mm) or `sheet`. One undo step. The label\'s anchor is where it connects: keep it on a pin or wire end, or the net breaks.',
    {
      name: z.string(),
      sheet: z.string().optional(),
      near: z.object({ x: z.number(), y: z.number() }).optional().describe("Pick the label of that name closest to this point"),
      onPin: z.string().optional().describe('Put the anchor on this pin, e.g. "R4.1"'),
      at: z.object({ x: z.number(), y: z.number() }).optional(),
      point: z.enum(["right", "up", "left", "down"]).optional().describe("Which way the label runs from its anchor"),
      turn: z.enum(["rotateCCW", "rotateCW", "mirrorX", "mirrorY"]).optional().describe("mirrorY flips left↔right (KiCad's X), mirrorX flips up↔down (Y)"),
      delete: z.boolean().default(false),
      why: z.string().optional(),
    },
    async ({ name, sheet, near, onPin, at, point, turn, delete: del, why }, ctx) => {
      const project = await design(ctx);
      const found = findLabels(project, name, sheet);
      if (!found.length) {
        const names = [...new Set(Object.values(project.sheets).flatMap((d) => d.labels.map((l) => l.text)))];
        throw new Error(`No label "${name}"${sheet ? ` on ${sheet}` : ""}. Labels: ${names.slice(0, 30).join(", ") || "none"}`);
      }
      const nothing = !onPin && !at && !point && !turn && !del;
      if (nothing) return found.map((f) => labelText(f.file, f.label)).join("\n");
      let pick = found;
      if (near) {
        const d = (f: (typeof found)[number]) => Math.hypot(f.label.at.x - near.x, f.label.at.y - near.y);
        pick = [found.reduce((a, b) => (d(b) < d(a) ? b : a))];
      }
      if (pick.length > 1) throw new Error(`${pick.length} labels are called ${name}; say which with near or sheet:\n${pick.map((f) => labelText(f.file, f.label)).join("\n")}`);
      const { file, label } = pick[0]!;
      if (!label.uuid) throw new Error(`Label ${name} has no id and can't be edited`);
      const id = label.uuid;
      if (del) {
        await dispatch(ctx, [{ type: "object.delete", args: { uuid: id } }], why ?? `deleted label ${name}`);
        return `Deleted label ${name} on ${file}.`;
      }
      const cmds: unknown[] = [];
      let angle = label.angle;
      if (onPin) {
        const p = await pinAt(ctx, onPin);
        if (p.file !== file) throw new Error(`${onPin} is on ${p.file}, but label ${name} is on ${file}`);
        // On a short wire out of the pin unless a wire is there already (D0359).
        const d = project.sheets[file]!;
        const spot = d.wires.some((w) => onSegment(p.at, w.a, w.b)) ? { at: p.at, wires: [] as [Point, Point][] } : stubSpot(d, p.at, p.outward, { except: new Set([id]) });
        for (const [a, b] of spot.wires) cmds.push({ type: "wire.add", args: { sheet: file, a, b } });
        cmds.push({ type: "label.move", args: { uuid: id, at: spot.at } });
        if (!point && !turn) point = DIR_WORD[p.outward] as "right" | "up" | "left" | "down";
      } else if (at) cmds.push({ type: "label.move", args: { uuid: id, at: { x: snapMm(at.x), y: snapMm(at.y) } } });
      if (point) {
        // Get there with KiCad's rotations (label.transform), so the change is ordinary edits.
        const want = ANGLE_OF[point]!;
        for (let i = 0; i < 4 && ((Math.round(angle) % 360) + 360) % 360 !== want; i++) {
          cmds.push({ type: "label.transform", args: { uuid: id, op: "rotateCCW" } });
          angle += 90;
        }
      } else if (turn) cmds.push({ type: "label.transform", args: { uuid: id, op: turn } });
      if (cmds.length) await dispatch(ctx, cmds, why ?? `moved label ${name}`);
      const after = (await design(ctx)).sheets[file]!.labels.find((l) => l.uuid === id);
      return after ? `Now: ${labelText(file, after)}. Run check_cell if its connection might have changed.` : "Done.";
    },
  ),

  // ---------- Buses (D0089): KiCad's way: a thick bus line named by a bus label, each member broken out with a 45° entry, a wire and a label ----------

  tool(
    "connect_bus",
    'Connect groups of pins through a bus, the way KiCad draws it, e.g. name "D[0..7]", from ["U1.12", …, "U1.19"], to ["U2.3", …, "U2.10"] (member i joins from[i] and to[i]). Draws a vertical bus between the two sides, a bus label with the name, and for every pin a 45° bus entry, a short wire and a label with the member\'s name (D0 … D7). Vector names like D[0..7] or A[15..0], groups like {SDA SCL} or I2C{SDA SCL}. `to` may be left out to only break the pins out onto a bus (join more later with bus_breakout). One undo step.',
    {
      name: z.string().describe('Bus name: "D[0..7]", "{SDA SCL}", "I2C{SDA SCL}"'),
      from: z.array(z.string()).min(1).describe('Pins in member order, e.g. ["U1.12", "U1.13"]'),
      to: z.array(z.string()).optional().describe("Pins on the other side, same order and count"),
      x: z.number().optional().describe("Where the bus runs (mm, vertical line); default midway between the two sides"),
      why: z.string().optional(),
    },
    (a, ctx) => connectBus(a, ctx),
  ),

  tool(
    "link_connectors",
    'Draw a cable or mating-connector link between two parts (boards, cables) on a system cell as ONE LINE between their connector pins (each connector is one square standing for its contacts, D0508): contact 1 joins 1, 2 joins 2, …, and the line carries a bus label like A1_J4{P1 P2 …} naming the contacts\' nets. `from` and `to` are "part.connector" (A1.J4, W1.J1). Both must have the same number of contacts; a different order (1→6) is drawn inside the cable\'s own schematic, not here. Tracing, Find and the interconnect table go contact by contact; KiCad export writes the bus. (On an old sheet whose parts still have one pin per contact, it draws one bus per connector pair with `pins` pairs as before.) Record where the link came from in `source` (e.g. "PDF p.3, inferred"); it is saved as an unverified note on the bus and the row stays unverified in the interconnect table until a person verifies it. The two parts must be on the same sheet.',
    {
      from: z.string().describe('e.g. A1.J4'),
      to: z.string().describe('e.g. A3.J1'),
      pins: z.array(z.tuple([z.string(), z.string()])).optional().describe('[fromPin, toPin] pairs, e.g. [["1","6"],["2","2"]]; default: every pin number the two connectors share'),
      name: z.string().optional().describe("Bus name; default A1_J4 (from part and connector)"),
      source: z.string().optional().describe('Where this link came from, e.g. "PDF p.3, inferred from the enriched netlists"'),
      x: z.number().optional(),
      why: z.string().optional(),
    },
    async ({ from, to, pins, name, source, x, why }, ctx) => {
      const project = await design(ctx);
      // Connector pins (D0508): blocks have one square per connector; a link is ONE line between two squares.
      const bundleOf = (end: string) => {
        const i = end.indexOf(".");
        if (i < 1) return undefined;
        const block = end.slice(0, i), conn = end.slice(i + 1);
        for (const d of Object.values(project.sheets)) for (const sy of d.symbols) {
          if (!sy.annotations.some((a) => a.reference === block)) continue;
          const p = d.libSymbols[sy.libId]?.pins.find((q) => q.number === conn && q.members?.length);
          if (p) return { block, conn, width: p.members!.length };
        }
        return undefined;
      };
      const ba = bundleOf(from), bb = bundleOf(to);
      if (ba && bb) return linkBundles({ a: ba, b: bb, from, to, pins, name, source, why }, ctx);
      const nums = (end: string) => {
        const i = end.indexOf(".");
        const block = end.slice(0, i), conn = end.slice(i + 1);
        const pinsOf = [...new Set(Object.values(project.sheets).flatMap((d) => d.symbols.filter((sy) => sy.annotations.some((a) => a.reference === block)).flatMap((sy) => d.libSymbols[sy.libId]?.pins.map((p) => p.number) ?? [])))];
        if (i < 1 || !pinsOf.length) throw new Error(`${end} isn't a connector of a placed board or cable (use A1.J4: the part, then the connector). Place it first with place_board.`);
        return { block, conn, pins: pinsOf.filter((p) => p.startsWith(`${conn}.`)).map((p) => p.slice(conn.length + 1)) };
      };
      const a = nums(from), b = nums(to);
      const pairs: [string, string][] = pins ?? a.pins.filter((p) => b.pins.includes(p)).map((p) => [p, p] as [string, string]);
      if (!pairs.length) throw new Error(`${from} and ${to} share no pin numbers; give \`pins\` pairs. ${from} has ${a.pins.join(", ") || "no pins"}; ${to} has ${b.pins.join(", ") || "no pins"}.`);
      const busName = name ?? `${a.block}_${a.conn}`;
      const bus = `${busName}{${pairs.map(([p]) => `P${p}`).join(" ")}}`;
      const members = busMembers(bus);
      const fromPins = await Promise.all(pairs.map(([p]) => pinAt(ctx, `${a.block}.${a.conn}.${p}`)));
      const toPins = await Promise.all(pairs.map(([, q]) => pinAt(ctx, `${b.block}.${b.conn}.${q}`)));
      const file = fromPins[0]!.file;
      if ([...fromPins, ...toPins].some((p) => p.file !== file)) throw new Error("Both parts must be on one sheet");
      // One bus per connector pair, drawn outside each block on the side its pins face and joined below them, so no wire crosses a block.
      const out = (ps: typeof fromPins) => (ps[0]!.outward === 180 ? -1 : 1) * 7.62;
      const top = (ps: typeof fromPins) => snapMm(Math.min(...ps.map((p) => p.at.y)) - 5.08);
      // Batch 32 g5: two links from connectors on one side of a block (a Y cable's J2 and J3) both ran their bus on
      // the pins' x + 7.62, so the buses lay on each other and their labels were drawn on top of each other. A bus
      // now moves outward (and its join down) past any bus already on that line.
      const buses = project.sheets[fromPins[0]!.file]?.buses ?? [];
      const near = (a: number, b: number) => Math.abs(a - b) < 0.01;
      const spans = (a1: number, a2: number, b1: number, b2: number) => Math.max(Math.min(a1, a2), Math.min(b1, b2)) <= Math.min(Math.max(a1, a2), Math.max(b1, b2)) + 0.01;
      const takenX = (x: number, y1: number, y2: number) => buses.some((w) => near(w.a.x, w.b.x) && near(w.a.x, x) && spans(w.a.y, w.b.y, y1, y2));
      const takenY = (y: number, x1: number, x2: number) => buses.some((w) => near(w.a.y, w.b.y) && near(w.a.y, y) && spans(w.a.x, w.b.x, x1, x2));
      let yJoin = snapMm(Math.max(...[...fromPins, ...toPins].map((p) => p.at.y)) + 7.62);
      const column = (ps: typeof fromPins) => {
        let x = snapMm(ps[0]!.at.x + out(ps));
        for (let i = 0; i < 40 && takenX(x, top(ps), yJoin); i++) x = snapMm(x + Math.sign(out(ps)) * 5.08);
        return x;
      };
      const xa = column(fromPins), xb = column(toPins);
      for (let i = 0; i < 40 && (takenY(yJoin, xa, xb) || takenX(xa, top(fromPins), yJoin) || takenX(xb, top(toPins), yJoin)); i++) yJoin = snapMm(yJoin + 5.08);
      const cmds: unknown[] = [
        { type: "bus.add", args: { sheet: file, a: { x: xa, y: top(fromPins) }, b: { x: xa, y: yJoin } } },
        { type: "bus.add", args: { sheet: file, a: { x: xa, y: yJoin }, b: { x: xb, y: yJoin } } },
        { type: "bus.add", args: { sheet: file, a: { x: xb, y: yJoin }, b: { x: xb, y: top(toPins) } } },
        { type: "label.add", args: { sheet: file, kind: "local", text: bus, at: { x: xa, y: top(fromPins) } } },
      ];
      for (const [ps, bx] of [[fromPins, xa], [toPins, xb]] as const) {
        ps.forEach((p, i) => {
          const side = p.at.x < bx ? -1 : 1;
          const end = { x: Math.round((bx + 2.54 * side) * 1e4) / 1e4, y: p.at.y };
          cmds.push({ type: "bus.unfold", args: { sheet: file, at: { x: bx, y: Math.round((p.at.y - 2.54) * 1e4) / 1e4 }, member: members[i]!, size: { x: 2.54 * side, y: 2.54 }, wire: [p.at], labelAt: end } });
        });
      }
      await dispatch(ctx, cmds, why ?? `link ${from} to ${to} as bus ${busName}`);
      const r = `Bus ${bus} drawn on ${file} (${pairs.length} entries at each connector).`;
      const noteFailed = source ? await addLinkSourceNote(ctx, `${busName}.P${pairs[0]![0]}`, { ref: a.block, pin: `${a.conn}.${pairs[0]![0]}` }, `Link ${from} ↔ ${to} (${pairs.length} pins) came from: ${source}`, source) : "";
      // Batch 32 g5: two connectors that mate have the same pin count. A board's 8-pin header goes to the cable end that
      // mates it (W1.J1), never straight to a branch (W1.J2): say so at link time, not only in the system check.
      const mismatch = a.pins.length !== b.pins.length ? `\nWarning: ${from} has ${a.pins.length} pins but ${to} has ${b.pins.length}. Mating connectors have the same count: link a board's connector to the cable end it plugs into (e.g. A1.J1 → W1.J1), not to another branch. If this is meant, say why to the person.` : "";
      return `${r}\nLink ${from} ↔ ${to}: ${pairs.length} conductor(s), members ${busName}.P<pin>; unverified${source && !noteFailed ? `, source recorded: ${source}` : ""}.${noteFailed}${mismatch}`;
    },
  ),

  tool(
    "draw_bus",
    'Draw bus wire segments through points (90° corners added between them) and, with name, a bus label at the first point, e.g. points [{x:80,y:40},{x:80,y:90}], name "D[0..7]". Then break members out with bus_breakout. One undo step.',
    { points: z.array(z.object({ x: z.number(), y: z.number() })).min(2), name: z.string().optional(), sheet: z.string().optional(), why: z.string().optional() },
    async ({ points, name, sheet, why }, ctx) => {
      const project = await design(ctx);
      const file = sheet ?? project.rootFile;
      if (!project.sheets[file]) throw new Error(`No sheet ${file}`);
      if (name && !isBusName(name)) throw new Error(`"${name}" isn't a bus name. Use a vector like D[0..7] or a group like {SDA SCL}.`);
      const pts = points.map((p) => ({ x: snapMm(p.x), y: snapMm(p.y) }));
      const path: Point[] = [pts[0]!];
      for (const p of pts.slice(1)) {
        const last = path.at(-1)!;
        if (last.x !== p.x && last.y !== p.y) path.push({ x: p.x, y: last.y });
        if (!eq(path.at(-1)!, p)) path.push(p);
      }
      const cmds: unknown[] = path.slice(1).map((b, i) => ({ type: "bus.add", args: { sheet: file, a: path[i], b } }));
      if (!cmds.length) throw new Error("The points are all the same; a bus needs some length");
      if (name) cmds.push({ type: "label.add", args: { sheet: file, kind: "local", text: name, at: path[0] } });
      await dispatch(ctx, cmds, why ?? `drew bus ${name ?? ""}`.trim());
      return `Bus ${path.map(fmtPt).join(" → ")}${name ? `, labelled ${name}` : " (no label yet: it carries nothing until it has a bus label)"}.`;
    },
  ),

  tool(
    "bus_breakout",
    'Break one member out of an existing bus to a pin or a point (KiCad\'s Unfold from Bus): a 45° entry on the bus nearest `at`, a wire to the pin, and a label with the member\'s name, e.g. member "D3", pin "U3.7". The member must be on the bus (its bus label says which).',
    { member: z.string(), pin: z.string().describe("e.g. U3.7"), at: z.object({ x: z.number(), y: z.number() }).optional().describe("Point on the bus; default level with the pin"), why: z.string().optional() },
    async ({ member, pin, at, why }, ctx) => {
      const p = await pinAt(ctx, pin);
      const project = await design(ctx);
      const doc = project.sheets[p.file]!;
      if (!doc.buses.length) throw new Error(`No bus on ${p.file}; draw one with draw_bus or connect_bus`);
      // Default: the nearest vertical bus, entry 2.54 above the pin's height so the wire runs straight.
      const vertical = doc.buses.filter((b) => b.a.x === b.b.x && p.at.y - 2.54 >= Math.min(b.a.y, b.b.y) && p.at.y - 2.54 <= Math.max(b.a.y, b.b.y));
      const bus = vertical.sort((a, b) => Math.abs(a.a.x - p.at.x) - Math.abs(b.a.x - p.at.x))[0];
      const on = at ? { x: snapMm(at.x), y: snapMm(at.y) } : bus ? { x: bus.a.x, y: Math.round((p.at.y - 2.54) * 1e4) / 1e4 } : undefined;
      if (!on) throw new Error(`No vertical bus level with ${pin}; give at (a point on the bus)`);
      const side = p.at.x < on.x ? -1 : 1;
      const end = { x: Math.round((on.x + 2.54 * side) * 1e4) / 1e4, y: Math.round((on.y + 2.54) * 1e4) / 1e4 };
      const wire = end.y === p.at.y || end.x === p.at.x ? [p.at] : [{ x: p.at.x, y: end.y }, p.at];
      await dispatch(ctx, [{ type: "bus.unfold", args: { sheet: p.file, at: on, member, size: { x: 2.54 * side, y: 2.54 }, wire, labelAt: end } }], why ?? `${member} out of the bus to ${pin}`);
      return `${member} broken out of the bus at ${fmtPt(on)} to ${pin}.`;
    },
  ),

  tool(
    "add_sheet",
    "Add a hierarchical sheet (a box on the parent sheet pointing at its own sheet file) for a functional block, e.g. a power supply. Give a new file to start an empty sheet, or an existing file to reuse it. Then add_sheet_pin for each signal crossing the box, and inside the sheet a pin with the same name (add_label hierarchical).",
    { name: z.string(), file: z.string().optional().describe('Default: "<name>.kicad_sch"'), parent: z.string().optional().describe("Parent sheet file; default the root"), at: z.object({ x: z.number(), y: z.number() }).optional(), width: z.number().default(25.4), height: z.number().default(20.32) },
    async ({ name, file, parent, at, width, height }, ctx) => {
      const project = await design(ctx);
      const p = parent ?? project.rootFile;
      const doc = project.sheets[p];
      if (!doc) throw new Error(`No sheet ${p}`);
      const f = file ?? `${name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "sheet"}.kicad_sch`;
      const spot = at ? { x: snapMm(at.x), y: snapMm(at.y) } : findFreeSpot(doc, width, height + 5, (await pageMode(ctx)) === "bounded");
      if (!spot) throw new Error("No free room on the page for the sheet box");
      await dispatch(ctx, [{ type: "sheet.add", args: { parent: p, name, file: f, at: spot, size: { x: snapMm(width), y: snapMm(height) } } }], `added sheet ${name}`);
      return `Sheet "${name}" (${f}) added on ${p} at ${fmtPt(spot)}, ${width}×${height} mm. Its sheet path opens from the file browser.`;
    },
  ),

  tool(
    "add_page",
    "Add a page to a cell's schematic (D0461): a new, empty page of the same cell, for when one page is full. Labels on it join the same names on the cell's other pages (per instance of the cell), and a hierarchical label on it is a pin of the cell, like one on page 1. Give any page of the cell. Remove an empty page with remove_page.",
    { cell: z.string().describe("A sheet file of the cell (any of its pages), e.g. power.kicad_sch"), name: z.string().optional().describe("The page's own title, e.g. \"regulators\"") },
    async ({ cell, name }, ctx) => {
      const project = await design(ctx);
      if (!project.sheets[cell]) throw new Error(`No sheet ${cell}`);
      const before = new Set(Object.keys(project.sheets));
      await dispatch(ctx, [{ type: "page.add", args: { cell, ...(name ? { name } : {}) } }], `added a page to ${cell}`);
      const after = await design(ctx);
      const file = Object.keys(after.sheets).find((f) => !before.has(f));
      const doc = file ? after.sheets[file] : undefined;
      return doc ? `Page ${doc.page ?? 2}${name ? ` "${name}"` : ""} of ${doc.pageOf} added: ${file}. Draw on it like any sheet.` : "Page added.";
    },
  ),

  tool(
    "remove_page",
    "Remove an empty extra page from a cell (D0461); later pages move up a number. The first page can't be removed this way, and a page with anything on it isn't removed.",
    { file: z.string().describe("The page's sheet file") },
    async ({ file }, ctx) => {
      await dispatch(ctx, [{ type: "page.remove", args: { file } }], `removed the empty page ${file}`);
      return `Removed ${file}.`;
    },
  ),

  tool(
    "add_sheet_pin",
    "Add a pin to a sheet box on any edge, e.g. VIN as input: left or right (offset from the top edge in mm) or top or bottom (offset from the left edge), offsets multiples of 2.54. Connect it on the parent with wires or labels; inside, a pin of the same name (add_label hierarchical) joins it.",
    { sheet: z.string().describe("Sheet name"), name: z.string(), side: z.enum(["left", "right", "top", "bottom"]).default("left"), offset: z.number().default(5.08), shape: z.enum(["input", "output", "bidirectional", "tri_state", "passive"]).default("passive") },
    async ({ sheet, name, side, offset, shape }, ctx) => {
      const project = await design(ctx);
      const sh = Object.values(project.sheets).flatMap((d) => d.sheets).find((x) => x.name === sheet);
      if (!sh) throw new Error(`No sheet named ${sheet}`);
      const o = snapMm(offset);
      await dispatch(ctx, [{ type: "sheetPin.add", args: { sheet: sh.uuid, name, side, offset: o, shape } }], `pin ${name} on sheet ${sheet}`);
      const r = (v: number) => Math.round(v * 100) / 100;
      const at = side === "left" || side === "right" ? { x: side === "left" ? sh.at.x : sh.at.x + sh.size.x, y: sh.at.y + o } : { x: sh.at.x + o, y: side === "top" ? sh.at.y : sh.at.y + sh.size.y };
      return `Pin ${name} on ${sheet}'s ${side} edge at (${r(at.x)}, ${r(at.y)}).`;
    },
  ),

  tool(
    "add_power",
    'Connect a pin to a power net with a power symbol, e.g. symbol "GND", "+5V", "+3V3", "-12V", "VCC", "Earth". The symbol comes from the cell\'s library stack (Zhinü\'s generic rails, in the person\'s rail style) and is placed upright: positive rails point up, ground and negative rails down, on a short stub of wire when the pin points the other way, never on top of a part, with its net name shown. A KiCad power symbol only when you give its id ("power:+5V") because the person asked for it. Never use it for PWR_FLAG: mark_powered does that. Draw so a person can read it (D0512): signal left to right, supplies up, ground down, short wires, labels only for long or crossing runs (schematic_drawing_guide); run check_readability when you finish drawing.',
    { pin: z.string(), symbol: z.string().describe('e.g. "GND", "+5V", "-12V"'), why: z.string().optional() },
    async ({ pin, symbol, why }, ctx) => {
      if (/(^|:)PWR_FLAG$/i.test(symbol)) throw new Error("Don't place PWR_FLAG symbols: mark_powered marks the net as powered (D0332); the KiCad export writes the flag.");
      const p = await pinAt(ctx, pin);
      const project = await design(ctx);
      const doc = project.sheets[p.file]!;
      const net = symbol.includes(":") ? symbol.split(":")[1]! : symbol;
      let lib: LibSymbol, kicad: string | undefined, binding: Record<string, unknown> | undefined, fields: Record<string, string> = {};
      const generic = symbol.includes(":") ? undefined : await genericRail(ctx, project, net);
      if (generic) ({ symbol: lib, fields, binding } = generic);
      else ({ symbol: lib, kicad } = await loadPart(ctx, symbol.includes(":") ? symbol : `power:${symbol}`));
      if (!lib.pins[0]) throw new Error(`${lib.libId} has no pin`);
      // Upright (rotation 0), on a free stub when needed, clear of every part (core power-place.ts).
      const spot = powerSpot(doc, p.at, p.outward, lib, net);
      const at = { x: spot.at.x - lib.pins[0].at.x, y: spot.at.y + lib.pins[0].at.y };
      const cmds: unknown[] = spot.wires.map(([a, b]) => ({ type: "wire.add", args: { sheet: p.file, a, b } }));
      cmds.push(binding
        ? { type: "libraries.place", args: { sheet: p.file, libSymbol: lib, at, rotation: 0, fields, binding } }
        : { type: "symbol.place", args: { sheet: p.file, libSymbol: lib, ...(kicad ? { kicad } : {}), at, rotation: 0 } });
      await dispatch(ctx, cmds, why ?? `${net} on ${pin}`);
      return `${net} connected to ${pin}${spot.wires.length ? ` with a short wire (the symbol stands ${railPointsDown(net) ? "below" : "above"} it, upright)` : ""}; ${generic ? "Zhinü generic rail symbol" : `KiCad's ${lib.libId}`}.`;
    },
  ),

  tool(
    "mark_powered",
    "Mark a net as powered from outside (D0332): its supply comes in through a connector, a bench supply or another board, so ERC's \"power input not driven\" doesn't apply. This is a property of the net, shown in its card, instead of a PWR_FLAG symbol on the sheet (never place PWR_FLAGs); the KiCad export writes the flag. Say what brings the power in (source, e.g. \"J1\"). powered: false takes it off.",
    { net: z.string().describe('Net name, e.g. "+12V"'), powered: z.boolean().default(true), source: z.string().optional().describe('What brings it in, e.g. "J1"'), why: z.string().optional() },
    async ({ net, powered, source, why }, ctx) => {
      await dispatch(ctx, [{ type: "net.setPowered", args: { net, powered, ...(source ? { source } : {}), ...(why ? { why } : {}) } }], why ?? `${net} ${powered ? "powered from outside" : "not marked powered"}`);
      return powered ? `${net} is marked powered from outside${source ? ` (${source} brings it in)` : ""}. Its card shows it; ERC counts it as driven.` : `${net} is no longer marked powered.`;
    },
  ),

  tool(
    "no_connect",
    "Put KiCad's no-connect flag (X) on pins meant to be left open, e.g. pins [\"U1.1\", \"U1.8\"] (an op-amp's offset null), so ERC stops reporting them; or take flags off with remove: true. Same as the person pressing Q on the pin; one undo step for all of them.",
    { pins: z.array(z.string()).min(1).describe('Pins as "REF.PIN", e.g. "U1.8"'), remove: z.boolean().default(false), why: z.string().optional() },
    async ({ pins, remove, why }, ctx) => {
      const project = await design(ctx);
      const cmds: unknown[] = [];
      const done: string[] = [], already: string[] = [];
      for (const pin of pins) {
        const p = await pinAt(ctx, pin);
        const has = project.sheets[p.file]!.noConnects.some((n) => Math.abs(n.x - p.at.x) < 1e-6 && Math.abs(n.y - p.at.y) < 1e-6);
        // The command toggles: only send it where that gives what was asked.
        if (has === !remove) already.push(pin);
        else (cmds.push({ type: "noconnect.toggle", args: { sheet: p.file, at: p.at } }), done.push(pin));
      }
      if (cmds.length) await dispatch(ctx, cmds, why ?? `${remove ? "no-connect flags off" : "no-connect flags on"} ${done.join(", ")}`);
      return [
        done.length ? `${remove ? "Took the no-connect flag off" : "No-connect flag on"} ${done.join(", ")}.` : "",
        already.length ? `${already.join(", ")} ${remove ? "had no flag" : "already had one"}.` : "",
        done.length && !remove ? "Run check_cell to confirm the errors are gone." : "",
      ].filter(Boolean).join(" ");
    },
  ),

  tool(
    "set_field",
    'Change a part\'s value or another field, e.g. ref "R3", field "Value", value "4k7".',
    { ref: z.string(), field: z.string().default("Value"), value: z.string(), why: z.string().optional() },
    async ({ ref, field, value, why }, ctx) => {
      const a = await one(ctx, ref);
      if (a.type !== "symbol") throw new Error(`${ref} isn't a part`);
      const r = (await dispatch(ctx, [{ type: "symbol.setField", args: { uuid: a.id, name: field, value } }], why ?? `${ref} ${field} = ${value}`)) as { notes?: string[] } | undefined;
      return [`${ref} ${field} = ${value}.`, ...(r?.notes ?? []), ...(r?.notes?.length ? ["Tell the person."] : [])].join(" ");
    },
  ),

  tool(
    "show_texts",
    'Choose which texts parts show on the schematic: any field they carry (Reference, Value, Footprint, MPN, LCSC, Manufacturer, an internal part number, …). This is how the person sets what the sheet shows: "hide the value on all test points" is parts ["TP*"], hide ["Value"]; "show footprint sizes on the capacitors" is parts ["C*"], show ["Footprint"] (it reads "0402", not the long library name). Only the sheet changes, never what a field says; one undo step. Without show and hide it lists what the parts show and could show.',
    {
      parts: z.array(z.string()).min(1).optional().describe('References, "TP*" for all that start so; leave out for every part in the cell'),
      like: z.string().optional().describe('Instead of parts: every part of the same kind as this one, e.g. "TP1"'),
      show: z.array(z.string()).default([]), hide: z.array(z.string()).default([]), why: z.string().optional(),
    },
    async ({ parts, like, show, hide, why }, ctx) => {
      const p = await design(ctx);
      const all = Object.values(p.sheets).flatMap((d) => d.symbols.filter((s) => d.libSymbols[s.libId]?.power === "none"));
      const refsOf = (s: (typeof all)[number]) => [s.fields["Reference"] ?? "", ...s.annotations.map((a) => a.reference)];
      if (parts && like) throw new Error("Give parts or like, not both");
      let chosen = all;
      if (like) {
        const one = all.find((s) => refsOf(s).some((r) => r.toLowerCase() === like.toLowerCase()));
        if (!one) throw new Error(`No part ${like}`);
        chosen = alike(p, one);
      } else if (parts) {
        const hits = (w: string) => {
          const lead = w.slice(0, -1).toLowerCase();
          // "C*" is C1, C2…, not CN1: what follows the letters is the number.
          return all.filter((s) => refsOf(s).some((r) => (w.endsWith("*") ? r.toLowerCase().startsWith(lead) && /^\d/.test(r.slice(lead.length)) : r.toLowerCase() === w.toLowerCase())));
        };
        const none = parts.filter((w) => !hits(w).length);
        if (none.length) throw new Error(`No part ${none.join(", ")}`);
        chosen = [...new Set(parts.flatMap(hits))];
      }
      if (!chosen.length) return "The cell has no parts.";
      const carried = [...new Set(chosen.flatMap(showable))];
      const named = (n: string) => {
        const own = carried.find((c) => c.toLowerCase() === n.toLowerCase());
        if (!own) throw new Error(`None of these parts has a field "${n}". They have: ${carried.join(", ")}. A new one is set with set_field first`);
        return own;
      };
      const want = Object.fromEntries([...show.map((n) => [named(n), true] as const), ...hide.map((n) => [named(n), false] as const)]);
      if (show.length + hide.length !== Object.keys(want).length) throw new Error("A text is named twice");
      const state = (list: typeof chosen) => carried.map((n) => {
        const has = list.filter((s) => s.fields[n]), on = has.filter((s) => isShown(s, n)).length;
        return `${n}: ${!on ? "hidden" : on === has.length ? "shown" : `shown on ${on} of ${has.length}`}${has.length < list.length ? ` (${has.length} of ${list.length} parts have it)` : ""}`;
      }).join("; ");
      const count = `${chosen.length} part${chosen.length === 1 ? "" : "s"}`;
      if (!Object.keys(want).length) return `${count}. ${state(chosen)}.`;
      const to = chosen.filter((s) => Object.entries(want).some(([n, on]) => s.fields[n] && isShown(s, n) !== on));
      if (!to.length) return `Nothing to change on ${count}: it is so already. ${state(chosen)}.`;
      await dispatch(ctx, [{ type: "symbol.showTexts", args: { uuids: to.map((s) => s.uuid), show: want } }], why ?? "changed which texts show");
      const ids = new Set(chosen.map((s) => s.uuid));
      return `Changed ${to.length} of ${count}. ${state(Object.values((await design(ctx)).sheets).flatMap((d) => d.symbols).filter((s) => ids.has(s.uuid)))}.`;
    },
  ),

  tool(
    "move_part",
    "Move a part (its designator and value move with it); or rotate/mirror it in place like KiCad's R / X / Y. Wires don't follow: reconnect afterwards if needed. With `text` only that text moves, its middle to `at`, and the part stays; a power symbol by its #PWR reference.",
    { ref: z.string(), at: z.object({ x: z.number(), y: z.number() }).optional(), text: z.string().optional().describe('"Reference", "Value" or another shown field; "auto" (without at) puts all its texts back beside it'), turn: z.enum(["rotateCCW", "rotateCW", "mirrorX", "mirrorY"]).optional(), why: z.string().optional() },
    async ({ ref, at, text, turn, why }, ctx) => {
      const a = await one(ctx, ref);
      if (a.type !== "symbol") throw new Error(`${ref} isn't a part`);
      if (text !== undefined) return moveText(ctx, a.id, ref, text, at, turn, why);
      const cmds: unknown[] = [];
      const before = await design(ctx);
      let to = at ? { x: snapMm(at.x), y: snapMm(at.y) } : undefined, note = "";
      const stubs: unknown[] = [];
      if (to && !turn) {
        // A pin that would land straight on a bare pin end: out by a stub, with a wire (D0359).
        const file = Object.keys(before.sheets).find((f) => before.sheets[f]!.symbols.some((s) => s.uuid === a.id))!;
        const doc = before.sheets[file]!, s = doc.symbols.find((x) => x.uuid === a.id)!;
        const delta = { x: to.x - s.at.x, y: to.y - s.at.y };
        const st = dropStub(doc, movingPoints(doc, new Set([a.id]), delta, false), { except: new Set([a.id]) });
        if (st) {
          to = { x: Math.round((to.x + st.delta.x) * 1e4) / 1e4, y: Math.round((to.y + st.delta.y) * 1e4) / 1e4 };
          stubs.push(...st.wires.map(([p, q]) => ({ type: "wire.add", args: { sheet: file, a: p, b: q } })));
          note = ` A pin would have landed straight on another pin end, so it went to ${fmtPt(to)} with a short wire between them (D0359).`;
        }
      }
      if (to) cmds.push({ type: "symbol.move", args: { uuid: a.id, at: to } });
      if (turn) cmds.push({ type: "symbol.transform", args: { uuid: a.id, op: turn } });
      if (!cmds.length) return "Nothing to do (give at and/or turn).";
      await dispatch(ctx, [...cmds, ...stubs], why ?? `moved ${ref}`);
      const after = await design(ctx);
      return `${ref} updated.${note} Pins: ${pinsText(after, ref)}${pinJoinNote(before, after)}`;
    },
  ),

  tool(
    "link_schematic",
    "Put a schematic behind a symbol, Cadence style (D0166): the symbol becomes a hierarchical block whose pins, wherever they are drawn (on the body's edge, inside it, outside it), join the pins of the same name inside the sheet `file` (KiCad's hierarchical labels). A new file is made with one inner pin per pin; an existing sheet file is used as it is (the same file behind several symbols is reused, each copy its own designators). The symbol is then no longer a part (not in the BOM); its contents are. Descend into it like a sub-sheet (open_tab / double-click) and explode it (explode_sheet with its designator). `unlink: true` makes it a plain part again.",
    { ref: z.string().describe("The symbol's designator, e.g. X1"), file: z.string().optional().describe('Sheet file, e.g. "Lamps.kicad_sch" (default <ref>.kicad_sch)'), unlink: z.boolean().optional(), why: z.string().optional() },
    async ({ ref, file, unlink, why }, ctx) => {
      const a = await one(ctx, ref);
      if (a.type !== "symbol") throw new Error(`${ref} isn't a symbol`);
      if (unlink) {
        await dispatch(ctx, [{ type: "symbol.unlinkSchematic", args: { uuid: a.id } }], why ?? `${ref} is a plain part again`);
        return `${ref} is a plain part again (its sheet stays in the cell).`;
      }
      const f = (file ?? `${ref.replace(/[^\w.-]+/g, "_")}.kicad_sch`).replace(/(\.kicad_sch)?$/, ".kicad_sch");
      const before = await design(ctx);
      const isNew = !before.sheets[f];
      await dispatch(ctx, [{ type: "symbol.linkSchematic", args: { uuid: a.id, file: f } }], why ?? `schematic ${f} behind ${ref}`);
      const p = await design(ctx);
      const labels = p.sheets[f]!.labels.filter((l) => l.kind === "hierarchical").map((l) => l.text);
      return `${ref} now has ${f} behind it${isNew ? `, a new sheet with one inner pin per pin (${labels.join(", ")})` : ` (pins inside: ${labels.join(", ") || "none yet"})`}. Draw its contents on ${f} (sheet: "${f}"); each pin of ${ref} joins the label of the same name. In a KiCad export it becomes a sheet box with the same pins.`;
    },
  ),

  tool(
    "delete_part",
    "Delete a part from the schematic, with what hangs only on it (G43): the wires that reach only its pins, the labels and power symbols on them, its no-connect flags and their junction dots, in one undo step. Wires that also reach another part, a sheet box's pin or a bus stay. keep_wires: true deletes the part alone and lists what is left hanging.",
    { ref: z.string(), why: z.string().optional(), keep_wires: z.boolean().default(false).describe("Leave its wires, labels and power symbols (they're listed)") },
    async ({ ref, why, keep_wires }, ctx) => {
      const a = await one(ctx, ref);
      if (a.type !== "symbol") throw new Error(`${ref} isn't a part`);
      const p = await design(ctx);
      const sheet = Object.entries(p.sheets).find(([, d]) => d.symbols.some((x) => x.uuid === a.id));
      const left = sheet ? partLeftovers(sheet[1], a.id) : undefined;
      const words = left ? leftoversText(left) : "";
      const cmds: unknown[] = [];
      if (left && sheet && !keep_wires) {
        for (const u of [...left.wires, ...left.labels.map((l) => l.uuid), ...left.powers.map((x) => x.uuid)]) cmds.push({ type: "object.delete", args: { uuid: u } });
        for (const at of left.noConnects) cmds.push({ type: "noconnect.toggle", args: { sheet: sheet[0], at } });
        for (const at of left.junctions) cmds.push({ type: "junction.remove", args: { sheet: sheet[0], at } });
      }
      cmds.push({ type: "object.delete", args: { uuid: a.id } });
      await dispatch(ctx, cmds, why ?? `deleted ${ref}${!keep_wires && words ? ` with ${words}` : ""}`);
      if (keep_wires) return `Deleted ${ref}.${words ? ` Left hanging: ${words} (delete_part without keep_wires takes them too).` : ""}`;
      return `Deleted ${ref}${words ? ` and what hung only on it: ${words}` : ""}.${left?.shared ? " Wires that also reach other parts stay." : ""}`;
    },
  ),

  tool(
    "draw_wire",
    "Draw a wire through exact points (mm), for routes connect can't do, e.g. around parts. Each segment should be horizontal or vertical; end on pins (positions from get_part / place_part). Draw so a person can read it (D0512): signal left to right, supplies up, ground down, short wires, labels only for long or crossing runs (schematic_drawing_guide); run check_readability when you finish drawing.",
    { points: z.array(z.object({ x: z.number(), y: z.number() })).min(2), sheet: z.string().optional(), why: z.string().optional() },
    async ({ points, sheet, why }, ctx) => {
      const file = sheet ?? (await design(ctx)).rootFile;
      const pts = points.map((p) => ({ x: Math.round(p.x * 1e4) / 1e4, y: Math.round(p.y * 1e4) / 1e4 })); // exact: pins may be off-grid
      const doc = (await design(ctx)).sheets[file];
      if (!doc) throw new Error(`No sheet ${file}`);
      checkOnPage(doc, (await pageMode(ctx)) === "bounded", { min: { x: Math.min(...pts.map((p) => p.x)), y: Math.min(...pts.map((p) => p.y)) }, max: { x: Math.max(...pts.map((p) => p.x)), y: Math.max(...pts.map((p) => p.y)) } }, "The wire");
      const cmds: { type: string; args: { sheet: string; a: Point; b: Point } }[] = [];
      for (let i = 1; i < pts.length; i++) if (!eq(pts[i - 1]!, pts[i]!)) cmds.push({ type: "wire.add", args: { sheet: file, a: pts[i - 1]!, b: pts[i]! } });
      // wire.add puts KiCad's junction dots itself, where something already ends on the new wire too
      // (segmentJunctions, finishSegments; batch 33 x1, replacing batch 32 g11's check here).
      await dispatch(ctx, cmds, why ?? "drew a wire");
      return `Wire drawn through ${pts.map(fmtPt).join(" → ")}.`;
    },
  ),

  // ---------- Proposals (D0041): the person keeps or drops an agent's edits ----------

  tool(
    "get_proposals",
    "Pending proposals (agents' circuit edits the person hasn't kept or dropped yet), numbered change by change, so you can tell them what you changed and ask what to keep.",
    {},
    async (_a, ctx) => {
      const project = await design(ctx);
      const open = Object.values(project.proposals).filter((p) => p.changes.some((c) => c.decision.status === "pending"));
      if (!open.length) return "No pending proposals.";
      return open
        .map((p) => [`Proposal "${p.title}" (${p.uuid.slice(0, 8)}), by ${p.agent}:`, ...p.changes.map((c, i) => `  #${i + 1} [${c.decision.status}] ${c.summary.join("; ")}`)].join("\n"))
        .join("\n");
    },
  ),

  tool(
    "decide_proposal",
    'Record the person\'s decision on a proposal, in their own words: keep ("accepted") or drop ("rejected") all pending changes or some (numbers from get_proposals). Only when they clearly said so ("keep it", "drop the last three caps"); praise isn\'t a decision, ask if unsure. Dropping restores what was there before.',
    {
      proposal: z.string().optional().describe("Id prefix; default: the only pending proposal"),
      changes: z.union([z.literal("all"), z.array(z.number().int().min(1))]).default("all").describe('"all" or change numbers (1-based)'),
      decision: z.enum(["accepted", "rejected"]),
      quote: z.string().describe("The person's exact words"),
    },
    async ({ proposal, changes, decision, quote }, ctx) => {
      const project = await design(ctx);
      const open = Object.values(project.proposals).filter((p) => p.changes.some((c) => c.decision.status === "pending"));
      const p = proposal ? Object.values(project.proposals).find((x) => x.uuid.startsWith(proposal)) : open.length === 1 ? open[0] : undefined;
      if (!p) throw new Error(open.length ? "Several proposals are pending; give its id (get_proposals)" : "No pending proposal");
      await ctx.call("dispatch", { commands: { type: "proposal.decide", args: { proposal: p.uuid, changes: changes === "all" ? "all" : changes.map((n) => n - 1), decision, quote } } as never, why: "the person's decision on a proposal" });
      return `${decision === "accepted" ? "Kept" : "Dropped"} ${changes === "all" ? "all pending changes" : `change${changes.length > 1 ? "s" : ""} ${changes.join(", ")}`} of "${p.title}".`;
    },
  ),

  // ---------- The person's hotkeys and display (D0035) ----------

  tool(
    "get_hotkeys",
    'The person\'s current hotkeys (their own changes included), for the app they are in: Zhinü (the schematic editor, default) or Niulang (牛郎, the mechanical app: pass app "niulang" when they are in Niulang or ask about its 3D view, its windows or the ox). Use it to answer "how do I…" questions and to teach a new user the few keys they need. Shift+? shows the same list in either app.',
    { app: APP_ARG },
    async ({ app = "zhinu" }, ctx) => {
      const prefs = await ctx.call("prefs.get", {});
      const table = ACTIONS_OF[app], km = keymapOf(prefs, app), mine = overridesOf(prefs, app);
      const keys = Object.keys(table).map((id) => `${id}: ${table[id]!.label} — ${km[id]!.length ? km[id]!.map(showCombo).join(" or ") : "(no key)"}${mine[id] ? " (changed by them)" : ""}`);
      if (app === "niulang") return [`${APP_NAMES[app]}'s keys:`, ...keys, "3D view: drag to orbit, right-drag to pan, scroll to zoom; click a hole or a named face to see its other side."].join("\n");
      return [
        ...keys,
        `Edit toolbar: ${prefs.toolbar ? "shown" : "hidden (hotkeys and chat instead)"}`,
        `Selecting: click; Shift+click adds, Ctrl+click toggles; drag on empty space draws a ${prefs.selectShape ?? "lasso"} (mouse). Drag a selected part to move everything selected.`,
        "Zoom: mouse wheel or pinch. Pan: right- or middle-drag with a mouse; one finger on a touch screen.",
      ].join("\n");
    },
  ),

  tool("get_session_map", "How this Zhinü session is set up (D0078): who is connected (people, devices, agents), inputs, local processing (Whisper, ink, unit context), models with where they run (🖥 local / ☁ cloud) and each person's path, and what leaves this computer.", {}, async (_a, ctx) => sessionMapText(await ctx.call("session.map", {}))),

  tool("list_jobs", "Heavy jobs running on the Qixi server in processes of their own (D0251): simulations (ngspice), engine calls, with who started them and their progress, and the last few that ended; long-lived workers (engines) with their memory. Each has an id for stop_job.", {}, async (_a, ctx) => {
    const { jobs, workers } = await ctx.call("jobs.list", {});
    const lines = [...jobs.map((j) => `${j.id}  ${jobLine(j)}`), ...workers.map((w) => `worker ${w.name}: ${w.state}${w.title ? ` (${w.title})` : ""}${w.memory ? `, ${Math.round(w.memory / (1 << 20))} MB` : ""}`)];
    return lines.length ? lines.join("\n") : "No jobs.";
  }),
  tool("stop_job", "Stop a running job (a simulation, an engine call) by its id from list_jobs. Whoever started it gets an error saying you stopped it; nothing is recorded for a stopped simulation. Ask the person first unless they asked you to stop it.", { id: z.string() }, async (a, ctx) => {
    const r = await ctx.call("jobs.cancel", { id: a.id });
    return r.cancelled ? `Stopped: ${jobLine(r.job)}` : `It had already ended: ${jobLine(r.job)}`;
  }),

  tool(
    "get_unit_context",
    "The unit on the person's bench, from the traveler barcode they scanned (D0070): serials, board revisions and the cell chosen for each, firmware, production step, latest test results, and the person's level and preferences. It is also in your instructions when a unit is scanned; use this to see corrections or a new test log.",
    {},
    async (_a, ctx) => {
      const u = await ctx.call("unit.get", {});
      return u ? contextPrompt(u) : "No unit scanned. The person can scan a traveler barcode anywhere, type or scan its code into the chat, or send a photo of its label.";
    },
  ),

  tool(
    "set_hotkey",
    'Change which keys do an action for this person, e.g. action "wire", keys ["ctrl+w"]; in Niulang pass app "niulang" (its actions: get_hotkeys with app "niulang", e.g. "fit"). Keys: a letter or key name (delete, escape, home, f2…), with ctrl / alt / shift. A key taken from another action of the same app is removed there; say so. Saved for them on this machine.',
    { action: z.string().describe("The action's id, as get_hotkeys lists it"), keys: z.array(z.string()).describe("Empty to remove all keys from the action"), app: APP_ARG },
    async ({ action, keys, app = "zhinu" }, ctx) => {
      const prefs = await ctx.call("prefs.get", {});
      const r = rebindApp(prefs, app, action, keys);
      await ctx.call("prefs.set", { prefs: r.patch });
      const table = ACTIONS_OF[app];
      return `${APP_NAMES[app]}: ${table[action]!.label}: ${keys.length ? keys.map(showCombo).join(" or ") : "no key"}.${r.moved.length ? ` Taken from: ${r.moved.map((m) => `${table[m.action]!.label} (${showCombo(m.key)})`).join(", ")}.` : ""}`;
    },
  ),

  tool("reset_hotkeys", "Put all of this person's hotkeys back to the defaults: Zhinü's (KiCad's), or Niulang's with app \"niulang\".", { app: APP_ARG }, async ({ app = "zhinu" }, ctx) => {
    await ctx.call("prefs.set", { prefs: defaultsPatch(app) });
    return `${APP_NAMES[app]}'s hotkeys reset to the defaults (${DEFAULTS_OF[app]}).`;
  }),

  // Settings (batch 29 f3, D0498): set_preference, the one entry point for every Settings row (settings-tools.ts).
  ...SETTINGS_TOOLS,

  // The companion (D0131): its settings, like any other setting. Never used to nag or push.
  tool(
    "companion_settings",
    "Read or change the companion's settings for this person (the 8-bit Zhinü who lives over the whole app, D0131, D0147, D0153): break reminders every breakEvery minutes of active use (30–120, 0 = off), breakLength minutes, night hours nightFrom–nightTo (whole local hours; she sleeps then), animation on or off, roam (she wanders over the app). weather, sky and hemisphere are still stored but show nothing since the sky background was removed (D0153). With no arguments, says what they are. Only change them when the person asks.",
    {
      breakEvery: z.number().int().optional(),
      breakLength: z.number().int().min(1).max(30).optional(),
      nightFrom: z.number().int().min(0).max(23).optional(),
      nightTo: z.number().int().min(0).max(23).optional(),
      weather: z.boolean().optional(),
      animate: z.boolean().optional(),
      sky: z.boolean().optional(),
      roam: z.boolean().optional(),
      hemisphere: z.enum(["auto", "north", "south"]).optional(),
    },
    async (args, ctx) => {
      const patch = Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined));
      const prefs = Object.keys(patch).length ? await ctx.call("prefs.set", { prefs: { companion: patch } }) : await ctx.call("prefs.get", {});
      const c = { ...COMPANION_DEFAULTS, ...prefs.companion };
      return `${Object.keys(patch).length ? "Updated. " : ""}Breaks: ${c.breakEvery ? `every ${c.breakEvery} min of active use, ${c.breakLength} min long` : "off"}. Night (asleep): ${c.nightFrom}:00–${c.nightTo}:00. Animation ${c.animate ? "on" : "off"}, wandering ${c.roam ? "on" : "off"}.`;
    },
  ),

  tool(
    "clear_my_overlays",
    "Remove overlays you made. ids: just these (an overlay's id, or its first 8 characters, as the tool that made it said, or the id in a \"Reference ⟨agent note…⟩\" the person pointed at); the rest stay. kinds: \"marks\" (the default: highlights, arrows, steps, callouts, comments, regions, probes, values), \"drawings\" (your sketches drawn as part of a layout or explanation, also cleared by clear_sketch) or \"all\". group: one group only, such as 'trace:J1→U5' or 'note:RV1'. orphaned=true removes only the ones pointing at parts, pins, wires or labels that were deleted. Says what was cleared. " + REMOVING,
    { ids: z.array(z.string()).optional().describe("Remove exactly these overlays of yours"), kinds: z.enum(["marks", "drawings", "all"]).default("marks"), group: z.string().optional(), orphaned: z.boolean().default(false) },
    async ({ ids, kinds, group, orphaned }, ctx) => {
      const pointed = !ids?.length && !group && !orphaned && kinds !== "drawings" && (await ctx.call("view.point", { clear: true }).then((r) => r.pages.some((p) => p.cleared), () => false));
      const before = pointed ? await ctx.project() : await design(ctx);
      // Somebody who only looks has nothing else of an agent's to clear.
      if (pointed && (!before || !Object.keys(before.overlays).length)) return "The ring round the button is gone.";
      if (!before) throw new Error("No cell is open.");
      if (ids?.length) {
        const uuids: string[] = [];
        const problems: string[] = [];
        for (const raw of ids) {
          const id = raw.replace(/^#/, "").trim();
          const hits = Object.keys(before.overlays).filter((u) => u === id || (id.length >= 6 && u.startsWith(id)));
          if (hits.length !== 1) {
            problems.push(hits.length ? `${raw} matches ${hits.length} overlays: give more of the id` : `no overlay ${raw}`);
            continue;
          }
          const by = before.provenance[hits[0]!]?.createdBy;
          if (by?.kind !== "agent") problems.push(`${raw} was made by ${by?.kind === "human" ? by.id : "someone else"}, not you: the person can remove it (× on the card)`);
          else uuids.push(hits[0]!);
        }
        let done: string[] = [];
        if (uuids.length) {
          try {
            await dispatch(ctx, uuids.map((uuid) => ({ type: "overlay.remove", args: { uuid } })), "removed on request");
            done = uuids;
          } catch (e) {
            problems.push(e instanceof Error ? e.message : String(e));
          }
        }
        const words = done.map((u) => { const o = before.overlays[u]!; return `${o.kind}${o.text ? ` "${o.text.slice(0, 40)}"` : ""} (${u.slice(0, 8)})`; });
        return [done.length ? `Removed ${words.join(", ")}. Everything else stays.` : "Removed nothing.", ...problems.map((p) => `- ${p}`)].join("\n");
      }
      const want: OverlayKind[] = kinds === "all" ? [...OverlayKind.options] : kinds === "drawings" ? ["ink"] : MARK_KINDS;
      await dispatch(ctx, want.map((kind) => ({ type: "overlay.clear", args: { mine: true, kind, ...(group ? { group } : {}), ...(orphaned ? { orphaned } : {}) } })), "tidy up");
      const after = (await ctx.project()) ?? before;
      const gone = Object.values(before.overlays).filter((o) => !after.overlays[o.uuid]);
      // Sketches agents drew stay unless asked for: say so, so nobody redraws them by mistake.
      const kept = kinds === "marks" ? Object.values(after.overlays).filter((o) => o.kind === "ink" && after.provenance[o.uuid]?.createdBy.kind === "agent").length : 0;
      const keptText = kept ? ` Drawings are kept (${kept} sketch${kept === 1 ? "" : "es"} by agents here; kinds "drawings" or "all" clears yours).` : "";
      // What is still showing of those kinds and whose it is (D0491: truthful answers).
      const left = group || orphaned ? "" : ` ${clearReport(before, after, want).text.replace(/^Removed [^.]*\.\s*/, "")}`;
      if (!gone.length) return `Nothing to clear: none of your ${kinds === "all" ? "overlays" : kinds}${group ? ` in ${group}` : ""}${orphaned ? " point at deleted objects" : ""}.${keptText}${left}`;
      return `Cleared ${countWords(gone)}${group ? ` in ${group}` : ""}${orphaned ? " (about deleted objects)" : ""}.${keptText}${left}`;
    },
  ),

  tool(
    "get_selection",
    'What the person has selected in their schematic view right now, so "these", "this part" or "the selected ones" can be resolved.',
    {},
    async (_a, ctx) => {
      const project = await ctx.project();
      if (!project) return "Nothing is selected: no cell is open.";
      // Their person's windows only: someone else's pick on the same cell isn't "these" (D0524).
      const me = (await ctx.call("presence.list", { mine: true })).filter((p) => p.actor.kind === "human");
      const anchors = me.flatMap((p) => p.focus ?? []);
      if (!anchors.length) return "Nothing is selected.";
      const names = anchors.map((a) => (a.type === "symbol" || a.type === "pin" || a.type === "net" ? memberText(project, a) : a.type));
      const counts = new Map<string, number>();
      for (const n of names) counts.set(n, (counts.get(n) ?? 0) + 1);
      return `Selected: ${[...counts].map(([n, c]) => (c > 1 ? `${c} × ${n}` : n)).join(", ")}`;
    },
  ),

  tool(
    "show_details",
    "Open the card in the person's view for a part or net (selected and marked where it is; the view doesn't move) and expand chosen sections. The card shows only the basics (name and value, library part, footprint, model, problems); what's known about it (its role, groups, chains, probes, failure modes, notes, history) is its page in the Knowledge wiki: wiki: true opens that page beside the schematic (Qixi Q0047; read it yourself with wiki_page). To explain something in your own words on the schematic, use annotate instead.",
    {
      target: z.string().describe("Part (C1) or net (GND)"),
      sections: z.array(z.enum(["fields", "pins"])).default([]).describe("fields: all part fields; pins: pins and nets"),
      wiki: z.boolean().optional().describe("Also open its page in the Knowledge wiki (what's known about it, with its history)"),
      layout: z.enum(["2d", "3d"]).optional().describe("Also bring up the cell's layout view with it highlighted (see get_layout)"),
    },
    async ({ target, sections, wiki, layout }, ctx) => {
      await design(ctx);
      const r = await ctx.call("view.show", { anchor: await one(ctx, target), sections, ...(wiki ? { wiki: true } : {}), ...(layout ? { board: layout } : {}) });
      const what = [...sections, ...(wiki ? ["its Knowledge wiki page"] : [])];
      return r.delivered ? `Showing ${target}${what.length ? ` (${what.join(", ")})` : ""}.` : "Nobody is viewing the cell right now.";
    },
  ),

  tool("set_status", "Tell the user what you're doing (shown next to your name), and optionally what you're looking at.", { status: z.string(), focus: z.array(z.string()).default([]) }, async ({ status, focus }, ctx) => {
    const anchors: Anchor[] = [];
    for (const f of focus) anchors.push(...(await resolve(ctx, f)));
    await ctx.call("presence.set", { status, focus: anchors });
    return "Status shown.";
  }),

  ...PROBE_TOOLS,
  ...STEP_TOOLS,

  ...KNOWLEDGE_TOOLS,
  ...DEBUG_TOOLS,
  ...INK_TOOLS,
  ...IMAGE_TOOLS,
  ...PORTING_TOOLS,
  ...AGENT_SKETCH_TOOLS,
  // Deleting (D0327, D0330): schematic objects, a whole sheet, files to the trash.
  ...DELETE_TOOLS,
  // A project to and from another Qixi, as one file (Q0063).
  ...PROJECT_COPY_TOOLS,

  ...SKETCH_TOOLS,

  ...BOARD_SKETCH_TOOLS,
  ...inModule("layout", LAYOUT_TOOLS),
  ...inModule("layout", BOARD_DELETE_TOOLS),
  ...inModule("layout", DRC_TOOLS),
  ...inModule("layout", POUR_TOOLS),
  ...inModule("layout", TOUCHUP_TOOLS),
  ...inModule("layout", LAYOUT_MEASURE_TOOLS),
  ...inModule("parasitics", PARASITICS_TOOLS),
  ...inModule("layout", LAYOUT_FAB_TOOLS),
  // Technology files (D0410–D0413): fab and PDK rules as data, kept current.
  ...inModule("layout", TECHNOLOGY_TOOLS),
  ...inModule("layout", ROUTE_TOOLS),
  ...inModule("fab", FAB_TOOLS),

  ...WORKBENCH_TOOLS,
  ...CHAT_WINDOW_TOOLS,
  ...KB_TOOLS,
  // e19 (Qixi Q0012): observations, doubts, attempts (core: knowledge works without add-ons).
  ...KNOWLEDGE_NODE_TOOLS,
  // Signal chains (Qixi Q0038, batch 37 H2): core, like the rest of the knowledge.
  ...CHAIN_TOOLS,
  // Notes on the sheet, picked per export (Qixi Q0026, batch 33 m3).
  ...NOTE_TOOLS,
  ...CELL_TABLE_TOOLS,
  ...WHOLE_BOM_TOOLS,
  ...inModule("system", SYSTEM_TOOLS),
  ...inModule("units", UNITS_TOOLS),
  ...inModule("lab", LAB_TOOLS),
  ...inModule("bringup", DIAGNOSIS_TOOLS),

  ...PART_TOOLS,
  ...LIBRARY_TOOLS,
  ...CIRCUIT_TOOLS,
  ...DOCUMENT_TOOLS,
  // Library cells edited in place and read as the Library view shows them (D0514, batch 34 k3).
  ...LIBRARY_CELL_TOOLS,
  ...MASK_TOOLS,
  // Footprint assignment (D0176) and footprint geometry, compare and picture (D0306–D0308): core (the footprint
  // libraries are the core chooser's; the board they read is the attached one, or the layout add-on's own when on).
  ...FOOTPRINT_TOOLS,
  ...SIM_TOOLS,
  ...CODE_TOOLS,
  ...ARM_TOOLS,
  ...SIM_SETUP_TOOLS, // Qixi Q0016 (batch 31 M): the simulation view's setup, runs, testbenches
  ...DATASHEET_TOOLS,
  ...MODEL_RECORD_TOOLS,
  ...inModule("faults", FAULT_TOOLS),
  ...inModule("answers", ANSWER_TOOLS),
  ...inModule("rooms", ROOM_TOOLS),
  ...inModule("rooms", TASK_TOOLS),
  ...PLOT_TOOLS,
  // Computed traces in Python (D0503): maths on saved results, plotted with its formula.
  ...COMPUTE_TOOLS,
  ...FEATURE_TOOLS,
  ...SERVER_TOOLS,
  ...HISTORY_TOOLS,
].map((t) => {
  // Single tools of add-ons whose list is otherwise core (D0127).
  const tag = SINGLE_TOOL_MODULES[t.name];
  return tag ? { ...t, ...tag } : t;
}).map((t) => (t.name === "place_part" || t.name === "place_library_part" ? withRole(t) : t)); // what the part is for, said as it is placed (Qixi Q0592)

/** The tools to offer with these add-ons on (D0127): the core's, and those of add-ons that are on. */
export function toolsFor(on: ReadonlySet<string>): ToolDef[] {
  return TOOLS.filter((t) => !t.module || (on.has(t.module) && (t.needs ?? []).every((n) => on.has(n))));
}

/**
 * The top-level argument names a tool's input schema takes, or undefined when it takes any (a record, a
 * passthrough object, something we can't see into). Unions take the names of any of their options.
 */
export function toolArgNames(s: z.ZodType): Set<string> | undefined {
  const def = (s as unknown as { _zod?: { def?: Record<string, unknown> & { type: string } } })._zod?.def;
  if (!def) return undefined;
  switch (def.type) {
    case "object": {
      const catchall = def["catchall"] as { _zod?: { def?: { type: string } } } | undefined;
      if (catchall && catchall._zod?.def?.type !== "never") return undefined;
      return new Set(Object.keys(def["shape"] as Record<string, unknown>));
    }
    case "union": {
      const all = new Set<string>();
      for (const o of def["options"] as z.ZodType[]) {
        const k = toolArgNames(o);
        if (!k) return undefined;
        for (const n of k) all.add(n);
      }
      return all;
    }
    case "intersection": {
      const l = toolArgNames(def["left"] as z.ZodType), r = toolArgNames(def["right"] as z.ZodType);
      return l && r ? new Set([...l, ...r]) : undefined;
    }
    case "pipe": return toolArgNames(def["in"] as z.ZodType);
    case "optional": case "default": case "prefault": case "nullable": case "readonly": case "catch":
      return toolArgNames(def["innerType"] as z.ZodType);
    default: return undefined;
  }
}

/** Arguments a call gives that the tool doesn't take (G37): `bad` empty when all are known; undefined when it can't tell. */
export function unknownArgs(input: z.ZodType, args: unknown): { bad: string[]; known: string[] } | undefined {
  if (!args || typeof args !== "object" || Array.isArray(args)) return undefined;
  const known = toolArgNames(input);
  if (!known) return undefined;
  return { bad: Object.keys(args).filter((k) => !known.has(k) && (args as Record<string, unknown>)[k] !== undefined), known: [...known] };
}

/** Run a tool by name with untrusted arguments (validated first). Errors come back as text for the model. */
export async function runTool(called: string, given: unknown, ctx: ToolContext, extra: readonly ToolDef[] = []): Promise<{ text: string; isError: boolean; images?: ToolImage[] }> {
  // An old tool or argument name (D0472: design → cell, board → layout) runs as the new one; the answer says so.
  const { name, old } = resolveToolName(called);
  const t = TOOLS.find((x) => x.name === name) ?? extra.find((x) => x.name === name);
  if (!t) return { text: `Error: no tool named ${called}`, isError: true };
  const { args, renamed } = renameOldArgs(name, given);
  const note = renameNote(old, name, renamed);
  const said = (r: { text: string; isError: boolean; images?: ToolImage[] }) => (note ? { ...r, text: `${note}\n${r.text}` } : r);
  // Arguments the tool doesn't know are an error naming them, never silently dropped (dry run 2's G37 / G39, D0407).
  const unknown = unknownArgs(t.input, args);
  if (unknown?.bad.length) return { text: `Error: ${name} has no argument${unknown.bad.length === 1 ? "" : "s"} ${unknown.bad.join(", ")}; it takes ${unknown.known.join(", ") || "none"}`, isError: true };
  const parsed = t.input.safeParse(args ?? {});
  if (!parsed.success) return { text: `Error: invalid arguments for ${name}: ${parsed.error.message}`, isError: true };
  try {
    const out = await t.run(parsed.data as never, ctx);
    if (typeof out === "string") return said({ text: out, isError: false });
    return said({ text: out.text, isError: false, ...(out.images?.length ? { images: out.images } : {}) });
  } catch (e) {
    return said({ text: `Error: ${(e as Error).message}`, isError: true });
  }
}

/** JSON Schema of a tool's input (for model APIs). */
export const toolJsonSchema = (t: ToolDef) => t.schema ?? (z.toJSONSchema(t.input, { io: "input" }) as Record<string, unknown>);
