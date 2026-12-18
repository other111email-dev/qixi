/**
 * Night B's `3d-assembly` step (kbSchemaVersion 6 → 7; e18, Niulang 0226; the writing rules are Qixi Q0011): Niulang's
 * map files become one `.jsonl` per view.
 *
 *   views/3d/        features.json + sketches.json + refs.json + parameters.json → 3d.jsonl (header: unit, the part's
 *                    parameters, each body with its feature order; lines: sketches, features, named faces); each body
 *                    tree's last build result → derived/builds.json (derived, rebuilt from the features);
 *                    a STEP brought in from outside (any STEP in the view itself: night A sent built ones to derived/)
 *                    and its sidecar / mesh → imported/; measurements.json → knowledge/measurements.json
 *   views/assembly/  assembly.json + mates.json + drives.json → assembly.jsonl (header: unit, the assembly node's id and
 *                    provenance; lines: instances by cell id, mates, drive limits)
 *   <cell>/knowledge/intent.json → the view's knowledge/ (an assembly's to views/assembly/knowledge/, a part's to
 *                    views/3d/knowledge/: the lowest level that holds what it is about; F4 converts it to knowledge.jsonl)
 *
 * Old files go to `_kb/local/backups/kb-v7/<their path>` (nothing deleted). An old file that can't be read is left
 * where it is (noted), and its view isn't rewritten, so no node is lost. Runs inside F0's crash-safe runner.
 */
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ASSEMBLY_SOURCES, ASSEMBLY_VIEW_FILE, BUILDS_FILE, decodeView3d, DERIVED_DIR, encodeAssembly, encode3d, IMPORTED_DIR, KNOWLEDGE_DIR, THREE_D_FILE, THREE_D_SOURCES, VIEWS_DIR } from "@zhinu/kb";
import type { StepContext, V6Step } from "./cell-layout.ts";

const BACKUPS = "_kb/local/backups/kb-v7";
const SKIP_TOP = new Set(["_kb", "chat", ".git", "node_modules"]);

const readText = (p: string) => {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return undefined;
  }
};
const isDir = (p: string) => {
  try {
    return lstatSync(p).isDirectory();
  } catch {
    return false;
  }
};
const list = (p: string) => {
  try {
    return readdirSync(p);
  } catch {
    return [];
  }
};
const isPlain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Every `views/3d` and `views/assembly` folder of the knowledge base (relative), skipping `_kb/`, `chat/` and derived output. */
export function findViewDirs(kb: string): { threeD: string[]; assembly: string[] } {
  const out = { threeD: [] as string[], assembly: [] as string[] };
  const walk = (rel: string, depth: number) => {
    if (depth > 12) return;
    for (const name of list(join(kb, rel))) {
      if (!rel && SKIP_TOP.has(name)) continue;
      if (name === DERIVED_DIR || name.startsWith(".")) continue;
      const r = rel ? `${rel}/${name}` : name;
      if (!isDir(join(kb, r))) continue;
      if (name === VIEWS_DIR) {
        if (isDir(join(kb, r, "3d"))) out.threeD.push(`${r}/3d`);
        if (isDir(join(kb, r, "assembly"))) out.assembly.push(`${r}/assembly`);
        continue;
      }
      walk(r, depth + 1);
    }
  };
  walk("", 0);
  return out;
}

/** An old map file's nodes (`{ id: node }`; assembly.json is one node), or undefined when it can't be read (noted). */
function oldNodes(ctx: Pick<StepContext, "note">, kb: string, rel: string): Record<string, unknown>[] | undefined {
  const text = readText(join(kb, rel));
  if (text === undefined) return undefined;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    ctx.note(`${rel}: not JSON (${(e as Error).message.split("\n")[0]}); left as it is, its view not rewritten`);
    return undefined;
  }
  if (!isPlain(raw)) {
    ctx.note(`${rel}: not a map of nodes; left as it is, its view not rewritten`);
    return undefined;
  }
  if (typeof raw.id === "string" && typeof raw.kind === "string") return [raw];
  return Object.entries(raw).filter(([, v]) => isPlain(v)).map(([k, v]) => ((v as { id?: unknown }).id === undefined ? { ...(v as object), id: k } : v) as Record<string, unknown>);
}

/** Fold a view's old map files into its `.jsonl`: plan the write and the old files' moves. False when it can't. */
function foldView(ctx: StepContext, dir: string, sources: readonly string[], file: string, encode: (nodes: Record<string, unknown>[]) => { text: string; results?: Record<string, unknown> }, patch?: (n: Record<string, unknown>) => Record<string, unknown>): boolean {
  const present = sources.filter((f) => readText(join(ctx.kb, dir, f)) !== undefined);
  if (!present.length) return true;
  const nodes = new Map<string, Record<string, unknown>>();
  // A view file already there (written by the app before this step ran): its nodes, then the old files' over them
  // only where the view file has no such id.
  const target = `${dir}/${file}`;
  const cur = readText(join(ctx.kb, target));
  if (cur !== undefined) {
    try {
      for (const n of Object.values(decodeView3d(target, cur).nodes)) nodes.set(n.id, n);
    } catch (e) {
      ctx.note(`${target}: can't be read (${(e as Error).message}); ${present.join(", ")} left as they are`);
      return false;
    }
  }
  for (const f of present) {
    const ns = oldNodes(ctx, ctx.kb, `${dir}/${f}`);
    if (!ns) return false;
    for (const n of ns) if (typeof n.id === "string" && !nodes.has(n.id)) nodes.set(n.id, n);
  }
  let enc: { text: string; results?: Record<string, unknown> };
  try {
    enc = encode([...nodes.values()].map((n) => (patch ? patch(n) : n)));
  } catch (e) {
    ctx.note(`${dir}: ${present.join(", ")} can't be written as ${file} (${(e as Error).message}); left as they are`);
    return false;
  }
  ctx.write(target, enc.text, cur);
  if (enc.results && Object.keys(enc.results).length) {
    const rel = `${dir}/${DERIVED_DIR}/${BUILDS_FILE}`;
    const was = readText(join(ctx.kb, rel));
    let prev: Record<string, unknown> = {};
    try {
      prev = was ? (JSON.parse(was) as Record<string, unknown>) : {};
    } catch {
      prev = {};
    }
    ctx.write(rel, `${JSON.stringify({ ...prev, ...enc.results }, null, 2)}\n`, was);
  }
  for (const f of present) ctx.move(`${dir}/${f}`, `${BACKUPS}/${dir}/${f}`);
  return true;
}

const readJsonAt = (p: string): Record<string, unknown> | undefined => {
  const t = readText(p);
  if (t === undefined) return undefined;
  try {
    const v = JSON.parse(t) as unknown;
    return isPlain(v) ? v : undefined;
  } catch {
    return undefined;
  }
};

/** The bodies with a feature tree in a 3D view (its old features.json, or a 3d.jsonl already there). */
function treedBodies(kb: string, dir: string): Set<string> {
  const out = new Set<string>();
  const feats = readJsonAt(join(kb, dir, "features.json"));
  for (const v of Object.values(feats ?? {})) if (isPlain(v) && v.kind === "body-tree" && typeof v.body === "string") out.add(v.body);
  const cur = readText(join(kb, dir, THREE_D_FILE));
  if (cur !== undefined) {
    try {
      for (const n of Object.values(decodeView3d(`${dir}/${THREE_D_FILE}`, cur).nodes)) if (n.kind === "body-tree" && typeof n.body === "string") out.add(n.body);
    } catch {
      /* noted by foldView */
    }
  }
  return out;
}

export const threeDAssemblyStep: V6Step = {
  id: "3d-assembly",
  decisions: ["Niulang 0226", "Q0011"],
  plan(ctx) {
    const { threeD, assembly } = findViewDirs(ctx.kb);
    for (const dir of threeD) {
      // A STEP in the view itself is one brought in from outside (source) → imported/; but one whose body got a feature
      // tree after night A (Import, Niulang D0049: its original is imported/<name>.imported.step) is that tree's built
      // output → derived/, and its tree keeps the body's title, links and built name (tracked: the sidecar is derived).
      const treed = treedBodies(ctx.kb, dir);
      const steps = list(join(ctx.kb, dir)).filter((n) => /\.(step|stp)$/i.test(n) && !isDir(join(ctx.kb, dir, n)));
      const builtOf = new Map<string, { name: string; title?: unknown; about?: unknown }>();
      for (const name of steps) {
        const side = readJsonAt(join(ctx.kb, dir, `${name}.json`));
        const body = typeof side?.id === "string" ? side.id : undefined;
        if (body && treed.has(body)) builtOf.set(body, { name, title: side?.title, about: side?.about });
      }
      foldView(ctx, dir, THREE_D_SOURCES, THREE_D_FILE, (n) => encode3d(n), (n) => {
        const b = n.kind === "body-tree" && typeof n.body === "string" ? builtOf.get(n.body) : undefined;
        if (!b || n.built !== undefined) return n;
        return { ...n, ...(typeof b.title === "string" ? { bodyTitle: b.title } : {}), ...(Array.isArray(b.about) && b.about.length ? { bodyAbout: b.about } : {}), built: b.name };
      });
      const builtNames = new Set([...builtOf.values()].map((b) => b.name));
      for (const name of list(join(ctx.kb, dir))) {
        if (/\.(step|stp)(\.json|\.mesh)?$/i.test(name) && !isDir(join(ctx.kb, dir, name))) {
          const step = name.replace(/\.(json|mesh)$/i, "");
          ctx.move(`${dir}/${name}`, `${dir}/${builtNames.has(step) ? DERIVED_DIR : IMPORTED_DIR}/${name}`);
        }
        if (name === "measurements.json") ctx.move(`${dir}/${name}`, `${dir}/${KNOWLEDGE_DIR}/${name}`);
      }
    }
    for (const dir of assembly) foldView(ctx, dir, ASSEMBLY_SOURCES, ASSEMBLY_VIEW_FILE, (n) => ({ text: encodeAssembly(n) }));
    // The cell's intent.json → its view's knowledge (an assembly's first; a part's otherwise).
    const cells = new Set([...threeD, ...assembly].map((d) => d.replace(/\/views\/(3d|assembly)$/, "")));
    for (const cell of cells) {
      const from = `${cell}/${KNOWLEDGE_DIR}/intent.json`;
      if (readText(join(ctx.kb, from)) === undefined) continue;
      const view = assembly.includes(`${cell}/${VIEWS_DIR}/assembly`) ? "assembly" : "3d";
      const to = `${cell}/${VIEWS_DIR}/${view}/${KNOWLEDGE_DIR}/intent.json`;
      if (readText(join(ctx.kb, to)) !== undefined) ctx.note(`${from}: ${to} is there already; left where it is`);
      else {
        ctx.move(from, to);
        ctx.prune(`${cell}/${KNOWLEDGE_DIR}`); // only folders with something in them (M5): goes if that left it empty
      }
    }
  },
};
