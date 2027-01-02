/**
 * Native project format (PLAN §3.1): plain JSON split into files, so designs
 * diff cleanly in git and are readable by people and agents.
 *
 * Since v25 (D0482, batch 27 e16) the schematic itself is `schematic.jsonl` + `kicad/<page>.kicad` +
 * `history/YYYY-MM.jsonl` (schematic-jsonl.ts), replacing project.json, sheets/, provenance.json, libraries.json,
 * nets.json and history/log.jsonl (still read: a v24 design opens, and its next save writes v25). The other files
 * below are unchanged by v25.
 *
 *   project.json          name, root sheet, schema version
 *   sheets/<name>.json    one file per schematic sheet (a page; an extra page of a multi-page cell says `pageOf`, v23, D0461)
 *   provenance.json       provenance per object uuid (D0016)
 *   overlays.json         overlays marked "persisted" (others aren't saved), except ink (v29)
 *   ink/<place>.json      ink saved with the cell, one file per place (v29, Qixi Q0024, cell-ink.ts); the host keeps
 *                         these in the knowledge base's chat/ink/ (D0460); before v29 ink was in overlays.json
 *   knowledge/knowledge.jsonl  facts, groups, walkthroughs, release rules and other knowledge nodes, one per line (e19,
 *                         Qixi Q0012); before it walkthroughs.json, knowledge/facts.json, groups.json, release.json
 *   proposals.json        agents' proposals (D0041)
 *   (format ≤ 28: comments.json, review comment threads, D0056; since v29 they are `question` / `reply` nodes in
 *   knowledge/knowledge.jsonl, Qixi Q0024; comments.json is still read, and the next save leaves it out)
 *   knowledge/facts.json, groups.json   facts and groups (D0028, D0030, D0086)
 *   knowledge/release.json release rules: critical parts and groups (D0087)
 *   whiteboards/<name>.json  whiteboards (D0142): named pages of ideas, blocks, board shapes, notes, pictures
 *   (format ≤ 15: sketches/<id>.json with a kind: schematic, board or scratch, D0073)
 *   layout.json           PCB layout settings and placement proposals (D0093, D0094)
 *   interconnect.json     interconnect table: row checks (D0126)
 *   knowledge/debug/      debug trees, one file per test (<testId>.json), and runs.json (D0068)
 *   sims/<name>.cir       simulation files: each simulation's test setup (D0124)
 *   sims/sims.json        who wrote each sim file and what the person approved (D0124)
 *   (format ≤ 13: sim/setup/stand-ins.json and sim/runs/<uuid>.json; since v14 stand-ins are
 *   Zhinu.Sim.* fields on the parts and runs are folders sims/<sim>/runs/<time>/ that the host
 *   writes outside the saved design, D0124)
 *   libraries.json        the library stack and part bindings (v20, D0206, D0207); left out when it is the default
 *   nets.json             net properties: powered from outside (v21, D0332); left out when there are none
 *   history/log.jsonl     saved history: one batch per actor per save (D0022), append-only
 *
 * Portable (D0019): works on an in-memory map of path → text; the host reads
 * and writes the actual files.
 */
import { z } from "zod";
import { HistoryBatch } from "./history.ts";
import { Project, SCHEMA_VERSION, SheetDoc } from "./model.ts";
import { collapseSystemSheets, collapseWarnings } from "./bundle-blocks.ts";
import { proposeSheetRefs } from "./pages.ts";
import { flagsToPowered } from "./power-flags.ts";
import { Provenance } from "./provenance.ts";
import { debugTreePath } from "./debug.ts";
import { migratedRunFiles } from "./sim-migrate.ts";
import { whiteboardFile, whiteboardPaths } from "./sketch.ts";
import { isDefaultLibraries } from "./library-stack.ts";
import { fillKicadOrder, readSchematic, SCHEMATIC_FILE, schematicHeader, writeSchematic } from "./schematic-jsonl.ts";
import { KNOWLEDGE_JSONL_KEY, readKnowledge, refreshNetAnchors, writeKnowledge } from "./knowledge-jsonl.ts";
import { refreshProbeReadings } from "./knowledge.ts";
import { combinedKnowledgeText, KNOWLEDGE_FILES } from "@zhinu/kb";
import { isCellInkKey, readCellInk, splitCellInk } from "./cell-ink.ts";
import { hasSheetText, liftSheetText } from "./sheet-notes.ts";

export type FileMap = Record<string, string>;

const ProjectFile = z.object({
  format: z.literal("zhinu"),
  schemaVersion: z.number().int(),
  name: z.string(),
  rootFile: z.string(),
  /** Sheet file key (as used in references between sheets) → path of its JSON file. */
  sheets: z.record(z.string(), z.string()),
  warnings: z.array(z.string()),
});

/** JSON with sorted object keys and 2-space indent, so output is stable across saves. */
export function stableJson(value: unknown): string {
  return JSON.stringify(sortKeys(value), null, 2) + "\n";
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") {
    return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys((v as Record<string, unknown>)[k])]));
  }
  return v;
}

function sheetPath(file: string, used: Set<string>): string {
  const base = file.replace(/\.kicad_sch$/, "").replace(/[^A-Za-z0-9._-]+/g, "_") || "sheet";
  let p = `sheets/${base}.json`;
  for (let i = 2; used.has(p); i++) p = `sheets/${base}_${i}.json`;
  used.add(p);
  return p;
}

/** Sheet file key → the path saveProject writes it to (as in project.json), without serialising anything (D0197). */
export function sheetPaths(project: Pick<Project, "sheets">): Record<string, string> {
  const used = new Set<string>();
  return Object.fromEntries(Object.keys(project.sheets).map((key) => [key, sheetPath(key, used)]));
}

export function saveProject(project: Project, history: readonly HistoryBatch[] = []): FileMap {
  const files: FileMap = {};
  // Only overlays marked "persisted" are saved; walkthroughs always are.
  const persisted = Object.fromEntries(Object.entries(project.overlays ?? {}).filter(([, o]) => o.lifetime === "persisted"));
  // Ink is raw conversation (v29, Qixi Q0024): one file per place in ink/ (the host keeps them in chat/ink/).
  const ink = splitCellInk(persisted);
  if (Object.keys(ink.rest).length) files["overlays.json"] = stableJson(ink.rest);
  Object.assign(files, ink.files);
  // Facts, groups, walkthroughs, release rules, review comments (v29, Qixi Q0024) and other knowledge nodes: one
  // knowledge.jsonl (e19, Qixi Q0012).
  const knowledge = writeKnowledge(project);
  if (knowledge !== undefined) files[KNOWLEDGE_JSONL_KEY] = knowledge;
  if (Object.keys(project.proposals ?? {}).length) files["proposals.json"] = stableJson(project.proposals);
  // Whiteboards by name (D0142).
  for (const [path, k] of whiteboardPaths(project.sketches)) files[path] = stableJson(k);
  if (project.interconnect && Object.keys(project.interconnect.checks).length) files["interconnect.json"] = stableJson(project.interconnect);
  if (project.layout && (project.layout.settings || Object.keys(project.layout.placements).length)) files["layout.json"] = stableJson(project.layout);
  for (const t of Object.values(project.debug?.trees ?? {})) files[debugTreePath(t)] = stableJson(t);
  if (Object.keys(project.debug?.runs ?? {}).length) files["knowledge/debug/runs.json"] = stableJson(project.debug!.runs);
  // Simulation files (D0124); runs aren't part of the saved design (the host keeps them in run folders).
  const sims = Object.values(project.sims ?? {});
  for (const f of sims) files[`sims/${f.name}.cir`] = f.text.endsWith("\n") ? f.text : `${f.text}\n`;
  if (sims.length) files["sims/sims.json"] = stableJson(Object.fromEntries(sims.map((f) => [f.name, { uuid: f.uuid, author: f.author, ...(f.approved ? { approved: f.approved } : {}) }])));
  // The schematic (v25, D0482): kicad/ copies and history months, then schematic.jsonl last (a writer going in
  // this order has everything else down before the file that says the cell is v25).
  Object.assign(files, writeSchematic(project, history).files);
  return files;
}

/**
 * The v24 files of a project (project.json, sheets/, provenance.json, …): what Zhinü wrote before v25, labelled
 * `version` (default: the project's), so a test can make an older save and migrate it. Nothing else writes it.
 */
export function saveProjectV24(project: Project, history: readonly HistoryBatch[] = [], version: number = project.schemaVersion): FileMap {
  const files: FileMap = {};
  const sheets = sheetPaths(project);
  for (const [key, doc] of Object.entries(project.sheets)) {
    const { order: _o, ...kicad } = doc.kicad ?? ({} as NonNullable<SheetDoc["kicad"]>);
    files[sheets[key]!] = stableJson(doc.kicad ? { ...doc, kicad } : doc);
  }
  files["project.json"] = stableJson({ format: "zhinu", schemaVersion: version, name: project.name, rootFile: project.rootFile, sheets, warnings: project.warnings });
  files["provenance.json"] = stableJson(project.provenance);
  const rest = saveProject(project, []);
  for (const [k, v] of Object.entries(rest)) if (!isSchematicFile(k) && k !== KNOWLEDGE_JSONL_KEY && !isCellInkKey(k)) files[k] = v;
  // Before v29 (Qixi Q0024): every saved overlay (ink too) in overlays.json, comments in comments.json.
  const persisted = Object.fromEntries(Object.entries(project.overlays ?? {}).filter(([, o]) => o.lifetime === "persisted"));
  if (Object.keys(persisted).length) files["overlays.json"] = stableJson(persisted);
  else delete files["overlays.json"];
  if (Object.keys(project.comments ?? {}).length) files["comments.json"] = stableJson(project.comments);
  // Knowledge as it was before e19: separate files.
  if (Object.keys(project.walkthroughs ?? {}).length) files["walkthroughs.json"] = stableJson(project.walkthroughs);
  if (Object.keys(project.knowledge ?? {}).length) files["knowledge/facts.json"] = stableJson(project.knowledge);
  if (Object.keys(project.groups ?? {}).length) files["knowledge/groups.json"] = stableJson(project.groups);
  if (project.release) files["knowledge/release.json"] = stableJson(project.release);
  if (!isDefaultLibraries(project.libraries)) files["libraries.json"] = stableJson(project.libraries);
  if (Object.keys(project.nets ?? {}).length) files["nets.json"] = stableJson(project.nets);
  files["history/log.jsonl"] = history.map((b, i) => JSON.stringify({ ...b, id: undefined, batch: b.batch ?? i + 1 })).join("\n") + (history.length ? "\n" : "");
  return files;
}

/** A file of the v25 schematic (schematic.jsonl, kicad/<page>.kicad, history/YYYY-MM.jsonl). */
export const isSchematicFile = (rel: string) => rel === SCHEMATIC_FILE || /^kicad\/[^/]+\.kicad$/.test(rel) || /^history\/\d{4}-\d{2}\.jsonl$/.test(rel);
/** A schematic file of v24 and before, replaced by v25's (a save in v25 removes them). */
export const isV24SchematicFile = (rel: string) => rel === "project.json" || rel === "provenance.json" || rel === "libraries.json" || rel === "nets.json" || rel === "history/log.jsonl" || /^sheets\/[^/]+\.json$/.test(rel);

/** Whether a design's files (by key) hold a Zhinü design: `schematic.jsonl` (v25) or `project.json` (before). */
export function isDesignFiles(files: Record<string, string | undefined>): boolean {
  if (files[SCHEMATIC_FILE] !== undefined) return !!schematicHeader(files[SCHEMATIC_FILE]!);
  try {
    return (JSON.parse(files["project.json"] ?? "{}") as { format?: string }).format === "zhinu";
  } catch {
    return false;
  }
}
/** The text of a design folder's top file is a Zhinü design's: `schematic.jsonl`'s header or project.json's `format`. */
export function isDesignTopFile(name: string, text: string): boolean {
  return isDesignFiles({ [name]: text });
}
/** The files that mark a folder as a Zhinü design, newest first. */
export const DESIGN_TOP_FILES = [SCHEMATIC_FILE, "project.json"] as const;
/** The sheet file keys a saved design has (v25: the header's pages; before: project.json's `sheets`). */
export function savedSheetFiles(files: FileMap): string[] {
  const h = files[SCHEMATIC_FILE] !== undefined ? schematicHeader(files[SCHEMATIC_FILE]!) : undefined;
  if (h) return h.pages ? (h.pages as { file: string }[]).map((p) => p.file) : [String(h.file ?? h.root)];
  try {
    return Object.keys((JSON.parse(files["project.json"] ?? "{}") as { sheets?: Record<string, string> }).sheets ?? {});
  } catch {
    return [];
  }
}

export class FormatError extends Error {}

/** Migrations from version N to N+1 (D0013). */
const migrations: Record<number, (files: FileMap) => FileMap> = {
  /**
   * v0 → v1: symbols gain `fieldsAutoplaced` (D0048). Older saves didn't keep
   * KiCad's flag, so it starts off: fields stay where they are, as before.
   */
  0: (files) => {
    const meta = JSON.parse(files["project.json"]!) as { schemaVersion: number; sheets: Record<string, string> };
    const out: FileMap = { ...files, "project.json": JSON.stringify({ ...meta, schemaVersion: 1 }) };
    for (const path of Object.values(meta.sheets)) {
      const doc = JSON.parse(files[path] ?? "{}") as { symbols?: Record<string, unknown>[] };
      for (const s of doc.symbols ?? []) s["fieldsAutoplaced"] ??= false;
      if (files[path] !== undefined) out[path] = JSON.stringify(doc);
    }
    return out;
  },
  /** v1 → v2: comments.json (D0056); nothing to change in older saves. */
  1: (files) => {
    const meta = JSON.parse(files["project.json"]!) as Record<string, unknown>;
    return { ...files, "project.json": JSON.stringify({ ...meta, schemaVersion: 2 }) };
  },
  /** v2 → v3: overlays may be probes and anchor to board pads/points (D0067); knowledge/debug/ (D0068); actors may carry a `role` (D0069), none meaning engineer. Nothing to change in older saves. */
  2: (files) => {
    const meta = JSON.parse(files["project.json"]!) as Record<string, unknown>;
    return { ...files, "project.json": JSON.stringify({ ...meta, schemaVersion: 3 }) };
  },
  /** v3 → v4: sketches/ and ink overlays (D0073); nothing to change in older saves. */
  3: (files) => {
    const meta = JSON.parse(files["project.json"]!) as Record<string, unknown>;
    return { ...files, "project.json": JSON.stringify({ ...meta, schemaVersion: 4 }) };
  },
  /** v4 → v5: a schematic sketch may name the sheet it was drawn on (`sheet`, D0077); older sketches have none and stay as they are. */
  4: (files) => {
    const meta = JSON.parse(files["project.json"]!) as Record<string, unknown>;
    return { ...files, "project.json": JSON.stringify({ ...meta, schemaVersion: 5 }) };
  },
  /** v5 → v6: ink strokes may be drawn shapes and text (`shape`, `text`, `size`, D0084); older strokes are freehand and stay as they are. */
  5: (files) => {
    const meta = JSON.parse(files["project.json"]!) as Record<string, unknown>;
    return { ...files, "project.json": JSON.stringify({ ...meta, schemaVersion: 6 }) };
  },
  /**
   * v6 → v7 (D0086, D0087): facts may carry topic, decision, because, reconfirmed, retired and
   * suggestion; groups reconfirmed and suggestion; new knowledge/release.json. All optional or
   * defaulted, so older saves load unchanged.
   */
  6: (files) => {
    const meta = JSON.parse(files["project.json"]!) as Record<string, unknown>;
    return { ...files, "project.json": JSON.stringify({ ...meta, schemaVersion: 7 }) };
  },
  /**
   * v7 → v8: buses are editable and bus entries are modelled (D0089; v6 → v7 on its branch,
   * renumbered when it was merged after the knowledge layer's v7). KiCad's
   * bus wires and bus entries were kept as passthrough text, written back
   * as they were; now they come from the model. Entries in the passthrough
   * become `busEntries`, and the original text of both moves to `kicad.items`
   * (by uuid), as for wires.
   */
  7: (files) => {
    const meta = JSON.parse(files["project.json"]!) as { sheets: Record<string, string> } & Record<string, unknown>;
    const out: FileMap = { ...files, "project.json": JSON.stringify({ ...meta, schemaVersion: 9 }) };
    for (const path of Object.values(meta.sheets)) {
      if (files[path] === undefined) continue;
      const doc = JSON.parse(files[path]!) as { buses?: { uuid?: string }[]; busEntries?: unknown[]; kicad?: { passthrough: string[]; items: Record<string, string> } };
      doc.busEntries ??= [];
      const k = doc.kicad;
      if (k) {
        const busIds = new Set((doc.buses ?? []).map((b) => b.uuid).filter(Boolean));
        k.passthrough = k.passthrough.filter((text) => {
          const uuid = /\(uuid\s+"?([^")\s]+)"?\)/.exec(text)?.[1];
          if (/^\(bus_entry\s/.test(text)) {
            const at = /\(at\s+(-?[\d.]+)\s+(-?[\d.]+)\)/.exec(text), size = /\(size\s+(-?[\d.]+)\s+(-?[\d.]+)\)/.exec(text);
            if (!at || !size) return true;
            doc.busEntries!.push({ ...(uuid ? { uuid } : {}), at: { x: Number(at[1]), y: Number(at[2]) }, size: { x: Number(size[1]), y: Number(size[2]) } });
            if (uuid) k.items[uuid] = text;
            return false;
          }
          if (/^\(bus\s/.test(text) && uuid && busIds.has(uuid)) {
            k.items[uuid] = text;
            return false;
          }
          return true;
        });
      }
      out[path] = JSON.stringify(doc);
    }
    return out;
  },
  /**
   * v8 → v9: knowledge groups can sit inside other groups (D0106): an optional
   * `parent` on a group. Older groups have none, so saves load unchanged.
   */
  8: (files) => {
    const meta = JSON.parse(files["project.json"]!) as Record<string, unknown>;
    return { ...files, "project.json": JSON.stringify({ ...meta, schemaVersion: 9 }) };
  },
  /**
   * v9 → v10 (D0107; v8 → v9 on its branch, renumbered when it was merged after D0106's v9): ink may
   * be drawn anywhere in the app, so ink overlays may be in a PDF page, a window or the app window
   * (`ink.space` pdf / panel / screen) and anchor to a `page` or `screen` spot. Older ink is on a
   * sheet or the board and stays as it is.
   */
  9: (files) => {
    const meta = JSON.parse(files["project.json"]!) as Record<string, unknown>;
    return { ...files, "project.json": JSON.stringify({ ...meta, schemaVersion: 10 }) };
  },
  /**
   * v10 → v11 (D0097–D0099; v8 → v9 on its branch, renumbered when it was merged after D0107's v10):
   * sim/ (stand-ins and runs) and "value" overlays; nothing to change in older saves.
   */
  10: (files) => {
    const meta = JSON.parse(files["project.json"]!) as Record<string, unknown>;
    return { ...files, "project.json": JSON.stringify({ ...meta, schemaVersion: 11 }) };
  },
  /**
   * v11 → v12 (D0093, D0094; v8 → v9 on its branch, renumbered when it was merged after D0097–D0099's v11):
   * Project.layout (layout.json) for PCB layout settings and placement proposals. New and optional: nothing to convert.
   */
  11: (files) => {
    const meta = JSON.parse(files["project.json"]!) as Record<string, unknown>;
    return { ...files, "project.json": JSON.stringify({ ...meta, schemaVersion: 12 }) };
  },
  /** v12 → v13 (D0126): Project.interconnect (interconnect.json), row checks. New and optional: nothing to convert. */
  12: (files) => {
    const meta = JSON.parse(files["project.json"]!) as Record<string, unknown>;
    return { ...files, "project.json": JSON.stringify({ ...meta, schemaVersion: 13 }) };
  },
  /**
   * v13 → v14 (D0122, D0124): a run's models may come from the model library (`source: "library"`),
   * and simulation moves out of the saved design: stand-ins become Zhinu.Sim.* fields on their parts
   * (sim/setup/stand-ins.json is dropped), and runs saved inside the design
   * (sim/runs/*.json) move out: each becomes a sim file per analysis kind
   * (sims/<kind>.cir, from its newest run) and a run folder
   * sims/<kind>/runs/<time>/ (run.json, log.txt, out.raw rebuilt from the
   * saved traces). Those folders are returned by loadProject as `runFiles`
   * for the host to write; they aren't part of the saved design.
   */
  13: (files) => {
    const meta = JSON.parse(files["project.json"]!) as { sheets: Record<string, string> } & Record<string, unknown>;
    const out: FileMap = { ...files, "project.json": JSON.stringify({ ...meta, schemaVersion: 14 }) };
    const standIns = files["sim/setup/stand-ins.json"] ? (JSON.parse(files["sim/setup/stand-ins.json"]) as Record<string, { symbolId: string; standIn: string; params?: Record<string, string>; pins?: Record<string, string>; why?: string }>) : {};
    if (Object.keys(standIns).length) {
      for (const path of Object.values(meta.sheets)) {
        if (!out[path]) continue;
        const doc = JSON.parse(out[path]!) as { symbols: { uuid: string; fields: Record<string, string> }[] };
        let changed = false;
        for (const sym of doc.symbols) {
          const a = standIns[sym.uuid];
          if (!a) continue;
          sym.fields["Zhinu.Sim.StandIn"] = a.standIn;
          const params = Object.entries(a.params ?? {}).map(([k, v]) => (/[\s"=]/.test(v) || v === "" ? `${k}="${v.replace(/"/g, '\\"')}"` : `${k}=${v}`)).join(" ");
          if (params) sym.fields["Zhinu.Sim.Params"] = params;
          const pins = Object.entries(a.pins ?? {}).map(([k, v]) => `${k}=${v}`).join(" ");
          if (pins) sym.fields["Zhinu.Sim.Pins"] = pins;
          if (a.why) sym.fields["Zhinu.Sim.Note"] = a.why;
          changed = true;
        }
        if (changed) out[path] = stableJson(doc);
      }
    }
    delete out["sim/setup/stand-ins.json"];
    const runs = Object.keys(files).filter((p) => /^sim\/runs\/[^/]+\.json$/.test(p)).map((p) => { delete out[p]; return JSON.parse(files[p]!) as Record<string, unknown>; });
    Object.assign(out, migratedRunFiles(runs as never));
    return out;
  },
  /**
   * v14 → v15 (D0128): strokes say who drew them (`by`) and may be anchored to a part, pin or net.
   * Every stroke saved before v15 was drawn by a person (agents couldn't draw), so ink overlays and
   * sketches get `by: { kind: "human" }` (with the person's handle when the overlay's provenance
   * names them). Scratch pages are new: nothing to convert.
   */
  14: (files) => {
    const meta = JSON.parse(files["project.json"]!) as Record<string, unknown>;
    const out: FileMap = { ...files, "project.json": JSON.stringify({ ...meta, schemaVersion: 15 }) };
    type S = { by?: unknown };
    const prov = files["provenance.json"] ? (JSON.parse(files["provenance.json"]) as Record<string, { createdBy?: { kind?: string; id?: string } }>) : {};
    if (files["overlays.json"]) {
      const overlays = JSON.parse(files["overlays.json"]) as Record<string, { ink?: { strokes?: S[] } }>;
      for (const [uuid, o] of Object.entries(overlays)) {
        const who = prov[uuid]?.createdBy;
        for (const st of o.ink?.strokes ?? []) st.by ??= { kind: "human", ...(who?.kind === "human" && who.id ? { id: who.id } : {}) };
      }
      out["overlays.json"] = stableJson(overlays);
    }
    for (const p of Object.keys(files).filter((x) => /^sketches\/[^/]+\.json$/.test(x))) {
      const k = JSON.parse(files[p]!) as { strokes?: S[] };
      for (const st of k.strokes ?? []) st.by ??= { kind: "human" };
      out[p] = stableJson(k);
    }
    return out;
  },
  /**
   * v15 → v16 (D0142): whiteboards instead of three typed sketch kinds. Each sketch (sketches/<id>.json,
   * kind schematic | board | scratch) becomes a whiteboard named after it, stored as
   * whiteboards/<name>.json, keeping its id (so links, proposals and placements still resolve).
   * `kind` goes; a board sketch becomes the board's whiteboard (`board: true`, the first one only).
   * Empty ones (no strokes, no shapes, and for scratch pages no ink) are dropped. Names are made
   * unique ("Board", "Board 2").
   */
  15: (files) => {
    const meta = JSON.parse(files["project.json"]!) as Record<string, unknown>;
    const out: FileMap = { ...files, "project.json": JSON.stringify({ ...meta, schemaVersion: 16 }) };
    const overlays = files["overlays.json"] ? (JSON.parse(files["overlays.json"]) as Record<string, { ink?: { space?: { type?: string; page?: string } } }>) : {};
    const inkOn = new Set(Object.values(overlays).flatMap((o) => (o.ink?.space?.type === "scratch" && o.ink.space.page ? [o.ink.space.page] : [])));
    type Old = { id: string; name?: string; kind?: string; strokes?: unknown[]; shapes?: unknown[] } & Record<string, unknown>;
    const old = Object.keys(files).filter((x) => /^sketches\/[^/]+\.json$/.test(x)).sort().map((p) => (delete out[p], JSON.parse(files[p]!) as Old));
    const names = new Set<string>(), used = new Set<string>();
    let board = false;
    for (const k of old.sort((a, b) => (a.name ?? "").localeCompare(b.name ?? "") || a.id.localeCompare(b.id))) {
      if (!k.strokes?.length && !k.shapes?.length && !inkOn.has(k.id)) continue;
      const { kind, ...rest } = k;
      let name = (k.name ?? "").trim() || (kind === "board" ? "Board" : kind === "scratch" ? "Idea" : "Blocks");
      for (let i = 2, base = name; names.has(name.toLowerCase()); i++) name = `${base} ${i}`;
      names.add(name.toLowerCase());
      const wb: Record<string, unknown> = { ...rest, name };
      if (kind === "board" && !board) (wb.board = true), (board = true);
      out[whiteboardFile(name, used)] = stableJson(wb);
    }
    return out;
  },
  /**
   * v16 → v17 (D0146): ink may be on a web page (ink space `web`, anchor `webPage`). New kinds
   * only: ink saved before was never on a web page (the browser tile's ink was window ink, which
   * isn't saved), so nothing to convert. (Written as v15 → v16 on its branch; renumbered when it
   * was merged after D0142's whiteboards took v16.)
   */
  16: (files) => {
    const meta = JSON.parse(files["project.json"]!) as Record<string, unknown>;
    return { ...files, "project.json": JSON.stringify({ ...meta, schemaVersion: 17 }) };
  },
  /**
   * v17 → v18 (D0163, item 23): a proposal's change may hold sub-sheet boxes (object kind `sheet`),
   * so a schematic read from an image with a module drawn as a box can be dropped whole. New kind
   * only: older proposals never held one, so nothing to convert.
   */
  17: (files) => {
    const meta = JSON.parse(files["project.json"]!) as Record<string, unknown>;
    return { ...files, "project.json": JSON.stringify({ ...meta, schemaVersion: 18 }) };
  },
  /**
   * v18 → v19 (D0166, item 27): a symbol's `Zhinu_Schematic` field puts a sheet behind it (its pins
   * join the labels inside; it is a sub-sheet, not a part). A field older designs never used, so
   * nothing to convert; the bump stops an older Zhinü from reading such a symbol as a plain part.
   */
  18: (files) => {
    const meta = JSON.parse(files["project.json"]!) as Record<string, unknown>;
    return { ...files, "project.json": JSON.stringify({ ...meta, schemaVersion: 19 }) };
  },
  /**
   * v19 → v20 (D0206, D0207): the design's library stack and part bindings, `libraries.json`.
   * Older designs have neither: they get the generic library only (the default, so no file is
   * written) and no bindings; their parts stay the KiCad symbols they are.
   */
  19: (files) => {
    const meta = JSON.parse(files["project.json"]!) as Record<string, unknown>;
    return { ...files, "project.json": JSON.stringify({ ...meta, schemaVersion: 20 }) };
  },
  /**
   * v20 → v21 (D0332): net properties, `nets.json`, and the design's symbol style in libraries.json
   * (D0331). The nets of a design's PWR_FLAG symbols become "powered" (marked inferred, by the
   * migration); that needs the design's connectivity, so it runs after loading (`flagsToPowered`,
   * marked here by `MIGRATE_FLAGS`). The symbols stay (KiCad round trips) but aren't drawn.
   */
  20: (files) => {
    const meta = JSON.parse(files["project.json"]!) as Record<string, unknown>;
    return { ...files, [MIGRATE_FLAGS]: "1", "project.json": JSON.stringify({ ...meta, schemaVersion: 21 }) };
  },
  /**
   * v21 → v22 (D0368, library format v2): each part binding pins the cell revision it uses. Every cell
   * starts at revision 1 when its library moves to format v2, so bindings made before pin revision 1.
   */
  21: (files) => {
    const meta = JSON.parse(files["project.json"]!) as Record<string, unknown>;
    const out: FileMap = { ...files, "project.json": JSON.stringify({ ...meta, schemaVersion: 22 }) };
    const text = files["libraries.json"];
    if (text !== undefined) {
      const libs = JSON.parse(text) as { bindings?: Record<string, Record<string, unknown>> };
      for (const b of Object.values(libs.bindings ?? {})) b["revision"] ??= 1;
      out["libraries.json"] = JSON.stringify(libs);
    }
    return out;
  },
  /**
   * v22 → v23 (D0461, multi-page cells): a sheet file may be an extra page of another sheet file's
   * cell (`pageOf`, `page`, `pageName`). Every existing sheet file is a cell with one page, which is
   * what a sheet without `pageOf` means, so no data changes.
   */
  22: (files) => {
    const meta = JSON.parse(files["project.json"]!) as Record<string, unknown>;
    return { ...files, "project.json": JSON.stringify({ ...meta, schemaVersion: 23 }) };
  },
  /**
   * v23 → v24 (D0469, D0452 "designators A1… are proposed to existing sheet instances"): every sheet box gets a
   * designator (A1, A2…, unique on the sheet that places it, skipping the A's its parts use); its name stays as the
   * description. Said in the design's warnings, so the person sees what was proposed (rename freely). KiCad export
   * doesn't write them (nothing renamed in KiCad).
   */
  23: (files) => {
    const meta = JSON.parse(files["project.json"]!) as { sheets?: Record<string, string>; warnings?: string[] } & Record<string, unknown>;
    const out: FileMap = { ...files };
    const said: string[] = [];
    for (const [file, path] of Object.entries(meta.sheets ?? {})) {
      const text = files[path];
      if (text === undefined) continue;
      const doc = JSON.parse(text) as { sheets?: { ref?: string; name: string; at?: { x: number; y: number } }[]; symbols?: { annotations?: { reference: string }[] }[] };
      if (!doc.sheets?.some((s) => !s.ref)) continue;
      const got = proposeSheetRefs({ sheets: doc.sheets.map((s) => Object.assign(s, { at: s.at ?? { x: 0, y: 0 } })) as never, symbols: (doc.symbols ?? []).map((s) => ({ annotations: s.annotations ?? [] })) as never });
      out[path] = JSON.stringify(doc);
      said.push(`${file}: ${got.slice(0, 12).join(", ")}${got.length > 12 ? ` and ${got.length - 12} more` : ""}`);
    }
    const warnings = [...(meta.warnings ?? []), ...(said.length ? [`Format v24 (D0469): sub-sheets got designators, proposed (rename them freely; KiCad export leaves them out): ${said.slice(0, 20).join("; ")}${said.length > 20 ? `; and ${said.length - 20} more sheets` : ""}.`] : [])];
    out["project.json"] = JSON.stringify({ ...meta, warnings, schemaVersion: 24 });
    return out;
  },
  /**
   * v24 → v25 (D0482): the files change (schematic.jsonl), the model doesn't (but `KicadSheetExtras.order`, filled by
   * the first save). An old design is read from its old files as v25; its next save writes the new ones.
   */
  24: (files) => {
    const meta = JSON.parse(files["project.json"]!) as Record<string, unknown>;
    return { ...files, "project.json": JSON.stringify({ ...meta, schemaVersion: 25 }) };
  },
  /**
   * v25 → v26 (batch 28 e9, D0493): walkthroughs may carry `flavour` (debug / probe / explain) and their steps
   * `bullets` and `marks` (probe pairs, arrows, circles, highlights), all optional and additive: nothing to change.
   */
  25: (files) => {
    const meta = JSON.parse(files["project.json"]!) as Record<string, unknown>;
    return { ...files, "project.json": JSON.stringify({ ...meta, schemaVersion: 26 }) };
  },
  /**
   * v26 → v27 (batch 32 g6, D0508): connector pins, fill colours and Show contacts are additive. The system sheets'
   * blocks are collapsed after the design is read (`collapseSystemSheets` in loadProject), for old and new files alike.
   */
  26: (files) => {
    const meta = JSON.parse(files["project.json"]!) as Record<string, unknown>;
    return { ...files, "project.json": JSON.stringify({ ...meta, schemaVersion: 27 }) };
  },
  /** v27 → v28: reserved in batch 33 for g1 (D0511), which didn't need it; nothing to change. */
  27: (files) => {
    const meta = JSON.parse(files["project.json"]!) as Record<string, unknown>;
    return { ...files, "project.json": JSON.stringify({ ...meta, schemaVersion: 28 }) };
  },
  /**
   * v28 → v29 (batch 33 m2, Qixi Q0024): ink leaves overlays.json for ink/<place>.json, review comments leave
   * comments.json for knowledge.jsonl. Both old files are still read (loadProject), so nothing to change here: the
   * next save writes the new places.
   */
  28: (files) => {
    const meta = JSON.parse(files["project.json"]!) as Record<string, unknown>;
    return { ...files, "project.json": JSON.stringify({ ...meta, schemaVersion: 29 }) };
  },
  /**
   * v29 → v30 (batch 33 m3, Qixi Q0026): sheet text leaves the pages for `note` knowledge nodes shown on them. Done on
   * the loaded design (liftSheetText in loadProject), so nothing to change in the files here.
   */
  29: (files) => {
    const meta = JSON.parse(files["project.json"]!) as Record<string, unknown>;
    return { ...files, "project.json": JSON.stringify({ ...meta, schemaVersion: 30 }) };
  },

  /** v30 → v31 (D0556): a design may carry footprints of its own (`footprint` lines in schematic.jsonl). Older designs have none. */
  30: (files) => {
    const meta = JSON.parse(files["project.json"]!) as Record<string, unknown>;
    return { ...files, "project.json": JSON.stringify({ ...meta, schemaVersion: 31 }) };
  },

  /** v31 → v32 (D0556): those footprints may have plated holes and slots, and holes for pegs. Older ones have none. */
  31: (files) => {
    const meta = JSON.parse(files["project.json"]!) as Record<string, unknown>;
    return { ...files, "project.json": JSON.stringify({ ...meta, schemaVersion: 32 }) };
  },
};

/** Set by the v20 → v21 migration: the loaded design's PWR_FLAG nets become powered. Never written. */
const MIGRATE_FLAGS = "\u0000migrate-power-flags";

/** Stand-ins and runs from sim/ (D0097–D0099); nothing when there are none. */
function simFiles(files: FileMap, read: (path: string) => unknown): { simulation?: unknown } {
  const runs = Object.keys(files).filter((p) => /^sim\/runs\/[^/]+\.json$/.test(p)).sort();
  const models = files["sim/setup/stand-ins.json"] !== undefined;
  if (!runs.length && !models) return {};
  return {
    simulation: {
      models: models ? read("sim/setup/stand-ins.json") : {},
      runs: Object.fromEntries(runs.map((p) => { const r = read(p) as { uuid: string }; return [r.uuid, r]; })),
    },
  };
}

/** Debug trees and runs from knowledge/debug/ (D0068); nothing when there are none. */
function debugFiles(files: FileMap, read: (path: string) => unknown): { debug?: unknown } {
  const paths = Object.keys(files).filter((p) => p.startsWith("knowledge/debug/") && p.endsWith(".json"));
  if (!paths.length) return {};
  const trees: Record<string, unknown> = {};
  for (const p of paths.filter((x) => x !== "knowledge/debug/runs.json").sort()) {
    const t = read(p) as { uuid?: string };
    if (!t || typeof t.uuid !== "string") throw new FormatError(`${p}: not a debug tree`);
    trees[t.uuid] = t;
  }
  return { debug: { trees, runs: files["knowledge/debug/runs.json"] ? read("knowledge/debug/runs.json") : {} } };
}

/** Simulation files from sims/ (D0124). */
function simsFiles(files: FileMap, read: (path: string) => unknown): { sims?: unknown } {
  const names = Object.keys(files).filter((p) => /^sims\/[^/]+\.cir$/.test(p)).sort();
  if (!names.length) return {};
  const meta = (files["sims/sims.json"] ? read("sims/sims.json") : {}) as Record<string, { uuid?: string; author?: string; approved?: unknown }>;
  return {
    sims: Object.fromEntries(names.map((p) => {
      const name = p.slice("sims/".length, -".cir".length);
      // "*": what a host says of the ones without a line of their own (a cell that came from elsewhere, Qixi Q0063).
      const m = (Object.hasOwn(meta, name) ? meta[name] : Object.hasOwn(meta, "*") ? meta["*"] : undefined) ?? {};
      return [name, { uuid: m.uuid ?? `sim-${name}`, name, text: files[p]!, author: m.author ?? "human", ...(m.approved ? { approved: m.approved } : {}) }];
    })),
  };
}

/**
 * The design's knowledge (e19, Qixi Q0012): `knowledge/knowledge.jsonl`, or before it the separate files (facts.json,
 * groups.json, release.json, walkthroughs.json; read, D0013). Each node's provenance comes from its own line (it wins
 * over a `prov` line of schematic.jsonl).
 */
/**
 * The design's knowledge as one text: `knowledge/knowledge.jsonl`, and since kbSchemaVersion 20 (Qixi Q0042) the
 * folder's files by kind (`knowledge/roles.jsonl`, …) combined (a host may hand either; the session's host combines them).
 */
export function knowledgeTextOf(files: FileMap): string | undefined {
  const kinds = KNOWLEDGE_FILES.filter((f) => files[`knowledge/${f}`] !== undefined);
  if (!kinds.length) return files[KNOWLEDGE_JSONL_KEY];
  return combinedKnowledgeText({ ...(files[KNOWLEDGE_JSONL_KEY] !== undefined ? { "knowledge.jsonl": files[KNOWLEDGE_JSONL_KEY] } : {}), ...Object.fromEntries(kinds.map((f) => [f, files[`knowledge/${f}`]])) });
}

function knowledgeFiles(files: FileMap, read: (path: string) => unknown): Record<string, unknown> {
  let text: string | undefined;
  try {
    text = knowledgeTextOf(files);
  } catch (e) {
    throw new FormatError(`knowledge: ${(e as Error).message}`);
  }
  if (text === undefined) {
    return {
      walkthroughs: files["walkthroughs.json"] ? read("walkthroughs.json") : {},
      knowledge: files["knowledge/facts.json"] ? read("knowledge/facts.json") : {},
      groups: files["knowledge/groups.json"] ? read("knowledge/groups.json") : {},
      ...(files["knowledge/release.json"] ? { release: read("knowledge/release.json") } : {}),
    };
  }
  let k: ReturnType<typeof readKnowledge>;
  try {
    k = readKnowledge(text);
  } catch (e) {
    throw new FormatError(`${KNOWLEDGE_JSONL_KEY}: ${(e as Error).message}`);
  }
  return { walkthroughs: k.walkthroughs, knowledge: k.knowledge, groups: k.groups, comments: k.comments, ...(Object.keys(k.knowledgeNodes).length ? { knowledgeNodes: k.knowledgeNodes } : {}), ...(k.release ? { release: k.release } : {}), knowledgeProvenance: k.provenance };
}

/** Run folders made by a migration (D0124): sims/<sim>/runs/<time>/… for the host to write if missing. */
export const runFilesOf = (files: FileMap): FileMap => Object.fromEntries(Object.entries(files).filter(([p]) => /^sims\/[^/]+\/runs\//.test(p)));

/** `opts.now`: when a migration made on reading happened (the provenance of notes lifted from sheet text); default now. */
export function loadProject(filesIn: FileMap, opts: { now?: string } = {}): { project: Project; history: HistoryBatch[]; runFiles: FileMap } {
  let files = filesIn;
  const read = (path: string) => {
    const text = files[path];
    if (text === undefined) throw new FormatError(`Missing file ${path}`);
    try {
      return JSON.parse(text) as unknown;
    } catch (e) {
      throw new FormatError(`${path}: invalid JSON (${(e as Error).message})`);
    }
  };

  // v25 (D0482): schematic.jsonl wins (a save cut short leaves old files beside it; the new file is written last).
  let schematic: ReturnType<typeof readSchematic> | undefined;
  if (files[SCHEMATIC_FILE] !== undefined) {
    try {
      schematic = readSchematic(files, SCHEMA_VERSION);
    } catch (e) {
      throw new FormatError((e as Error).message);
    }
  }
  let sheets: Record<string, SheetDoc> = {};
  let base: Record<string, unknown>;
  /** The format the files were in, before any migration (D0508's collapse runs after reading anything older than v27). */
  let fileVersion = SCHEMA_VERSION;
  if (schematic) {
    fileVersion = schematic.fields.schemaVersion;
    for (const [key, doc] of Object.entries(schematic.fields.sheets)) {
      const r = SheetDoc.safeParse(doc);
      if (!r.success) throw new FormatError(`${SCHEMATIC_FILE} page ${key}: ${r.error.message}`);
      sheets[key] = r.data;
    }
    base = { ...schematic.fields, schemaVersion: SCHEMA_VERSION, sheets };
  } else {
    let meta = ProjectFile.parse(read("project.json"));
    fileVersion = meta.schemaVersion;
    if (meta.schemaVersion > SCHEMA_VERSION) {
      throw new FormatError(`This project uses format v${meta.schemaVersion}; this Zhinü only reads up to v${SCHEMA_VERSION}. Please update Zhinü.`);
    }
    while (meta.schemaVersion < SCHEMA_VERSION) {
      const m = migrations[meta.schemaVersion];
      if (!m) throw new FormatError(`No migration from format v${meta.schemaVersion}`);
      files = m(files);
      meta = ProjectFile.parse(read("project.json"));
    }
    sheets = {};
    for (const [key, path] of Object.entries(meta.sheets)) {
      const r = SheetDoc.safeParse(read(path));
      if (!r.success) throw new FormatError(`${path}: ${r.error.message}`);
      sheets[key] = r.data;
    }
    const prov = z.record(z.string(), Provenance).safeParse(files["provenance.json"] ? read("provenance.json") : {});
    if (!prov.success) throw new FormatError(`provenance.json: ${prov.error.message}`);
    base = {
      schemaVersion: SCHEMA_VERSION, name: meta.name, rootFile: meta.rootFile, sheets, warnings: meta.warnings, provenance: prov.data,
      ...(files["libraries.json"] ? { libraries: read("libraries.json") } : {}),
      ...(files["nets.json"] ? { nets: read("nets.json") } : {}),
    };
  }

  const { knowledgeProvenance, ...knowledge } = knowledgeFiles(files, read);
  const project = Project.parse({
    ...base,
    ...(knowledgeProvenance ? { provenance: { ...(base.provenance as Record<string, unknown>), ...(knowledgeProvenance as Record<string, unknown>) } } : {}),
    // Ink: its files by place (v29), over any still in overlays.json (before v29).
    overlays: { ...(files["overlays.json"] ? (read("overlays.json") as Record<string, unknown>) : {}), ...readCellInk(files) },
    ...knowledge,
    proposals: files["proposals.json"] ? read("proposals.json") : {},
    // Review comments: knowledge.jsonl's questions and replies (v29), over an old comments.json.
    comments: { ...(files["comments.json"] ? (read("comments.json") as Record<string, unknown>) : {}), ...((knowledge as { comments?: Record<string, unknown> }).comments ?? {}) },
    sketches: Object.fromEntries(Object.keys(files).filter((p) => /^whiteboards\/[^/]+\.json$/.test(p)).sort().map((p) => { const k = read(p) as { id: string }; return [k.id, k]; })),
    ...debugFiles(files, read),
    ...simFiles(files, read),
    ...simsFiles(files, read),
    ...(files["layout.json"] ? { layout: read("layout.json") } : {}),
    ...(files["interconnect.json"] ? { interconnect: read("interconnect.json") } : {}),
  });
  // Net facts follow their anchor pin (e19): a renamed net keeps its facts.
  if (files[KNOWLEDGE_JSONL_KEY] !== undefined || KNOWLEDGE_FILES.some((f) => files[`knowledge/${f}`] !== undefined)) refreshNetAnchors(project);
  // Probes read their value from their source (Qixi Q0042): a run the design holds, a person's or datasheet's figure.
  refreshProbeReadings(project);
  if (files[MIGRATE_FLAGS]) flagsToPowered(project, "migration v20 → v21", new Date().toISOString());
  // v26 → v27 (D0508): system blocks get one connector pin per connector, their link buses one line each. The host
  // backs the old files up on the first save (workspace.ts writeProjectDir); a sheet that doesn't map stays, reported.
  if (fileVersion < 27) for (const w of collapseWarnings(collapseSystemSheets(project))) if (!project.warnings.includes(w)) project.warnings.push(w);
  // v29 → v30 (Qixi Q0026): sheet text (and a KiCad page's text items) become `note` nodes shown on their page; each
  // is ticked for the KiCad export, so a round trip keeps it. The next save writes them to knowledge.jsonl.
  // A note with no provenance of its own (a page's text had none: its id is new) is imported, unverified, at the
  // reading (M review fix 7, as engine.ts's KiCad re-import), created by whoever made its page when that is known.
  const at = opts.now ?? new Date().toISOString();
  if (hasSheetText(project))
    liftSheetText(project, (id, page) => project.provenance[id] ?? {
      origin: "imported", createdBy: project.provenance[page]?.createdBy ?? { kind: "human", id: "unknown" }, createdAt: at,
      source: { type: "import", ref: "sheet text, design v29 → v30" }, verification: { level: "unverified", stale: false, history: [] },
    });
  // Read from v24 files: each KiCad page's object order as it is now, so the first v25 save keeps it (D0482).
  if (!schematic) fillKicadOrder(project);
  const history = schematic
    ? schematic.history.map((b, i) => {
        const r = HistoryBatch.safeParse(b);
        if (!r.success) throw new FormatError(`history line ${i + 1}: ${r.error.message}`);
        return r.data;
      })
    : (files["history/log.jsonl"] ?? "")
        .split("\n")
        .filter((l) => l.trim())
        .map((l, i) => {
          const r = HistoryBatch.safeParse(JSON.parse(l));
          if (!r.success) throw new FormatError(`history/log.jsonl line ${i + 1}: ${r.error.message}`);
          return r.data;
        });
  return { project, history, runFiles: runFilesOf(files) };
}
