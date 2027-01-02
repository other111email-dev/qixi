/**
 * The feature tree inside Items, and a feature's parameters in its card (batch 12 item 9, Niulang D0031–D0034;
 * reworked in batch 16 item 18, Niulang D0110–D0112): one calm list, features in build order, each with its purpose
 * name and its type name in quiet text ("Slot · Pocket 2"); sketches nested under their one user, or a home row plus
 * link rows (the nest-or-link rule, tree-layout.ts); rows with things under them fold; selecting a row lights its
 * neighbours one hop away. The rollback bar ("⠿ end", FreeCAD's Tip) shows only when rolled back; the body row only
 * with several bodies; named faces are on the face cards (cards.tsx). Click a feature: it lights up in 3D and its card opens; double-click: edit its first number; right-click:
 * Edit, Suppress, Roll back to here, Delete, Rename, Ask about this. Drag a row (or Alt+↑ / Alt+↓) to reorder
 * (refused with the reason), drag the bar (or ↑ / ↓ on it) to roll back; F2 renames. Agents' proposals are dashed rows with ✓ Keep / ✕ Drop.
 *
 * Every change is a `niulang.feature.*` / `niulang.body.*` command (one command API, Zhinü D0004); this file
 * only shows and asks. Shared look (@qixi/ui): .row, .chip, .mini, primary, .ctx-menu.
 */
import { type JSX, useEffect, useMemo, useRef, useState } from "react";
import { t } from "@zhinu/core/words";
import { lostWords, registerCommands } from "@qixi/workbench";
import { layoutTree, oneHop, type TreeLayout } from "./tree-layout.ts";
import { purposeOf, typeLabel, typeNames } from "./type-names.ts";
import { openSketch } from "./sketch-open.tsx";
import { BodyMenuItems, FRAME_CORNERS, selectSketch, useFeatureForms, waitForEnd } from "./feature-tools.tsx";
import { type BodyTreeView, cutAngleWords, DIRECT_TITLES, type DirectOp, describeFeature, type EdgePick, type Feature, FEATURE_WORDS, type FeatureView, type FrameFeature, SNAP_SOURCE } from "@niulang/core";
import { useNiulang } from "./state.tsx";
import { FRAME_PROFILES, localMinute, sizeWords } from "@zhinu/core";
import { savePartsList } from "./outputs-ui.tsx";
import { featureIcon, ROW_ICON } from "./icons.tsx";


const STATUS_WORDS: Record<FeatureView["status"]["status"], string> = {
  ok: "", failed: "failed", waiting: "waiting", suppressed: "suppressed", "rolled-back": "rolled back", "pending-delete": "removal proposed", "not-built": "not built yet",
};

function short(f: Feature): string {
  if (f.feature === "pad" || f.feature === "pocket") return `${f.type === "through-all" ? "through all" : f.type === "to-next" ? "to the next face" : f.type === "up-to-face" ? "up to a face" : `${f.length} mm`}${f.taper ? ` · ${f.taper}°` : ""}`;
  if (f.feature === "fillet") return `${f.radius2 !== undefined ? `${f.radius} → ${f.radius2}` : f.radius} mm · ${f.edges.length} pick${f.edges.length === 1 ? "" : "s"}`;
  if (f.feature === "frame") return `${sizeWords(f.profile.size)} · ${FRAME_CORNERS.find(([k]) => k === f.corner)?.[1].toLowerCase()}`;
  if (f.feature === "snap-clip") return `${f.length} mm · hook ${f.hook} mm`;
  if (f.feature === "snap-catch") return f.through ? "through the wall" : "in the wall";
  if (f.feature === "chamfer") return `${f.size} mm · ${f.edges.length} pick${f.edges.length === 1 ? "" : "s"}`;
  if (f.feature === "direct") {
    const p = f.params as { distance?: number; by?: number[]; angle?: number; factor?: number };
    if (f.op === "push-pull" && typeof p.distance === "number") return `${p.distance >= 0 ? "+" : "−"}${Math.abs(p.distance)} mm`;
    if (f.op === "scale-body") return `× ${p.factor}`;
    if (f.op === "mirror-body") return "whole body";
    if (f.op === "mend-body") return `holes up to ${(p as { hole?: number }).hole} mm`;
    if (f.op === "thin-body") return `within ${(p as { within?: number }).within} mm`;
    if ((f.op === "move" || f.op === "move-body") && p.by) return `${+Math.hypot(...p.by).toFixed(3)} mm`;
    if ((f.op === "rotate" || f.op === "rotate-body") && typeof p.angle === "number") return `${p.angle}°`;
    if (f.op === "delete-faces") return "healed";
  }
  if (f.feature === "imported") return f.madeFrom ? "from the mesh" : "no history";
  // Batch 19 (Niulang D0143–D0150).
  if (f.feature === "revolve" || f.feature === "groove") return f.sideType === "two-sides" ? `${f.angle}° + ${f.angle2 ?? 0}°` : `${f.angle}°${f.sideType === "symmetric" ? " sym." : ""}`;
  if (f.feature === "hole") return `${f.size} ${f.hole === "simple" ? "clearance" : f.hole} · ${f.depth !== undefined ? `${f.depth} mm` : "through"}`;
  if (f.feature === "pattern") return f.pattern === "mirror" ? (f.whole ? "mirror · whole body" : "mirror") : f.pattern === "table" ? `table × ${f.positions?.length ?? 0}` : f.pattern === "curve" ? `along a curve × ${f.occurrences}` : `${f.pattern} × ${f.occurrences}`;
  // Batch 20 item D (Niulang D0169, D0170).
  if (f.feature === "rib") return `${f.thickness} mm${f.side === "both" ? "" : " · one side"}`;
  if (f.feature === "thicken") return f.result === "surface" ? `surface · ${f.thickness} mm ${f.side}` : `${f.thickness} mm ${f.side === "both" ? "both ways" : f.side}`;
  if (f.feature === "face-fillet") return `${f.radius} mm · 2 faces`;
  // Batch 21 item F (Niulang D0179–D0181): surfaces.
  if (f.feature === "surface-extrude") return `surface · ${f.length} mm`;
  if (f.feature === "surface-revolve") return `surface · ${f.angle}°`;
  if (f.feature === "fill") return `${f.edges.length} curve${f.edges.length === 1 ? "" : "s"}`;
  if (f.feature === "ruled") return "2 curves";
  if (f.feature === "boundary") return `${f.style} · ${f.curves.length} curve${f.curves.length === 1 ? "" : "s"}`;
  if (f.feature === "trim" && f.extend !== undefined) return `extended ${f.extend} mm${f.at ? "" : " all round"}`;
  if (f.feature === "trim") return `${f.byBody ? `by body ${f.byBody}${f.keep ? `, ${f.keep} ${f.remove ? "removed" : "kept"}` : ""}` : `by ${f.by}`}${f.remove && !f.keep ? " · removed" : ""}`;
  if (f.feature === "knit") return `${f.surfaces.length} surfaces${f.solid ? f.operation === "cut" ? " · cut" : " · solid" : ""}`;
  // Batch 21 item G (Niulang D0185).
  if (f.feature === "base-flange") return `${f.thickness} mm sheet · ${f.radius !== undefined ? `R${f.radius}` : f.technology ? `R from ${f.technology}` : "R1"} · K ${f.kFactor}`;
  if (f.feature === "edge-flange") return `${f.length} mm ${f.up ? "up" : "down"} ${f.angle}°`;
  if (f.feature === "hem") return `${f.hemType} ${f.width} mm`;
  if (f.feature === "jog") return `${f.offset} mm step`;
  if (f.feature === "boolean") return `${f.operation} ${f.bodies.length} bod${f.bodies.length === 1 ? "y" : "ies"}`;
  if (f.feature === "loft") return `${f.sections.length} sections${f.guides ? ` · ${f.guides.length} guide${f.guides.length === 1 ? "" : "s"}` : ""}${f.subtractive ? " · cut" : ""}`;
  if (f.feature === "sweep") return `${f.helix ? `helix ${+(f.helix.height / f.helix.pitch).toFixed(2)} turns` : "along a path"}${f.twist ? ` · ${f.twist}°` : ""}${f.endScale !== undefined && f.endScale !== 1 ? ` · × ${f.endScale}` : ""}${f.subtractive ? " · cut" : ""}`;
  if (f.feature === "shell") return `${f.thickness} mm wall`;
  if (f.feature === "draft") return `${f.angle}° · ${f.faces.length} face${f.faces.length === 1 ? "" : "s"}`;
  if (f.feature === "split") return f.of ? "other side" : `${f.keep === "front" ? "front" : "back"} kept${f.offset ? ` · ${f.offset} mm` : ""}`;
  return "";
}

/** Run a feature command and show the tree it answers with. */
export function useFeatureCall() {
  const s = useNiulang();
  return (label: string, f: () => Promise<BodyTreeView>) => s.run(label, async () => { const seq = s.treeSeq(); const a = await f(); await s.treeChanged(a, seq); return a; });
}

const listed = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

/**
 * What a keep or drop takes along, from the tree's uses / used by (Niulang D0031, D0083): keeping needs the
 * proposed adds it sits on; dropping a proposed add takes the proposals on it, and can't go while a kept one
 * sits on it. Rows already being decided are left out (their own decision is in the queue).
 */
export function decisionOf(t: BodyTreeView, id: string, keep: boolean, deciding: Record<string, string>): { also: string[]; kept: string[] } {
  const byId = new Map(t.features.map((f) => [f.feature.id, f] as const));
  const seen: string[] = [];
  const walk = (x: string) => {
    for (const u of (keep ? byId.get(x)?.uses : byId.get(x)?.usedBy) ?? []) if (!seen.includes(u.feature)) { seen.push(u.feature); walk(u.feature); }
  };
  if (keep || byId.get(id)?.feature.proposal?.action === "add") walk(id);
  const inOrder = t.features.map((f) => f.feature.id).filter((x) => seen.includes(x) && !deciding[x]);
  const prop = (x: string) => byId.get(x)?.feature.proposal;
  return keep
    ? { also: inOrder.filter((x) => prop(x)?.action === "add"), kept: [] }
    : { also: inOrder.filter((x) => prop(x)), kept: inOrder.filter((x) => !prop(x)) };
}

// ── In Items ─────────────────────────────────────────────────────────────────

/** A sketch row's data (sketch.list) and its users, for the nest-or-link rule (Niulang D0111). */
export interface SketchRow { id: string; title: string; text: string; status: string; dof: number }

/** Folding per item, per person (item 18), as display settings are: kept in this browser. */
function useFolds(item: string | undefined, me: string) {
  const key = `niulang.folds.${me}.${item ?? ""}`;
  const read = (): string[] => { try { return JSON.parse(localStorage.getItem(key) ?? "[]") as string[]; } catch { return []; } };
  const [open, setOpen] = useState<string[]>(read);
  useEffect(() => setOpen(read()), [key]);
  const save = (next: string[]) => { setOpen(next); try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* private window: not kept */ } };
  return { open, toggle: (id: string) => save(open.includes(id) ? open.filter((x) => x !== id) : [...open, id]), all: (ids: string[]) => save(ids), none: () => save([]) };
}

export function BodyTrees({ filter, sketches }: { filter: string; sketches: SketchRow[] }) {
  const s = useNiulang();
  const trees = Object.values(s.trees);
  const folds = useFolds(s.model?.id, s.me.id);
  const [selSketch, setSelSketchState] = useState<string>();
  // The selected sketch is also the 3D view's (batch 20 item A): its strip offers Revolve, Hole, Sweep, Loft on it.
  const setSelSketch = (id: string | undefined) => { setSelSketchState(id); selectSketch(id, s.model?.id); };
  const [hoverHome, setHoverHome] = useState<string>();
  const features = trees.flatMap((t) => t.features);
  // Sketches are referenced things (D0111): users are the pads and pockets that extrude them.
  const layout = useMemo(() => layoutTree(features.map((f) => f.feature.id), sketches.map((k) => ({ id: k.id, kind: "sketch", users: features.filter((f) => (f.feature.feature === "pad" || f.feature.feature === "pocket") && f.feature.sketch === k.id).map((f) => f.feature.id) }))), [features, sketches]);
  // One hop from the selected row (item 18): a feature uses another's faces, or extrudes a sketch.
  const edges = useMemo(() => features.flatMap((f) => [...f.uses.map((u) => [f.feature.id, u.feature] as [string, string]), ...((f.feature.feature === "pad" || f.feature.feature === "pocket") ? [[f.feature.id, f.feature.sketch] as [string, string]] : [])]), [features]);
  const hop = oneHop(s.feature ?? selSketch, edges);
  // Fold all / Unfold all: commands with words in find-a-command (Zhinü D0352), not buttons.
  const withKids = features.filter((f) => { const u = layout.under.get(f.feature.id); return !!u && (u.nested.length + u.links.length) > 0; }).map((f) => f.feature.id);
  const live = useRef({ withKids, folds });
  live.current = { withKids, folds };
  useEffect(() => registerCommands([
    { id: "items.foldAll", title: "Fold all rows in the Workspace", short: "Fold all", where: "Workspace", words: ["collapse", "tree"], run: () => live.current.folds.none() },
    { id: "items.unfoldAll", title: "Unfold all rows in the Workspace", short: "Unfold all", where: "Workspace", words: ["expand", "tree"], run: () => live.current.folds.all(live.current.withKids) },
  ]), []);
  if (!trees.length && !sketches.length) return null;
  const sk = new Map(sketches.map((k) => [k.id, k] as const));
  const ctx: TreeCtx = { layout, sk, folds, selSketch, setSelSketch, hoverHome, setHoverHome, hop, filter };
  return (
    <div className="nl-tree" data-testid="feature-tree" role="tree" aria-label="Features">
      {trees.map((t) => <BodyTree key={t.body.id} t={t} filter={filter} ctx={ctx} several={trees.length > 1} />)}
      {layout.end.map((id) => sk.get(id) && <SketchHome key={id} k={sk.get(id)!} ctx={ctx} />)}
      {(s.feature || selSketch) && (hop.dependsOn.size + hop.usedBy.size) > 0 && (
        <div className="nl-legend muted nl-small" data-testid="hop-legend"><span className="nl-hop dep">depends on</span> <span className="nl-hop user">used by</span></div>
      )}
    </div>
  );
}

interface TreeCtx {
  layout: TreeLayout;
  sk: Map<string, SketchRow>;
  folds: ReturnType<typeof useFolds>;
  selSketch?: string;
  setSelSketch(id: string | undefined): void;
  hoverHome?: string;
  setHoverHome(id: string | undefined): void;
  hop: { dependsOn: Set<string>; usedBy: Set<string> };
  filter: string;
}

const badgeOf = (k: SketchRow) => <span className={`badge ${k.status === "fully" ? "good" : k.status === "under" ? "warn" : "bad"}`} data-testid="tree-badge">{k.status === "fully" ? "fully constrained" : k.status === "under" ? `${k.dof} free` : "over-constrained"}</span>;
const hopClass = (ctx: TreeCtx, id: string) => (ctx.hop.dependsOn.has(id) ? " dep" : ctx.hop.usedBy.has(id) ? " user" : "");

/** A sketch's own row (nested under its one user, or its home row in build order): click opens it in the sketcher. */
function SketchHome({ k, ctx, nested }: { k: SketchRow; ctx: TreeCtx; nested?: boolean }) {
  const s = useNiulang();
  const sel = ctx.selSketch === k.id;
  const lit = ctx.hoverHome === k.id;
  if (ctx.filter && !`${k.title} ${k.id}`.toLowerCase().includes(ctx.filter)) return null;
  return (
    <div className={`nl-trow ${nested ? "nl-i3" : "nl-i2"} nl-sketch nl-sk-item${sel ? " sel" : ""}${lit ? " lit" : ""}${hopClass(ctx, k.id)}`} role="treeitem" aria-selected={sel} tabIndex={0}
      data-sketch={k.id} data-home={nested ? undefined : "home"} data-testid={nested ? "sketch-nested" : "sketch-home"} title={k.text}
      onClick={() => { ctx.setSelSketch(k.id); s.setFeature(undefined); openSketch({ sketch: k.id, item: s.model!.id }); }}
      onKeyDown={(e) => { if (e.key === "Enter") openSketch({ sketch: k.id, item: s.model!.id }); }}>
      <span className="nl-tw" aria-hidden="true" />
      <span className="nl-ic sk" aria-hidden="true">{ROW_ICON.sketch}</span>
      <span className="nl-g">{k.title}</span>{" "}
      {badgeOf(k)}
      <span className="nl-v nl-type"> · sketch</span>
    </div>
  );
}

/** A link to a sketch whose home row is elsewhere: indented, smaller, muted, ↗, "link", no badge; hover lights its home. */
function SketchLink({ k, ctx }: { k: SketchRow; ctx: TreeCtx }) {
  const s = useNiulang();
  return (
    <div className="nl-trow nl-i3 nl-link" role="treeitem" tabIndex={0} data-link={k.id} data-testid="sketch-link"
      title={`${k.title} is built at its home row; click to go there`}
      onMouseEnter={() => ctx.setHoverHome(k.id)} onMouseLeave={() => ctx.setHoverHome(undefined)}
      onClick={() => { ctx.setSelSketch(k.id); s.setFeature(undefined); document.querySelector(`[data-sketch="${k.id}"][data-home]`)?.scrollIntoView({ block: "nearest" }); }}>
      <span className="nl-tw" aria-hidden="true" />
      <span className="nl-g">↗ {k.title} <span className="muted">· link</span></span>
    </div>
  );
}

/** Each feature's build time, for the line's tooltip (Onshape's Regeneration times; Niulang D0113). */
function timingTable(t: BodyTreeView): string {
  const title = (id: string) => t.features.find((f) => f.feature.id === id)?.feature.title ?? id;
  const rows = (t.timings?.engine?.features ?? []).map((f) => `${title(f.feature)}: ${f.cached ? "reused" : `${Math.round(f.ms)} ms`}`);
  const st = Object.entries(t.timings?.stages ?? {}).map(([k, v]) => `${k} ${v} ms`).join(", ");
  return [...rows, st].join("\n");
}

function BodyTree({ t, filter, ctx, several }: { t: BodyTreeView; filter: string; ctx: TreeCtx; several: boolean }) {
  const s = useNiulang();
  const go = useFeatureCall();
  const [menu, setMenu] = useState<{ x: number; y: number; f: FeatureView }>();
  const [drag, setDragState] = useState<string>(); // a feature id, or "⠿" for the rollback bar
  // Also in a ref: dragover comes before React has drawn the state change.
  const dragRef = useRef<string>(undefined);
  const setDrag = (x: string | undefined) => { dragRef.current = x; setDragState(x); };
  const [over, setOver] = useState<string>();
  const [renaming, setRenaming] = useState<string>();
  const tipAt = t.tree.tip ? t.features.findIndex((f) => f.feature.id === t.tree.tip) : t.features.length - 1;
  const names = typeNames(t.features.map((f) => f.feature));
  const kidsOf = (f: FeatureView) => ctx.layout.under.get(f.feature.id) ?? { nested: [], links: [] };
  const kidMatch = (f: FeatureView) => !!filter && [...kidsOf(f).nested, ...kidsOf(f).links].some((k) => `${ctx.sk.get(k)?.title ?? ""} ${k}`.toLowerCase().includes(filter));
  // Face names are on the face cards now; the filter still finds them, on the feature that made them (item 18).
  const refNames = (f: FeatureView) => f.refs.map((r) => s.refs.find((x) => x.ref.id === r)?.ref.name ?? r).join(" ");
  const match = (f: FeatureView) => !filter || `${f.feature.title} ${names.get(f.feature.id) ?? ""} ${f.feature.feature} ${refNames(f)}`.toLowerCase().includes(filter) || kidMatch(f);
  // The "end" mark shows only when rolled back (item 18): Roll back to here (right-click) puts it in.
  const rolledBack = !!t.tree.tip && t.features.at(-1)?.feature.id !== t.tree.tip;
  const call = s.call;
  const body = t.body.id;
  const title = (id: string) => t.features.find((f) => f.feature.id === id)?.feature.title ?? id;
  /** ✓ / ✕ on a row: said first, asked first when it drops others, then queued (Niulang D0083). */
  const decideRow = (f: FeatureView, keep: boolean) => {
    const { also, kept } = decisionOf(t, f.feature.id, keep, s.deciding);
    const name = f.feature.title;
    if (!keep && kept.length) { s.setError(`Can't drop ${name}: ${listed(kept.map(title))} ${kept.length === 1 ? "is" : "are"} kept and sit${kept.length === 1 ? "s" : ""} on it. Delete or move ${kept.length === 1 ? "it" : "them"} first.`); return; }
    const sits = `sit${also.length === 1 ? "s" : ""}`;
    if (!keep && also.length && !window.confirm(`Dropping ${name} also drops ${listed(also.map(title))}, which ${sits} on it. Drop ${also.length === 1 ? "it" : "them"} too?`)) return;
    const say = !also.length ? undefined : keep ? `Keeping ${name} also keeps ${listed(also.map(title))}, which it sits on.` : `Dropping ${name} also drops ${listed(also.map(title))}, which ${sits} on it.`;
    void s.decide(body, { feature: f.feature.id, keep, ...(!keep && also.length ? { withDependents: true } : {}), marks: [f.feature.id, ...also], ...(say ? { say } : {}) });
  };

  const drop = (target: FeatureView | undefined) => {
    const what = dragRef.current;
    setDrag(undefined); setOver(undefined);
    if (!what) return;
    if (what === "⠿") {
      void go("Rolling back…", () => call("body.rollback", { body, ...(target && target.index < t.features.length ? { to: target.feature.id } : {}) }));
    } else if (!target || target.feature.id !== what) {
      void go("Moving…", () => call("feature.move", { feature: what, after: target ? target.feature.id : null }));
    }
  };
  const rollBar = (
    <div
      key="⠿"
      className={`nl-roll${drag === "⠿" ? " dragging" : ""}`}
      draggable
      onDragStart={(e) => { setDrag("⠿"); e.dataTransfer.setData("text/plain", "rollback"); }}
      onDragEnd={() => { setDrag(undefined); setOver(undefined); }}
      role="slider"
      tabIndex={0}
      aria-label="Rollback mark: features below it aren't built"
      aria-valuemin={0}
      aria-valuemax={t.features.length}
      aria-valuenow={tipAt + 1}
      title="Rollback mark (FreeCAD's Tip): drag it up to see the part as it was; ↑ / ↓ move it"
      onKeyDown={(e) => {
        if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
        e.preventDefault();
        const next = Math.max(0, Math.min(t.features.length - 1, tipAt + (e.key === "ArrowUp" ? -1 : 1)));
        if (next !== tipAt) void go("Rolling back…", () => call("body.rollback", { body, ...(next < t.features.length - 1 ? { to: t.features[next]!.feature.id } : {}) }));
      }}
    >
      <span>⠿ end</span>
    </div>
  );

  return (
    <div className="nl-body" data-body={body}>
      {/* The body row only when the part has several bodies (item 18). */}
      {several && (
        <div className="nl-trow nl-i1 nl-bodyrow">
          <span className="nl-tw" aria-hidden="true">▾</span><span className="nl-ic" aria-hidden="true">{ROW_ICON.part}</span>
          <span className="nl-g">{t.body.title}</span>
          <span className="nl-v">body · {t.features.length} feature{t.features.length === 1 ? "" : "s"}{t.tree.history ? "" : " · history off"}</span>
        </div>
      )}
      {t.features.map((f, i) => {
        const st = f.status.status;
        const prop = f.feature.proposal;
        const busy = s.deciding[f.feature.id];
        const typeName = names.get(f.feature.id) ?? FEATURE_WORDS[f.feature.feature];
        const purpose = purposeOf(f.feature, typeName);
        const kids = kidsOf(f);
        const hasKids = kids.nested.length + kids.links.length > 0;
        // Folded by default; the selected feature, a selected sketch under it, or a filter match inside unfolds it.
        const unfolded = hasKids && (ctx.folds.open.includes(f.feature.id) || kidMatch(f) || (!!ctx.selSketch && [...kids.nested, ...kids.links].includes(ctx.selSketch)));
        // A folded row with a problem inside says it on the row (item 18): "2 free".
        const free = kids.nested.map((k) => ctx.sk.get(k)).filter((k) => k && k.status !== "fully").map((k) => (k!.status === "under" ? `${k!.dof} free` : "over"));
        const homes = (ctx.layout.homesBefore.get(f.feature.id) ?? []).map((id) => ctx.sk.get(id)).filter((k): k is SketchRow => !!k);
        const row = (
          <div
            key={f.feature.id}
            className={`nl-trow ${several ? "nl-i2" : "nl-i1"} nl-feat${s.feature === f.feature.id ? " sel" : ""}${hopClass(ctx, f.feature.id)}${st === "suppressed" || st === "pending-delete" ? " off" : ""}${st === "failed" || st === "not-built" ? " bad" : ""}${st === "rolled-back" || st === "waiting" ? " after" : ""}${prop ? " prop" : ""}${busy ? " deciding" : ""}${over === f.feature.id ? " over" : ""}`}
            data-feature={f.feature.id}
            data-type-name={typeName}
            data-status={st}
            {...(hasKids ? { "aria-expanded": unfolded } : {})}
            {...(busy ? { "data-deciding": busy, "aria-busy": true } : {})}
            role="treeitem"
            aria-selected={s.feature === f.feature.id}
            tabIndex={0}
            draggable={!renaming}
            hidden={!match(f)}
            title={f.text}
            onClick={() => { s.setFocusRef(undefined); s.setCard(undefined); ctx.setSelSketch(undefined); s.setFeature(f.feature.id); }}
            onDoubleClick={() => { s.setFeature(f.feature.id); requestAnimationFrame(() => document.querySelector<HTMLInputElement>(".nl-fdetails input")?.focus()); }}
            onContextMenu={(e) => { e.preventDefault(); s.setFeature(f.feature.id); setMenu({ x: e.clientX, y: e.clientY, f }); }}
            onKeyDown={(e) => {
              if (e.key === "Enter") s.setFeature(f.feature.id);
              if (e.key === "F2") setRenaming(f.feature.id);
              // Alt+↑ / Alt+↓ move the feature (as dragging the row; refused with the reason when it breaks a dependency).
              if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
                e.preventDefault();
                const after = e.key === "ArrowUp" ? (i >= 2 ? t.features[i - 2]!.feature.id : null) : t.features[i + 1]?.feature.id;
                if (e.key === "ArrowUp" && i === 0) return;
                if (after === undefined) return;
                void go("Moving…", () => call("feature.move", { feature: f.feature.id, after }));
              }
            }}
            onDragStart={(e) => { setDrag(f.feature.id); e.dataTransfer.setData("text/plain", f.feature.id); }}
            onDragOver={(e) => { if (dragRef.current) { e.preventDefault(); setOver(f.feature.id); } }}
            onDragLeave={() => setOver((o) => (o === f.feature.id ? undefined : o))}
            onDrop={(e) => { e.preventDefault(); drop(f); }}
            onDragEnd={() => { setDrag(undefined); setOver(undefined); }}
          >
            {hasKids
              ? <span className="nl-tw nl-fold" role="button" aria-label={`${unfolded ? "Fold" : "Unfold"} ${f.feature.title}`} onClick={(e) => { e.stopPropagation(); ctx.folds.toggle(f.feature.id); }}>{unfolded ? "▾" : "▸"}</span>
              : <span className="nl-tw" aria-hidden="true" />}
            <span className={`nl-ic${st === "failed" ? " bad" : ""}`} aria-hidden="true">{st === "failed" ? ROW_ICON.failed : featureIcon(f.feature)}</span>
            {renaming === f.feature.id ? (
              <input className="field-input nl-g" autoFocus defaultValue={f.feature.title} aria-label={`New name for ${f.feature.title}`}
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setRenaming(undefined);
                  if (e.key === "Enter") { const v = e.currentTarget.value.trim(); setRenaming(undefined); if (v && v !== f.feature.title) void go("Renaming…", () => call("feature.rename", { feature: f.feature.id, title: v }).catch((x: Error) => { lostWords(v, `The feature is still called “${f.feature.title}”.`); throw x; })); }
                }}
                onBlur={() => setRenaming(undefined)} />
            ) : (
              <span className="nl-g">{purpose ?? typeLabel(f.feature, typeName)}{purpose && <span className="nl-type"> · {typeLabel(f.feature, typeName)}</span>}</span>
            )}
            <span className="nl-v">{busy ? `${busy}…` : STATUS_WORDS[st] || short(f.feature)}{!unfolded && free.length ? <span className="nl-free"> · {free.join(", ")}</span> : null}</span>
            {prop && (
              <>
                <button type="button" className="mini" disabled={!!busy} aria-label={`Keep ${f.feature.title}`} title={`Keep the agent's ${prop.action} (${prop.by}${prop.reason ? `: ${prop.reason}` : ""})`} onClick={(e) => { e.stopPropagation(); decideRow(f, true); }}>✓</button>
                <button type="button" className="mini" disabled={!!busy} aria-label={`Drop ${f.feature.title}`} title={`Drop the agent's ${prop.action}`} onClick={(e) => { e.stopPropagation(); decideRow(f, false); }}>✕</button>
              </>
            )}
          </div>
        );
        const under = unfolded ? [
          ...kids.nested.map((id) => ctx.sk.get(id) && <SketchHome key={`n:${id}`} k={ctx.sk.get(id)!} ctx={ctx} nested />),
          ...kids.links.map((id) => ctx.sk.get(id) && <SketchLink key={`l:${id}`} k={ctx.sk.get(id)!} ctx={ctx} />),
        ] : [];
        const homeRows = homes.map((k) => <SketchHome key={`h:${k.id}`} k={k} ctx={ctx} />);
        return [...homeRows, row, ...under, ...(i === tipAt && rolledBack ? [rollBar] : [])];
      })}
      <div className="nl-trow nl-i2 nl-dropend" onDragOver={(e) => { if (dragRef.current) e.preventDefault(); }} onDrop={(e) => { e.preventDefault(); drop(dragRef.current === "⠿" ? undefined : t.features.at(-1)); }} aria-hidden="true" />
      {s.said[body] && <div className="muted nl-small nl-said" role="status" data-testid="decide-said">{s.said[body]}</div>}
      {/* Only when the build was slow (Niulang D0113; batch 16 item 18: "only when a build is slow, over about 1 s"). */}
      {t.timings && t.timings.total >= 1000 && <div className="muted nl-small" data-testid="build-time" title={timingTable(t)}>{t.timings.text}</div>}
      {/* Keep all / Drop all moved to the top of Items (KeepAll in panels.tsx, Zhinü D0380). */}
      {menu && <FeatureMenu at={menu} tree={t} onClose={() => setMenu(undefined)} onRename={() => setRenaming(menu.f.feature.id)} />}
    </div>
  );
}

function FeatureMenu({ at, tree, onClose, onRename }: { at: { x: number; y: number; f: FeatureView }; tree: BodyTreeView; onClose(): void; onRename(): void }) {
  const s = useNiulang();
  const go = useFeatureCall();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && onClose();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    // Opened near the bottom or right edge (a long Items list), it moves up or left so all of it is on screen,
    // as the explorer's menu does (@qixi/workbench Explorer.tsx keepOnScreen).
    const el = ref.current;
    if (el) {
      const win = el.ownerDocument.defaultView ?? window;
      const r = el.getBoundingClientRect();
      if (r.bottom > win.innerHeight) el.style.top = `${Math.max(4, win.innerHeight - r.height - 4)}px`;
      if (r.right > win.innerWidth) el.style.left = `${Math.max(4, win.innerWidth - r.width - 4)}px`;
    }
    ref.current?.querySelector("button")?.focus();
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, []);
  const f = at.f.feature;
  const act = (fn: () => void) => () => { onClose(); fn(); };
  const last = tree.features.at(-1)?.feature.id === f.id;
  return (
    <div ref={ref} className="ctx-menu" role="menu" style={{ left: at.x, top: at.y }} aria-label={`${f.title}`}>
      <button role="menuitem" onClick={act(() => requestAnimationFrame(() => document.querySelector<HTMLInputElement>(".nl-fdetails input")?.focus()))}>Edit</button>
      <button role="menuitem" onClick={act(() => void go(f.suppressed ? "Unsuppressing…" : "Suppressing…", () => s.call("feature.suppress", { feature: f.id, suppressed: !f.suppressed })))}>{f.suppressed ? "Unsuppress" : "Suppress"}</button>
      <button role="menuitem" onClick={act(() => void go("Rolling back…", () => s.call("body.rollback", { body: tree.body.id, ...(last ? {} : { to: f.id }) })))}>{last ? "Roll forward to the end" : "Roll back to here"}</button>
      <button role="menuitem" onClick={act(onRename)}>Rename</button>
      <BodyMenuItems body={tree.body.id} mesh={tree.tree.bodyKind === "mesh"} act={act} />
      <button role="menuitem" onClick={act(() => deleteFeature(s, go, at.f))}>Delete…</button>
      <hr />
      <button role="menuitem" onClick={act(() => askAbout(at.f))}>Ask about this</button>
    </div>
  );
}

function deleteFeature(s: ReturnType<typeof useNiulang>, go: ReturnType<typeof useFeatureCall>, f: FeatureView) {
  const users = f.usedBy.map((u) => u.feature);
  const titles = Object.values(s.trees).flatMap((t) => t.features).filter((x) => users.includes(x.feature.id)).map((x) => x.feature.title);
  const sure = titles.length
    ? window.confirm(`${f.feature.title} is used by ${titles.join(", ")}. Delete ${titles.length === 1 ? "it" : "them"} too?`)
    : window.confirm(`Delete ${f.feature.title}? (It stays in the knowledge base's history.)`);
  if (!sure) return;
  s.setFeature(undefined);
  void go("Deleting…", () => s.call("feature.delete", { feature: f.feature.id, ...(titles.length ? { withDependents: true } : {}) }));
}

/** "Ask about this": the chat gets the feature in words (Niulang D0027's context plus this line). */
function askAbout(f: FeatureView) {
  window.dispatchEvent(new CustomEvent("niulang-panel", { detail: "chat" }));
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const box = document.querySelector<HTMLTextAreaElement>(".chat-input textarea");
    if (!box) return;
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    set?.call(box, `About ${f.feature.title} (${f.feature.id}, ${FEATURE_WORDS[f.feature.feature]}, ${f.status.status}${f.status.error ? `: ${f.status.error}` : ""}): `);
    box.dispatchEvent(new Event("input", { bubbles: true }));
    box.focus();
  }));
}

// ── In the feature card (cards.tsx) ───────────────────────────────────────────────────────────────

const SIDES = [["one-side", "One side"], ["two-sides", "Two sides"], ["symmetric", "Symmetric"]] as const;
const CHAMFERS = [["equal", "Equal"], ["two-distances", "Two distances"], ["distance-angle", "Distance + angle"]] as const;

export function FeatureDetails() {
  const s = useNiulang();
  const go = useFeatureCall();
  const f = s.openFeature;
  const open = f?.feature.id;
  const waiting = useFeatureForms().end;
  const picksEnd = waiting?.feature === open && !!open && !waiting?.onto, picksOnto = waiting?.feature === open && !!open && !!waiting?.onto;
  useEffect(() => () => waitForEnd(undefined, open), [open]); // the card gone: it waits for no face
  if (!f) return null;
  const x = f.feature;
  const inferred = new Set(x.proposal?.inferred ?? []);
  const set = (patch0: Record<string, unknown>) => {
    // The card's own keys for nested values (batch 20 item A): helix.* → helix; an axis chip → its vector.
    const patch: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(patch0)) {
      if (k.startsWith("helix.") && x.feature === "sweep" && x.helix) patch.helix = { ...(patch.helix as object ?? x.helix), [k.slice(6)]: v };
      else if (k === "dirAxis") patch.direction = unit(v as "x");
      else if (k === "planeAxis" && x.feature === "pattern") patch.plane = { origin: x.plane?.origin ?? [0, 0, 0], normal: unit(v as "x") };
      else if (k === "pullAxis" && x.feature === "draft") patch.pull = unit(v as "x");
      else if (k === "axis" && (x.feature === "revolve" || x.feature === "groove")) patch.axis = { sketchAxis: v };
      else patch[k] = v;
    }
    void go("Rebuilding…", () => s.call("feature.edit", { feature: x.id, set: patch }));
  };
  const title = (id: string) => Object.values(s.trees).flatMap((t) => t.features).find((y) => y.feature.id === id)?.feature.title ?? id;
  const refName = (id: string) => s.refs.find((r) => r.ref.id === id)?.ref.name ?? id;
  const pick = (e: EdgePick) => ("between" in e ? `between ${refName(e.between[0])} and ${refName(e.between[1])}` : `around ${refName(e.of)}`);
  const numberBox = (key: string, value: number, unit = "mm") => (
    <span><input key={`${x.id}:${key}:${value}`} className={`field-input nl-num${inferred.has(key) ? " inferred" : ""}`} type="number" step="any" defaultValue={value} aria-label={key}
      title={inferred.has(key) ? `Inferred by ${x.proposal?.by}: check it` : undefined}
      onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
      onBlur={(e) => { const v = Number(e.currentTarget.value); if (Number.isFinite(v) && v !== value) set({ [key]: v }); }} /> {unit}</span>
  );
  const chips = <T extends string>(key: string, opts: readonly (readonly [T, string])[], cur: T) => (
    <span className="nl-chips">{opts.map(([v, w]) => <button key={v} type="button" className={`chip${cur === v ? " on" : ""}`} onClick={() => cur !== v && set({ [key]: v })}>{w}</button>)}</span>
  );
  const st = f.status;
  const delta = st.delta !== undefined ? `${st.delta >= 0 ? "+" : "−"}${Math.abs(st.delta / 1000).toFixed(2)} cm³` : undefined;
  const prov = x.provenance as { by?: string; date?: string; at?: string } | undefined;
  return (
    <section className="nl-fdetails" data-testid="feature-details">
      {x.proposal && (
        <div className="nl-proposal row" data-testid="feature-proposal">
          <span className="badge badge-unverified">proposed {x.proposal.action}</span> by {x.proposal.by}{x.proposal.reason ? `: ${x.proposal.reason}` : ""}
          <div className="muted nl-small">Keep or drop it with ✓ / ✕ on its row in the Workspace.</div>
        </div>
      )}
      {(st.status === "failed" || st.status === "not-built") && <div className="nl-err" role="alert"><b>{x.title}</b>: “{st.error}” The part shows the last good shape{f.index > 1 ? ` (before ${x.title})` : ""}.</div>}
      {st.status === "waiting" && <p className="muted">{st.error}</p>}
      <div className="nl-kv">
        {(x.feature === "pad" || x.feature === "pocket") && (
          <>
            <span className="k">Sketch</span><span><span className="chip">{f.sketch?.title ?? x.sketch}</span> <button type="button" className="mini" disabled title="The sketcher comes with batch 12 item 10; agents and the pad form change sketches now">Edit sketch</button></span>
            {/* How it ends (Niulang 0240): "Up to face" waits for a click on the face in the 3D view. */}
            <span className="k">Ends</span><span className="nl-chips">{([["length", "Length"], ...(x.feature === "pocket" ? [["through-all", "Through all"] as const] : []), ["to-next", "Next face"], ["up-to-face", "Up to face"]] as const).map(([v, w]) => (
              <button key={v} type="button" className={`chip${(x.type === v && !x.onto) || (picksEnd && v === "up-to-face") ? " on" : ""}`} aria-pressed={x.type === v && !x.onto} onClick={() => {
                if (v === "up-to-face") {
                  s.setError(undefined);
                  return waitForEnd(picksEnd ? undefined : { feature: x.id, item: s.model!.id, take: (ref) => set({ type: v, upTo: ref, ...(x.onto ? { onto: null } : {}) }) }, x.id);
                }
                if (x.type !== v || x.onto) set({ type: v, ...(x.onto ? { onto: null } : {}), ...(v === "length" && !x.length ? { length: 10 } : {}) });
              }}>{w}</button>))}
              {/* Laid on a curved face (Niulang 0241), a length out from it or into it. */}
              <button type="button" className={`chip${x.onto || picksOnto ? " on" : ""}`} aria-pressed={!!x.onto} title="Wrap the sketch round a round face, or lay it on another curved one" onClick={() => {
                s.setError(undefined);
                waitForEnd(picksOnto ? undefined : { feature: x.id, item: s.model!.id, onto: true, take: (ref) => set({ onto: ref, type: "length", sideType: "one-side", taper: null, taper2: null, ...(x.length ? {} : { length: 1 }) }) }, x.id);
              }}>Onto a curved face</button>
              {picksEnd && <span className="nl-small" role="status">Click the face it should end at</span>}{picksOnto && <span className="nl-small" role="status">Click the curved face</span>}</span>
            {x.onto && <><span className="k">Onto</span><span className="nl-small">{refName(x.onto)}</span></>}
            {x.type === "up-to-face" && <><span className="k">Up to</span><span className="nl-small">{x.upTo ? refName(x.upTo) : "?"}</span></>}
            {!x.onto && <><span className="k">Side</span>{chips("sideType", SIDES, x.sideType)}</>}
            {x.type === "length" && <><span className="k">Length</span>{numberBox("length", x.length)}</>}
            {x.sideType === "two-sides" && x.type !== "through-all" && <><span className="k">Length 2</span>{numberBox("length2", x.length2 ?? 0)}</>}
            {!x.onto && (x.type === "length" || x.type === "through-all") && <><span className="k">Taper</span><span title="Tilts the sides: above 0° the outline grows away from the sketch, below 0° it shrinks">{numberBox("taper", x.taper ?? 0, "°")}</span></>}
            {x.sideType === "two-sides" && (x.type === "length" || x.type === "through-all") && <><span className="k">Taper 2</span>{numberBox("taper2", x.taper2 ?? 0, "°")}</>}
            <span className="k">Reversed</span><span><button type="button" className={`chip${x.reversed ? " on" : ""}`} onClick={() => set({ reversed: !x.reversed })}>{x.reversed ? "on" : "off"}</button></span>
          </>
        )}
        {x.feature === "fillet" && <><span className="k">Radius</span>{numberBox("radius", x.radius)}</>}
        {x.feature === "imported" && x.madeFrom && <><span className="k">Made from</span><span className="nl-small">{x.madeFrom.title}, {x.madeFrom.file}</span><span className="k">From the mesh</span><span className="nl-small">at most {+x.madeFrom.max.toPrecision(2)} mm, {+x.madeFrom.usual.toPrecision(2)} mm typically ({+x.madeFrom.within.toPrecision(2)} mm allowed); sizes as measured</span>{x.madeFrom.kept && <><span className="k">Not exact</span><span className="nl-small" data-testid="exact-kept">{x.madeFrom.kept.share < 0.01 ? "under 1" : Math.round(100 * x.madeFrom.kept.share)} % of the surface, kept as {x.madeFrom.kept.triangles} flat triangle{x.madeFrom.kept.triangles === 1 ? "" : "s"} (lit on the part)</span></>}</>}
        {x.feature === "imported" && <><span className="k">From</span><span className="nl-small">{x.step}</span><span className="k">Refs found</span><span className="nl-small">{Object.keys(x.names ?? {}).filter((k) => !k.startsWith("on:")).length} (by where their faces are: a STEP has no history)</span></>}
        {x.feature === "direct" && <DirectParams x={x} numberBox={numberBox} set={set} refName={refName} />}
        {x.feature === "chamfer" && (
          <>
            <span className="k">Type</span>{chips("chamferType", CHAMFERS, x.chamferType)}
            <span className="k">Size</span>{numberBox("size", x.size)}
            {x.chamferType === "two-distances" && <><span className="k">Size 2</span>{numberBox("size2", x.size2)}</>}
            {x.chamferType === "distance-angle" && <><span className="k">Angle</span>{numberBox("angle", x.angle, "°")}</>}
            <span className="k">Flip</span><span><button type="button" className={`chip${x.flip ? " on" : ""}`} onClick={() => set({ flip: !x.flip })}>{x.flip ? "on" : "off"}</button></span>
          </>
        )}
        {x.feature === "frame" && <FrameParams x={x} frame={f.frame} item={s.model?.id} numberBox={numberBox} chips={chips} set={set} />}
        {f.snap && <SnapParams snap={f.snap} numberBox={numberBox} set={set} refName={refName} />}
        <NewFeatureParams x={x} numberBox={numberBox} chips={chips} set={set} refName={refName} />
        {(x.feature === "fillet" || x.feature === "chamfer") && <><span className="k">Edges</span><span className="nl-small">{x.edges.map((e, i) => <div key={i}>{pick(e)}</div>)}</span></>}
        <span className="k">Result</span><span className="muted">{st.status === "ok" ? `${[delta, st.faces !== undefined ? `${st.faces} faces` : "", st.note].filter(Boolean).join(" · ")}` : STATUS_WORDS[st.status]}</span>
      </div>
      {/* A snap fit's halves are in two bodies, so neither is in the other's list below (Niulang 0252). */}
      {f.snap?.catch && <div className="muted nl-small" data-testid="snap-pair">Goes with: <b>{x.feature === "snap-clip" ? f.snap.catch.title : f.snap.clip.title}</b></div>}
      <div className="muted nl-small" hidden={!!f.snap?.catch && !f.usedBy.length}>Used by: {f.usedBy.length ? f.usedBy.map((u) => <span key={u.feature}><b>{title(u.feature)}</b> ({u.refs.length} ref{u.refs.length === 1 ? "" : "s"}) </span>) : "none"}</div>
      {f.uses.length > 0 && <div className="muted nl-small">Uses: {f.uses.map((u) => <span key={u.feature}><b>{title(u.feature)}</b> </span>)}</div>}
      {/* Suppress, Roll back to here, Delete: right-click the row in Items (the card holds information, Zhinü D0352). */}
      <div className="nl-prov muted nl-small">{describeFeature(x).replace(/\bref-[\w-]+/g, refName)} · made by {prov?.by ?? "?"}{prov?.date || prov?.at ? `, ${localMinute(prov.date ?? prov.at)}` : ""}{x.proposal ? ` · proposed by ${x.proposal.by}, waiting for you` : ""}</div>
    </section>
  );
}

/** A frame's profile, corners and cut list (Niulang 0254). */
function FrameParams({ x, frame, item, numberBox, chips, set }: { x: FrameFeature; frame: FeatureView["frame"]; item: string | undefined; numberBox: NumberBox; chips: Chips; set(p: Record<string, unknown>): void }) {
  const s = useNiulang();
  const p = x.profile, kind = FRAME_PROFILES.find((k) => k.cell === p.cell);
  // A size a later table no longer has still shows as what this frame is made of.
  const sizes = [...new Set([...(kind?.sizes.map((k) => k.size) ?? []), p.size])];
  const mm = (v: number) => (+v.toFixed(1)).toString();
  const note = kind?.sizes.find((k) => k.size === p.size)?.note;
  return (
    <>
      <span className="k">Profile</span>
      <span>
        <select className="field-input" aria-label="Profile" value={p.cell} onChange={(e) => set({ profile: { cell: e.target.value } })}>{FRAME_PROFILES.map((k) => <option key={k.cell} value={k.cell}>{k.title}</option>)}</select>{" "}
        <select className="field-input" aria-label="Size (mm)" value={p.size} onChange={(e) => set({ profile: { cell: p.cell, size: e.target.value } })}>{sizes.map((k) => <option key={k} value={k}>{sizeWords(k)}</option>)}</select>
        <span className="muted nl-small" style={{ display: "block" }}>{p.standard}{p.area ? `, ${p.area} cm² published` : ""}{p.section.kind === "t-slot" ? `. Webs and corners are drawn simplified: ${p.area ? "mass comes from the published area" : "no area is published, so mass isn't given"}.` : ""}{note ? `. ${note}.` : ""}</span>
      </span>
      <span className="k">Corners</span>{chips("corner", FRAME_CORNERS, x.corner)}
      {x.corner === "butt" && <><span className="k">Through</span><span><button type="button" className={`chip${x.swap ? " on" : ""}`} aria-pressed={x.swap} title="The other bar of each corner runs through" onClick={() => set({ swap: !x.swap })}>Other bar</button></span></>}
      <span className="k">Turn</span>{numberBox("turn", x.turn, "°")}
      {frame && <>
        <span className="k">Cut list</span>
        <span>
          <table className="nl-small" data-testid="frame-cuts" aria-label="Cut list">
            <thead><tr><th>Pieces</th><th title="Tip to tip, the longest side">Length</th><th title="How far each end is off square">Angles</th></tr></thead>
            <tbody>{frame.cuts.map((c) => <tr key={c.members.join()} title={c.members.join(", ")}><td>{c.count}</td><td>{mm(c.length)} mm</td><td>{cutAngleWords(c.angles)}{c.note && <span className="muted" style={{ display: "block" }}>{c.note}</span>}</td></tr>)}</tbody>
          </table>
          <span className="muted nl-small" style={{ display: "block" }}>{frame.bars} bar{frame.bars === 1 ? "" : "s"}, {+(frame.total / 1000).toFixed(3)} m in all, tip to tip. The saw's own width isn't in it.</span>
          <button type="button" className="mini" disabled={!item} onClick={() => item && savePartsList(s, item)}>Save as CSV</button>
        </span>
        {frame.notes.length > 0 && <><span className="k">Look at</span><span className="nl-err" role="alert">{frame.notes.join("; ")}</span></>}
      </>}
    </>
  );
}

/** Both halves of a snap fit on one card (Niulang 0252): the clip's numbers, the catch's depth, and the estimate. */
function SnapParams({ snap, numberBox, set, refName }: { snap: NonNullable<FeatureView["snap"]>; numberBox: NumberBox; set(p: Record<string, unknown>): void; refName(id: string): string }) {
  const { clip: c, estimate: e, problem } = snap, k = snap.catch;
  const bad = e.verdict === "over";
  return (
    <>
      <span className="k">Clip on</span><span className="nl-small">{refName(c.face)}</span>
      <span className="k">Hooks into</span><span className="nl-small">{refName(c.wall)}</span>
      <span className="k">Length</span>{numberBox("length", c.length)}
      <span className="k">Thickness</span>{numberBox("thickness", c.thickness)}
      <span className="k">Width</span>{numberBox("width", c.width)}
      <span className="k">Hook depth</span>{numberBox("hook", c.hook)}
      <span className="k">Gap</span>{numberBox("gap", c.gap)}
      <span className="k">Lead-in</span>{numberBox("leadIn", c.leadIn, "°")}
      <span className="k">Along the wall</span>{numberBox("along", c.along)}
      {k && <><span className="k">Catch</span><span className="nl-chips">{([[false, "In the wall"], [true, "Through it"]] as const).map(([v, w]) => (
        <button key={w} type="button" className={`chip${k.through === v ? " on" : ""}`} aria-pressed={k.through === v} title={v ? "Cut right through: the hook can be pushed out from outside" : "A recess: nothing shows outside"} onClick={() => k.through !== v && set({ through: v })}>{w}</button>))}</span></>}
      <span className="k">Strain</span>
      <span data-testid="snap-estimate" data-verdict={e.verdict}>
        <b>about {+(100 * e.strain).toPrecision(2)} %</b>{e.allowed ? <> of {+(100 * e.allowed.once).toPrecision(2)} % allowed once</> : <> · allowed: blank</>}
        <span className={bad ? "nl-err" : "muted nl-small"} role={bad ? "alert" : undefined} style={{ display: "block" }}>{e.text}</span>
        <span className="muted nl-small" style={{ display: "block" }}>Formula: {SNAP_SOURCE}.{e.allowed ? ` Allowed: ${e.allowed.source}.` : ""}</span>
      </span>
      {problem && <><span className="k">Lined up</span><span className="nl-err" role="alert" data-testid="snap-problem">{problem}</span></>}
    </>
  );
}

// ── Batch 19's features in the card (batch 20 item A, Niulang D0154) ─────────────────────────────────

type Chips = <T extends string>(key: string, opts: readonly (readonly [T, string])[], cur: T) => JSX.Element;
const AX = [["x", "X"], ["y", "Y"], ["z", "Z"]] as const;
/** Which of X / Y / Z a unit vector is along (else undefined: shown as numbers only). */
const axisOf = (v: readonly number[] | undefined): "x" | "y" | "z" | undefined => {
  if (!v) return undefined;
  const k = v.findIndex((c) => Math.abs(Math.abs(c) - 1) < 1e-9);
  return k >= 0 && v.every((c, i) => i === k || Math.abs(c) < 1e-9) ? (["x", "y", "z"] as const)[k] : undefined;
};
const unit = (a: "x" | "y" | "z", sign = 1): [number, number, number] => [a === "x" ? sign : 0, a === "y" ? sign : 0, a === "z" ? sign : 0];

/**
 * The numbers and choices of revolve / groove, hole, pattern, boolean, loft, sweep, shell, draft and split, editable in
 * the card (double-click the row: its first number takes the focus). Each change is `feature.edit` (one command API).
 */
function NewFeatureParams({ x, numberBox, chips, set, refName }: { x: Feature; numberBox: NumberBox; chips: Chips; set(p: Record<string, unknown>): void; refName(id: string): string }) {
  const named = (f: Feature) => describeFeature(f).replace(/\bref-[\w-]+/g, refName);
  const onOff = (key: string, on: boolean, words = on ? "on" : "off") => <span><button type="button" className={`chip${on ? " on" : ""}`} aria-pressed={on} aria-label={key} onClick={() => set({ [key]: !on })}>{words}</button></span>;
  const faces = (ids: string[]) => <span className="nl-small">{ids.map((r) => <div key={r}>{refName(r)}</div>)}</span>;
  /** A loft's end square to its section (Niulang 0241): on or off, and how strongly. */
  const square = (key: string, v: number | undefined) => <><button type="button" className={`chip${v !== undefined ? " on" : ""}`} aria-pressed={v !== undefined} aria-label={key} onClick={() => set({ [key]: v === undefined ? 1 : null })}>{v !== undefined ? "on" : "off"}</button>{v !== undefined && numberBox(key, v, "×")}</>;
  switch (x.feature) {
    case "revolve":
    case "groove":
      return (
        <>
          <span className="k">Angle</span>{numberBox("angle", x.angle, "°")}
          <span className="k">Side</span>{chips("sideType", SIDES, x.sideType)}
          {x.sideType === "two-sides" && <><span className="k">Angle 2</span>{numberBox("angle2", x.angle2 ?? 0, "°")}</>}
          <span className="k">Axis</span>{"sketchAxis" in x.axis ? chips("axis", [["v", "Sketch V"], ["h", "Sketch H"]] as const, x.axis.sketchAxis) : <span className="nl-small">{named(x).replace(/^.* about /, "").replace(/, sketch .*$/, "")}</span>}
          <span className="k">Reversed</span>{onOff("reversed", x.reversed)}
        </>
      );
    case "hole":
      return (
        <>
          <span className="k">Size</span><span><select className="field-input" aria-label="size" value={x.size} onChange={(e) => set({ size: e.target.value })}>{["M2", "M2.5", "M3", "M4", "M5", "M6", "M8", "M10"].map((m) => <option key={m}>{m}</option>)}</select></span>
          <span className="k">Kind</span>{chips("hole", [["simple", "Clearance"], ["counterbore", "Counterbore"], ["countersink", "Countersink"], ["tapped", "Tapped"], ["insert", "Insert"]] as const, x.hole)}
          <span className="k">Fit</span>{chips("fit", [["fine", "Fine"], ["normal", "Normal"], ["coarse", "Coarse"]] as const, x.fit)}
          <span className="k">Depth</span>{x.depth !== undefined ? <span>{numberBox("depth", x.depth)} <button type="button" className="chip" onClick={() => set({ depth: null })}>Through all</button></span> : <span><button type="button" className="chip on" aria-pressed>Through all</button> <button type="button" className="chip" onClick={() => set({ depth: 5 })}>A depth</button></span>}
        </>
      );
    case "pattern": {
      const dir = axisOf(x.direction);
      const neg = !!x.direction && x.direction.some((c) => c < -1e-9);
      return (
        <>
          <span className="k">Kind</span><span><span className="chip on">{x.pattern === "linear" ? "Linear" : x.pattern === "polar" ? "Polar" : "Mirror"}</span></span>
          <span className="k">Of</span><span className="nl-small">{x.whole ? "the whole body" : x.features.join(", ")}</span>
          {x.pattern !== "mirror" && <><span className="k">Count</span>{numberBox("occurrences", x.occurrences, "×")}</>}
          {x.pattern === "linear" && <>
            <span className="k">Along</span>{dir ? <span>{chips("dirAxis", AX, dir)} <button type="button" className={`chip${neg ? " on" : ""}`} aria-pressed={neg} onClick={() => set({ direction: unit(dir, neg ? 1 : -1) })}>Reverse</button></span> : <span className="nl-small">({x.direction?.join(", ")})</span>}
            <span className="k">Length</span>{numberBox("length", x.length ?? 0)}
          </>}
          {x.pattern === "polar" && <><span className="k">Angle</span>{numberBox("angle", x.angle, "°")}</>}
          {(x.axisRef || x.axisEdge) && <><span className="k">About</span><span className="nl-small">{x.axisRef ? refName(x.axisRef) : edgeWords(x.axisEdge!, refName)}</span></>}
          {x.pattern === "mirror" && x.planeRef && <><span className="k">Across</span><span className="nl-small">{refName(x.planeRef)}</span></>}
          {x.pattern === "mirror" && x.plane && !x.planeRef && <><span className="k">Across</span>{axisOf(x.plane.normal) ? chips("planeAxis", [["x", "YZ plane"], ["y", "XZ plane"], ["z", "XY plane"]] as const, axisOf(x.plane.normal)!) : <span className="nl-small">normal ({x.plane.normal.join(", ")})</span>}</>}
        </>
      );
    }
    case "boolean":
      return (
        <>
          <span className="k">Operation</span>{chips("operation", [["join", "Join"], ["subtract", "Subtract"], ["intersect", "Intersect"]] as const, x.operation)}
          <span className="k">With</span><span className="nl-small">{x.bodies.join(", ")} (rebuilt here when it changes)</span>
        </>
      );
    case "thicken":
      return (
        <>
          <span className="k">{x.result === "surface" ? "Distance" : "Thickness"}</span>{numberBox("thickness", x.thickness)}
          <span className="k">Side</span>{chips("side", [["out", "Out"], ["in", "In"], ...(x.surface && x.result !== "surface" ? [["both", t("Both ways")] as const] : [])], x.side)}
          {x.surface ? <><span className="k">Surface</span><span className="nl-small">{x.surface}</span></> : <><span className="k">Faces</span>{faces(x.faces)}</>}
        </>
      );
    case "trim":
      return x.extend !== undefined ? <><span className="k">Extend by</span>{numberBox("extend", x.extend)}</> : null;
    case "loft":
      return (
        <>
          <span className="k">Sections</span><span className="nl-small">{x.sections.join(" → ")}</span>
          {x.guides && <><span className="k">Guides</span><span className="nl-small">{x.guides.join(", ")}</span></>}
          <span className="k">Square start</span><span className="nl-chips">{square("squareStart", x.squareStart)}</span>
          <span className="k">Square end</span><span className="nl-chips">{square("squareEnd", x.squareEnd)}</span>
          <span className="k">Ruled</span>{onOff("ruled", x.ruled)}
          <span className="k">Closed</span>{onOff("closed", x.closed)}
          <span className="k">Cut</span>{onOff("subtractive", x.subtractive)}
        </>
      );
    case "sweep":
      return (
        <>
          <span className="k">Profile</span><span className="nl-small">{x.profile}</span>
          {(x.path || x.paths) && <><span className="k">Path</span><span className="nl-small">{[x.path, ...(x.paths ?? [])].filter(Boolean).join(" + ")}</span></>}
          {x.points && <><span className="k">Path</span><span className="nl-small">a curve through {x.points.length} points</span></>}
          {x.helix && <>
            <span className="k">Pitch</span>{numberBox("helix.pitch", x.helix.pitch)}
            <span className="k">Height</span>{numberBox("helix.height", x.helix.height)}
            <span className="k">Radius</span>{numberBox("helix.radius", x.helix.radius)}
          </>}
          {x.guide ? <><span className="k">Guide</span><span className="nl-small">{x.guide}</span></> : <>
            <span className="k">Twist</span>{numberBox("twist", x.twist ?? 0, "°")}
            <span className="k">Size at the end</span>{numberBox("endScale", x.endScale ?? 1, "×")}
          </>}
          <span className="k">Cut</span>{onOff("subtractive", x.subtractive)}
        </>
      );
    case "shell":
      return (
        <>
          <span className="k">Wall</span>{numberBox("thickness", x.thickness)}
          <span className="k">Outward</span>{onOff("outward", x.outward)}
          <span className="k">Open</span>{faces(x.faces)}
        </>
      );
    case "draft":
      return (
        <>
          <span className="k">Angle</span>{numberBox("angle", x.angle, "°")}
          <span className="k">Pull</span>{axisOf(x.pull) ? chips("pullAxis", AX, axisOf(x.pull)!) : <span className="nl-small">({x.pull.join(", ")})</span>}
          <span className="k">Faces</span>{faces(x.faces)}
        </>
      );
    case "split":
      return x.of ? (
        <><span className="k">Of</span><span className="nl-small">the other side of {x.of.feature} (body {x.of.body}), rebuilt when it changes</span></>
      ) : (
        <>
          <span className="k">By</span><span className="nl-small">{x.face ? refName(x.face) : `plane (${x.plane?.origin.join(", ")}) ⟂ (${x.plane?.normal.join(", ")})`}</span>
          <span className="k">Offset</span>{numberBox("offset", x.offset)}
          <span className="k">Keep</span>{chips("keep", [["back", "Behind"], ["front", "In front"]] as const, x.keep)}
        </>
      );
    default:
      return null;
  }
}

// ── Direct edits (Niulang D0049, D0050) ──────────────────────────────────────

const edgeWords = (e: EdgePick, name: (id: string) => string) => ("between" in e ? `the edge between ${name(e.between[0])} and ${name(e.between[1])}` : `the edge around ${name(e.of)}`);
type NumberBox = (key: string, value: number, unit?: string) => JSX.Element;

/** A direct edit's numbers in Details: the distance, the move (x, y, z), the angle; Enter or leaving the box rebuilds. */
function DirectParams({ x, numberBox, set, refName }: { x: Extract<Feature, { feature: "direct" }>; numberBox: NumberBox; set(p: Record<string, unknown>): void; refName(id: string): string }) {
  const p = x.params as { distance?: number; by?: [number, number, number]; angle?: number; axis?: { origin: number[]; dir: number[] }; axisRef?: string; axisEdge?: EdgePick; factor?: number; about?: number[]; plane?: { origin: number[]; normal: number[] }; planeRef?: string; hole?: number; join?: number; within?: number };
  return (
    <>
      <span className="k">Edit</span><span><span className="chip on">{DIRECT_TITLES[x.op as DirectOp] ?? x.op}</span></span>
      {x.faces.length > 0 && <><span className="k">Faces</span><span className="nl-small">{x.faces.map((r) => <div key={r}>{refName(r)}</div>)}</span></>}
      {x.op === "push-pull" && <><span className="k">Distance</span>{numberBox("distance", p.distance ?? 0)}</>}
      {(x.op === "move" || x.op === "move-body") && (["x", "y", "z"] as const).map((a, i) => (
        <span key={a} style={{ display: "contents" }}>
          <span className="k">Move {a}</span>
          <span><input key={`${x.id}:${a}:${p.by?.[i]}`} className="field-input nl-num" type="number" step="any" defaultValue={p.by?.[i] ?? 0} aria-label={`move ${a}`}
            onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
            onBlur={(e) => { const v = Number(e.currentTarget.value); const by = [...(p.by ?? [0, 0, 0])] as [number, number, number]; if (Number.isFinite(v) && v !== by[i]) { by[i] = v; set({ by }); } }} /> mm</span>
        </span>
      ))}
      {x.op === "scale-body" && <><span className="k">Factor</span>{numberBox("factor", p.factor ?? 1, "×")}<span className="k">About</span><span className="nl-small">({(p.about ?? [0, 0, 0]).join(", ")})</span></>}
      {x.op === "mend-body" && <><span className="k">Fill holes up to</span>{numberBox("hole", p.hole ?? 0)}<span className="k">Join edges within</span>{numberBox("join", p.join ?? 0)}</>}
      {x.op === "thin-body" && <><span className="k">Surface may move</span>{numberBox("within", p.within ?? 0)}</>}
      {x.op === "mirror-body" && <><span className="k">Across</span><span className="nl-small">{p.planeRef ? refName(p.planeRef) : `plane (${p.plane?.origin.join(", ")}) ⟂ (${p.plane?.normal.join(", ")})`}</span></>}
      {x.op === "rotate-body" && <><span className="k">Angle</span>{numberBox("angle", p.angle ?? 0, "°")}<span className="k">About</span><span className="nl-small">{p.axisRef ? refName(p.axisRef) : p.axisEdge ? edgeWords(p.axisEdge, refName) : `(${p.axis?.dir.join(", ")}) through (${p.axis?.origin.join(", ")})`}</span></>}
      {x.op === "rotate" && <><span className="k">Angle</span>{numberBox("angle", p.angle ?? 0, "°")}<span className="k">About</span><span className="nl-small">({p.axis?.dir.join(", ")}) through ({p.axis?.origin.join(", ")})</span></>}
    </>
  );
}
