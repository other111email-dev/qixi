/**
 * The worker for teardrops and stitching vias (D0551): plans them, fills the pours again round them and runs the design
 * check before and after, in a process of its own so the session stays free and Stop can end it. The Qixi worker line
 * protocol (`qixi-worker/1`), as pour-worker.ts.
 *
 * Request "touchup": { db, inputs: RuleInputs, plan: TouchupRequest, fresh? } → TouchupPlanned.
 */
import { createInterface } from "node:readline";
import { applyPlaceOps, type Layout, type LayoutCommand, type LayoutVia, type LayoutZone, migrateLayout, type PlaceOp, poly, pourHigher, refillOps, resolveRules, type RuleInputs, type RuleSet, runDrc, type StitchOptions, stitchPlan, stitchRemoval, type TeardropOptions, teardropPlan, teardropRemoval, type TouchupPlan, topCell, zoneLayers } from "@zhinu/board";

export type TouchupRequest =
  | { what: "teardrops"; options: TeardropOptions }
  | { what: "teardrops-off"; options: TeardropOptions }
  | { what: "stitch"; options: StitchOptions }
  | { what: "stitch-off"; options: { sets?: string[]; nets?: string[] } };

export interface TouchupPlanned {
  ops: PlaceOp[];
  text: string;
  made: number;
  removed: number;
  set?: string;
  /** Pours whose copper is right for the board with this, by id: filled for it, or up to date before and not concerned. */
  current: string[];
  /** Pours that couldn't be filled again, in words. */
  failed: string[];
  errors: { before: number; after: number; more: string[] };
}

/** The copper these commands put on or take off: where, on which net, and on which layer (none: a via, on all). */
function touched(ops: LayoutCommand[], was: Layout): { net: string | null; box: poly.Box; layer?: string }[] {
  const { zones = [], vias = [] } = topCell(was), out: ReturnType<typeof touched> = [];
  const via = (v: LayoutVia | undefined) => v && out.push({ net: v.net, box: { x0: v.at.x - v.diameter, y0: v.at.y - v.diameter, x1: v.at.x + v.diameter, y1: v.at.y + v.diameter } });
  const drop = (z: LayoutZone | undefined) => z?.outline && out.push({ net: z.net, box: poly.bbox(z.outline), layer: z.layers[0]! });
  // Places are those of the list as it was: a plan takes off before it puts on, zones last first; sets of vias shift.
  let left = vias;
  for (const c of ops) {
    if (c.op === "add_zone") drop(c.zone);
    else if (c.op === "remove_zone") drop(zones[c.index]);
    else if (c.op === "add_vias") c.vias.forEach(via);
    else if (c.op === "remove_vias") {
      const off = new Set(c.indices);
      c.indices.forEach((i) => via(left[i]));
      left = left.filter((_, i) => !off.has(i));
    }
  }
  return out;
}

type Filled = ReturnType<typeof refillOps>;

/** `fresh`: the pours' copper is that of the layout as it is. */
export function planTouchup(db: Layout, rules: RuleSet, r: TouchupRequest, fresh = false): TouchupPlanned {
  const p = { by: "touch-up", origin: "ai" as const, at: "" };
  // Filling takes the longest by far (half a minute for a board poured on both sides): old pours are filled first, then
  // only those the new copper concerns.
  const early: Filled = fresh ? { ops: [], failed: [], asked: [], filled: (topCell(db).zones ?? []).flatMap((z) => (!z.keepout && !z.teardrop && z.fills.length && (z.outline?.length ?? 0) >= 3 && z.id ? [z.id] : [])) } : refillOps(db, [], rules, (d) => d);
  const now = early.ops.length ? applyPlaceOps(db, early.ops, p, { rules }).db : db;
  const plan: TouchupPlan & { set?: string; net?: string } = r.what === "teardrops" ? teardropPlan(now, rules, r.options) : r.what === "teardrops-off" ? teardropRemoval(now, r.options) : r.what === "stitch" ? stitchPlan(now, rules, { ...r.options, filled: true }) : stitchRemoval(now, r.options);
  const base = { text: plan.text, made: plan.made, removed: plan.removed, ...(plan.set ? { set: plan.set } : {}) };
  if (!plan.ops.length) return { ...base, ops: [], failed: [], current: [], errors: { before: 0, after: 0, more: [] } };
  const ops: PlaceOp[] = plan.ops.map((command) => ({ op: "command", command }));
  const reach = Math.max(500_000, ...rules.rules.filter((x) => x.constraint === "clearance" || x.constraint === "hole_clearance").map((x) => x.min ?? 0), ...(topCell(now).zones ?? []).map((z) => z.clearance ?? 0)) * 2;
  const copper = touched(plan.ops, now);
  const apply = (d: Layout, o: PlaceOp[]) => applyPlaceOps(d, o, p, { rules }).db;
  let refill: Filled = refillOps(now, ops, rules, apply, (z, after) => {
    if (!z.fills.length) return z.net === plan.net; // a pour that was never filled and has vias in it now
    // Whether its copper has to make room for this, or may take the room back.
    if (!z.outline?.length) return false;
    const box = poly.bbox(z.outline), layers = zoneLayers(after, z);
    return copper.some((c) => c.net !== z.net && (!c.layer || layers.includes(c.layer)) && poly.boxesTouch(box, c.box, reach));
  });
  // Pours below one whose copper came out different, or joined through it, look at that copper: those too, till none is left.
  for (let last = refill; last.ops.length; ) {
    const asked = new Set(refill.asked), changed = new Set(last.ops.flatMap((o) => (o.op === "command" && o.command.op === "set_zone" ? [o.command.zone.id] : [])));
    last = refillOps(now, [...ops, ...refill.ops], rules, apply, (z, after) => {
      if (!z.fills.length || !z.outline?.length || (z.id && asked.has(z.id))) return false;
      const all = topCell(after).zones ?? [], i = all.indexOf(z), box = poly.bbox(z.outline), layers = zoneLayers(after, z);
      return all.some((o, k) => k !== i && changed.has(o.id) && !!o.outline && (o.net === z.net || pourHigher(o, k, z, i)) && zoneLayers(after, o).some((l) => layers.includes(l)) && poly.boxesTouch(box, poly.bbox(o.outline), reach));
    });
    refill = { ops: [...refill.ops, ...last.ops], failed: [...refill.failed, ...last.failed], asked: [...refill.asked, ...last.asked], filled: [...refill.filled, ...last.filled] };
  }
  const all = [...ops, ...refill.ops];
  const asked = new Set(refill.asked), current = [...new Set([...early.filled.filter((id) => !asked.has(id)), ...refill.filled])];
  const errors = (d: Layout) => runDrc(d, rules).findings.filter((f) => f.severity === "error");
  const before = errors(now), after = errors(applyPlaceOps(now, all, p, { rules }).db);
  const count = new Map<string, number>();
  for (const f of before) count.set(f.message, (count.get(f.message) ?? 0) + 1);
  const more = after.filter((f) => {
    const n = count.get(f.message) ?? 0;
    count.set(f.message, n - 1);
    return n <= 0;
  });
  return { ...base, ops: [...early.ops, ...all], failed: [...new Set([...early.failed, ...refill.failed])], current, errors: { before: before.length, after: after.length, more: more.slice(0, 5).map((f) => f.message) } };
}

if (import.meta.main) {
  const send = (msg: unknown) => process.stdout.write(`${JSON.stringify(msg)}\n`);
  send({ type: "ready", protocol: "qixi-worker/1", title: "Zhinü touch-ups", lines: ["teardrops (after KiCad's) and stitching vias (D0551)"] });
  const rl = createInterface({ input: process.stdin });
  rl.on("line", (line) => {
    let msg: { type: string; id?: string; method?: string; params?: unknown };
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (msg.type === "stop" || msg.type === "cancel") process.exit(0); // nothing half done is worth keeping
    if (msg.type !== "request" || !msg.id) return;
    const id = msg.id;
    try {
      if (msg.method !== "touchup") throw new Error(`The touch-up worker doesn't know "${msg.method}"`);
      const p = msg.params as { db: unknown; inputs: RuleInputs; plan: TouchupRequest; fresh?: boolean };
      const db = migrateLayout(p.db);
      send({ type: "result", id, result: planTouchup(db, resolveRules(db, p.inputs), p.plan, p.fresh) });
    } catch (e) {
      send({ type: "error", id, message: (e as Error).message });
    }
  });
  rl.on("close", () => process.exit(0));
}
