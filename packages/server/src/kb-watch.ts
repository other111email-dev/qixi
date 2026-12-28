/**
 * The workspace's model files, watched (Niulang D0052, batch 14 item 1): whoever changes an item (an agent's
 * tool, another window, the `zhinu` / `niulang` CLI, a file copied in), the session tells every connection in
 * one `kbChanged` event, and the windows re-read what they show. One mechanism instead of a reload after each
 * of the page's own forms: before this, Niulang's Items only learnt of a part an agent made on F5, and a
 * sketch's "16 free" badge stayed after the agent constrained it.
 *
 * Only the files cells are made of count (a cell's README.md, Qixi Q0008; cell.json or item.json before, assembly.json, refs / interfaces / sketches / features /
 * mates / measurements.json (Niulang D0102), drawings.json (Niulang D0201: the drawing window follows an agent's edits), STEP files and their sidecars), so a Zhinü design autosaving beside them says nothing. Changes are
 * gathered for a short while (`quietMs`) and sent together; a burst (a pad writes several files) is one event.
 *
 * A cell's view folder that comes or goes is named by its own path (batch 49 item 1): Node says of a folder renamed away
 * sometimes the files that were in it and sometimes only the folder, so its files can't be counted on.
 */
import { existsSync, readdirSync, readFileSync, statSync, watch, type FSWatcher } from "node:fs";
import { isViewFolder } from "@zhinu/core";
import { readCellReadme } from "@zhinu/kb";
import { join } from "node:path";

export interface KbChange {
  /** Changed files, relative to the workspace, "/"-separated, sorted. */
  paths: string[];
  /** Item folders whose cell.json appeared or went (relative, "" for the workspace's own). */
  items: { created: string[]; removed: string[] };
}

/** A file items are made of (Niulang's kb.ts reads these, by content; Zhinü D0108). */
export const MODEL_FILE = /(^|\/)(cell|item|assembly|refs|interfaces|sketches|features|mates|measurements|drawings|wiring|place|code|(strength|motion|vibration|heat)(-[\w.-]+)?)\.json$|(^|\/)(3d|assembly)\.jsonl$|\.(step|stp|stl|obj|3mf)(\.json)?$|^(?!.*views\/schematic\/).*knowledge\/(knowledge|roles|behaviour|notes|answers)\.jsonl$/i; // wiring, code: a cell's breadboard, and the program that gives it one (Niulang 0257); 3d.jsonl / assembly.jsonl: the views' files since kbSchemaVersion 7 (e18, Niulang 0226); knowledge.jsonl (interfaces, intent, kept measurements, Qixi Q0012), not a schematic view's; since Q0042 their files by kind: roles (intent, interfaces), behaviour (decisions), notes (measurements)
/** A cell's schematic and simulation files, and the folders of them. */
const DRAWING = /(^|\/)(views\/(schematic|simulation|spice)|hardware)(\/(?!derived(\/|$))|$)/;
const SKIP = /(^|\/)(\.|node_modules\/)/;

/** A cell's README (Qixi Q0008: its identity is the README's front matter, `kind: cell`). */
function isCellReadme(root: string, p: string): boolean {
  if (!/(^|\/)README\.md$/.test(p)) return false;
  try {
    return !!readCellReadme(readFileSync(join(root, p), "utf8"));
  } catch {
    return false;
  }
}
/** A cell's identity file: cell.json / item.json (before kbSchemaVersion 6), or a README.md with cell front matter. */
const isCellFile = (root: string, p: string, known: Set<string>) =>
  /(^|\/)(cell|item)\.json$/.test(p) || isCellReadme(root, p) || (/(^|\/)README\.md$/.test(p) && !existsSync(join(root, p)) && known.has(p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : ""));

export interface KbWatchOptions {
  /** How long to gather changes before sending them (default 120 ms). */
  quietMs?: number;
  /** A file of a cell's schematic or simulation was written, by whomever (Qixi Q0102); not one of the paths said, since an open cell's own save does it too. */
  onDrawing?: () => void;
  /** Something went wrong with the watch itself (it stops; the windows still re-read after their own changes). */
  onError?: (e: Error) => void;
}

const WINDOWS = process.platform === "win32";

/** What the system reports, made into `kbChanged` events; apart from the watch itself, so a test can say what was reported. */
export function kbChanges(root: string, onChange: (c: KbChange) => void, quiet = 120, onDrawing?: () => void) {
  let drawing: ReturnType<typeof setTimeout> | undefined;
  const drew = () => void (onDrawing && (drawing ??= setTimeout(() => { drawing = undefined; onDrawing(); }, quiet)));
  const pending = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Which item folders exist, to tell created from changed.
  const itemDirs = new Set<string>();
  // An event with no file name: the system lost track of what changed (Windows' change buffer overflowed in a burst
  // of writes, as an agent's pad makes). Then everything is looked at again (batch 40 q6 round 3).
  let lostTrack = false;
  // View folders that appeared: named like those that are gone.
  const came = new Set<string>();
  const flush = () => {
    timer = undefined;
    if (lostTrack) {
      lostTrack = false;
      for (const f of modelFilesUnder(root, "")) pending.add(f);
      const now = new Set(itemFilesUnder(root, "").map((f) => (f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : "")));
      for (const d of itemDirs) {
        if (!now.has(d)) pending.add(d ? `${d}/README.md` : "README.md");
        // Nothing says which views went meanwhile: each cell's may have.
        const views = d ? `${d}/views` : "views";
        pending.add(views);
        came.add(views);
      }
    }
    const paths = [...pending].sort();
    pending.clear();
    const created: string[] = [], removed: string[] = [];
    for (const p of paths) {
      if (!isCellFile(root, p, itemDirs)) continue;
      const dir = p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "";
      const there = existsSync(join(root, p));
      if (there && !itemDirs.has(dir)) { itemDirs.add(dir); created.push(dir); }
      if (!there && itemDirs.has(dir)) { itemDirs.delete(dir); removed.push(dir); }
    }
    // A folder that went (rm -r, a rename): its items went with it.
    for (const p of paths) {
      if (MODEL_FILE.test(p) || existsSync(join(root, p))) continue;
      for (const d of [...itemDirs]) if (d === p || d.startsWith(`${p}/`)) { itemDirs.delete(d); removed.push(d); }
    }
    const dirOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
    const readme = (p: string) => /(^|\/)README\.md$/.test(p) && (!WINDOWS || isCellFile(root, p, itemDirs) || created.includes(dirOf(p)) || removed.includes(dirOf(p)));
    const changed = paths.filter((p) => MODEL_FILE.test(p) || readme(p) || removed.some((d) => d === p || d.startsWith(`${p}/`)) || (isViewFolder(p) && (came.has(p) || !existsSync(join(root, p)))));
    came.clear();
    if (!WINDOWS || changed.length || created.length || removed.length) onChange({ paths: changed, items: { created, removed } });
  };
  /** `kind`: Node's "rename" (something came or went) or "change" (something in it did). */
  const seen = (kind: string, rel: string) => {
    const p = rel.replace(/\\/g, "/");
    if (SKIP.test(p)) return;
    if (DRAWING.test(p) && !p.endsWith(".tmp")) drew();
    // A folder appearing or going may carry items (a copy, a move): look again at what's under it.
    let structural = false;
    // Windows: a README's event can come while it is still being written or renamed into place, so it is read when
    // the batch goes out (flush checks isCellFile then), not now (batch 40 q6 round 2). Elsewhere as before.
    const cellReadme = /(^|\/)README\.md$/.test(p) && (WINDOWS || isCellReadme(root, p) || itemDirs.has(p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : ""));
    if (!MODEL_FILE.test(p) && !cellReadme) {
      try { structural = statSync(join(root, p)).isDirectory(); } catch { structural = [...itemDirs].some((d) => d === p || d.startsWith(`${p}/`)) || isViewFolder(p); }
      if (!structural) return;
    }
    pending.add(p);
    // Windows also reports a folder when a file inside it changes (a note written beside an item), which isn't a
    // change to the items already there: there, only items not known yet (batch 40 q6). Elsewhere as before.
    const known = (f: string) => WINDOWS && itemDirs.has(f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : "");
    if (structural && existsSync(join(root, p))) for (const f of itemFilesUnder(root, p)) if (!known(f)) pending.add(f);
    // A view that came, with what it holds. Only when it did: Windows reports a folder for every change in it.
    if (structural && kind === "rename" && isViewFolder(p) && existsSync(join(root, p))) {
      came.add(p);
      for (const f of modelFilesUnder(root, p)) pending.add(f);
    }
    timer ??= setTimeout(flush, quiet);
  };
  for (const f of itemFilesUnder(root, "")) itemDirs.add(f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : "");
  return {
    seen,
    lost: () => { drew(); lostTrack = true; timer ??= setTimeout(flush, quiet); },
    stop: () => { clearTimeout(timer); clearTimeout(drawing); timer = drawing = undefined; },
  };
}

export function watchKb(root: string, onChange: (c: KbChange) => void, opts: KbWatchOptions = {}): () => void {
  let w: FSWatcher | undefined;
  let c: ReturnType<typeof kbChanges> | undefined;
  try {
    const { seen, lost } = (c = kbChanges(root, onChange, opts.quietMs, opts.onDrawing));
    const debug = !!process.env.ZHINU_KB_WATCH_DEBUG; // what the system reports, raw (to find a system's differences)
    w = watch(root, { recursive: true }, (kind, name) => {
      if (debug) console.error(`kb-watch: ${kind} ${name ?? "(no name: lost track)"}`);
      if (name) seen(kind, String(name));
      else lost();
    });
    w.on("error", (e) => { opts.onError?.(e); w?.close(); w = undefined; });
    w.unref();
  } catch (e) {
    opts.onError?.(e as Error);
  }
  return () => {
    w?.close();
    w = undefined;
    c?.stop();
  };
}

/** Every model file and cell README under a folder (relative to root), for a look at everything after lost events. */
function modelFilesUnder(root: string, rel: string, depth = 0): string[] {
  if (depth > 10) return [];
  const out: string[] = [];
  let names: string[];
  try {
    names = readdirSync(join(root, rel));
  } catch {
    return out;
  }
  for (const n of names) {
    const p = rel ? `${rel}/${n}` : n;
    if (SKIP.test(p) || p === "_kb") continue;
    let dir = false;
    try { dir = statSync(join(root, p)).isDirectory(); } catch { /* gone */ }
    if (dir) out.push(...modelFilesUnder(root, p, depth + 1));
    else if (MODEL_FILE.test(p) || (n === "README.md" && isCellReadme(root, p))) out.push(p);
  }
  return out;
}

/** item.json files under a folder (relative to root), not looking into hidden folders or node_modules. */
function itemFilesUnder(root: string, rel: string, depth = 0): string[] {
  if (depth > 8) return [];
  const out: string[] = [];
  let names: string[];
  try {
    names = readdirSync(join(root, rel));
  } catch {
    return out;
  }
  for (const n of names) {
    if (n.startsWith(".") || n === "node_modules") continue;
    const p = rel ? `${rel}/${n}` : n;
    if (n === "cell.json" || n === "item.json") out.push(p); // item.json: before D0467
    else if (n === "README.md" && isCellReadme(root, p)) out.push(p); // Qixi Q0008
    else {
      let dir = false;
      try { dir = statSync(join(root, p)).isDirectory(); } catch { /* gone */ }
      if (dir) out.push(...itemFilesUnder(root, p, depth + 1));
    }
  }
  return out;
}
