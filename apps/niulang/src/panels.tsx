/**
 * Niulang's windows in the dock (Niulang D0018): Items, 3D (with its cards at the click, cards.tsx, Niulang D0109), Chat,
 * Explorer, Whiteboard and read-only files. The look is @qixi/ui's (AGENTS.md "One look"); the chat,
 * explorer, ink and whiteboard are @qixi/workbench's, over Niulang's adapters (chat.ts, stores.ts).
 */
import { plainError } from "@qixi/workbench";
import { whiteboardItem } from "./stores.ts";
import { useEffect, useMemo, useRef, useState, useContext } from "react";
import { type BodyTreeView, type Interface, type NamedRef } from "@niulang/core";
import { safetyOf, useViewCubeShown, boxText, TOGETHER, JustAdd, openAccount, ownerPicks, aiName, askBeforeClose, noteHint, CHOOSE, noAiWords, looksOnly, ModelSettingsForm, CameraCapture, Chat, isOwner, lazyPanel, PhoneRows, useChatAi, useNoSpeech, typingIn, Explorer, type FileEntry, KB_ROOT_NAME, kbRootDetail, type InkStore, Markdown, MicButton, useClearTalk, PanelInkTarget, type SlashCommand, touchScreen, useTalkKey, useVoice, voiceFailed, useWebcam, Whiteboard, type WhiteboardStore, beginTalk, createTalkInsert, deliverRelease, finishTalk, talkAutoSend } from "@qixi/workbench";
import { said } from "@zhinu/core/words";
import { cellNameOf, chapterOfFile, isJsonlFile, jsonlToMarkdown, type SessionClient, showCombo, type VoiceStatus, type SpokenWord } from "@zhinu/core";
import { useKeymap } from "./keys.tsx";
import { useAddons } from "./use-addons.ts";
import { chatStore, niulangChatHost, niulangCommands, niulangChatInk } from "./chat.ts";
import { cornerClick, cornerLabel } from "./corners.tsx";
import { strengthHighlights, useStrength } from "./strength-open.tsx";
import { exactHighlights, useExactForm } from "./exact-form.tsx";
import { ToleranceLabel } from "./tolerance-form.tsx";
import { DimLabels, followPicks, MeasureCard, MeasurementsGroup, selectDimension, shapeOf, toolClick, ViewTools } from "./tools.tsx";
import { ParamsTable, SectionRow } from "./outputs-ui.tsx";
import { usersOfRef, ViewCards, ViewProblem } from "./cards.tsx";
import { FaceColourMenu } from "./colour-ui.tsx";
import { nameStatus } from "./name-status.ts";
import { CellExampleNews } from "./cell-example-news.tsx";
import { BodyTrees, type SketchRow } from "./features-panel.tsx";
import { purposeOf, typeLabel, typeNames } from "./type-names.ts";
import { MateLayer } from "./mates-panel.tsx";
import { lensHighlights, useReviewLens } from "./review-lens.tsx";
import { DrawModelLayer, DrawStrip } from "./draw-model.tsx";
import { NiulangSettingsCtx } from "./settings.tsx";
import { newPartWaiting, PadForm } from "./pad-form.tsx";
import { DriveRow } from "./drive-panel.tsx";
import { refitRoutes, RoutesRow } from "./route-panel.tsx";
import { SketchList } from "./sketch-open.tsx";
import { NEW_PART_EVENT } from "./item-sections.ts";
import { itemOfPath, type ItemRow, NiulangCtx, SlotsCtx, useNiulang } from "./state.tsx";
import { isNarrow, isOneEntry, paneOpen } from "./pane-state.ts";
import { askAddCell, CellRow } from "./cell-find.tsx";
import { mayLoseIt, unfinished } from "./unfinished.ts";
import { VIEW_IDS } from "./windows.ts";
import { firstDrawn } from "./session.ts";
import { ROW_ICON } from "./icons.tsx";
import { ViewInk } from "./view-ink-layer.tsx";
import { camTick, type CamTick, useCamTick, useValue } from "./view-stores.ts";
import { PointersIn3d } from "./people-pointers.tsx";
import { type Highlight, type MarkerSpec, Viewer, type ViewerCamera } from "@qixi/view3d/viewer";
import { makeHighlights } from "./make-open.ts";
import { openInZhinu } from "./other-app.ts";
import { onBreadboard, opensHere } from "./workspace-rows.ts";
import { useFirstPicture } from "./wired/first-picture.ts";
import { useSlicer } from "./slicer-open.ts";
// The breadboard and its run on the 3D view (Niulang 0257): loads when a window first shows one.
const SlicerForm = lazyPanel(() => import("./slicer-form.tsx"), "SlicerForm", null);
const BreadboardLayer = lazyPanel(() => import("./wired/BreadboardLayer.tsx"), "BreadboardLayer");
const KnowledgePreview = lazyPanel(() => import("./knowledge-panel.tsx"), "KnowledgePreview");

/** The open item's kind, as the Items panel's heading. */
const KIND_ONE: Record<ItemRow["cellKind"], string> = { assembly: "Assembly", system: "System", board: "Board", mechanical: "Part", cable: "Cable", software: "Software" };

/** Ask the app to show a window (App.tsx listens). */
export const showPanel = (id: string, params?: Record<string, unknown>) => window.dispatchEvent(new CustomEvent("niulang-panel", { detail: params ? { id, params } : id }));

/**
 * What a window says when it has nothing of the open item to show (Niulang D0053): opening, not in the knowledge
 * base, couldn't be read, or nothing open. Never the previous item's contents.
 */
export function openNote(s: Pick<ReturnType<typeof useNiulang>, "selected" | "opening" | "items" | "model"> & { slot?: { given?: unknown } }): string | undefined {
  const title = (id: string) => s.items.find((i) => i.id === id)?.title ?? id;
  if (s.model && s.model.id === s.selected) return undefined;
  const o = s.opening;
  // The page's open cell isn't in the knowledge base (KiCad's demos, a folder opened on its own): there is nowhere for a 3D.
  if (o?.state === "missing" && s.slot?.given) return `${o.id} is not a cell of the knowledge base, so it has no 3D view. Open another cell and this window follows it, or pick one in its title.`;
  if (o?.state === "missing") return `There is no cell "${o.id}" in the knowledge base (it may have been removed or renamed). Pick one in the Workspace.`;
  if (o?.state === "failed") return `Couldn't open ${title(o.id)}: ${o.text ?? "unknown error"}`;
  if (s.selected) return `Opening ${title(s.selected)}…`;
  return undefined;
}

// ── The feature pane (in the 3D window) ──────────────────────────────────────

/** The feature pane's open / closed, remembered per window kind (L9: "collapsible to a thin strip"). */
const PANE_KEY = "niulang.featurePane.3d";
/** In a low window an assembly's list starts folded, so the picture has the room; unfolded there by the person, it stays (Q0099). */
const LOW_PANE_KEY = "niulang.featurePane.low";
const lowPaneOpen = () => { try { return localStorage.getItem(LOW_PANE_KEY) === "open"; } catch { return false; } };
const paneOpenAtFirst = () => {
  try { return localStorage.getItem(PANE_KEY) !== "closed"; } catch { return true; }
};

/**
 * The feature pane (batch 25 L9, Niulang 0218; Ben, 2026-12-03, to a slim pane inside the 3D window: "agreed"): what
 * is inside the window's cell, on the 3D view's left. A part: its features in build order with their sketches (direct
 * edits and an imported STEP are features too, Niulang D0049), "Named by you", its measurements, and New sketch / Pad
 * a sketch at the foot. An assembly: its parts and mates. The header names the cell (click: its card), with a status
 * line only when something needs saying. Before batch 25 this was the Items panel (Niulang D0077, D0110–D0112); the
 * workspace (workspace-panel.tsx) now shows how cells relate. Collapses to a thin strip, remembered.
 */
export function FeaturePane({ width, low = false }: { width: number; low?: boolean }) {
  const s = useNiulang();
  const [filter, setFilter] = useState("");
  const [sketches, setSketches] = useState<SketchRow[]>([]);
  // The person's choice, remembered (L9); a click in this situation (this cell, this width class) wins over the
  // automatic folding: narrow window (d5b), one-entry cell (d6). pane-state.ts says which.
  const [pref, setPref] = useState(paneOpenAtFirst), [lowPref, setLowPref] = useState(lowPaneOpen);
  const [force, setForce] = useState<boolean>();
  const [waiting, setWaiting] = useState(newPartWaiting);
  const setOpen = (on: boolean) => {
    (low ? setLowPref : setPref)(on);
    setForce(on);
    try { localStorage.setItem(low ? LOW_PANE_KEY : PANE_KEY, on ? "open" : "closed"); } catch { /* not remembered */ }
  };
  // New part… (Add a cell) starts Pad a sketch here: the pane opens for it.
  useEffect(() => {
    const show = () => { if (s.slot.front) setForce(true); setWaiting(false); };
    window.addEventListener(NEW_PART_EVENT, show);
    return () => window.removeEventListener(NEW_PART_EVENT, show);
  }, [s.slot.front]);
  const narrow = isNarrow(width);
  useEffect(() => setForce(undefined), [s.selected, narrow, low]);
  const f = filter.trim().toLowerCase();
  const item = s.items.find((i) => i.id === s.selected);
  const part = item?.cellKind === "mechanical";
  const here = !!item && s.model?.id === item.id;
  const nFeatures = Object.values(s.trees).reduce((n, t) => n + t.features.length, 0);
  // d6: one entry once the cell is read (an assembly's mates once they are).
  const allF = Object.values(s.trees).flatMap((t) => t.features);
  // A schematic's cell with no 3D yet (Zhinü's 3D window opens on it, Qixi Q0089): the pane is where one begins.
  const begin = here && !!item.noBody && !s.bodies.length;
  const oneEntry = here ? !begin && isOneEntry({
    kind: item.cellKind, features: nFeatures, imports: allF.filter((x) => x.feature.feature === "imported").length, bodies: s.bodies.length,
    named: s.refs.filter((r) => refNamed(r.ref)).length, parts: s.model?.instances.length ?? 0, mates: s.mate.mates?.mates.length ?? 0,
  }) : undefined;
  const open = paneOpen({ pref: low ? lowPref : pref, force, width, oneEntry, waiting });
  const kind = item ? (item.cellKind === "assembly" ? `assembly · ${s.model?.instances.length ?? 0} parts · ${s.mate.mates?.mates.length ?? 0} mates` : item.cellKind === "mechanical" ? `part · ${nFeatures} feature${nFeatures === 1 ? "" : "s"}` : KIND_ONE[item.cellKind].toLowerCase()) : "";
  const status = here ? itemStatus(s, sketches) : [];
  const foot = (!item || part || !!item.noBody) && (
    <div className={`${item ? "nl-in-item " : ""}nl-items-foot`}>
      <SketchList filter={f} rows={false} onRows={setSketches} />
      <PadForm />
      <div className="muted nl-small">Or ask the chat: “pad the rectangle 5 mm”. Every tool and key: ?.</div>
    </div>
  );
  // One tree for both states (review fix): the section and its foot stay where they are, so collapsing or expanding
  // never remounts Pad a sketch / New sketch (a half-filled form survives, and New part… with the pane collapsed
  // opens the pane on its form).
  return (
    <aside className={open ? "nl-pane nl-side" : "nl-pane closed"} aria-label="Features" data-testid="feature-pane" data-open={open} data-width={width}>
      {open ? (
        <div className="nl-pane-head">
          {/* What the cell is ("part · 4 features"), first in the filter line (a long one, an assembly's, takes its own line above the filter): its name is in the cell pill above, so the box
              repeating it went (batch 34 d1/t10; Ben, 2026-12-12: "the box saying "Cube pyramid (test)" is redundant since
              already says in that top dropdown"). A click still opens the cell's card. */}
          {item && (
            <button type="button" className="mini nl-item-kind" aria-pressed={s.card?.kind === "item"} data-testid="item-header" data-cell={item.title} onClick={() => { s.setFeature(undefined); s.setCard({ kind: "item" }); }} title={`${item.title} (switch in the cell pill above, or the Workspace): click for its card`} aria-label={`${item.title}, ${kind}: open its card`}>
              <span data-testid="item-kind">{kind}</span>
            </button>
          )}
          <input className="tree-field nl-filter" type="search" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter…" aria-label="Filter the open cell's features, refs and sketches" title="Filter the features, faces and sketches" />
          <button type="button" className="mini" onClick={() => setOpen(false)} title="Hide the features (a thin strip stays)" aria-label="Hide the features" aria-expanded>‹</button>
        </div>
      ) : (
        <button type="button" className="nl-pane-strip" onClick={() => setOpen(true)} title="Show the features of this cell" aria-label="Show the features" aria-expanded={false}>›</button>
      )}
      {/* One section either way, so Pad a sketch keeps its answer when padding a new part opens it; hidden (still
          mounted) while the pane is collapsed, so its forms still answer the dropdown and the keys. */}
      <section data-testid="open-item" data-item={item?.id} hidden={!open}>
        {open && (item ? (
          <>
            {status.length > 0 && <div className="nl-item-status nl-small" role="status" data-testid="item-status">{status.join(" · ")}</div>}
            {here && <KeepAll />}
            {here ? (item.cellKind === "assembly" ? <AssemblyTree /> : <BodyTrees filter={f} sketches={sketches} />) : <p className="muted nl-small" role="status">{openNote(s)}</p>}
            {here && <NamedByYou filter={f} />}
            {here && <MeasurementsGroup />}
          </>
        ) : (
          <p className="muted" role="status">{s.opening?.state === "missing" ? openNote(s) : s.items.length ? "Nothing open: pick a cell above, or in the Workspace." : s.error ? "" : "No cells yet."}{s.opening?.state !== "missing" && !s.error && s.client.hello.access?.level !== "viewer" && <> <button type="button" className="link in-text" onClick={() => askAddCell()}>Add your own</button> or <button type="button" className="link in-text" onClick={() => askAddCell("", "example")}>start from an example</button>.</>}</p>
        ))}
        {/* New sketch… and Pad a sketch… (the pane's tools since L9; also find-a-command and the chat): their forms open here, in a quiet footer. */}
        {!(s.slot.given && s.opening?.state === "missing") && foot}
      </section>
    </aside>
  );
}

/**
 * Keep all (N) / Drop all at the top of Items when more than one agent change waits (Manual mode, Zhinü D0380;
 * batch 17 item 18, Ben: "can you move the keep buttons all to the item side bar, that way consolidated"): the
 * open part's proposed features, or the open assembly's proposed mates. In Auto mode nothing waits.
 */
function KeepAll() {
  const s = useNiulang();
  const trees = Object.values(s.trees).map((t) => ({ body: t.body.id, pending: t.pending.filter((x) => !s.deciding[x]) })).filter((t) => t.pending.length);
  const mates = s.model?.kind === "assembly" ? (s.mate.mates?.mates ?? []).filter((m) => m.state === "proposed") : [];
  const n = trees.reduce((k, t) => k + t.pending.length, 0) + mates.length;
  if (n < 2) return null;
  const all = (keep: boolean) => {
    for (const t of trees) void s.decide(t.body, { keep, marks: t.pending });
    void (async () => { for (const m of mates) await s.mate.decide(m.id, keep); })();
  };
  return (
    <div className="nl-actions nl-keep-all" data-testid="keep-all">
      <span className="muted nl-small">{n} waiting for you</span>
      <button type="button" className="primary" onClick={() => all(true)}>Keep all ({n})</button>
      <button type="button" className="mini" onClick={() => all(false)}>Drop all</button>
    </div>
  );
}

/** The header's status line (item 18): split and lost names that matter (name-status.ts), sketches with free values. */
function itemStatus(s: ReturnType<typeof useNiulang>, sketches: SketchRow[]): string[] {
  const out: string[] = [];
  const v = s.viewer.current;
  // Named as several faces from the start (the triangles making exact kept, Niulang 0256): nothing split it.
  const several = new Set(Object.values(s.trees).flatMap((t) => t.features).flatMap(({ feature: f }) => (f.feature === "imported" ? Object.entries(f.names ?? {}).filter(([, x]) => x.length > 1).map(([id]) => id) : [])));
  out.push(...nameStatus(s.refs.map(({ ref, body }) => {
    const faces = v?.facesOfRefOn(body.key, ref.id) ?? [];
    const one = !several.has(ref.id) && (ref.about ?? []).some((a) => typeof a.subject === "string" && a.subject.startsWith("feature:"));
    return {
      ref, matters: (!!ref.lost || faces.length > 1) && (refNamed(ref) || usersOfRef(s, ref.id, body.key).length > 0),
      pieces: one && faces.length > 1 ? faces.flatMap((f) => v?.faceFit(body.key, f) ?? []) : [],
    };
  })));
  const free = sketches.filter((k) => k.status !== "fully");
  if (free.length === 1) out.push(`1 sketch has ${free[0]!.status === "under" ? `${free[0]!.dof} free value${free[0]!.dof === 1 ? "" : "s"}` : "too many constraints"}`);
  else if (free.length > 1) out.push(`${free.length} sketches aren't fully constrained`);
  return out;
}

/** "Named by you" (item 18): only the names a person gave; the full References list went (faces are on their cards). */
function NamedByYou({ filter }: { filter: string }) {
  const s = useNiulang();
  const named = s.refs.filter(({ ref }) => refNamed(ref) && (!filter || ref.name.toLowerCase().includes(filter)));
  if (!named.length) return null;
  return (
    <div className="nl-named" data-testid="named-by-you">
      <div className="muted nl-small nl-named-h">Named by you</div>
      {named.map(({ ref, body }) => (
        <button key={`${body.key}/${ref.id}`} type="button" className={`nl-trow nl-i1${s.focusRef === ref.id ? " sel" : ""}${ref.lost ? " off" : ""}`} data-ref={ref.id}
          onClick={() => { s.setFeature(undefined); s.setFocusRef(ref.id); s.setCard({ kind: "ref", ref: ref.id }); if (s.model?.kind === "assembly") s.ask(`ref:${ref.id}`); }}>
          <span className="nl-tw" /><span className="nl-ic" aria-hidden="true">{ROW_ICON.named}</span><span className="nl-g">{ref.name}</span><span className="nl-v">{ref.lost ? "lost" : "face"}</span>
        </button>
      ))}
    </div>
  );
}

/** A ref someone named or renamed (Niulang D0079): one a feature made keeps its feature's link and no aliases until renamed. */
function refNamed(r: NamedRef): boolean {
  if (r.aliases.length) return true;
  return !(r.about ?? []).some((a) => typeof a.subject === "string" && a.subject.startsWith("feature:"));
}

/**
 * An assembly in Items (item 18): Parts and Mates, each row with its type word. Double-click a part to edit it in
 * place: its features unfold under it with a breadcrumb; Esc (or the assembly's name) steps back out. What's open
 * decides the tools in the strip, not a workbench (Niulang D0112).
 */
function AssemblyTree() {
  const s = useNiulang();
  const m = s.model!;
  const [inPlace, setInPlace] = useState<{ inst: string; trees: BodyTreeView[] }>();
  useEffect(() => setInPlace(undefined), [m.id]);
  // Always listening (not only while a part is open): a listener added after the breadcrumb painted missed an Esc
  // pressed right away (batch-16 merge, cards.spec). Nothing open: setting undefined again changes nothing.
  useEffect(() => {
    const on = (e: KeyboardEvent) => { if (e.key === "Escape" && !typingIn(e.target)) setInPlace(undefined); };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);
  const edit = (instId: string) => void s.run("Opening the part…", async () => {
    const inst = m.instances.find((i) => i.id === instId)!;
    const trees: BodyTreeView[] = [];
    for (const b of inst.view.bodies) { try { trees.push(await s.call("body.get", { body: b.body.id })); } catch { /* an imported STEP: no features */ } }
    setInPlace({ inst: instId, trees });
  });
  const mates = s.mate.mates?.mates ?? [];
  const editing = inPlace && m.instances.find((i) => i.id === inPlace.inst);
  const boughtPart = m.instances.some((i) => i.body);
  return (
    <div className="nl-tree" data-testid="assembly-tree">
      {editing && (
        <div className="nl-crumb nl-small" data-testid="breadcrumb">
          <button type="button" className="link" onClick={() => setInPlace(undefined)}>{m.title}</button> › <b>{editing.alias}</b> <span className="muted">(Esc steps out)</span>
        </div>
      )}
      <div className="muted nl-small nl-named-h">Parts</div>
      {m.instances.map((i) => {
        // A bought part's assembly (it places its own bodies, Niulang 0229): each other part may come with it.
        const k = i.view.item.cellKind === "board" ? "board" : "part";
        const open = inPlace?.inst === i.id;
        return (
          <div key={i.id}>
            <div className={`nl-trow nl-i1${open ? " sel" : ""}`} role="treeitem" tabIndex={0} data-instance={i.id} aria-expanded={open}
              onDoubleClick={() => (open ? setInPlace(undefined) : edit(i.id))} onKeyDown={(e) => { if (e.key === "Enter") edit(i.id); }}
              title="Double-click to edit it in place">
              <span className="nl-tw" aria-hidden="true">{open ? "▾" : "▸"}</span><span className="nl-ic" aria-hidden="true">{k === "board" ? ROW_ICON.board : ROW_ICON.part}</span>
              <span className="nl-g">{i.alias}</span>{!(i.supplied || (boughtPart && !i.body)) && <span className="nl-v nl-type">{i.body ? "own body" : k}</span>}
              {/* Supplied with the cell (Niulang 0229): it comes inside the bought part, so it is no line of the parts list. */}
              {(i.supplied || (boughtPart && !i.body)) && (
                <button type="button" className={`chip${i.supplied ? " on" : ""}`} data-supplied={i.supplied ? "yes" : "no"} aria-pressed={!!i.supplied} aria-label={`Supplied with ${m.title}`}
                  title={i.supplied ? `${i.alias} comes with ${m.title} (no line of the parts list): click to buy it on its own` : `Click if ${i.alias} comes inside ${m.title} as bought (then it is no line of the parts list)`}
                  onClick={(e) => { e.stopPropagation(); void s.run(i.supplied ? "Buying it on its own…" : "Marking it supplied with…", () => s.call("assembly.supplied", { assembly: m.id, instance: i.id, supplied: !i.supplied })); }}>
                  Supplied
                </button>
              )}
            </div>
            {open && inPlace.trees.flatMap((t) => {
              const names = typeNames(t.features.map((f) => f.feature));
              return t.features.map((f) => {
                const tn = names.get(f.feature.id) ?? f.feature.feature;
                const purpose = purposeOf(f.feature, tn);
                return (
                  <div key={f.feature.id} className="nl-trow nl-i2" data-in-place={f.feature.id} title={f.text}>
                    <span className="nl-tw" /><span className="nl-g">{purpose ?? typeLabel(f.feature, tn)}{purpose && <span className="nl-type"> · {typeLabel(f.feature, tn)}</span>}</span>
                  </div>
                );
              });
            })}
            {open && !inPlace.trees.length && <div className="nl-trow nl-i2 muted nl-small">An imported STEP: no features to list.</div>}
          </div>
        );
      })}
      <div className="muted nl-small nl-named-h">Mates</div>
      {/* An agent's proposed mate (Manual mode, Zhinü D0380) is kept or dropped here, on its own row: dashed, ✓ / ✕, the reason on hover. */}
      {mates.map((x) => (
        <div key={x.id} className={`nl-trow nl-i1${x.state === "proposed" ? " prop" : ""}`} data-mate={x.id} data-state={x.state}
          title={x.state === "proposed" ? `Proposed by ${x.provenance.by}${x.reason ? `: ${x.reason}` : ""}` : x.reason}>
          <span className="nl-tw" /><span className="nl-ic" aria-hidden="true">{ROW_ICON.mate}</span><span className="nl-g">{x.title}</span><span className="nl-v nl-type">{x.state === "proposed" ? "proposed " : ""}mate · {x.mate}</span>
          {x.state === "proposed" && (
            <>
              <button type="button" className="mini" aria-label={`Keep ${x.title}`} title={`Keep the agent's mate (${x.provenance.by}${x.reason ? `: ${x.reason}` : ""})`} onClick={(e) => { e.stopPropagation(); void s.mate.decide(x.id, true); }}>✓</button>
              <button type="button" className="mini" aria-label={`Drop ${x.title}`} title="Drop the agent's mate" onClick={(e) => { e.stopPropagation(); void s.mate.decide(x.id, false); }}>✕</button>
            </>
          )}
        </div>
      ))}
      {!mates.length && <div className="nl-trow nl-i1 muted nl-small">None yet: J draws one.</div>}
    </div>
  );
}

// ── 3D ───────────────────────────────────────────────────────────────────────

/**
 * The window an element is in, live: dockview moves a popped-out window's content into the new window's
 * document without remounting it, so this looks again on a short timer (and on focus).
 */
export function useHostWindow(el: React.RefObject<HTMLElement | null>): Window {
  const [win, setWin] = useState<Window>(window);
  useEffect(() => {
    const look = () => {
      const w = el.current?.ownerDocument.defaultView;
      if (w && w !== win) setWin(w);
    };
    look();
    const t = setInterval(look, 400);
    return () => clearInterval(t);
  }, [win]);
  return win;
}

/**
 * A 3D window (batch 26 N3, Niulang 0221): its own cell, from its slot (`view` is the first, `view:1`… the others), so
 * two windows show two cells, each with its own feature pane, picks and cards.
 */
export function ViewWindow({ panelId, ink, searchFirst, find }: { panelId: string; ink: InkStore; searchFirst?: number | undefined; find?: React.ReactNode }) {
  const slots = useContext(SlotsCtx);
  const s = slots[Math.max(0, (VIEW_IDS as readonly string[]).indexOf(panelId))];
  if (!s) return null;
  return (
    <NiulangCtx.Provider value={s}>
      <ViewPanel ink={ink} searchFirst={searchFirst} find={find} />
    </NiulangCtx.Provider>
  );
}

/** A 3D window lower than this (px), as beside a schematic on a laptop, is low. */
const LOW = 520;

/** The rows a low window folds behind a word each in the cell's row, for an assembly (Q0099). What the person unfolded stays, in this browser. */
const ROWS = ["Bodies", "Motion", "Cables"] as const;
type Row = (typeof ROWS)[number];
const ROWS_KEY = "niulang.lowRows";
const rowsAtFirst = (): Row[] => { try { return ROWS.filter((r) => (localStorage.getItem(ROWS_KEY) ?? "").split(",").includes(r)); } catch { return []; } };

export function ViewPanel({ ink, searchFirst, find }: { ink: InkStore; searchFirst?: number | undefined; find?: React.ReactNode }) {
  const s = useNiulang();
  // The window's width, for the feature pane (d5b: it folds away under ~500 px); low, its rows stay one line each, so the picture keeps room.
  const win3d = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0), [low, setLow] = useState(false);
  useEffect(() => {
    const el = win3d.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    // Behind another tab it has no size: the rows and the pane stay as they were.
    const measure = () => { if (!el.clientWidth || !el.clientHeight) return; setWidth(el.clientWidth); setLow(el.clientHeight < LOW); };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, []);
  const { model, bodies, holes, viewer, breadboard: bench } = s;
  const [unfolded, setUnfolded] = useState(rowsAtFirst);
  const folds = low && !bench && model?.kind === "assembly";
  const has: Record<Row, boolean> = { Bodies: bodies.length > 1, Motion: s.drive.choices.length > 0 || !!(model?.kind === "assembly" && model.motion), Cables: true };
  // A joint being driven keeps its row: the slider is there, whoever started it.
  const shows = (r: Row) => !folds || unfolded.includes(r) || (r === "Motion" && !!s.drive.driver);
  const flip = (r: Row) => setUnfolded((was) => {
    const next = was.includes(r) ? was.filter((x) => x !== r) : [...was, r];
    try { localStorage.setItem(ROWS_KEY, next.join(",")); } catch { /* not remembered */ }
    return next;
  });
  // The cell's breadboard beside its own assembly, in one picture and one run (batch 47 item 3).
  const hasBench = onBreadboard(s.items.find((i) => i.id === s.selected));
  const benchHere = !bench && model?.kind === "assembly" && model.id === s.selected && hasBench;
  // Its code loads while the cell is read, not after.
  useEffect(() => { if (hasBench) BreadboardLayer.preload(); }, [hasBench]);
  // The review lens (Niulang D0192–D0194): what the agent just did, read when the item opens or changes.
  const lens = useReviewLens();
  const exactForm = useExactForm();
  const strength = useStrength();
  const hover = useValue(s.hover);
  // Which part of an assembly is pointed at, before what of it.
  const overBody = hover && "body" in hover.hit ? hover.hit.body : undefined;
  const partName = model?.kind === "assembly" && overBody ? model.instances.find((i) => bodies.some((b) => b.key === overBody && b.instance === i.id))?.alias : undefined;
  const host = useRef<HTMLDivElement>(null);
  const [no3d, setNo3d] = useState(false);
  // Both in one first picture (batch 52 item 2). Until the list of cells is in, whether there is a breadboard isn't known.
  const first = useFirstPicture(viewer, !no3d && !bench && model?.kind === "assembly" && model.id === s.selected ? model.id : undefined, s.items.some((i) => i.id === s.selected) ? benchHere : undefined);
  /** The assembly's parts that couldn't be drawn, in words. */
  const [unread, setUnread] = useState<string>();
  const slicing = useSlicer();
  // The camera's tick: only what follows the camera re-renders when it moves (batch 41 r1, view-stores.ts).
  const cams = useRef<CamTick>(undefined);
  const tick = (cams.current ??= camTick());
  // The view cube's target under the pointer, named under it (batch 18 item 12).
  const [cubeHot, setCubeHot] = useState<string>();
  const cubeShown = useViewCubeShown();
  const firstModel = useRef<string>(undefined);
  // The newest click handler (set below), for the viewer's clicks.
  const clickRef = useRef<NonNullable<Viewer["onClick"]>>(() => undefined);
  const modelNow = useRef(model);
  modelNow.current = model;

  // The window the view is in: popped out (Pop out, Niulang D0025) it is another window, and the view is
  // built again there (its WebGL canvas, size watch and frames belong to one window), with the same camera.
  const win = useHostWindow(host);
  // Closing it with something half done asks first.
  const sNow = useRef(s);
  sNow.current = s;
  useEffect(() => askBeforeClose(VIEW_IDS[s.slot.index]!, () => mayLoseIt(unfinished(sNow.current), win ?? window)), [s.slot.index, win]);
  const kept = useRef<{ model: string; camera: ViewerCamera }>(undefined);
  /** The view that went had a driven joint's parts where the joint puts them. */
  const driven = useRef(false);
  const testHooks = useRef<unknown>(undefined);
  const [built, setBuilt] = useState(0);
  // Right-click a face → Colour… (Niulang D0227).
  const [faceMenu, setFaceMenu] = useState<{ body: string; face: number; x: number; y: number }>();
  useEffect(() => {
    if (!host.current) return;
    let v: Viewer;
    const camera = kept.current && kept.current.model === firstModel.current ? kept.current.camera : undefined;
    try { v = new Viewer(host.current, camera ? { camera } : {}); } catch { setNo3d(true); return; }
    viewer.current = v;
    // In another window (Pop out, Dock) the parts stay where the slider says.
    if (driven.current && sNow.current.drive.frame) v.setPose(sNow.current.drive.frame.transforms);
    v.onCamera = () => tick.bump();
    v.onHover = (hit, at) => s.setHover(hit ? { hit, ...at } : undefined);
    v.onClick = (hit, shift, at) => clickRef.current(hit, shift, at);
    v.onFaceMenu = (hit, client) => { setFaceMenu({ body: hit.body, face: hit.face, ...client }); return true; };
    v.onCubeHover = (t) => setCubeHot(t?.name);
    // For the browser tests only (a dev server): where a model point is on screen, and the camera (draw-to-mate's spec).
    // The 3D window in front's (two 3D windows, batch 26 N3); set again when another comes to the front (below).
    if (import.meta.env.DEV) testHooks.current = { project: (p: [number, number, number]) => v.project(p), setCamera: (c: ViewerCamera) => v.setCamera(c), camera: () => v.getCamera(), ink3d: () => v.ink3dCount(), model: () => modelNow.current, pick: (x: number, y: number, skip?: string) => v.pickPoint(x, y, skip ? { skip } : {}), drawGhostLines: () => v.drawGhostLines(), sketchLines: (id: string) => v.sketchLineCount(id), sketchExternal: (id: string) => v.sketchExternalCount(id), pose: (inst: string) => v.poseOf(inst), clashes: () => v.clashCount(), routes: () => v.routeCount(), routeHandles: () => v.routeHandleCount(), snapDot: (tone?: "hover" | "picked" | "selected") => v.snapDotAt(tone), cube: (key?: string) => v.cubeInfo(key), section: () => v.sectionOf(), litFaces: (tone: Highlight["tone"]) => v.litFaces(tone) };
    if (!camera) firstModel.current = undefined;
    first.parts(undefined);
    setBuilt((n) => n + 1);
    return () => {
      if (firstModel.current) kept.current = { model: firstModel.current, camera: v.getCamera() };
      const f = sNow.current.drive.frame;
      driven.current = !!f && v.isPosed(f.transforms);
      v.dispose();
      viewer.current = undefined;
    };
  }, [win]);

  useEffect(() => viewer.current?.showCube(cubeShown), [built, cubeShown]);
  useEffect(() => {
    if (import.meta.env.DEV && s.slot.front && testHooks.current) (window as unknown as { niulangTest?: unknown }).niulangTest = testHooks.current;
  }, [built, s.slot.front]);

  useEffect(() => {
    const v = viewer.current;
    if (!v) return;
    setUnread(undefined);
    // Nothing (yet) of the open item: an empty view, never the previous item's bodies (Niulang D0053).
    if (!model) { first.parts(undefined); void v.show([], [], { plates: [] }); return; }
    // The breadboard is drawn by its own layer; the cell's 3D is fitted afresh when it comes back.
    if (bench) { first.parts(undefined); firstModel.current = undefined; void v.show([], [], { keepCamera: true, plates: [] }).then(() => { firstDrawn(); }, () => firstDrawn()); return; }
    const keep = firstModel.current === model.id;
    if (!keep) first.parts(undefined);
    // In an assembly one part that can't be read is named and the others are shown (batch 49, now here: Qixi Q0099).
    const failed = new Map<string, string>(), nameOf = (id: string) => model.instances.find((i) => i.id === id)?.alias ?? id;
    let on = true;
    v.show(bodies, holes, { keepCamera: keep, plates: s.plates, ...(model.kind === "assembly" ? { unread: (b: { instance: string }, e: unknown) => failed.set(nameOf(b.instance), e instanceof Error ? e.message : String(e)) } : {}) }).then((reshaped) => {
      if (reshaped.length) followPicks(sNow.current, v, reshaped);
      s.setLoaded((n) => n + 1);
      // Only now is it framed: a second reading that overtakes the first frames it still.
      if (on) { firstModel.current = model.id; first.parts({ framed: !keep }); }
      if (on && failed.size) setUnread(`Couldn't be drawn: ${[...failed].map(([name, why]) => `${name} (${why})`).join(", ")}`);
    }, (e: unknown) => { if (on) first.parts({ framed: false }); firstDrawn(); s.fail(e); });
    return () => { on = false; };
  }, [bodies, holes, s.plates, model, built, bench]);
  // Drawn and shown (after the render that says so): the side panels' calls held while the item opened go now (batch 41
  // v1, calls.ts). A failed drawing lets them go above.
  useEffect(() => { if (s.loaded > 0) firstDrawn(); }, [s.loaded]);

  // Cable routes (Qixi Q0025): drawn from their centrelines once the bodies are in.
  // While a joint is driven, they re-fit to the frame (batch 33 n2: the ends follow the parts they plug into).
  const driveFrame = s.drive.frame;
  useEffect(() => {
    if (!model?.routes?.length) { viewer.current?.setRoutes(undefined); return; }
    viewer.current?.setRoutes(refitRoutes(model, model.routes, driveFrame?.transforms));
  }, [model, s.loaded, driveFrame]);
  useEffect(() => { viewer.current?.setSeeThrough(s.seeThrough); }, [s.seeThrough, s.loaded]);
  useEffect(() => { viewer.current?.setHidden(s.hidden); }, [s.hidden, s.loaded]);
  // After the app's theme effect has set the colours (a child's effects run before its parent's).
  useEffect(() => {
    const f = requestAnimationFrame(() => viewer.current?.applyTheme());
    return () => cancelAnimationFrame(f);
  }, [s.dark]);

  // What's lit, from the state.
  useEffect(() => {
    const v = viewer.current;
    if (!v) return;
    const { fit, finding, across, focusRef, picked } = s;
    const hl: Highlight[] = [];
    const holeTones = new Map<string, Highlight["tone"]>();
    const markers: MarkerSpec[] = [];
    const litRef = (id: string, tone: Highlight["tone"]) => { for (const f of v.facesOfRef(id)) hl.push({ ...f, tone }); };
    const litPart = (part: string, tone: Highlight["tone"]) => { for (const h of holes) if (h.part === part) holeTones.set(h.key, tone); };
    const litSide = (x: Interface["sides"][number], tone: Highlight["tone"]) => {
      if (x.side === "mechanical") litRef(x.namedRef, tone);
      else for (const h of holes) if (h.ref === x.ref) holeTones.set(h.key, tone);
    };
    if (fit) {
      fit.findings.forEach((f, i) => {
        if (f.level === "ok" && i !== finding) return;
        if (finding !== undefined && i !== finding) return;
        const tone = f.level === "fail" ? "fail" : f.level === "warn" ? "warn" : "picked";
        for (const sub of f.subjects) {
          if (sub.startsWith("ref:")) litRef(sub.slice(4), tone);
          else if (sub.startsWith("part:")) litPart(sub.slice(5), tone);
          else if (sub.startsWith("interface:")) model?.interfaces.find((x) => x.id === sub.slice(10))?.sides.forEach((x) => litSide(x, tone));
        }
        if (f.at) markers.push({ key: String(i), at: f.at, level: f.level });
      });
    }
    if (across) {
      for (const m of across.matches) litSide(m.other, "other");
      for (const h of holes) if (h.ref === across.subject) holeTones.set(h.key, "picked");
    }
    if (focusRef) litRef(focusRef, "picked");
    // The feature tree (D0031, D0033): the open feature's faces, agents' proposals as ghosts, a failed feature's inputs.
    for (const r of s.lit.ghost) litRef(r, "other");
    for (const r of s.lit.near) litRef(r, "other");
    for (const r of s.lit.fail) litRef(r, "fail");
    for (const r of s.lit.picked) litRef(r, "picked");
    // The review lens (Niulang D0192, D0193): the agent's new and changed faces; an agent's clashing parts.
    hl.push(...lensHighlights(v, s));
    hl.push(...exactHighlights(exactForm)); // make exact: what isn't recognised (Niulang 0248)
    hl.push(...makeHighlights(s)); // Can it be made? (Niulang 0250)
    hl.push(...strengthHighlights(strength, v)); // what holds the part (Niulang 0251)
    if (picked) hl.push({ ...picked, tone: "picked" });
    if (hover?.hit.kind === "face") hl.push({ body: hover.hit.body, faces: [hover.hit.face], tone: "hover" });
    if (hover?.hit.kind === "hole") holeTones.set(hover.hit.hole.key, "hover");
    v.paint(hl, holeTones, markers);
  }, [hover, s.picked, s.focusRef, s.across, s.fit, s.finding, s.make, s.makeOnly, holes, model, s.loaded, s.dark, s.lit, lens, exactForm, strength]);

  // One way of clicking (Niulang D0127, superseding D0104's Look / Pick faces modes; Ben, 2026-11-28: "what are look
  // and pick faces buttons L and P? seems unnecessary?"): a click selects what it hits and opens its card (D0109,
  // in the corner, D0126); Shift+click adds a face to the selection (or takes it out); the face tools (E, G, R, Del,
  // B, C) act on the selection, in a part or an assembly. A named face in an assembly also asks what's on its other
  // side (Look's one job), shown in its card. A tool that's on (Measure, Fillet, Chamfer) takes the click first.
  const onClick: NonNullable<Viewer["onClick"]> = (hit, shift, at) => {
    if (bench || toolClick(s, hit, shift)) return;
    if (!hit) {
      if (!shift) { s.setPicked(undefined); s.setCorners([]); s.setAcross(undefined); s.setFocusRef(undefined); s.setFeature(undefined); }
      s.setCard(s.card?.kind === "item" ? undefined : { kind: "item" });
      return;
    }
    // A corner, outside Measure (batch 18 item 5, Niulang D0137): selected, its card opens; Shift+click adds it.
    if (hit.kind === "vertex") { cornerClick(s, hit, shift, at); return; }
    if (hit.kind === "dim") { s.setCard(undefined); selectDimension(hit.id, shift); return; }
    if (hit.kind === "edge") { s.setCard({ kind: "edge", body: hit.body, edge: hit.edge.index, ...at }); return; }
    if (hit.kind === "hole") { s.setPicked(undefined); s.setFocusRef(undefined); s.ask(hit.hole.ref); s.setCard({ kind: "hole", hole: hit.hole.key, ...at }); return; }
    if (!shift) s.setCorners([]);
    const { shape } = shapeOf(viewer.current?.bodySpec(hit.body));
    s.setPicked((p) => {
      if (!shift || !p || p.body !== hit.body) return { body: hit.body, faces: [hit.face], shape };
      return { ...p, faces: p.faces.includes(hit.face) ? p.faces.filter((f) => f !== hit.face) : [...p.faces, hit.face] };
    });
    if (s.model?.kind === "assembly" && hit.ref) { s.setFocusRef(hit.ref.id); s.ask(`ref:${hit.ref.id}`); }
    else { s.setFocusRef(undefined); s.setAcross(undefined); }
    s.setCard({ kind: "face", body: hit.body, face: hit.face, ...at });
  };
  clickRef.current = onClick;
  // A form that takes picks from the view (Fillet's radius, Pad's length…: `data-picks`) keeps its box while you click or
  // turn the part: the browser took the focus on the press, so "click an edge, type 2, Enter" typed into nothing
  // (batch 44 fx1). Typing elsewhere (the chat, Section's box, which applies when left) is still left by a click here.
  const keepTyping = (e: React.MouseEvent<HTMLElement>) => {
    const t = e.target as HTMLElement;
    if (t.tagName === "CANVAS" && t.ownerDocument.activeElement?.closest("[data-picks]")) e.preventDefault();
  };

  return (
    <div className={`nl-view-win${low ? " low" : ""}`} ref={win3d} data-testid="view-window" data-slot={s.slot.index} data-cell={s.selected ?? ""} data-front={s.slot.front}>
    {/* The white row: the cell as a pill (batch 26 d14, M1 §3 mark 1). */}
    <CellRow searchFirst={searchFirst} find={bench || benchHere ? find : undefined} rows={folds ? (
      <div className="nl-low-rows" role="group" aria-label="Rows to show" data-testid="low-rows">
        {ROWS.filter((r) => has[r]).map((r) => <button key={r} type="button" className={`chip${shows(r) ? " on" : ""}`} aria-pressed={shows(r)} onClick={() => flip(r)}>{said(r)}</button>)}
      </div>
    ) : undefined} />
    <section className={`nl-view with-pane${ROWS.filter((r) => !shows(r)).map((r) => ` no-${r.toLowerCase()}`).join("")}`}>
      {/* The cell's features, a slim pane on the view's left (batch 25 L9, Niulang 0218); folds by itself when narrow (d5b) or for a one-entry cell (d6). */}
      {/* In Zhinü's page another cell comes by itself: what was typed in the pane was for the one before (Qixi Q0089). */}
      {!bench && <FeaturePane key={s.slot.given ? s.selected ?? "" : ""} width={width} low={folds} />}
      {/* See through, Fit view: in the key strip under the view (Niulang D0104); here only which bodies show. */}
      {!bench && bodies.length > 1 && (
        <PhoneRows order={1}><div className="nl-tools" aria-label="Bodies shown">
          {bodies.map((b) => (
            <button key={b.key} type="button" className={`chip${s.hidden.includes(b.key) ? "" : " on"}`} onClick={() => s.setHidden((h) => (h.includes(b.key) ? h.filter((x) => x !== b.key) : [...h, b.key]))} title="Show or hide">
              {bodyLabel((model?.instances.length ?? 0) > 1 ? model!.instances.find((i) => i.id === b.instance)?.alias : undefined, b.view.body.title, ": ")}
            </button>
          ))}
        </div></PhoneRows>
      )}
      <div className={`nl-canvas${first.held ? " held" : ""}`} ref={host} data-testid="viewer" data-loaded={s.loaded} onMouseDown={keepTyping}>
        {hover && (
          <div className="lod-tip" style={{ left: hover.x + 14, top: hover.y + 10 }} data-testid="hover-tip">
            {partName && <b>{partName} · </b>}
            {hover.hit.kind === "hole" ? `${hover.hit.hole.ref} · hole ⌀${hover.hit.hole.diameter} mm`
              : hover.hit.kind === "edge" ? `Edge${hover.hit.refs[0] && hover.hit.refs[1] ? `: ${hover.hit.refs[0].name} | ${hover.hit.refs[1].name}` : ""} · ${hover.hit.edge.circle?.full ? `Ø${(2 * hover.hit.edge.circle.radius).toFixed(2)} circle` : `${hover.hit.edge.length.toFixed(2)} mm`}`
              : hover.hit.kind === "dim" ? "Measurement line (click to measure from it)"
              : hover.hit.kind === "vertex" ? (hover.hit.what === "centre" ? "Hole centre" : hover.hit.what === "middle" ? "Edge middle" : hover.hit.corner && s.viewer.current ? `Corner: ${cornerLabel(s.viewer.current, hover.hit.body, hover.hit.corner).name}` : "Corner")
              : hover.hit.ref ? `${hover.hit.ref.name}${hover.hit.ref.lost ? " (lost)" : ""}`
              : `Face ${hover.hit.face} · ${hover.hit.info.flat || s.viewer.current?.faceFit(hover.hit.body, hover.hit.face)?.surface === "plane" ? "flat" : "curved"} · ${hover.hit.info.area.toFixed(1)} mm²`}
          </div>
        )}
        {unread && <div className="nl-unread" role="alert" data-testid="assembly-unread"><span className="level-fail">{unread}</span></div>}
        {!no3d && first.held && <div className="panel-empty" role="status">Opening {model?.title}…</div>}
        {!no3d && openNote(s) && <div className="panel-empty" role="status" data-testid="view-note">{openNote(s)}</div>}
        {!no3d && model && model.id === s.selected && !bench && !bodies.length && !s.plates.length && (
          <div className="panel-empty" role="status" data-testid="view-note">{model.title} has no body yet: pad a sketch (Pad a sketch… in the features on the left), or ask the chat.</div>
        )}
        {!bench && model && model.id === s.selected && <CellExampleNews key={model.id} cell={model.id} />}
        {no3d && <div className="panel-empty">The 3D view needs WebGL, which this browser has turned off. The lists beside it still work.</div>}
        {model && <FollowCam tick={tick}>{(cam) => <ViewInk ink={ink} host={host} cam={cam} />}</FollowCam>}
        {!bench && model?.kind === "assembly" && <MateLayer host={host} />}
        {!bench && model?.kind === "item" && <DrawModelLayer ink={ink} host={host} />}
        {!bench && model && <FollowCam tick={tick}>{(cam) => <><DimLabels cam={cam} /><ToleranceLabel cam={cam} /></>}</FollowCam>}
        {!no3d && (bench ? s.selected : model?.id) && <FollowCam tick={tick}>{() => <PointersIn3d on={`${bench ? "breadboard" : "3d"}:${bench ? s.selected : model!.id}`} host={host} built={built} />}</FollowCam>}
        {!no3d && cubeShown && <ViewCubeControls viewer={viewer} hot={cubeHot} />}
        {/* A tool belongs to the 3D window in front (batch 26 N3): its card shows there only. */}
        {!bench && s.slot.front && <MeasureCard host={host} />}
        {!bench && !no3d && s.slot.front && slicing && <SlicerForm />}
        {!bench && <ViewProblem />}
        {!bench && <ViewCards host={host} />}
        {faceMenu && <FaceColourMenu menu={faceMenu} onClose={() => setFaceMenu(undefined)} />}
      </div>
      {bench ? !no3d && <BreadboardLayer host={host} built={built} width={width} /> : <>
      {/* The Drive row sits just above the key strip (Niulang D0089, D0104). */}
      {!no3d && benchHere && <BreadboardLayer key={`in ${s.selected}`} host={host} built={built} width={width} inside={first} />}
      <DriveRow />
      {/* Cables (Qixi Q0025, batch 33 n2): routes, their length and its proposal, the drive sweep. */}
      <RoutesRow />
      <DrawStrip />
      {/* Parameters (=) and the section view (Shift+S), batch 20 item C: in place above the strip. */}
      {s.slot.front && <ParamsTable />}
      {s.slot.front && <SectionRow />}
      <ViewTools />
      </>}
    </section>
    </div>
  );
}

/** What's drawn over the view and follows its camera: re-rendered when the camera moves, alone (view-stores.ts). */
function FollowCam({ tick, children }: { tick: CamTick; children: (cam: number) => React.ReactNode }) {
  return <>{children(useCamTick(tick))}</>;
}

/** A body's label in an assembly: its instance alias, unless the body's title already starts with it ("ECC83 enclosure: base"). */
function bodyLabel(alias: string | undefined, title: string, sep: string): string {
  return alias && !title.startsWith(alias) ? `${alias}${sep}${title}` : title;
}

// ── Chat ─────────────────────────────────────────────────────────────────────

const WELCOME_TAIL = [
  "- **/fit** [assembly]: does the board fit its enclosure?",
  "- **/across P5**: what's on the other side of a hole, a ref or an interface",
  "- **/items**, **/check** (the knowledge base's health), **/help**",
  "",
  "These are plain code: no model needed. To ask the model something starting with “/”, start with **//**.",
];
const welcome = (needsModel: boolean, voice = false, noAi?: string) =>
  [
    "Ask about the cells here: does the board fit, what's on the other side of a mounting hole, what a part is. Or type a command:",
    ...WELCOME_TAIL,
    ...(voice ? ["", "🎤 Hold **Space** and talk (outside text fields), or click 🎤."] : []),
    ...(needsModel ? ["", "**To chat with me, first choose a model:** click **Model settings** over the message box. The commands work without one."] : noAi ? ["", noAi] : []),
  ].join("\n");

/**
 * The chat's mic and camera, as Zhinü's (batch 10 item 4, Niulang D0020; shared code Zhinü D0234): hold the
 * talk key (Space) or click 🎤, transcribed by the session (local Whisper, Zhinü D0036); the words go to the
 * chat as a message (Niulang has no spoken commands yet). Talking while drawing (Zhinü D0165, D0356, shared
 * talk-send): on release the words, each stroke's chip where it was said, and the new ink (pictures, words,
 * and on the 3D view its raw strokes and camera for niulang_draw_read) go as one message, no other click.
 * Audio to a cloud provider is asked once per host, as in Zhinü (D0145). The camera adds photos to the next
 * message (D0144).
 */
/** Spoken words to read before sending (auto-send off, Zhinü D0356): they go into the chat's input. */
const talkInsert = createTalkInsert();

function useChatMedia(say: (kind: "info" | "error", text: string) => void, send: { current: ((t: string, spoken: boolean) => Promise<unknown>) | undefined }) {
  const s = useNiulang();
  const keymap = useKeymap(); // Niulang's keys as the person has them (batch 11 item 9)
  const prefs = useContext(NiulangSettingsCtx)?.prefs;
  const voice = useVoice(s.client);
  useClearTalk(prefs?.clearTalk);
  const [voiceOk, setVoiceOk] = useState<VoiceStatus>();
  const [ask, setAsk] = useState<{ host: string; label: string }>();
  const [camera, setCamera] = useState(false);
  const webcam = useWebcam();
  useEffect(() => { s.client.call("voice.status", {}).then(setVoiceOk, () => setVoiceOk(undefined)); }, [s.client]);
  const noSpeech = useNoSpeech(s.client as unknown as Pick<SessionClient, "hello">, voiceOk, keymap.talk);
  const start = (): Promise<void> => {
    const v = voiceOk;
    if (noSpeech.device) return Promise.resolve(noSpeech.tell());
    if (v && !v.available) return Promise.resolve(say("info", `🎤 ${v.error ?? "Voice is off."} ${v.hint ?? ""}`.trim()));
    if (v?.route.host && !v.route.allowed) return Promise.resolve(setAsk({ host: v.route.host, label: v.route.label }));
    return beginTalk(voice.start).catch((e: Error) => say("error", `Microphone: ${e.message}`));
  };
  const releaseWith = (stop: Parameters<typeof finishTalk>[0]) => finishTalk(stop, { auto: talkAutoSend(prefs) }).then((r) => deliverRelease(r, {
    attachInk: (list) => niulangChatInk.attachInk!(list), // and the chat comes up
    send: (t) => send.current?.(t, true),
    // Niulang's chat has no reference chips: the words with their chips go into the input.
    review: (t) => { if (t) talkInsert.put(t); },
    words: (t) => void send.current?.(t, true),
    say: (t) => say("info", t),
  }), (e: Error) => voiceFailed(chatStore, e));
  const finish = () => releaseWith(voice.stop);
  // Browser tests (dev server only): hold and release the talk key with scripted words, no microphone or transcriber.
  const releaseLive = useRef(releaseWith);
  releaseLive.current = releaseWith;
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const w = window as unknown as { qixiTalkTest?: unknown };
    w.qixiTalkTest = { start: () => beginTalk(async () => undefined), release: (text: string, words?: SpokenWord[]) => releaseLive.current(async () => ({ text, ...(words ? { words } : {}) })) };
    return () => void delete w.qixiTalkTest;
  }, []);
  useTalkKey(!!voiceOk?.available && !(voiceOk.route.host && !voiceOk.route.allowed), keymap.talk, () => void start(), () => void finish());
  const allow = async () => {
    const a = ask;
    if (!a || !voiceOk) return;
    setAsk(undefined);
    await s.client.call("cloud.consent", { what: "voice", host: a.host });
    setVoiceOk({ ...voiceOk, route: { ...voiceOk.route, allowed: true } });
  };
  const below = (
    <>
      {ask && (
        <div className="chat-consent" role="alertdialog" aria-label="Allow sending your voice">
          <p>Your voice would go to <strong>{ask.label}</strong> ({ask.host}), off this computer, for the first time. Change it in Zhinü's model settings → Voice to keep audio here.</p>
          <div className="chat-settings-actions">
            <button type="button" className="primary" onClick={() => void allow()}>Allow {ask.host}</button>
            <button type="button" onClick={() => setAsk(undefined)}>Not now</button>
          </div>
        </div>
      )}
      {camera && <CameraCapture onClose={() => setCamera(false)} fit={TOGETHER - chatStore.pending.length} onDone={(shots) => void chatStore.addImages(shots, "camera")} onVideo={chatStore.addVideo} onScan={(t) => boxText.add(t)} scanHint="What it says goes into your message." />}
    </>
  );
  const extra = (
    <>
      <MicButton onPhone={prefs?.phoneMic} state={voice.state} status={voiceOk} dictation={noSpeech.device} talkKeys={keymap.talk.map(showCombo).join("/")} onStart={() => void start()} onFinish={() => void finish()} />
    </>
  );
  return { below, extra, note: noSpeech.note, voice: !!voiceOk?.available, camera: webcam || touchScreen ? () => setCamera(true) : undefined };
}

export function ChatPanel() {
  const s = useNiulang();
  // Whose AI answers (Q0080), as in Zhinü's chat.
  const me = s.client as unknown as Pick<SessionClient, "hello" | "call" | "on">;
  const ai = useChatAi(me, (e) => setErr(plainError(e))), { status, setStatus, mine, open: settings, setOpen: setSettings } = ai;
  const owner = isOwner(me);
  const picked = mine && mine.choice !== "computer" ? mine : undefined;
  const [err, setErr] = useState<string>();
  const sendRef = useRef<(t: string, spoken: boolean) => Promise<unknown>>(undefined);
  const media = useChatMedia((kind, text) => chatStore.set([...chatStore.items, { kind, text }], kind === "error" ? false : undefined), sendRef);
  const commands = useMemo<SlashCommand[]>(() => niulangCommands({
    call: s.call,
    kbCheck: async () => (await s.client.call("kb.check", {})).text,
    openAssembly: () => (s.model?.kind === "assembly" ? s.model.id : undefined),
    open: s.open,
  }), [s.call, s.client, s.model]);
  const live = useRef({ commands, status, settled: () => s.viewSettled.current });
  live.current = { commands, status, settled: () => s.viewSettled.current };
  // Shared rooms (Qixi Q0122): a thread's cell opens here if Niulang has it.
  const roomsOn = useAddons(s.client).includes("rooms"), at = useRef(s);
  at.current = s;
  const host = useMemo(() => niulangChatHost(s.client, live, roomsOn ? {
    safety: safetyOf(me),
    call: (m, p) => me.call(m, p as never) as never,
    on: (fn) => me.on("rooms", (e) => fn(e.room)),
    onTasks: (fn) => me.on("tasks", fn),
    show: (a) => (at.current.items.some((i) => i.id === a.cell) ? () => at.current.open(a.cell) : undefined),
    here: () => {
      const m = at.current.model;
      return m ? { cell: m.id, label: at.current.items.find((i) => i.id === m.id)?.title ?? m.id } : undefined;
    },
  } : undefined, safetyOf(me)), [s.client, roomsOn]);
  const cfg = owner && !picked ? status?.config : undefined;
  const ready = picked ? picked.ready : !!cfg && (!!cfg.model || cfg.provider !== "openai-compatible");
  // This computer's own AI is all there is to choose: its settings are here. Else "Your account" has which one answers.
  const own = owner && (!mine || !ownerPicks(mine));
  const settingsCtx = useContext(NiulangSettingsCtx);
  return (
    <div className="nl-chat">
      <PanelInkTarget panel="chat" view="chat" title="Chat" />
      <Chat
        store={chatStore}
        host={host}
        // The chat goes with the open item (Zhinü D0316, Niulang D0058): its history follows the item.
        historyKey={s.model?.id ?? ""}
        historyNote="Above: this chat so far (saved in the knowledge base's chat/ folder). ☰ has your other chats and New chat."
        person={s.me.id}
        welcome={welcome(owner && !picked && !ready, media.voice, noAiWords(mine, ai.calls))}
        hideWelcome={own && settings}
        {...(settingsCtx ? { agentChanges: { mode: settingsCtx.prefs.agentEdits ?? "direct", set: (mode: "propose" | "direct") => settingsCtx.setPrefs({ agentEdits: mode }) } } : {})}
        claudeCodeUsual={settingsCtx?.prefs.claudeCodeMode}
        whoseAi={mine?.choice}
        // ☰ and "Chat" (or the chat's own name) are in the window's bar (Zhinü D0446), with no cell after it (batch 25 L9,
        // Niulang 0218; Ben: "niulang chat also no longer show what cell it tied to"). The agent still gets the open cell (focus).
        // Where the person is, with each message (Zhinü D0447): Ben's Niulang chat first answered about Zhinü's library.
        focus={() => ({ app: "niulang", ...(s.model ? { item: s.model.id, place: s.items.find((i) => i.id === s.model!.id)?.title ?? s.model.id } : {}) })}
        model={{ label: picked ? aiName(picked) : ready ? `${cfg?.model || cfg?.provider}` : owner || ai.missing !== undefined ? CHOOSE : "…", answers: ready, open: own && settings, onClick: () => (own ? setSettings((x) => !x) : openAccount("ais")), title: own ? "The model; click for its settings" : "Answers here unless you call another AI with @. Click to pick which one, in Your account." }}
        ai={ai}
        settingsHere={own}
        effort={cfg && cfg.provider !== "openai-compatible" ? cfg.effort : undefined}
        aboveList={!(own && settings) ? undefined : <>
          {mine && <JustAdd />}
          <div className="chat-settings" role="form" aria-label="Model settings"><ModelSettingsForm client={s.client} onSaved={(st) => { setStatus(st); setSettings(false); }} onCancel={() => setSettings(false)} /></div>
        </>}
        placeholder={noteHint(ai.calls, "Commands (/fit, /across P5, /help)") ?? "Ask about the cells, or /help…  (Enter to send, Shift+Enter for a new line)"}
        onStop={() => void s.client.call("chat.stop", {}).catch(() => undefined)}
        error={err}
        clearError={() => setErr(undefined)}
        commandsReady
        sendRef={sendRef}
        insert={talkInsert}
        belowAttachments={media.below}
        aboveInput={media.note}
        inputExtra={media.extra}
        {...(media.camera ? { onCamera: media.camera } : {})}
        loadSaved={async (path) => {
          const a = await s.client.call("chat.attachment", { path });
          return `data:${a.mediaType};base64,${a.data}`;
        }}
      />
    </div>
  );
}

// ── Files ───────────────────────────────────────────────────────────────

const langOf = (p: string): FileEntry["lang"] => (/\.json$/i.test(p) ? "json" : "text");
const isStep = (p: string) => /\.(step|stp|stl|obj|3mf)$/i.test(p);

export function ExplorerPanel() {
  const s = useNiulang();
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [dir, setDir] = useState("");
  const [n, setN] = useState(0);
  useEffect(() => {
    s.client.call("files.list", {}).then((l) => {
      setDir(l.kb?.dir ?? l.workspace ?? "");
      setFiles((l.kb?.files ?? []).map((f) => ({ id: `kb:${f.path}`, group: "kb", path: f.path, lang: langOf(f.path), size: f.size, ...(f.addon ? { addon: f.addon } : {}) })));
    }, s.fail);
  }, [s.client, n]);
  // Files made or removed by anyone (an agent's new part, the CLI: Niulang D0052) show without Reload.
  const known = useRef(files);
  known.current = files;
  useEffect(() => s.client.on("kbChanged", (k) => {
    const isNew = k.paths.some((p) => !known.current.some((f) => f.path === p));
    if (k.items.created.length || k.items.removed.length || isNew) setN((x) => x + 1);
  }), [s.client]);
  // Drawn again when the files change, not with everything the window hears of: it was about a quarter of the work after a breadboard was moved.
  const now = useRef(s);
  now.current = s;
  const tree = useMemo(() => (
      <Explorer
        files={files}
        groups={[{ key: "kb", name: KB_ROOT_NAME, hint: dir, detail: kbRootDetail(dir), action: { label: "Reload", title: "Read the knowledge base's files again", run: () => setN((x) => x + 1) } }]}
        onOpen={(f) => {
          if (isStep(f.path)) {
            const item = itemOfPath(now.current.items, f.path);
            if (!item) return now.current.setError(`No cell holds ${f.path}.`);
            now.current.open(item.id);
            showPanel("view");
            return;
          }
          showPanel(`file:${f.path}`, { path: f.path });
        }}
        onOpenCell={(at) => {
          const item = now.current.items.find((i) => i.dir === at);
          if (item && opensHere(item)) return void (now.current.open(item.id), showPanel("view"));
          void openInZhinu((m, p) => now.current.client.call(m as never, p as never) as Promise<unknown>, item ?? { dir: at, title: cellNameOf(at) }, now.current.setError);
        }}
      />
  ), [files, dir]);
  return (
    <div className="nl-explorer">
      <PanelInkTarget panel="explorer" view="explorer" title="Files" />
      {tree}
    </div>
  );
}

/** A knowledge base file as text, read-only for now (batch 9 item 8). */
export function FilePanel({ path, panelId }: { path: string; panelId: string }) {
  const s = useNiulang();
  const [text, setText] = useState<string>();
  const [err, setErr] = useState<string>();
  useEffect(() => { s.client.call("files.read", { root: "kb", path }).then((r) => setText(r.text), (e: Error) => setErr(e.message)); }, [s.client, path]);
  const shown = useMemo(() => {
    if (text === undefined || !/\.json$/i.test(path)) return text;
    try { return JSON.stringify(JSON.parse(text), null, 2); } catch { return text; }
  }, [text, path]);
  // A .jsonl file (knowledge, history, tables): a readable Preview, Markdown made on the fly; Source shows its lines (batch 31 f9, Q0017).
  const jsonl = isJsonlFile(path);
  const [mode, setMode] = useState<"preview" | "source">("preview");
  const preview = useMemo(() => (jsonl && mode === "preview" && text !== undefined ? jsonlToMarkdown(path, text) : undefined), [jsonl, mode, text, path]);
  const chapter = chapterOfFile(path); // a part's datasheet, registers and errata show as in the Knowledge window (Qixi Q0597)
  return (
    <div className="nl-file" data-testid="file" data-path={path}>
      <PanelInkTarget panel={panelId} view="file" title={path.split("/").pop() ?? path} />
      <div className="nl-tools">
        {jsonl && (
          <span className="md-toggle" role="group" aria-label="Show the file as">
            <button className={`chip${mode === "preview" ? " on" : ""}`} aria-pressed={mode === "preview"} onClick={() => setMode("preview")}>Preview</button>
            <button className={`chip${mode === "source" ? " on" : ""}`} aria-pressed={mode === "source"} onClick={() => setMode("source")}>Source</button>
          </span>
        )}
        <span className="muted">{path}</span><span className="badge nl-right">read-only</span>
      </div>
      {err ? <p className="msg-error">{err}</p> : preview !== undefined ? (chapter ? <KnowledgePreview {...chapter} fallback={<Markdown className="nl-md" text={preview} />} /> : <Markdown className="nl-md" text={preview} />) : /\.md$/i.test(path) && shown !== undefined ? <Markdown className="nl-md" text={shown} /> : <pre className="nl-pre">{shown ?? "Loading…"}</pre>}
    </div>
  );
}

// ── Whiteboard ───────────────────────────────────────────────────────────────

export function WhiteboardPanel({ store, ink, panelId, onTitle, pick }: { store: WhiteboardStore; ink: InkStore; panelId: string; onTitle(t: string): void; pick?: { id: string; n: number } | undefined }) {
  const s = useNiulang();
  // A cell asked for but not known yet (the item list still loading, batch 36 f2): loading, not "Open a cell".
  const { item, opening } = whiteboardItem(s);
  return (
    <div className="nl-whiteboard">
      <Whiteboard store={store} ink={ink} by={{ kind: "human", id: s.me.id }} dark={s.dark} panelId={panelId} onTitle={onTitle} toast={(t) => s.setError(t)} pick={pick} opening={opening} home={item} />
    </div>
  );
}

/**
 * Around the view cube (batch 18 item 12, Niulang D0140; the cube itself is drawn by the viewer, view-cube.ts): the
 * arrows turn the view 90° left / right and tilt it 45° up / down, ⌂ goes back to the home view (Fit's, F), and the
 * name of what's under the pointer ("Front · Right · Top corner") sits beside it. Shared `.mini` buttons, placed only.
 */
function ViewCubeControls({ viewer, hot }: { viewer: React.RefObject<Viewer | undefined>; hot: string | undefined }) {
  const v = () => viewer.current;
  const turn = (how: "left" | "right" | "up" | "down") => v()?.turn(how);
  return (
    <div className="nl-cube" data-testid="view-cube" onPointerDown={(e) => e.stopPropagation()}>
      <button type="button" className="mini nl-cube-l" title="Turn left 90°" aria-label="Turn the view left 90°" onClick={() => turn("left")}>◀</button>
      <button type="button" className="mini nl-cube-r" title="Turn right 90°" aria-label="Turn the view right 90°" onClick={() => turn("right")}>▶</button>
      <button type="button" className="mini nl-cube-u" title="Tilt up 45°" aria-label="Tilt the view up 45°" onClick={() => turn("up")}>▲</button>
      <button type="button" className="mini nl-cube-d" title="Tilt down 45°" aria-label="Tilt the view down 45°" onClick={() => turn("down")}>▼</button>
      <button type="button" className="mini nl-cube-h" title="Home view (as Fit, F)" aria-label="Home view" onClick={() => v()?.home()}>⌂</button>
      {hot && <span className="nl-cube-name muted nl-small" data-testid="view-cube-name">{hot}</span>}
    </div>
  );
}
