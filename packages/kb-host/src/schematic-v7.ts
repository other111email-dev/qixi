/**
 * Night B's `schematic` step (kbSchemaVersion 6 → 7; batch 27 e16, Zhinü D0482): every cell's schematic view in
 * design format ≤ v24 (`project.json`, `sheets/*.json`, `provenance.json`, `libraries.json`, `nets.json`,
 * `history/log.jsonl`) becomes v25 (`schematic.jsonl`, `kicad/<page>.kicad`, `history/YYYY-MM.jsonl`), and the
 * view's `masks.json` moves into the cell README's front matter (`masks`). The old files are moved to
 * `_kb/local/backups/kb-v7/<their path>` (nothing deleted). Other files of the view (overlays, knowledge, …) are left
 * as they are (F4 converts the knowledge files).
 *
 * Each cell is converted only when the new files read back to the same design: the same objects, provenance,
 * library bindings, net properties, history and netlist (core's connectivity, the rules kicad-cli is checked
 * against); otherwise it is left in v24 (still read) and the reason noted in the migration log.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { cellReadmeText, designFilePlaceBeforeV19, designKeyOfCellPath, jsonEqual, readCellReadme } from "@zhinu/kb";
import { computeNetlist, type FileMap, migrateMaskChoice, writeSchematic, isSchematicFile, isV24SchematicFile, KNOWLEDGE_JSONL_KEY, loadProject, OLD_KNOWLEDGE_KEYS, type Project, saveProject } from "@zhinu/core";
import { cellFolders, type V6Step } from "./cell-layout.ts";
/** kb-v7.ts's KB_V7_BACKUPS (not imported: kb-v7.ts imports this file for its step list). */
const KB_V7_BACKUPS = "_kb/local/backups/kb-v7";

const readText = (p: string) => {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return undefined;
  }
};

/** A cell's design files keyed as `loadProject` reads them (its schematic and spice views; e11's table). */
export function readCellDesignFiles(kb: string, cell: string): FileMap {
  const files: FileMap = {};
  const walk = (rel: string) => {
    let names: string[];
    try {
      names = readdirSync(join(kb, cell, rel));
    } catch {
      return;
    }
    for (const name of names) {
      if (name.startsWith(".") || name.endsWith(".tmp")) continue;
      const r = `${rel}/${name}`;
      if (statSync(join(kb, cell, r)).isDirectory()) {
        if (designKeyOfCellPath(`${r}/x.json`) !== undefined || designKeyOfCellPath(`${r}/x.kicad`) !== undefined) walk(r);
        continue;
      }
      const key = designKeyOfCellPath(r);
      if (key !== undefined && /\.(json|jsonl|kicad|cir)$/.test(name)) files[key] = readFileSync(join(kb, cell, r), "utf8");
    }
  };
  walk("views/schematic");
  walk("views/spice");
  return files;
}

/**
 * The pages, comparable: the KiCad order left out, each object array sorted (a page that didn't come from KiCad reads
 * back in id order, D0482; the order of a page's objects means nothing to the design).
 */
const ARRAYS = new Set(["symbols", "wires", "junctions", "noConnects", "labels", "sheets", "buses", "busEntries", "notes"]);
/** Numbers as the file holds them: KiCad's 100 nm grid (D0482); `58.419999999999995` and `58.42` are one place. */
const grid = (_k: string, v: unknown) => (typeof v === "number" && !Number.isInteger(v) ? Math.round(v * 1e4) / 1e4 : v);
const strip = (p: Project) =>
  JSON.stringify(Object.fromEntries(Object.entries(p.sheets).map(([f, d]) => [f, Object.fromEntries(Object.entries(d).map(([k, v]) => [k, ARRAYS.has(k) && Array.isArray(v) ? v.map((x) => JSON.stringify(x, grid)).sort() : k === "kicad" && v ? { ...(v as object), order: undefined } : k === "libSymbols" ? v : JSON.parse(JSON.stringify(v, grid))]))])));
const netText = (p: Project) => JSON.stringify(computeNetlist(p).nets.map((n) => [n.name, n.nodes.map((x) => `${x.ref}.${x.pin}`).sort()]).sort());
const count = (p: Project) => Object.values(p.sheets).reduce((n, d) => n + d.symbols.length + d.wires.length + d.junctions.length + d.noConnects.length + d.labels.length + d.sheets.length + d.buses.length + d.busEntries.length + d.notes.length, 0);

/** A knowledge file of the view before e19 (F4, Qixi Q0012): replaced by knowledge.jsonl in the same write. */
export const isOldKnowledgeFile = (k: string) => (OLD_KNOWLEDGE_KEYS as readonly string[]).includes(k);

/**
 * Facts, groups, walkthroughs, release rules and other nodes the same, nets included: a net member keeps its name,
 * except one whose name no longer exists in the design (a KiCad auto-name changed since), which may be found again by
 * its pins (e19). Anchors are what the conversion adds, so they aren't compared.
 */
export function knowledgeSame(a: Project, b: Project): boolean {
  const names = new Set(computeNetlist(a).nets.map((n) => n.name));
  const gone = (m: { type: string; name?: string }) => m.type === "net" && !names.has(m.name!);
  // Members whose name was gone before converting: either side may say anything there.
  const loose = new Set<string>();
  for (const f of Object.values(a.knowledge)) if (gone(f.target)) loose.add(`f:${f.uuid}`);
  for (const g of Object.values(a.groups)) g.members.forEach((m, i) => { if (gone(m)) loose.add(`g:${g.uuid}:${i}`); });
  const pick = (p: Project) => {
    const knowledge = Object.fromEntries(Object.entries(p.knowledge).map(([id, f]) => [id, { ...f, target: loose.has(`f:${id}`) ? { type: "net" } : f.target.type === "net" ? { type: "net", name: f.target.name } : f.target }]));
    const groups = Object.fromEntries(Object.entries(p.groups).map(([id, g]) => [id, { ...g, members: g.members.map((m, i) => (loose.has(`g:${id}:${i}`) ? { type: "net" } : m.type === "net" ? { type: "net", name: m.name } : m)) }]));
    return JSON.stringify({ k: knowledge, g: groups, w: p.walkthroughs, r: p.release ?? null, n: p.knowledgeNodes ?? {} });
  };
  return pick(a) === pick(b);
}

/** What one cell's conversion would write, or why it is left as it is. */
export function convertCellSchematic(files: FileMap): { files: FileMap; objects: number; provenance: number; history: number; rounded: number } | { skip: string } {
  let old: ReturnType<typeof loadProject>;
  try {
    old = loadProject(files);
  } catch (e) {
    return { skip: `doesn't load (${(e as Error).message}); left in its old format` };
  }
  const written = saveProject(old.project, old.history);
  // F4 (e19, Qixi Q0012): the knowledge files become knowledge.jsonl in the same write, since its nodes carry the
  // provenance schematic.jsonl no longer does (facts, groups, walkthroughs).
  const isNew = (k: string) => isSchematicFile(k) || k === KNOWLEDGE_JSONL_KEY;
  const next: FileMap = Object.fromEntries(Object.entries(written).filter(([k]) => isNew(k)));
  const rest = Object.fromEntries(Object.entries(files).filter(([k]) => !isV24SchematicFile(k) && !isNew(k) && !isOldKnowledgeFile(k)));
  let back: ReturnType<typeof loadProject>;
  try {
    back = loadProject({ ...rest, ...next });
  } catch (e) {
    return { skip: `the new files don't read back (${(e as Error).message}); left in its old format` };
  }
  const why: string[] = [];
  const a = strip(old.project), b = strip(back.project);
  if (a !== b) {
    let i = 0;
    while (a[i] === b[i]) i++;
    why.push(`objects differ (at …${a.slice(Math.max(0, i - 60), i + 40)}… vs …${b.slice(Math.max(0, i - 60), i + 40)}…)`);
  }
  if (!jsonEqual(back.project.provenance, old.project.provenance)) why.push("provenance differs");
  if (!knowledgeSame(old.project, back.project)) why.push("knowledge (facts, groups, walkthroughs) differs");
  if (!jsonEqual(back.project.libraries?.bindings ?? {}, old.project.libraries?.bindings ?? {})) why.push("bindings differ");
  if (!jsonEqual(back.project.nets ?? {}, old.project.nets ?? {})) why.push("net properties differ");
  if (JSON.stringify(back.history.map((b) => [b.from, b.to, b.actor, b.changes])) !== JSON.stringify(old.history.map((b) => [b.from, b.to, b.actor, b.changes]))) why.push("history differs");
  if (!why.length && netText(back.project) !== netText(old.project)) why.push("the netlist differs");
  if (why.length) return { skip: `${why.join(", ")} after converting; left in its old format` };
  return { files: next, objects: count(old.project), provenance: Object.keys(old.project.provenance).length, history: old.history.length, rounded: writeSchematic(old.project).rounded };
}

/** F1 (e16, D0482): schematic views → schematic.jsonl; masks.json → the cell README. */
export const schematicStep: V6Step = {
  id: "schematic",
  decisions: ["D0482", "Q0011"],
  plan(ctx) {
    let cells = 0, objects = 0, prov = 0, hist = 0;
    for (const cell of cellFolders(ctx.kb)) {
      const view = `${cell}/views/schematic`;
      const files = readCellDesignFiles(ctx.kb, cell);
      const old = Object.keys(files).filter((k) => isV24SchematicFile(k) || isOldKnowledgeFile(k));
      const backup = (key: string) => ctx.move(`${cell}/${designFilePlaceBeforeV19(key)}`, `${KB_V7_BACKUPS}/${cell}/${designFilePlaceBeforeV19(key)}`);
      if (files["project.json"] !== undefined) {
        if (files["schematic.jsonl"] !== undefined) {
          // Saved by a v25 Zhinü already (it writes schematic.jsonl last): only the old files are left to put away.
          // Old knowledge files only when knowledge.jsonl holds them (a v25 save without e19 still has them as its
          // only copy: the knowledge step converts those).
          const done = old.filter((k) => isV24SchematicFile(k) || files[KNOWLEDGE_JSONL_KEY] !== undefined);
          for (const k of done) backup(k);
          ctx.prune(`${view}/sheets`);
          ctx.note(`${view}: already v25; ${done.length} old file(s) to the backups`);
        } else {
          const r = convertCellSchematic(files);
          if ("skip" in r) {
            ctx.note(`${view}: ${r.skip}`);
          } else {
            for (const k of old) backup(k);
            ctx.prune(`${view}/sheets`);
            for (const [k, text] of Object.entries(r.files)) ctx.write(`${cell}/${designFilePlaceBeforeV19(k)}`, text, readText(join(ctx.kb, cell, designFilePlaceBeforeV19(k))));
            if (r.rounded) ctx.note(`${view}: ${r.rounded} coordinate(s) off KiCad's 100 nm grid rounded onto it (as KiCad reads them)`);
            cells++;
            objects += r.objects;
            prov += r.provenance;
            hist += r.history;
          }
        }
      }
      // Masks on / off: the cell's (they decide its BOM, D0389), so the README's front matter (e16).
      const masks = readText(join(ctx.kb, view, "masks.json"));
      if (masks !== undefined) {
        const readmeText = readText(join(ctx.kb, cell, "README.md")) ?? "";
        const r = readCellReadme(readmeText);
        let m: Record<string, unknown> | undefined;
        try {
          // Any version the app reads (v0: a bare list of ids that are on), as the masks store reads it.
          m = migrateMaskChoice(JSON.parse(masks)) as unknown as Record<string, unknown>;
        } catch (e) {
          ctx.note(`${view}/masks.json: not a mask choice this Zhinü reads (${(e as Error).message}); left where it is`);
        }
        if (m && r) {
          const { schemaVersion: _v, ...choice } = m;
          ctx.write(`${cell}/README.md`, cellReadmeText({ ...r.meta, masks: choice }, r.body), readmeText);
          ctx.move(`${view}/masks.json`, `${KB_V7_BACKUPS}/${view}/masks.json`);
        } else if (m) ctx.note(`${view}/masks.json: the cell has no README front matter; left where it is`);
      }
    }
    if (cells) ctx.note(`${cells} schematic(s) to schematic.jsonl: ${objects} objects, ${prov} provenance entries, ${hist} history batches, each read back the same (objects, provenance, bindings, net properties, history, netlist)`);
  },
};
