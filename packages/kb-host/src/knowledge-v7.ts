/**
 * Night B's `knowledge` step (kbSchemaVersion 6 → 7; batch 27 e19, Qixi Q0012), after `schematic`:
 *
 *  1. A schematic view already in v25 whose knowledge is still in the old files (facts.json, groups.json,
 *     release.json, walkthroughs.json: a knowledge base that had F1's step before this one) → `knowledge.jsonl`, and
 *     `schematic.jsonl` rewritten without the provenance lines those nodes now carry. (A view still in v24 is converted
 *     by the `schematic` step, which writes knowledge.jsonl in the same write.) Checked: facts, groups, walkthroughs,
 *     release rules and provenance read back the same.
 *  2. The generated fault library `views/schematic/knowledge/faults/library.json` → `views/schematic/derived/faults/`
 *     (generated is derived, judgement is knowledge); any row not written by the generator, and the old
 *     `knowledge/faults/reasoned.jsonl` lines, → `fault-note` nodes.
 *  3. Niulang's knowledge files (`interfaces.json`, `intent.json`, `measurements.json`, …: a map of id → node) →
 *     `knowledge.jsonl` in the same `knowledge/` folder, provenance on the line as `prov`.
 *  4. The lowest-level rule (M5): a node in a view's knowledge that is about the cell or another view (Niulang's
 *     `heights.json`: a footprint and the cell) moves up to the cell's `knowledge/knowledge.jsonl`.
 *  5. `_kb/vocabulary.jsonl`, the known kinds and relations, seeded when missing; Zhinü's part of `AGENTS.md` updated
 *     (where knowledge goes; look for attempts and superseded decisions before proposing).
 *
 * Old files go to `_kb/local/backups/kb-v7/<path>` (nothing deleted). Files already in the new format are left alone
 * (a knowledge base made by `zhinu kb init` at v7 runs this step once). Counts before and after are in the log.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { designFilePlaceBeforeV19, jsonEqual, KB_AGENTS_PART, provToKnowledgeLine, type KnowledgeNode, OLD_AGENTS, readKnowledgeFile, upsertKnowledge, VOCABULARY_PATH, vocabularyText, withZhinuPart } from "@zhinu/kb";
import { FAULT_NOTE_KIND, faultNoteId, KNOWLEDGE_JSONL_KEY, loadProject, OLD_KNOWLEDGE_KEYS, parseFaultLog, saveProject, SCHEMATIC_FILE } from "@zhinu/core";
import { cellFolders, type V6Step } from "./cell-layout.ts";
import { knowledgeSame, readCellDesignFiles } from "./schematic-v7.ts";

/** kb-v7.ts's KB_V7_BACKUPS (not imported: kb-v7.ts imports this file for its step list). */
const KB_V7_BACKUPS = "_kb/local/backups/kb-v7";
const readText = (p: string) => {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return undefined;
  }
};
const isDir = (p: string) => {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
};
const entries = (p: string) => {
  try {
    return readdirSync(p).sort();
  } catch {
    return [];
  }
};

/** Niulang's knowledge files: a JSON map of id → node (kind, about, provenance). `family.json` is a library's own. */
const NODE_MAP_FILES = new Set(["interfaces.json", "intent.json", "measurements.json", "heights.json", "notes.json", "decisions.json"]);

/** A node of a Niulang-shape map as a knowledge line (its `provenance` as `prov`). */
export function mapNodeToLine(id: string, v: Record<string, unknown>): KnowledgeNode {
  const { provenance, ...rest } = v;
  return { ...rest, id: String(v.id ?? id), kind: String(v.kind ?? "note"), ...(provenance && typeof provenance === "object" ? { prov: provToKnowledgeLine(provenance as Record<string, unknown>) } : {}) } as KnowledgeNode;
}

/**
 * A node in a view's knowledge about another view's things (Niulang's heights: a footprint, the layout's): it belongs
 * at the cell, the lowest level that holds all it is about (M5). A node that only names its cell as well (an
 * assembly's decision about its features and the cell) stays in its view, where M5 puts it.
 */
function spansViews(n: KnowledgeNode, view: string): boolean {
  if (view === "layout") return false;
  return (n.about ?? []).some((a) => {
    const s = typeof a === "object" ? (a as Record<string, unknown>) : {};
    return s.footprint !== undefined || (typeof s.subject === "string" && s.subject.startsWith("footprint:"));
  });
}

export interface KnowledgeCounts {
  facts: number;
  groups: number;
  walkthroughs: number;
  provenance: number;
  niulang: number;
  faultRowsGenerated: number;
  faultNotes: number;
}

/** F4 (e19, Qixi Q0012). */
export const knowledgeStep: V6Step = {
  id: "knowledge",
  decisions: ["Q0012", "Q0011"],
  plan(ctx) {
    const before: KnowledgeCounts = { facts: 0, groups: 0, walkthroughs: 0, provenance: 0, niulang: 0, faultRowsGenerated: 0, faultNotes: 0 };
    const after: KnowledgeCounts = { ...before };
    const backup = (rel: string) => ctx.move(rel, `${KB_V7_BACKUPS}/${rel}`);
    /** Final texts of knowledge.jsonl files this step writes (several sources may add to one file). */
    const pending = new Map<string, { before: string | undefined; text: string | undefined }>();
    const add = (rel: string, nodes: KnowledgeNode[]) => {
      if (!nodes.length) return;
      const cur = pending.get(rel) ?? { before: readText(join(ctx.kb, rel)), text: readText(join(ctx.kb, rel)) };
      const have = cur.text ? new Set(readKnowledgeFile(cur.text).nodes.map((n) => n.id)) : new Set<string>();
      const fresh = nodes.filter((n) => !have.has(n.id));
      if (nodes.length - fresh.length) ctx.note(`${rel}: ${nodes.length - fresh.length} node(s) already there, kept as they are`);
      cur.text = upsertKnowledge(cur.text, fresh);
      pending.set(rel, cur);
    };

    for (const cell of cellFolders(ctx.kb)) {
      const view = `${cell}/views/schematic`;
      // 1. Zhinü's facts, groups, walkthroughs: a v25 schematic whose knowledge is still in the old files.
      const files = readCellDesignFiles(ctx.kb, cell);
      const oldKeys = OLD_KNOWLEDGE_KEYS.filter((k) => files[k] !== undefined);
      if (files[SCHEMATIC_FILE] !== undefined && oldKeys.length) {
        if (files[KNOWLEDGE_JSONL_KEY] !== undefined) {
          // Saved by a Zhinü with e19 already: only the old files are left to put away.
          for (const k of oldKeys) backup(`${cell}/${designFilePlaceBeforeV19(k)}`);
          ctx.note(`${view}: knowledge.jsonl already there; ${oldKeys.length} old file(s) to the backups`);
        } else {
          try {
            const old = loadProject(files);
            const written = saveProject(old.project, old.history);
            const next = { ...Object.fromEntries(Object.entries(files).filter(([k]) => !oldKeys.includes(k as never))), [SCHEMATIC_FILE]: written[SCHEMATIC_FILE]!, ...(written[KNOWLEDGE_JSONL_KEY] ? { [KNOWLEDGE_JSONL_KEY]: written[KNOWLEDGE_JSONL_KEY] } : {}) };
            const back = loadProject(next);
            const same = knowledgeSame(old.project, back.project) && jsonEqual(back.project.provenance, old.project.provenance);
            if (!same) ctx.note(`${view}: knowledge didn't read back the same after converting; left in its old files`);
            else {
              for (const k of oldKeys) backup(`${cell}/${designFilePlaceBeforeV19(k)}`);
              if (written[KNOWLEDGE_JSONL_KEY]) ctx.write(`${cell}/${designFilePlaceBeforeV19(KNOWLEDGE_JSONL_KEY)}`, written[KNOWLEDGE_JSONL_KEY], undefined);
              if (written[SCHEMATIC_FILE] !== files[SCHEMATIC_FILE]) ctx.write(`${cell}/${designFilePlaceBeforeV19(SCHEMATIC_FILE)}`, written[SCHEMATIC_FILE]!, files[SCHEMATIC_FILE]);
              const p = old.project;
              before.facts += Object.keys(p.knowledge).length; before.groups += Object.keys(p.groups).length; before.walkthroughs += Object.keys(p.walkthroughs).length;
              before.provenance += Object.keys(p.provenance).length;
              const b = back.project;
              after.facts += Object.keys(b.knowledge).length; after.groups += Object.keys(b.groups).length; after.walkthroughs += Object.keys(b.walkthroughs).length;
              after.provenance += Object.keys(b.provenance).length;
              const unanchored = Object.values(b.knowledge).filter((f) => f.target.type === "net" && !f.target.anchor).length;
              if (unanchored) ctx.note(`${view}: ${unanchored} fact(s) on a net with no pin to anchor them kept by name`);
            }
          } catch (e) {
            ctx.note(`${view}: doesn't load (${(e as Error).message}); knowledge left in its old files`);
          }
        }
      }

      // 2. The fault library: generated → derived/; judgement → fault-notes.
      const kdir = `${view}/knowledge`;
      const lib = `${kdir}/faults/library.json`;
      const libText = readText(join(ctx.kb, lib));
      const notes: KnowledgeNode[] = [];
      if (libText !== undefined) {
        try {
          const data = JSON.parse(libText) as { rows?: Record<string, unknown>[] };
          for (const r of data.rows ?? []) {
            if (r.by === "zhinu-faults") before.faultRowsGenerated++;
            else notes.push({ id: faultNoteId(String(r.id)), kind: FAULT_NOTE_KIND, row: String(r.id), text: `Reasoned row ${String(r.id)} (by ${String(r.by)}).`, reasoned: r } as KnowledgeNode);
          }
        } catch {
          ctx.note(`${lib}: not JSON; moved as it is`);
        }
        ctx.move(lib, `${view}/derived/faults/library.json`);
        after.faultRowsGenerated = before.faultRowsGenerated;
      }
      const logRel = `${kdir}/faults/reasoned.jsonl`;
      const logText = readText(join(ctx.kb, logRel));
      if (logText !== undefined) {
        const log = parseFaultLog(logText);
        const ids = new Set([...log.rows.keys(), ...log.checks.keys()]);
        for (const id of ids) {
          const r = log.rows.get(id), c = log.checks.get(id);
          const was = notes.find((n) => n.row === id);
          const node = { ...(was ?? { id: faultNoteId(id), kind: FAULT_NOTE_KIND, row: id, text: `About FMEA row ${id}.` }), ...(r ? { reasoned: r } : {}), ...(c ? { check: c } : {}) } as KnowledgeNode;
          if (was) notes.splice(notes.indexOf(was), 1, node);
          else notes.push(node);
        }
        backup(logRel);
      }
      if (notes.length) {
        add(`${kdir}/knowledge.jsonl`, notes);
        before.faultNotes += notes.length;
        after.faultNotes += notes.length;
        ctx.note(`${kdir}: ${notes.length} fault-note(s) from rows people or agents wrote`);
      }
      if (libText !== undefined || logText !== undefined) ctx.prune(`${kdir}/faults`);

      // 3 + 4. Niulang-shape node maps in this cell's knowledge folders (the cell's own, each view's).
      const dirs = [`${cell}/knowledge`, ...entries(join(ctx.kb, cell, "views")).map((v) => `${cell}/views/${v}/knowledge`)];
      for (const dir of dirs) {
        if (!isDir(join(ctx.kb, dir))) continue;
        ctx.prune(dir); // only folders with something in them (M5): an emptied knowledge/ goes
        const viewName = /\/views\/([^/]+)\/knowledge$/.exec(dir)?.[1];
        for (const name of entries(join(ctx.kb, dir))) {
          if (!NODE_MAP_FILES.has(name)) continue;
          const rel = `${dir}/${name}`;
          let map: Record<string, unknown>;
          try {
            map = JSON.parse(readText(join(ctx.kb, rel)) ?? "{}") as Record<string, unknown>;
          } catch {
            ctx.note(`${rel}: not JSON; left where it is`);
            continue;
          }
          const nodes = Object.entries(map).filter(([, v]) => v && typeof v === "object" && !Array.isArray(v)).map(([k, v]) => mapNodeToLine(k, v as Record<string, unknown>));
          const here: KnowledgeNode[] = [], up: KnowledgeNode[] = [];
          for (const n of nodes) (viewName && spansViews(n, viewName) ? up : here).push(n);
          add(`${dir}/knowledge.jsonl`, here);
          add(`${cell}/knowledge/knowledge.jsonl`, up);
          if (up.length) ctx.note(`${rel}: ${up.length} node(s) about another view moved up to ${cell}/knowledge/ (the lowest level that holds all they are about)`);
          before.niulang += nodes.length;
          after.niulang += nodes.length;
          backup(rel);
        }
      }
    }

    // Project- and knowledge-base-level knowledge folders (Niulang-shape maps there too).
    const levels = ["knowledge", ...entries(join(ctx.kb, "projects")).map((p) => `projects/${p}/knowledge`)];
    for (const dir of levels) {
      if (!isDir(join(ctx.kb, dir))) continue;
      for (const name of entries(join(ctx.kb, dir))) {
        if (!NODE_MAP_FILES.has(name)) continue;
        const rel = `${dir}/${name}`;
        try {
          const map = JSON.parse(readText(join(ctx.kb, rel)) ?? "{}") as Record<string, unknown>;
          const nodes = Object.entries(map).filter(([, v]) => v && typeof v === "object" && !Array.isArray(v)).map(([k, v]) => mapNodeToLine(k, v as Record<string, unknown>));
          add(`${dir}/knowledge.jsonl`, nodes);
          before.niulang += nodes.length;
          after.niulang += nodes.length;
          backup(rel);
        } catch {
          ctx.note(`${rel}: not JSON; left where it is`);
        }
      }
    }

    for (const [rel, { before: was, text }] of pending) if (text !== undefined && text !== was) ctx.write(rel, text, was);

    // 5. The vocabulary.
    if (readText(join(ctx.kb, VOCABULARY_PATH)) === undefined) ctx.write(VOCABULARY_PATH, vocabularyText(), undefined);
    // _kb/ownership.md: homes that named a knowledge file now name knowledge.jsonl (interfaces, intent, …).
    const own = readText(join(ctx.kb, "_kb/ownership.md"));
    if (own !== undefined) {
      const next = own.replace(/knowledge\/(interfaces|intent|measurements|heights|facts|groups)\.json/g, "knowledge/knowledge.jsonl");
      if (next !== own) ctx.write("_kb/ownership.md", next, own);
    }
    // AGENTS.md: Zhinü's part says where knowledge goes and to look for attempts first (the person's lines kept).
    const ag = readText(join(ctx.kb, "AGENTS.md"));
    if (ag !== undefined) {
      const next = withZhinuPart(ag, KB_AGENTS_PART, OLD_AGENTS);
      if (next !== ag) ctx.write("AGENTS.md", next, ag);
    }

    const c = (k: KnowledgeCounts) => `${k.facts} facts, ${k.groups} groups, ${k.walkthroughs} walkthroughs, ${k.provenance} provenance entries, ${k.niulang} Niulang nodes, ${k.faultNotes} fault-notes, ${k.faultRowsGenerated} generated FMEA rows (to derived/)`;
    if (JSON.stringify(before) !== JSON.stringify({ facts: 0, groups: 0, walkthroughs: 0, provenance: 0, niulang: 0, faultRowsGenerated: 0, faultNotes: 0 })) ctx.note(`counts before: ${c(before)}; after: ${c(after)}`);
  },
};
