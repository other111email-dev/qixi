/**
 * Copper pours in the session (D0286, D0287): `layout.pour.fill` (Refill, B) fills the open design's zones
 * with @zhinu/board's pour.ts and keeps the fills through the layout editor as one undo step;
 * `layout.pour.list` says what zones there are, with their settings in mm. Drawing a zone and changing its
 * settings are `layout.edit` ops (add_zone / set_zone / remove_zone), so agents' outlines are proposals
 * like any other edit, while a refill is applied directly (it follows from what is there).
 *
 * Rules: the same as the DRC's (drc-host.ts: the technology, `.kicad_pro` / `.kicad_dru` beside the board or
 * in `<design>/layout/`, the knowledge rules), so a refilled board passes our own check.
 */
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { type Layout, type LayoutZone, type PlaceOp, poly, type PourReport, topCell, zoneFill, zoneLayers } from "@zhinu/board";
import type { Actor, Methods, PourZoneInfo } from "@zhinu/core";
import { drcLayout, drcRuleInputs, type DrcEnv } from "./drc-host.ts";
import type { JobRunner } from "./jobs.ts";
import type { LayoutEditor } from "./layout-edit.ts";

export const POUR_WORKER = fileURLToPath(new URL("./pour-worker.ts", import.meta.url));

/** What the fills were computed from (zones' settings and outlines, copper, holes, edges) and the fills it gave, per design: after an Undo the old fills are back. */
const filledFrom = new Map<string, string>();
/** Per design, the zones the last refill couldn't fill: they keep an older fill, however fresh the rest is. */
const notFilled = new Map<string, Set<string>>();
const zoneKey = (z: LayoutZone | undefined, index: number): string => z?.id ?? `#${index}`;

const prints = new WeakMap<Layout, string>();
function fingerprint(db: Layout): string {
  let p = prints.get(db);
  if (p === undefined) prints.set(db, (p = print(db)));
  return p;
}
function print(db: Layout): string {
  const top = topCell(db);
  const h = createHash("sha1");
  h.update(JSON.stringify({ shapes: top.shapes, instances: top.instances, vias: top.vias ?? [], zones: (top.zones ?? []).map((z) => ({ ...z, filled: undefined })) }));
  return h.digest("hex");
}

/** Whether the fills are older than the layout; undefined when it isn't known (none, or not filled since it was opened). */
export function poursStale(db: Layout | undefined, designId: string | undefined): boolean | undefined {
  const fp = designId ? filledFrom.get(designId) : undefined;
  if (!db || fp === undefined || !(topCell(db).zones ?? []).some((z) => z.fills.length)) return undefined;
  const old = notFilled.get(designId!);
  return fp !== fingerprint(db) || (topCell(db).zones ?? []).some((z, i) => z.fills.length > 0 && !!old?.has(zoneKey(z, i)));
}

export function pourZones(db: Layout, designId?: string): { zones: PourZoneInfo[]; text: string; unit: "mm" | "µm" } {
  const ic = db.technology.kind === "ic";
  const unitNm = ic ? 1e3 : 1e6;
  const u = (nm: number | undefined) => (nm === undefined ? undefined : +(nm / unitNm).toFixed(4));
  const fp = designId ? filledFrom.get(designId) : undefined;
  const fresh = fp !== undefined ? fp === fingerprint(db) : undefined;
  const zones: PourZoneInfo[] = (topCell(db).zones ?? []).map((z: LayoutZone, index) => {
    const layers = zoneLayers(db, z);
    const area: Record<string, number> = {};
    for (const l of layers) {
      const a = poly.area(zoneFill(z, l));
      if (a) area[l] = +(a / (unitNm * unitNm)).toFixed(3);
    }
    return {
      index, ...(z.name ? { name: z.name } : {}), net: z.net, layers: z.layers, keepout: !!z.keepout,
      fillable: !!z.outline && z.outline.length >= 3 && !z.keepout, filled: z.fills.length > 0, area, priority: z.priority ?? 0,
      ...(z.clearance !== undefined ? { clearance: u(z.clearance)! } : {}), ...(z.minWidth !== undefined ? { minWidth: u(z.minWidth)! } : {}),
      ...(z.connect ? { connect: z.connect } : {}), ...(z.thermalGap !== undefined ? { thermalGap: u(z.thermalGap)! } : {}),
      ...(z.spokeWidth !== undefined ? { spokeWidth: u(z.spokeWidth)! } : {}), ...(z.islands ? { islands: z.islands } : {}), ...(z.fillMode ? { fillMode: z.fillMode } : {}),
      ...((fresh === false || (designId && notFilled.get(designId)?.has(zoneKey(z, index)))) && z.fills.length ? { stale: true } : {}),
    };
  });
  const unit = ic ? "µm" : "mm";
  const text = zones.length
    ? zones.map((z) => z.keepout
      ? `Keep-out ${z.index + 1}${z.name ? ` "${z.name}"` : ""} on ${z.layers.join(", ")}.`
      : `Zone ${z.index + 1}${z.name ? ` "${z.name}"` : ""} (${z.net ?? "no net"}) on ${z.layers.join(", ")}: ${z.filled ? Object.entries(z.area).map(([l, a]) => `${a} ${unit}² on ${l}`).join(", ") : "not filled"}${z.stale ? " (out of date: refill)" : ""}; priority ${z.priority}, clearance ${z.clearance ?? (ic ? "rules" : "0.5 (default)")}, min width ${z.minWidth ?? (ic ? "0" : "0.25 (default)")}, ${z.connect ?? "thermal"} pads${z.fillable ? "" : "; no outline kept (imported fill only): can't refill"}.`).join("\n")
    : "No zones. Draw one with the Polygon tool and fill rules (Z), or the add_pour tool.";
  return { zones, text, unit };
}

type PourMethod = "layout.pour.fill" | "layout.pour.list";
type Handlers = { [M in PourMethod]: (params: Methods[M]["params"], client: { actor: Actor }) => Promise<Methods[M]["result"]> | Methods[M]["result"] };

export function pourHandlers(ed: LayoutEditor, env: () => DrcEnv, jobs: () => JobRunner): Handlers {
  const worker = () => jobs().worker({ name: "pour", kind: "refill", command: process.execPath, args: ["--no-warnings", POUR_WORKER], cancelGraceMs: 1000 });
  // One fill at a time: a second request (Shift+B while the refill after a settings change is still running)
  // waits for the first and then fills what is there, instead of failing with "the layout changed" because the
  // first one's fills landed meanwhile (batch-12 merge: seen in pour.spec once fills took seconds).
  let queue: Promise<unknown> = Promise.resolve();
  const oneAtATime = <T>(f: () => Promise<T>): Promise<T> => {
    const run = queue.then(f);
    queue = run.catch(() => undefined);
    return run;
  };
  return {
    "layout.pour.fill": ({ zones }, client) => oneAtATime(async () => {
      const db = ed.layout();
      if (!db) throw new Error("The cell has no layout of its own yet: start one (/ place by schematic, or layout.start)");
      const e = env();
      const { dir, files } = await drcLayout(e);
      const inputs = drcRuleInputs(e, dir, files);
      // In the worker (the session stays free; Stop in the jobs list ends it). The layout may change while it
      // fills: the fills are kept only if it hasn't.
      const rev = ed.get().rev;
      const job = worker().request<PourReport>("fill", { db, inputs, ...(zones?.length ? { zones } : {}) }, { by: client.actor.kind === "human" ? client.actor.id : client.actor.model, label: `refill ${zones?.length ? zones.map((z) => `zone ${z + 1}`).join(", ") : "pours"}`, timeoutMs: 30 * 60_000 });
      const r = await job.done;
      if (ed.get().rev !== rev) throw new Error("The layout changed while the pours were filling: refill again (Shift+B)");
      const before = topCell(db).zones ?? [];
      const after = topCell(r.db).zones ?? [];
      const filled = new Set(r.zones.map((z) => z.index)); // the worker sends copies, so the others are told by their report
      const ops: PlaceOp[] = after.flatMap((z, index) => (!filled.has(index) ? [] : [{ op: "command" as const, command: { op: "set_zone" as const, cell: db.top, index, zone: z } }]));
      const res = ops.length ? ed.applyDerived(ops, client.actor, `Refill ${r.zones.length ? [...new Set(r.zones.map((x) => x.index + 1))].map((n) => `zone ${n}`).join(", ") : "zones"}`) : { rev: ed.get().rev };
      const now = ed.layout();
      if (now) filledFrom.set(e.designId, fingerprint(now));
      // Filled now: no longer among those that couldn't be.
      const old = notFilled.get(e.designId) ?? new Set<string>(), couldnt = new Set(r.failed.map((f) => f.index));
      before.forEach((z, i) => {
        if (couldnt.has(i)) old.add(zoneKey(z, i));
        else if (!zones?.length || zones.includes(i)) old.delete(zoneKey(z, i));
      });
      notFilled.set(e.designId, old);
      const unitNm = db.technology.kind === "ic" ? 1e3 : 1e6;
      return {
        rev: res.rev, text: r.text, ms: r.ms, skipped: r.skipped, failed: r.failed, notes: r.notes,
        zones: r.zones.map((z) => ({ index: z.index, ...(z.name ? { name: z.name } : {}), net: z.net, layer: z.layer, areaMm2: +(z.area / (unitNm * unitNm)).toFixed(3), pieces: z.pieces, islandsRemoved: z.islandsRemoved, islandsKept: z.islandsKept, thermalPads: z.thermalPads, spokes: z.spokes, spokesDropped: z.spokesDropped })),
      };
    }),
    "layout.pour.list": () => {
      const db = ed.layout();
      if (!db) return { zones: [], text: "The cell has no layout of its own yet.", unit: "mm" as const };
      return pourZones(db, ed.get().designId);
    },
  };
}

/** Session methods that change the design (D0069). */
export const POUR_CAPABILITIES = ["layout.pour.fill"];
