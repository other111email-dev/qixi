/**
 * Routing on the open design's own board (D0281–D0285): the `layout.route.*` session methods. The routing
 * itself is portable code in @zhinu/board (route.ts, specctra.ts); here: which board and rules, the
 * autorouter as a job in its own process (route-worker.ts, D0251/D0252, Stop through jobs.cancel), its
 * result as a proposal on the layout editor (D0041), the DSN/SES files and Freerouting as a separate
 * program (ZHINU_FREEROUTING; GPL-3, so only ever run, never linked: D0010, D0284).
 *
 * Rules: the same as the DRC's (drc-host.ts drcRuleInputs: the KiCad project beside the board, the
 * technology, knowledge rules), so what the router draws is what the check accepts.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type AutorouteResult, type Layout, refillOps, netRouteRules, type NetMap, type PlaceOp, planRoute, readSes, resolveRules, type RouteItem, routeItems, type RuleInputs, type RuleSet, runDrc, unrouteOps, writeDsn, applyPlaceOps, isPlane, topCell,
} from "@zhinu/board";
import type { Actor, AutorouteSummary, Methods } from "@zhinu/core";
import { type DrcEnv, drcLayout, drcRuleInputs } from "./drc-host.ts";
import type { JobRunner } from "./jobs.ts";
import type { LayoutEditor } from "./layout-edit.ts";
import { exportsDirOf } from "./cell-views.ts";
import { poursFilled } from "./pour-state.ts";
import { relKey } from "@zhinu/kb-host";

export const ROUTE_WORKER = fileURLToPath(new URL("./route-worker.ts", import.meta.url));

export interface RouteHostDeps {
  layout: LayoutEditor;
  env: () => DrcEnv;
  jobs: () => JobRunner;
  /** The design's folder (for exports/ and reading a .ses); undefined without a workspace. */
  folder: () => string | undefined;
}

const who = (a: Actor) => (a.kind === "human" ? a.id : a.model);

interface Cached {
  key: string;
  db: Layout;
  inputs: RuleInputs;
  rules: RuleSet;
  items?: RouteItem[];
  maps: Map<string, NetMap>;
}

type RouteMethod = Extract<keyof Methods, `layout.route.${string}`>;
type Handlers = { [M in RouteMethod]: (params: Methods[M]["params"], client: { actor: Actor }) => Promise<Methods[M]["result"]> | Methods[M]["result"] };

export function routeHandlers(d: RouteHostDeps): Handlers {
  let cache: Cached | undefined;
  /** The board and its rules, cached while the board doesn't change (the Path tool asks on every mouse move). */
  const current = async (): Promise<Cached> => {
    const db = d.layout.layout();
    if (!db) throw new Error("The cell has no layout of its own yet: start one (in the layout view: place by schematic, or / start from the board), then route");
    const env = d.env();
    const key = `${env.designId}#${d.layout.rev()}`;
    if (cache?.key === key) return cache;
    const { dir, files } = await drcLayout(env);
    const inputs = drcRuleInputs(env, dir, files);
    cache = { key, db, inputs, rules: resolveRules(db, inputs), maps: new Map() };
    return cache;
  };
  const worker = () => d.jobs().worker({ name: "router", kind: "autoroute", oneAtATime: true, command: process.execPath, args: ["--no-warnings", ROUTE_WORKER], cancelGraceMs: 3000 });

  /** A route takes minutes: it is proposed on the cell it was made for, or not at all. Its own layout may change meanwhile (D0318). */
  const sameCell = (now: ReturnType<LayoutEditor["pin"]>) => {
    if (now()?.cell) throw new Error("Another cell is open now: the route wasn't proposed. Route again in the cell it was for");
  };

  /** The ops as a proposal, with our DRC on the result (so the person sees whether it's clean before keeping it). */
  const propose = (c: Cached, ops: PlaceOp[], actor: Actor, why: string, stack = false) => {
    if (!ops.length) return { drc: undefined, proposal: undefined, kept: false, replaced: undefined, note: undefined, pours: "" };
    const p = { by: who(actor), origin: actor.kind === "human" ? "human" as const : "ai" as const, at: new Date().toISOString() };
    // Planes and filled pours refilled round the new copper, as part of the proposal (D0323).
    const refill = refillOps(c.db, ops, c.rules, (db, o) => applyPlaceOps(db, o, p, { rules: c.rules }).db);
    ops = [...ops, ...refill.ops];
    const after = applyPlaceOps(c.db, ops, p, { rules: c.rules }).db;
    // Kept as it is, the board has these fills: current, unless something else changes before.
    const zones = topCell(after).zones ?? [], was = topCell(c.db).zones ?? [];
    if (!refill.failed.length) poursFilled(d.env().designId, after, zones.flatMap((z, i) => (!z.keepout && z.net && (z.outline?.length ?? 0) >= 3 && (was[i]?.fills.length || isPlane(after, z)) ? [i] : [])));
    const rep = runDrc(after, c.rules);
    const errors = rep.findings.filter((f) => f.severity === "error");
    const byCheck: Record<string, number> = {};
    for (const f of errors) byCheck[f.check] = (byCheck[f.check] ?? 0) + 1;
    // An agent in Auto: kept as made (D0407); otherwise a proposal.
    const r = d.layout.proposeWhole(ops, actor, why, { stack });
    // The editor's words on replacing or stacking on pending routes of the same nets (D0318).
    const note = r.text.split("\n").find((l) => /^It (replaces|stacks on)/.test(l));
    return { proposal: r.proposal, kept: !!r.kept, replaced: r.replaced, note, pours: refill.failed.join("\n"), drc: { errors: errors.length, unconnected: rep.counts.unconnected_items ?? 0, byCheck } };
  };

  return {
    "layout.route.rules": async ({ net, layer }) => {
      const c = await current();
      const r = netRouteRules(c.rules, net ?? null, layer);
      return { net: net ?? null, ...(layer ? { layer } : {}), width: r.width, clearance: r.clearance, ...(c.db.technology.kind !== "ic" ? { via: r.via } : {}), text: r.text };
    },
    "layout.route.plan": async ({ net, layer, from, to, width }) => {
      const c = await current();
      c.items ??= routeItems(c.db);
      return planRoute(c.db, c.rules, { net, layer, from, to, ...(width ? { width } : {}) }, { items: c.items, maps: c.maps });
    },
    "layout.route.autoroute": async ({ nets, unroute, rounds, layers, pitch, why, stack, widths }, client) => {
      const now = d.layout.pin(), c = await current();
      const pre = unroute ? unrouteOps(c.db, nets) : [];
      const start = pre.length ? applyPlaceOps(c.db, pre, { by: who(client.actor), origin: "human", at: new Date().toISOString() }).db : c.db;
      const job = worker().request<AutorouteResult>("autoroute", { db: start, inputs: c.inputs, options: { ...(nets ? { nets } : {}), ...(rounds ? { rounds } : {}), ...(layers ? { layers } : {}), ...(pitch ? { pitch } : {}), ...(widths ? { widths } : {}) } }, { by: who(client.actor), label: `autoroute ${nets?.length ? nets.join(", ") : "the board"}`, timeoutMs: 30 * 60_000 });
      const r = await job.done;
      sameCell(now);
      const ops = [...pre, ...r.ops];
      const tracks = r.ops.filter((o) => o.op === "add_shape").length, vias = r.ops.length - tracks;
      const reason = why ?? `autorouter (D0282): ${r.routed} net${r.routed === 1 ? "" : "s"} routed${r.failed.length ? `, ${r.failed.length} not` : ""}${pre.length ? `, after taking ${pre.length} old tracks and vias off` : ""}`;
      const { proposal, kept, drc, replaced, note, pours } = r.ops.length ? propose(c, ops, client.actor, reason, !!stack) : { proposal: undefined, kept: false, drc: undefined, replaced: undefined, note: undefined, pours: "" };
      const text = [
        r.text,
        kept ? "Kept as made (Agent changes: Auto): AI-made, unverified until a person checks it; layout_undo takes it back." : proposal ? `Proposed as one change (${proposal}): Ctrl+Enter keeps it, Ctrl+⌫ drops it; or decide_placement / layout.decide.` : "Nothing to propose.",
        note ?? "",
        pours,
        drc ? `Our DRC on the board with it: ${drc.errors} error${drc.errors === 1 ? "" : "s"}${drc.errors ? ` (${Object.entries(drc.byCheck).map(([k, v]) => `${k} ${v}`).join(", ")})` : ""}, ${drc.unconnected} unconnected.` : "",
      ].filter(Boolean).join("\n");
      return { ...(proposal ? { proposal } : {}), ...(kept ? { kept } : {}), ...(replaced?.length ? { replaced } : {}), routed: r.routed, failed: r.failed, unrouted: r.unrouted, tracks, vias, stopped: r.stopped, ms: r.ms, ...(drc ? { drc } : {}), text };
    },
    "layout.route.exportDsn": async ({ wiring }) => {
      const c = await current();
      const folder = d.folder();
      if (!folder) throw new Error("No knowledge base folder to write into");
      const out = exportsDirOf(folder, "layout");
      mkdirSync(out, { recursive: true });
      const base = (d.env().project?.rootFile ?? "board.kicad_sch").replace(/\.kicad_sch$/, "").split("/").pop()!;
      const file = join(out, `${base}.dsn`);
      const { text, warnings } = writeDsn(c.db, c.rules, { name: basename(file), wiring: wiring !== false });
      writeFileSync(file, text);
      return { file, warnings, text: `Wrote ${relKey(folder, file)} (Specctra DSN for Freerouting: ${c.db.technology.layers.filter((l) => l.role === "conductor").length} layers, rules ${netRouteRules(c.rules, null).text}).${warnings.length ? ` Warnings: ${warnings.join("; ")}` : ""}` };
    },
    "layout.route.importSes": async ({ path, text, unroute, why }, client) => {
      const c = await current();
      let ses = text;
      if (!ses) {
        if (!path) throw new Error("Give the session file's path (in the cell's folder) or its text");
        const folder = d.folder();
        const full = isAbsolute(path) ? path : folder ? resolve(folder, path) : path;
        if (!folder || relKey(folder, full).startsWith("..")) throw new Error("The session file must be inside the cell's folder");
        if (!existsSync(full)) throw new Error(`No file ${path}`);
        ses = readFileSync(full, "utf8");
      }
      const pre = unroute ? unrouteOps(c.db) : [];
      const start = pre.length ? applyPlaceOps(c.db, pre, { by: who(client.actor), origin: "human", at: new Date().toISOString() }).db : c.db;
      const s = readSes(ses, start);
      const { proposal, kept, drc, pours } = s.ops.length ? propose(c, [...pre, ...s.ops], client.actor, why ?? `Specctra session${path ? ` ${basename(path)}` : ""} (D0284)`) : { proposal: undefined, kept: false, drc: undefined, pours: "" };
      return { ...(proposal ? { proposal } : {}), warnings: s.warnings, text: `${s.text}${kept ? " Kept (Auto)." : proposal ? ` Proposed (${proposal}): keep or drop it in the layout view.` : ""}${drc ? ` Our DRC with it: ${drc.errors} errors, ${drc.unconnected} unconnected.` : ""}${pours ? `\n${pours}` : ""}` };
    },
    "layout.route.freeroute": async ({ passes, unroute }, client) => {
      const fr = process.env["ZHINU_FREEROUTING"];
      if (!fr) throw new Error("Freerouting isn't set up: set ZHINU_FREEROUTING to its jar (java -jar) or launcher. It isn't installed on this machine (Freerouting 2.x needs Java 21 or later). Zhinü's own autorouter works without it (/ Autoroute).");
      const now = d.layout.pin(), c = await current();
      const folder = d.folder();
      if (!folder) throw new Error("No knowledge base folder to write the DSN into");
      const out = exportsDirOf(folder, "layout");
      mkdirSync(out, { recursive: true });
      const pre = unroute ? unrouteOps(c.db) : [];
      const start = pre.length ? applyPlaceOps(c.db, pre, { by: who(client.actor), origin: "human", at: new Date().toISOString() }).db : c.db;
      const dsn = join(out, "freerouting.dsn"), ses = join(out, "freerouting.ses");
      writeFileSync(dsn, writeDsn(start, c.rules, { name: "freerouting.dsn" }).text);
      const [cmd, args] = fr.endsWith(".jar") ? ["java", ["-jar", fr]] : [fr, [] as string[]];
      const job = d.jobs().run({ kind: "freerouting", label: "Freerouting", by: who(client.actor), command: cmd, args: [...args, "-de", dsn, "-do", ses, "-mp", String(passes ?? 20)], cwd: out, timeoutMs: 30 * 60_000 });
      const res = await job.done;
      sameCell(now);
      if (!existsSync(ses)) throw new Error(`Freerouting wrote no session (exit ${res.code}): ${res.stderr.split("\n").filter(Boolean).slice(-4).join(" · ")}`);
      const s = readSes(readFileSync(ses, "utf8"), start);
      const { proposal, kept, drc, pours } = s.ops.length ? propose(c, [...pre, ...s.ops], client.actor, `Freerouting (session ${basename(ses)}, D0284)`) : { proposal: undefined, kept: false, drc: undefined, pours: "" };
      return { ...(proposal ? { proposal } : {}), warnings: s.warnings, text: `Freerouting: ${s.text}${kept ? " Kept (Auto)." : proposal ? ` Proposed (${proposal}).` : ""}${drc ? ` Our DRC with it: ${drc.errors} errors, ${drc.unconnected} unconnected.` : ""}${pours ? `\n${pours}` : ""}` };
    },
  };
}

export type { AutorouteSummary };
