/**
 * DRC and LVS for the open design (D0266–D0268): which layout to check, which rules, the waivers, and the
 * last result. The session's `layout.drc.*` methods call these; the checks themselves are portable code in
 * @zhinu/board (rules.ts, drc.ts, lvs.ts).
 *
 * The layout, first found wins:
 * 1. the design's own layout database, `<design>/layout/layout.json` (the layout editor's, D0236 step 2);
 * 2. its board file: a `.kicad_pcb` attached or in the linked KiCad project, read straight into the
 *    database (importKicadLayout: everything the format keeps);
 * 3. any other board (fab package, board JSON) through the board model (layoutFromBoard).
 * `sample: "gf180"` checks the GF180MCU rule-breaker cell instead (IC; the same engine).
 *
 * Rules: `.kicad_pro` / `.kicad_dru` beside the board file (or in `<design>/layout/`), the layout's
 * technology, and the rules the design's knowledge gives (core's deriveLayoutRules, D0093), each naming
 * its facts.
 *
 * Waivers: `<design>/layout/waivers.json` (`DRC_WAIVERS_VERSION` 1): `{ schemaVersion, waivers: DrcWaiver[] }`.
 * A person's waiver is kept at once; an agent's is a proposal until a person keeps it (D0041), and never
 * hides the finding from the counts until then.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import {
  applyWaivers,
  type Board,
  describeDrc,
  describeRules,
  type DrcReport,
  type DrcWaiver,
  gf180RuleBreakers,
  type KnowledgeRuleInput,
  type Layout,
  LAYOUT_JSONL,
  layoutFromBoard,
  lvsPcb,
  type LvsReport,
  migrateLayout,
  resolveRules,
  type RuleInputs,
  type RuleSet,
  runDrc,
  type DrcCheck,
} from "@zhinu/board";
import { type Actor, deriveLayoutRules, type DrcRunResult, type NetlistResult, type Project } from "@zhinu/core";
import { importKicadLayout } from "@zhinu/kicad-io";
import type { BoardWhere } from "./board.ts";
import { layoutDirOf } from "./cell-views.ts";
import type { PourStates } from "./pour-state.ts";
import { defaultCellSource, hasLayout, readLayoutView } from "./layout-store.ts";
import { writeJsonlFile } from "@zhinu/kb-host";

export const DRC_WAIVERS_VERSION = 1;
export const LAYOUT_FOLDER = "layout";

export interface DrcEnv {
  designId: string;
  /** The design's own folder in the workspace (where layout/ lives), if it has one. */
  folder?: string;
  /** Make the design's folder (a linked KiCad design gets one in the workspace), for writing waivers. */
  ensureFolder?: () => string;
  where?: BoardWhere;
  board?: () => Promise<Board | undefined>;
  project?: Project;
  netlist?: NetlistResult;
  /** `.kicad_mod` text of a KiCad library footprint, for sub-cells the layout's cache doesn't have (D0483). */
  footprint?: (libId: string) => string | undefined;
  /** In words, the cells' layouts placed in this one that are out of date (D0541), said with the fab files. */
  cellsOld?: () => string | undefined;
}

const last = new Map<string, DrcRunResult>();
export const lastDrc = (designId: string): DrcRunResult | undefined => last.get(designId);
/** The cell got its id (Qixi Q0084): what was kept under its old name goes on under the new one. */
export function renameDrc(from: string, to: string): void {
  const had = last.get(from);
  if (had && last.delete(from)) last.set(to, had);
}

/** The layout to check and where it came from. */
export async function drcLayout(env: DrcEnv, sample?: "gf180"): Promise<{ db: Layout; from: DrcRunResult["from"]; files: string[]; dir?: string; /** How the cell's own layout's pours stand (pour-state.ts). */ pours?: PourStates; /** In words, its parts an older version flipped with wrong pads (layout-store.ts). */ flips?: string }> {
  if (sample === "gf180") return { db: gf180RuleBreakers(), from: "sample", files: ["gf180RuleBreakers()"] };
  const view = env.folder ? layoutDirOf(env.folder) : undefined;
  if (view && hasLayout(view)) {
    // The cell's own layout (layout-store.ts, D0483: layout.jsonl, or an old layout.json).
    const r = readLayoutView(view, { source: defaultCellSource(view, env.footprint) });
    if (r.db) return { db: r.db, from: "layout", files: [join(view, r.file!)], dir: view, pours: r.pours, ...(r.flips ? { flips: r.flips } : {}) };
  }
  const pcb = env.where?.names.find((n) => n.endsWith(".kicad_pcb"));
  if (env.where && pcb) {
    const path = join(env.where.dir, pcb);
    return { db: importKicadLayout(readFileSync(path, "utf8"), pcb), from: "kicad_pcb", files: [path], dir: env.where.dir };
  }
  const b = await env.board?.();
  if (b) return { db: layoutFromBoard(b), from: "board", files: env.where?.names ?? [] };
  throw new Error("The cell has no board or layout to check: attach a board (Layout window → Open board), link a KiCad project with one, or start a layout. To try the check on an IC cell, run it with sample \"gf180\".");
}

/** Knowledge rules (D0093) as rule data for the DRC: mm → nm, each with its facts. */
export function knowledgeRules(project: Project | undefined, netlist?: NetlistResult): KnowledgeRuleInput[] {
  if (!project) return [];
  const set = deriveLayoutRules(project, netlist);
  const nm = (v?: number) => (v === undefined ? undefined : Math.round(v * 1e6));
  return set.rules
    .filter((r) => r.active)
    .map((r) => {
      const out: KnowledgeRuleInput = { id: r.id, summary: r.summary, why: r.why, nets: r.nets, facts: r.facts.map((f) => ({ uuid: f.uuid, text: `${f.text} (${f.on}; ${f.origin ?? "?"}, ${f.level ?? "unverified"})` })) };
      const w = nm(r.values.trackWidth), c = nm(r.values.clearance), l = nm(r.values.maxLength);
      if (w) out.trackWidth = w;
      if (c) out.clearance = c;
      if (l) out.maxLength = l;
      return out;
    });
}

/** The rule inputs the design check uses for the cell's own layout, without reading that from disk (the layout editor has it). */
export function ownRuleInputs(env: DrcEnv): RuleInputs {
  const view = env.folder ? layoutDirOf(env.folder) : undefined;
  if (view) return drcRuleInputs(env, view, [join(view, LAYOUT_JSONL)]);
  const pcb = env.where?.names.find((n) => n.endsWith(".kicad_pcb"));
  return drcRuleInputs(env, env.where?.dir, env.where && pcb ? [join(env.where.dir, pcb)] : []);
}
export const ownLayoutRules = (env: DrcEnv, db: Layout): RuleSet => resolveRules(db, ownRuleInputs(env));

/** Rule inputs: the KiCad project files beside the board, the knowledge rules. */
export function drcRuleInputs(env: DrcEnv, dir: string | undefined, files: string[]): RuleInputs {
  const inputs: RuleInputs = {};
  const base = files[0] ? basename(files[0]).replace(/\.(kicad_pcb|jsonl?)$/, "") : undefined;
  const find = (ext: string) => {
    const dirs = [dir, env.folder && layoutDirOf(env.folder), env.where?.dir].filter((d): d is string => !!d);
    for (const d of dirs) {
      if (base && existsSync(join(d, `${base}${ext}`))) return join(d, `${base}${ext}`);
    }
    return undefined;
  };
  const pro = find(".kicad_pro"), dru = find(".kicad_dru");
  if (pro) inputs.kicadPro = { name: basename(pro), text: readFileSync(pro, "utf8") };
  if (dru) inputs.kicadDru = { name: basename(dru), text: readFileSync(dru, "utf8") };
  const k = knowledgeRules(env.project, env.netlist);
  if (k.length) inputs.knowledge = k;
  return inputs;
}

export async function drcRules(env: DrcEnv, sample?: "gf180"): Promise<{ rules: RuleSet; text: string; db: Layout }> {
  const { db, dir, files } = await drcLayout(env, sample);
  const rules = resolveRules(db, sample ? {} : drcRuleInputs(env, dir, files));
  return { rules, text: describeRules(rules), db };
}

const waiverFile = (folder: string) => join(layoutDirOf(folder), "waivers.json");

export function readWaivers(folder: string | undefined): DrcWaiver[] {
  if (!folder || !existsSync(waiverFile(folder))) return [];
  const raw = JSON.parse(readFileSync(waiverFile(folder), "utf8")) as { schemaVersion?: number; waivers?: DrcWaiver[] };
  if (raw.schemaVersion !== DRC_WAIVERS_VERSION) throw new Error(`waivers.json schema version ${String(raw.schemaVersion)} is not one this Zhinü reads (${DRC_WAIVERS_VERSION})`);
  return raw.waivers ?? [];
}

function writeWaivers(folder: string, waivers: DrcWaiver[]) {
  mkdirSync(layoutDirOf(folder), { recursive: true });
  writeFileSync(waiverFile(folder), `${JSON.stringify({ schemaVersion: DRC_WAIVERS_VERSION, waivers }, null, 2)}\n`);
}

const who = (a: Actor) => (a.kind === "human" ? a.id : a.model);

export async function runDesignDrc(env: DrcEnv, params: { checks?: string[]; lvs?: boolean; sample?: "gf180" }, actor: Actor): Promise<DrcRunResult> {
  const { db, from, files, dir } = await drcLayout(env, params.sample);
  const rules = resolveRules(db, params.sample ? {} : drcRuleInputs(env, dir, files));
  let report = runDrc(db, rules, params.checks?.length ? { checks: params.checks as DrcCheck[] } : {});
  let lvs: LvsReport | undefined;
  if (params.lvs !== false && db.technology.kind === "pcb" && env.netlist && !params.sample) {
    lvs = lvsPcb(db, env.netlist.nets);
    report = { ...report, findings: [...report.findings, ...lvs.findings] };
    for (const f of lvs.findings) report.counts[f.check] = (report.counts[f.check] ?? 0) + 1;
    report.errors += lvs.findings.filter((f) => f.severity === "error").length;
    report.warnings += lvs.findings.filter((f) => f.severity === "warning").length;
  }
  if (!params.sample) report = applyWaivers(report, readWaivers(env.folder));
  const { findings: _f, ...lvsRest } = lvs ?? { findings: [] };
  const result: DrcRunResult = {
    designId: env.designId, from, files: files.map((f) => basename(f)), report, ...(lvs ? { lvs: lvsRest as Omit<LvsReport, "findings"> } : {}),
    text: `${describeDrc(report)}${lvs ? `\n${lvs.summary}` : ""}`, rules: describeRules(rules), ranAt: new Date().toISOString(), ...(params.checks?.length || params.lvs === false ? { partial: true as const } : {}), by: who(actor), unit: db.technology.kind === "pcb" ? "mm" : "µm",
  };
  if (!params.sample) last.set(env.designId, result);
  // The cell's own layout: the LVS cross-reference by ids (pins, layout object ids; D0483, ready for PEX) into its derived/.
  if (lvs && from === "layout" && dir) {
    try {
      writeJsonlFile(join(dir, "derived", "lvs", "xref.jsonl"), { header: { kind: "lvs-xref", schemaVersion: 1, ranAt: result.ranAt }, objects: lvs.xref.map((x) => ({ id: x.pins[0]!, ...x })) });
    } catch {
      /* a result cache only */
    }
  }
  return result;
}

/** Waive one finding with a reason (D0016): a person's is kept, an agent's proposed. */
export function waiveFinding(env: DrcEnv, finding: string, reason: string, actor: Actor): DrcWaiver {
  if (!env.folder && env.ensureFolder) env.folder = env.ensureFolder();
  if (!env.folder) throw new Error("This cell has no folder to keep waivers in (no knowledge base)");
  if (!reason.trim()) throw new Error("A waiver needs a reason (who reads the board later needs to know why this is fine)");
  const f = lastDrc(env.designId)?.report.findings.find((x) => x.id === finding);
  if (!f) throw new Error(`No finding "${finding}" in the last check: run the check (layout.drc.run) and use a finding's id`);
  const w: DrcWaiver = { finding, check: f.check, reason: reason.trim(), by: who(actor), origin: actor.kind === "human" ? "human" : "ai", at: new Date().toISOString(), status: actor.kind === "human" ? "kept" : "proposed" };
  writeWaivers(env.folder, [...readWaivers(env.folder).filter((x) => x.finding !== finding), w]);
  refreshLast(env);
  return w;
}

/** A person keeps an agent's proposed waiver. */
export function keepWaiver(env: DrcEnv, finding: string, actor: Actor): DrcWaiver {
  if (actor.kind !== "human") throw new Error("Only a person can keep a waiver (D0041): ask them");
  if (!env.folder) throw new Error("No design folder");
  const list = readWaivers(env.folder);
  const w = list.find((x) => x.finding === finding);
  if (!w) throw new Error(`No waiver for "${finding}"`);
  const kept: DrcWaiver = { ...w, status: "kept", reason: w.status === "proposed" ? `${w.reason} (proposed by ${w.by}, kept by ${actor.id})` : w.reason };
  writeWaivers(env.folder, list.map((x) => (x.finding === finding ? kept : x)));
  refreshLast(env);
  return kept;
}

export function unwaive(env: DrcEnv, finding: string, actor: Actor): boolean {
  if (!env.folder) return false;
  const list = readWaivers(env.folder);
  const w = list.find((x) => x.finding === finding);
  if (!w) return false;
  if (actor.kind !== "human" && (w.origin === "human" || w.status === "kept")) throw new Error("A person waived or kept this; only a person can take it back");
  writeWaivers(env.folder, list.filter((x) => x.finding !== finding));
  refreshLast(env);
  return true;
}

function refreshLast(env: DrcEnv) {
  const r = last.get(env.designId);
  if (!r || r.from === "sample") return;
  const bare = { ...r.report, findings: r.report.findings.map(({ waived: _w, ...f }) => f) };
  // Recount from scratch: applyWaivers counts open findings.
  const report = applyWaivers(bare, readWaivers(env.folder));
  last.set(env.designId, { ...r, report, text: `${describeDrc(report)}${r.lvs ? `\n${r.lvs.summary}` : ""}` });
}
