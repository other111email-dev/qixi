/** What "Make it real" (D0540, core make-real.ts) is judged by, read from the open cell's files. Writes nothing. */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { instanceBox, type Layout, lvsPcb, outlineBox, routeItems, topCell, unroutedNets } from "@zhinu/board";
import { type DrcRunResult, fabKinds, type RealFacts, sketchParts, type WiringView } from "@zhinu/core";
import { cellIndex } from "@zhinu/kb-host";
import { exportsDirOf } from "./cell-views.ts";
import { type DrcEnv, drcLayout, readWaivers } from "./drc-host.ts";
import { itemDir } from "./workspace.ts";

const time = (path: string): number => {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return 0;
  }
};
const names = (dir: string): string[] => {
  try {
    return readdirSync(dir).filter((x) => !x.startsWith("."));
  } catch {
    return [];
  }
};
const MAX = 16 * 1024 * 1024;

/** Assemblies of the knowledge base that hold the cell `id` beside another part. */
export function assembliesWith(kb: string, id: string): RealFacts["inCase"] {
  return cellIndex(kb).flatMap((c) => {
    const file = join(kb, c.dir, "views", "assembly", "assembly.jsonl");
    let text: string;
    try {
      if (statSync(file).size > MAX) return [];
      text = readFileSync(file, "utf8");
    } catch {
      return [];
    }
    const held = text.split("\n").flatMap((line) => {
      try {
        const x = JSON.parse(line) as { kind?: unknown; cell?: unknown } | null;
        return x?.kind === "instance" && typeof x.cell === "string" ? [x.cell] : [];
      } catch {
        return [];
      }
    });
    const others = held.filter((x) => x !== id).length;
    return held.includes(id) && others ? [{ id: c.id, name: c.title ?? c.id, others }] : [];
  });
}

type Nets = Parameters<typeof lvsPcb>[1];
/** The last comparisons: seconds on a big board, and asked after every edit. */
const kept = new Map<string, { of: string; found: ReturnType<typeof lvsPcb>["findings"] }>();
function compared(id: string, db: Layout, files: string[], nets: Nets) {
  // The files' times, and what was read besides them: a footprint that came from a library since, and the pours' fills
  // (derived/fills.json), which a refill changes while layout.jsonl stays as it is.
  const of = createHash("sha1").update(JSON.stringify([files.map((f) => [f, time(f)]), db.cells.map((c) => [c.name, c.shapes.length, c.pads, c.zones?.map((z) => z.fills)]), nets])).digest("hex");
  const had = kept.get(id);
  if (had?.of === of && files.length && files.every((f) => time(f))) return had.found;
  const found = lvsPcb(db, nets).findings;
  kept.delete(id);
  kept.set(id, { of, found });
  if (kept.size > 4) kept.delete(kept.keys().next().value!);
  return found;
}

export async function realFacts(o: { env: DrcEnv; kb?: string; wiring?: WiringView; drc?: DrcRunResult }): Promise<RealFacts> {
  const { env, wiring: w, drc } = o, parts = env.project ? sketchParts(env.project) : [];
  const facts: RealFacts = {
    ...(w?.kept ? { breadboard: { danger: w.danger ?? [], differs: w.differs ?? [], left: w.left ?? [] } } : {}),
    parts: { count: parts.length, none: parts.filter((p) => !p.footprint).map((p) => p.ref), lost: env.footprint ? parts.filter((p) => p.footprint && !env.footprint!(p.footprint)).map((p) => p.ref) : [] },
    inCase: [],
  };
  const at = await drcLayout(env).catch(() => undefined);
  if (at) {
    // A part whose footprint wasn't there when the board was started stands on it as a placeholder without pads (kicad-io pcb-writer.ts).
    const own = topCell(at.db).instances.filter((i) => !i.cell.startsWith("Zhinu_Starter:")), on = new Set(own.map((i) => i.name)), box = outlineBox(at.db);
    // A connector may hang over the edge: only what doesn't touch the outline's box is still beside it.
    const ours = new Set(parts.map((p) => p.ref)); // a logo or a mark may stand anywhere
    const beside = own.filter((i) => ours.has(i.name)).filter((i) => {
      const b = instanceBox(at.db, i);
      return !!box && !!b && (b.x1 < box.x0 || b.x0 > box.x1 || b.y1 < box.y0 || b.y0 > box.y1);
    }).map((i) => i.name);
    facts.layout = at.from === "board" ? { foreign: true, missing: [], beside: [], unrouted: [] } : { missing: parts.filter((p) => !on.has(p.ref)).map((p) => p.ref), beside, unrouted: env.netlist ? [] : [...unroutedNets(routeItems(at.db)).keys()] };
    // By the copper against the schematic as it is now: the board's own names of its nets stay as they were when it is rewired.
    if (at.from !== "board" && env.netlist) {
      let waived: Set<string>;
      try {
        waived = new Set(readWaivers(env.folder).filter((w) => w.status === "kept").map((w) => w.finding)); // as Check: a person said these are fine
      } catch {
        waived = new Set(); // a file this Qixi can't read: Check says so
      }
      const found = compared(env.designId, at.db, at.files, env.netlist.nets).filter((f) => !waived.has(f.id)), names = (check: string) => [...new Set(found.filter((f) => f.check === check).map((f) => f.id.slice(f.id.indexOf(":") + 1)))]; // nets joined in two places are said once
      facts.layout.unrouted = names("lvs_open");
      facts.layout.shorts = names("lvs_short").map((x) => x.replaceAll("|", " and "));
    }
    const changed = Math.max(0, ...at.files.map(time));
    if (drc) facts.check = { errors: drc.report.errors, warnings: drc.report.warnings, ...(drc.partial || !drc.lvs ? { partial: true } : {}), old: Date.parse(drc.ranAt) < Math.max(changed, env.folder ? time(join(env.folder, "schematic.jsonl")) : 0) };
    if (env.folder) {
      const written = ["jlc", "fab"].flatMap((d) => {
        const dir = exportsDirOf(env.folder!, d), files = names(dir);
        const made = fabKinds(files).filter((k) => k.label === "Gerbers" || k.label === "Archive").flatMap((k) => k.files);
        return made.length ? [Math.max(...made.map((f) => time(join(dir, f))))] : [];
      });
      if (written.length) facts.fab = { old: Math.max(...written) < changed };
    }
  }
  if (o.kb && env.folder) {
    const dir = itemDir(env.folder), me = cellIndex(o.kb).find((c) => join(o.kb!, c.dir) === dir);
    if (me) facts.inCase = assembliesWith(o.kb, me.id);
  }
  return facts;
}
