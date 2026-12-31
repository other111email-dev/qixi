/**
 * The worker for teardrops and stitching vias (D0551): plans them, fills the pours again round them and runs the design
 * check before and after, in a process of its own so the session stays free and Stop can end it. The Qixi worker line
 * protocol (`qixi-worker/1`), as pour-worker.ts.
 *
 * Request "touchup": { db, inputs: RuleInputs, plan: TouchupRequest, fresh? } → TouchupPlanned.
 */
import { createInterface } from "node:readline";
import { applyPlaceOps, type Layout, type LayoutCommand, type LayoutZone, migrateLayout, type PlaceOp, poly, refillOps, resolveRules, type RuleInputs, type RuleSet, runDrc, type StitchOptions, stitchPlan, stitchRemoval, type TeardropOptions, teardropPlan, teardropRemoval, type TouchupPlan, topCell, zoneLayers } from "@zhinu/board";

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
  /** Pours that couldn't be filled again, in words. */
  failed: string[];
  errors: { before: number; after: number; more: string[] };
}

/** Whether `z`'s copper has to make room for (or may take back) this teardrop or via. */
function concerns(z: LayoutZone, layers: string[], c: LayoutCommand, was: Layout, reach: number): boolean {
  const top = topCell(was);
  const drop = c.op === "add_zone" ? c.zone : c.op === "remove_zone" ? top.zones?.[c.index] : undefined;
  const via = c.op === "add_via" ? c.via : c.op === "remove_via" ? top.vias?.[c.index] : undefined;
  const what = drop?.outline ? { net: drop.net, box: poly.bbox(drop.outline) } : via ? { net: via.net, box: { x0: via.at.x - via.diameter, y0: via.at.y - via.diameter, x1: via.at.x + via.diameter, y1: via.at.y + via.diameter } } : undefined;
  if (!what || what.net === z.net || !z.outline?.length || (drop && !layers.includes(drop.layers[0]!))) return false;
  return poly.boxesTouch(poly.bbox(z.outline), what.box, reach);
}

/** `fresh`: the pours' copper is that of the layout as it is. */
export function planTouchup(db: Layout, rules: RuleSet, r: TouchupRequest, fresh = false): TouchupPlanned {
  const p = { by: "touch-up", origin: "ai" as const, at: "" };
  // Filling takes the longest by far (half a minute for a board poured on both sides): old pours are filled first, then
  // only those the new copper concerns.
  const early = fresh ? { ops: [], failed: [] } : refillOps(db, [], rules, (d) => d);
  const now = early.ops.length ? applyPlaceOps(db, early.ops, p, { rules }).db : db;
  const plan: TouchupPlan & { set?: string; net?: string } = r.what === "teardrops" ? teardropPlan(now, rules, r.options) : r.what === "teardrops-off" ? teardropRemoval(now, r.options) : r.what === "stitch" ? stitchPlan(now, rules, { ...r.options, filled: true }) : stitchRemoval(now, r.options);
  const base = { text: plan.text, made: plan.made, removed: plan.removed, ...(plan.set ? { set: plan.set } : {}) };
  if (!plan.ops.length) return { ...base, ops: [], failed: [], errors: { before: 0, after: 0, more: [] } };
  const ops: PlaceOp[] = plan.ops.map((command) => ({ op: "command", command }));
  const reach = Math.max(500_000, ...rules.rules.filter((x) => x.constraint === "clearance" || x.constraint === "hole_clearance").map((x) => x.min ?? 0), ...(topCell(now).zones ?? []).map((z) => z.clearance ?? 0)) * 2;
  const refill = refillOps(now, ops, rules, (d, o) => applyPlaceOps(d, o, p, { rules }).db, (z, after) => {
    if (!z.fills.length) return z.net === plan.net; // a pour that was never filled and has vias in it now
    return plan.ops.some((c) => concerns(z, zoneLayers(after, z), c, now, reach));
  });
  const all = [...ops, ...refill.ops];
  const errors = (d: Layout) => runDrc(d, rules).findings.filter((f) => f.severity === "error");
  const before = errors(now), after = errors(applyPlaceOps(now, all, p, { rules }).db);
  const count = new Map<string, number>();
  for (const f of before) count.set(f.message, (count.get(f.message) ?? 0) + 1);
  const more = after.filter((f) => {
    const n = count.get(f.message) ?? 0;
    count.set(f.message, n - 1);
    return n <= 0;
  });
  return { ...base, ops: [...early.ops, ...all], failed: [...new Set([...early.failed, ...refill.failed])], errors: { before: before.length, after: after.length, more: more.slice(0, 5).map((f) => f.message) } };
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
