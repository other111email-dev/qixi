/**
 * Teardrops and stitching vias in the session (D0551): `layout.teardrops` and `layout.stitch`. The plan is made in a worker
 * (touchup-worker.ts) with the design check's rules, pours filled again round the new copper in the same change; the result
 * is one layout edit: a person's is done at once, an agent's is a proposal unless its person chose Auto (D0380).
 */
import { fileURLToPath } from "node:url";
import { type Layout, stitchSets, topCell } from "@zhinu/board";
import { type Actor, type Methods, type StitchParams, type TeardropParams, TOUCHUP_LIMITS, type TouchupResult } from "@zhinu/core";
import { type DrcEnv, ownRuleInputs } from "./drc-host.ts";
import type { JobRunner } from "./jobs.ts";
import type { LayoutEditor } from "./layout-edit.ts";
import { poursFilled, poursStale } from "./pour-state.ts";
import type { TouchupPlanned, TouchupRequest } from "./touchup-worker.ts";

export const TOUCHUP_WORKER = fileURLToPath(new URL("./touchup-worker.ts", import.meta.url));

type Method = "layout.teardrops" | "layout.stitch";
type Handlers = { [M in Method]: (params: Methods[M]["params"], client: { actor: Actor }) => Promise<Methods[M]["result"]> };

/** Refused before anything is worked out: lists far longer than any board needs. */
function limited(p: object): void {
  for (const [k, v] of Object.entries(p)) {
    if (!Array.isArray(v)) continue;
    if (k === "area" && v.length > TOUCHUP_LIMITS.corners) throw new Error(`The area has ${v.length} corners: ${TOUCHUP_LIMITS.corners} at most`);
    if (v.length > TOUCHUP_LIMITS.list) throw new Error(`${v.length} ${k}: ${TOUCHUP_LIMITS.list} at most in one go${k === "area" || k === "sets" ? "" : " (or name nets, or none for the whole board)"}`);
  }
}

const nm = (v: number) => Math.round(v * 1e6);
/** Only what was given, lengths in nm. */
function given<T extends object>(o: T, lengths: (keyof T)[]): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, lengths.includes(k as keyof T) ? nm(v as number) : v])) as Partial<T>;
}

function teardropRequest(p: TeardropParams): TouchupRequest {
  const { action, why: _w, lengthRatio, widthRatio, maxLength, maxWidth, widthFilter, curved, twoTracks, padsInZones, ...scope } = p;
  const settings = given({ lengthRatio, widthRatio, maxLength, maxWidth, widthFilter, curved, twoTracks, padsInZones }, ["maxLength", "maxWidth"]);
  return { what: action === "add" ? "teardrops" : "teardrops-off", options: { ...given(scope, []), settings: settings as NonNullable<Extract<TouchupRequest, { what: "teardrops" }>["options"]["settings"]> } };
}
function stitchRequest(p: StitchParams): TouchupRequest {
  if (p.action === "remove") return { what: "stitch-off", options: given({ sets: p.sets ?? (p.set ? [p.set] : undefined), nets: p.nets ?? (p.net ? [p.net] : undefined) }, []) as { sets?: string[]; nets?: string[] } };
  if (p.action === "again" && !p.set) throw new Error("Which set of stitching vias? Give its name (action: list shows them)");
  const { action, why: _w, sets: _s, nets: _n, area, set, ...rest } = p;
  return { what: "stitch", options: { ...(given(rest, ["pitch", "gap", "diameter", "drill"]) as object), ...(area ? { area: area.map((q) => ({ x: nm(q.x), y: nm(q.y) })) } : {}), ...(action === "again" ? { set: set! } : {}) } };
}

const setsOf = (db: Layout): NonNullable<TouchupResult["sets"]> => stitchSets(db).map((s) => ({ set: s.set, net: s.net, kind: s.kind, vias: s.vias.length, pitch: s.pitch / 1e6, diameter: s.diameter / 1e6, drill: s.drill / 1e6 }));

export function touchupHandlers(ed: LayoutEditor, env: () => DrcEnv, jobs: () => JobRunner): Handlers {
  const worker = () => jobs().worker({ name: "touchup", kind: "touchup", oneAtATime: true, command: process.execPath, args: ["--no-warnings", TOUCHUP_WORKER], cancelGraceMs: 1000 });
  const own = () => {
    const db = ed.layout();
    if (!db) throw new Error("The cell has no layout of its own yet: start one (/ place by schematic, or layout.start)");
    return db;
  };
  const run = async (plan: TouchupRequest, actor: Actor, label: string, why?: string): Promise<TouchupResult> => {
    const db = own(), e = env(), changed = ed.pin();
    const job = worker().request<TouchupPlanned>("touchup", { db, inputs: ownRuleInputs(e), plan, fresh: poursStale(db, e.designId) === false }, { by: actor.kind === "human" ? actor.id : actor.model, label, timeoutMs: 30 * 60_000 });
    const r = await job.done;
    const no = changed();
    if (no) throw new Error(`${no.text}: nothing was done. Do it again${no.cell ? " in the cell it was for" : ""}`);
    const base = { made: r.made, removed: r.removed, ...(r.set ? { set: r.set } : {}) };
    if (!r.ops.length) return { ...base, rev: ed.rev(), text: r.text };
    // Known before it is saved: these pours' copper is that of the layout as it is then.
    const current = new Set(r.current);
    const res = ed.edit(r.ops, actor, why ?? r.text, false, (made) => poursFilled(e.designId, made, (topCell(made).zones ?? []).flatMap((z, i) => (z.id && current.has(z.id) ? [i] : []))));
    const { before, after, more } = r.errors;
    return {
      ...base, rev: res.rev, ...(res.proposal ? { proposal: res.proposal } : {}), ...(res.kept ? { kept: true } : {}), errors: { before, after },
      text: [
        r.text, ...r.failed,
        more.length ? `The design check finds ${after} error${after === 1 ? "" : "s"} with it, ${before} before. New: ${more.join("; ")}.` : `The design check finds nothing new (${after} error${after === 1 ? "" : "s"}, ${before} before).`,
        res.proposal ? `Proposed as one change (${res.proposal}): Ctrl+Enter keeps it, Ctrl+⌫ drops it; or decide_placement / layout.decide.` : res.kept ? "Kept as made (Agent changes: Auto): AI-made, unverified until a person checks it; layout_undo takes it back." : "One undo step.",
      ].join("\n"),
    };
  };
  return {
    "layout.teardrops": async (p, c) => {
      limited(p);
      return run(teardropRequest(p), c.actor, p.action === "add" ? "teardrops" : "teardrops off", p.why);
    },
    "layout.stitch": async (p, c) => {
      limited(p);
      if (p.action !== "list") return run(stitchRequest(p), c.actor, p.action === "remove" ? "stitching vias off" : "stitching vias", p.why);
      const sets = setsOf(own());
      return { rev: ed.get().rev, made: 0, removed: 0, sets, text: sets.length ? sets.map((s) => `"${s.set}": ${s.vias} ${s.net} vias (${s.diameter} mm, ${s.drill} mm hole), ${s.kind === "grid" ? "a grid" : s.kind === "track" ? "a fence beside tracks" : "along a pour's edge"}, ${s.pitch} mm apart.`).join("\n") : "No stitching vias on the board." };
    },
  };
}

/** Session methods that change the design (D0069). */
export const TOUCHUP_CAPABILITIES = ["layout.teardrops", "layout.stitch"];
