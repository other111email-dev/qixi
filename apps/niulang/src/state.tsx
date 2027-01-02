/**
 * What the app's windows share (Niulang D0015, D0018): the items, the open item or assembly, the view's
 * state (picked faces (the selection, Niulang D0127), the fit report, the answer of "what's on the other side"), and the session's
 * calls. Every change goes through `niulang.*` methods of the session (D0008, D0017); this only holds view
 * state. The windows (panels.tsx) read it from context.
 */
import { valueStore } from "./view-stores.ts";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { AcrossAnswer, AssemblyView, BodyTreeView, ClashReport, Corner, ExplodedView, FitReport, Interface, ItemView, MakeReport, Methods, Transform, Vec3 } from "@niulang/core";
import type { NiulangCall } from "@niulang/kb/tools";
import type { Actor } from "@zhinu/core";
import { t } from "@zhinu/core/words";
import { shownOf } from "@qixi/view3d/open-view";
import { phoneSide } from "@qixi/workbench";
import { firstDrawn, niulangCall, type NiulangClient } from "./session.ts";
import { useMateState } from "./mate-state.ts";
import { useDrawState } from "./draw-model.tsx";
import { useDriveState } from "./drive-panel.tsx";
import { relatedItems } from "./item-sections.ts";
import { listMayChange, movesNoPart } from "./list-changes.ts";
import { onBreadboard } from "./workspace-rows.ts";
import { SHEET_FEATURES } from "./icons.tsx";
import type { Hit, Viewer } from "@qixi/view3d/viewer";
import { noteMeshes } from "@qixi/view3d/meshes-known";

export type ItemRow = Methods["items.list"]["result"][number];
export interface Inst { id: string; alias: string; transform: Transform; view: ItemView; /** One of the assembly cell's own bodies; supplied with the cell (Niulang 0229). */ body?: string; supplied?: boolean; /** The sub-assembly's instance it sits in (Niulang 0243). */ in?: string }
/**
 * The card shown at the click (batch 16 item 16, Niulang D0109): a face, an edge, a hole's other side, a named face
 * from Items, or the whole item (empty space, the Items header). A feature's card shows while a feature is open.
 */
export type Card =
  | { kind: "face"; body: string; face: number; x: number; y: number }
  | { kind: "edge"; body: string; edge: number; x: number; y: number }
  /** A corner (batch 18 item 5, Niulang D0137): `local` on its body (its key in the body's corners), `at` in the assembly. */
  | { kind: "corner"; body: string; local: Vec3; at: Vec3; x: number; y: number }
  | { kind: "hole"; hole: string; x: number; y: number }
  | { kind: "ref"; ref: string }
  | { kind: "item" };

/** A corner in the selection (batch 18 item 5): its body, where it is in the assembly, its corner (body mm, faces), its name. */
export interface PickedCorner { body: string; at: Vec3; corner: Corner; name: string }

/** Whether two answers show the same thing: equal but for how long they took to read (`timings`). */
function sameShown(a: unknown, b: unknown): boolean {
  const strip = (_k: string, v: unknown) => (_k === "timings" ? undefined : v);
  return a !== undefined && b !== undefined && JSON.stringify(a, strip) === JSON.stringify(b, strip);
}

export interface Model { kind: "item" | "assembly"; id: string; title: string; instances: Inst[]; interfaces: Interface[]; /** It comes with a motion setup (Niulang 0258). */ motion?: true; /** An assembly's exploded views (Niulang D0172). */ exploded?: ExplodedView[]; /** The row of its cell's table shown (Qixi Q0007): an option's instance holds the row's cell, or is left out. */ row?: { row: string; rows: string[] }; /** Its table didn't read or the row isn't in it (shown as drawn). */ rowError?: string; /** Its cable routes (Qixi Q0025). */ routes?: NonNullable<AssemblyView["routes"]> }

/** `&view=` of the address (Niulang 0257). */
const viewInAddress = () => (new URLSearchParams(location.search).get("view") === "breadboard" ? ("breadboard" as const) : undefined);

const IDENTITY: Transform = { translate: [0, 0, 0], rotate: [0, 0, 0, 1] };

/**
 * What every window shares (batch 26 N3, Niulang 0221): the session, the knowledge base's cells, the error line and the
 * busy word. Each 3D window has its own cell on top of this (`useCellState`).
 */
export function useAppState(client: NiulangClient, me: Actor, dark: boolean) {
  const call = useMemo(() => niulangCall(client), [client]);
  const [items, setItems] = useState<ItemRow[]>([]);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const fail = useCallback((e: unknown) => setError(e instanceof Error ? e.message : String(e)), []);
  const run = async <T,>(label: string, f: () => Promise<T>): Promise<T | undefined> => {
    setBusy(label);
    setError(undefined);
    try { return await f(); } catch (e) { fail(e); return undefined; } finally { setBusy(undefined); }
  };
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const [itemsLoaded, setItemsLoaded] = useState(false);
  // Items that just appeared (made by an agent, another window, the CLI), lit for a moment in Items (D0052).
  const [fresh, setFresh] = useState<string[]>([]);
  // …and kept as "New in the knowledge base" in Items until opened or dismissed: Items no longer lists other items
  // (batch 15 item 1, Niulang D0077), so a part an agent made elsewhere would otherwise go unseen.
  const [arrived, setArrived] = useState<string[]>([]);
  const loadItems = useCallback(() => call("items.list", {}).then((next) => {
    const before = itemsRef.current;
    if (before.length || itemsLoaded) {
      const added = next.filter((n) => !before.some((b) => b.id === n.id)).map((n) => n.id);
      if (added.length) {
        setFresh((f) => [...f, ...added]);
        setArrived((a) => [...a.filter((x) => !added.includes(x)), ...added]);
        setTimeout(() => setFresh((f) => f.filter((x) => !added.includes(x))), 4000);
      }
    }
    setItems(next);
    setItemsLoaded(true);
  }, fail), [call, fail, itemsLoaded]);
  useEffect(() => { void loadItems(); }, []);
  // Outside changes (Niulang D0052): the list is read again; each window reads its own cell again (useCellState).
  // Only a change that can change the list (batch 41 v1, list-changes.ts): an edit inside a part leaves it.
  useEffect(() => client.on("kbChanged", (c) => { if (listMayChange(c, itemsRef.current)) void loadItems(); }), [client, loadItems]);
  const dismissArrived = useCallback((id: string) => setArrived((a) => a.filter((x) => x !== id)), []);
  // Cells seen to be sheet metal (their features read in some window): the Workspace draws them 🥫 (d10).
  const [sheetMetal, setSheetMetal] = useState<ReadonlySet<string>>(() => new Set());
  const markSheetMetal = useCallback((id: string, on: boolean) => setSheetMetal((x) => (x.has(id) === on ? x : new Set(on ? [...x, id] : [...x].filter((y) => y !== id)))), []);
  return { client, me, call, dark, items, itemsRef, itemsLoaded, loadItems, fresh, arrived, setArrived, dismissArrived, error, setError, busy, setBusy, run, fail, sheetMetal, markSheetMetal };
}

export type AppState = ReturnType<typeof useAppState>;

/** One 3D window's place: its number (0 is the first window, "view"), and whether it's the one in front. */
export interface CellSlot {
  index: number;
  /** The window in front (the keys, the chat and the Workspace follow it; it tells the session what's open). */
  front: boolean;
  /** The first window keeps the cell in the address (`?item=`), so Back and Forward go through its cells. */
  url: boolean;
  /**
   * In Zhinü's page (embed.tsx, Qixi Q0089) the page says which cell the window shows, and is asked to open another;
   * the window never moves off it by itself. `view`: its breadboard, asked for at `at`.
   */
  given?: { cell: string | undefined; open(id: string, view?: "breadboard"): void; view?: "breadboard" | undefined; at?: number | undefined; /** The window stays on a cell of its own while the page's is another: back to the page's. */ follow?: (() => void) | undefined };
  /** False: another window of the page (a schematic) has the keys and the key strip now. */
  keys?: boolean;
}

/**
 * One 3D window's cell (batch 26 N3, Niulang 0221; before, the app had one): which cell it shows, the cell once read,
 * and everything picked, lit or open on it (faces, corners, the card, the open feature, mates, the fit check).
 */
export function useCellState(app: AppState, slot: CellSlot) {
  const { client, me, dark, items, itemsRef, itemsLoaded, loadItems, fresh, arrived, setArrived, dismissArrived, error, setError, busy, setBusy, run, fail, call } = app;
  const given = slot.given;
  const [selected, setSelected] = useState<string | undefined>(() => (given ? given.cell : slot.url ? new URLSearchParams(location.search).get("item") ?? undefined : undefined));
  // The cell's breadboard shown instead of its 3D (Niulang 0257): asked for, or all there is to see of it.
  const [asked, setAsked] = useState<"breadboard" | undefined>(() => (slot.url ? viewInAddress() : undefined));
  const [model, setModel] = useState<Model>();
  useEffect(() => {
    if (!given) return;
    setSelected(given.cell);
    setAsked(given.view);
  }, [!!given, given?.cell, given?.view, given?.at]);

  const [clearFor, setClearFor] = useState<{ item?: boolean; assembly?: boolean }>({});
  const [hidden, setHidden] = useState<string[]>([]);
  // What's under the pointer in the 3D view: its own store, not state of the page, so a hover re-renders only what
  // shows it (batch 41 r1, view-stores.ts); read it with useValue(s.hover).
  const hover = useRef(valueStore<{ hit: Hit; x: number; y: number } | undefined>(undefined)).current;
  const setHover = hover.set;
  /** `shape`: the one the face numbers are of (its STEP's hash, Qixi Q0105). */
  const [picked, setPicked] = useState<{ body: string; faces: number[]; shape?: string | undefined }>();
  // Corners in the selection (Shift+click adds, with the faces), batch 18 item 5.
  const [corners, setCorners] = useState<PickedCorner[]>([]);
  const [focusRef, setFocusRef] = useState<string>();
  const [across, setAcross] = useState<AcrossAnswer>();
  const [proposals, setProposals] = useState<Omit<Interface, "id">[]>();
  const [fit, setFit] = useState<FitReport>();
  // The open assembly's last "Check clashes" answer (Niulang D0090), held here so the card's status and the one
  // line on the 3D view can say "clash" too (problems() in cards.tsx), not only the Clashes section.
  const [clash, setClash] = useState<ClashReport>();
  // The open part's last "Can it be made?" answer (Niulang 0250) and the finding clicked: the 3D view lights them.
  const [make, setMake] = useState<MakeReport>();
  const [makeOnly, setMakeOnly] = useState<number>();
  const [finding, setFinding] = useState<number>();
  const [loaded, setLoaded] = useState(0);
  // The open part's feature trees (Niulang D0031), by body id, and the feature shown in Details.
  const [trees, setTrees] = useState<Record<string, BodyTreeView>>({});
  const treesRef = useRef(trees);
  treesRef.current = trees;
  const [feature, setFeature] = useState<string>();
  const [card, setCard] = useState<Card>();
  const viewer = useRef<Viewer>(undefined);

  // The item every window shows (Niulang D0053): `selected` is what was asked for (Items, the dropdown, `?item=`,
  // the explorer, a chat command); `model` is it once read. `wanted` is the newest ask, so an older open that
  // finishes later (a big STEP) never puts its item back: batch 14 item 5 had 3D and Details on the ECC83
  // enclosure while Items and the dropdown said Demo cube. `opening` says why nothing shows yet.
  const wanted = useRef(selected);
  const [opening, setOpening] = useState<{ id: string; state: "opening" | "missing" | "failed"; text?: string }>();
  // Bumped on every outside change to the open item, so windows that read on their own (the sketch badges,
  // an open sketcher) read again (D0052).
  const [rev, setRev] = useState(0);
  // A clash check answers for one assembly as it was: another item, or a change to this one, drops it.
  useEffect(() => setClash(undefined), [model?.id, rev]);
  // "Can it be made?" says what it was judged by: a change that left that alone (its own setting arriving late) keeps it.
  useEffect(() => { setMake(undefined); setMakeOnly(undefined); }, [model?.id]);
  useEffect(() => {
    if (!make) return;
    let on = true;
    const drop = () => { if (on) { setMake(undefined); setMakeOnly(undefined); } };
    call("make.get", { item: make.item }).then((g) => { if (g.stamp !== make.stamp) drop(); }, drop);
    return () => { on = false; };
  }, [make, rev, call]);

  // Only the newest read counts (batch 15 item 15): reads after each keep overlap, and an older one that finishes
  // later would put back a tree from before the newer keep.
  const reads = useRef(0);
  // A read that isn't quiet is owed until one is shown: when a quiet one overtakes it, that one isn't quiet either
  // (batch 46: Ctrl+Z before the read after Keep this angle found the old model again and left the row at the kept angle).
  const owed = useRef(false);
  // The row of a configurable cell's table each cell shows here (Qixi Q0007); none picked: the table's first.
  const rowOf = useRef(new Map<string, string>());
  // `quiet` (a view file changed outside, e18): read again, but keep the model (and the Drive row's, the sketcher's
  // state that hangs on it) when what the 3D view shows is the same; a sketch or a drive limit in 3d.jsonl /
  // assembly.jsonl changes the file without changing the shapes.
  const reload = useCallback(async (id: string, opts: { quiet?: boolean } = {}) => {
    // Another cell is in the window by now (a sketch or a slow edit of the one before): a read of the old one would only
    // overtake the new one's, and it would never show.
    if (wanted.current !== undefined && wanted.current !== id) return;
    const n = ++reads.current;
    if (!opts.quiet) owed.current = true;
    // One call (batch 41 v1, niulang.open): the cell, its bodies' feature trees (no body.get, none for an imported STEP)
    // or an assembly with its sub-assemblies followed on the server, so no level is found and asked for again.
    const picked = rowOf.current.get(id);
    const o = await call("open", { item: id, ...(picked ? { row: picked } : {}) });
    noteMeshes(o.meshes); // the 3D view fetches these meshes, not the STEPs (batch 41 m1)
    if (wanted.current !== id || n !== reads.current) return;
    const quiet = opts.quiet && !owed.current;
    owed.current = false;
    if (o.kind === "assembly" && o.assembly) {
      const a = o.assembly;
      const next: Model = { kind: "assembly", id, title: a.item.title, instances: a.instances, interfaces: a.interfaces, ...(a.exploded ? { exploded: a.exploded } : {}), ...(a.motion ? { motion: a.motion } : {}), ...(a.row ? { row: { row: a.row.row, rows: a.row.rows } } : {}), ...(a.rowError ? { rowError: a.rowError } : {}), ...(a.routes?.length ? { routes: a.routes } : {}) };
      if (quiet && sameShown(next, modelRef.current)) return;
      setModel(next);
      setTrees({});
    } else {
      const v = o.item!;
      const got: Record<string, BodyTreeView> = o.trees;
      const next: Model = { kind: "item", id, title: v.item.title, instances: [{ id: "self", alias: v.item.title, transform: IDENTITY, view: v }], interfaces: [] };
      if (quiet && sameShown(next, modelRef.current) && sameShown(got, treesRef.current)) return;
      setModel(next);
      setTrees(got);
    }
  }, [call]);

  // Open an item: fresh view state, and every window on it. The open goes at once, with the list of cells (batch 41
  // v1: one wave, not two): the server says what kind of cell it is. Once the list is in, a cell that isn't there says so.
  const selKind = items.find((i) => i.id === selected)?.cellKind;
  const started = useRef<string>(undefined);
  useEffect(() => {
    const clear = () => { setModel(undefined); setTrees({}); setFeature(undefined); setCard(undefined); setPicked(undefined); setCorners([]); setFocusRef(undefined); setAcross(undefined); setProposals(undefined); setFit(undefined); setClash(undefined); setFinding(undefined); setHidden([]); };
    wanted.current = selected;
    if (!selected) { started.current = undefined; clear(); setOpening(undefined); if (slot.url) firstDrawn(); return; }
    if (itemsLoaded && !selKind) {
      started.current = undefined;
      // Nothing of the cell before stays under this one's name, where it could be edited (Zhinü's page goes to cells
      // outside the knowledge base, Qixi Q0089).
      clear();
      const ref = selected;
      // A name from before (an old link's `my/<folder>`, a former folder): the session knows the cell it means (Qixi Q0084).
      const missing = () => { if (wanted.current === ref) { setOpening({ id: ref, state: "missing" }); if (slot.url) firstDrawn(); } };
      void client.call("cell.find", { ref }).then(({ cell, guess }) => {
        if (!cell || cell.id === ref || guess) return missing(); // only by its folder's name: it may be another cell
        if (wanted.current !== ref) return;
        // In place of the old name in the address, so Back doesn't land on it again.
        if (slot.url) { const u = new URL(location.href); u.searchParams.set("item", cell.id); history.replaceState(history.state, "", u); }
        setSelected(cell.id);
      }, missing);
      return;
    }
    // The open sent before the list came (the same cell): nothing more to do.
    if (started.current === selected) return;
    started.current = selected;
    clear();
    if (slot.url) {
      const u = new URL(location.href);
      if (u.searchParams.get("item") !== selected) {
        u.searchParams.set("item", selected);
        // Picked in a phone's Workspace: the window that comes forward for it is Back's step (phone-back.ts), not this too.
        history[phoneSide.get().files ? "replaceState" : "pushState"](history.state, "", u);
      }
    }
    setOpening({ id: selected, state: "opening" });
    const opening = t("Opening…"), id = selected;
    setBusy(opening);
    reload(id).then(
      () => { if (wanted.current === id) setOpening(undefined); if (slot.url && !viewer.current) firstDrawn(); },
      (e: unknown) => {
        if (slot.url) firstDrawn();
        // A cell found missing by the list meanwhile stays "missing" (started was cleared).
        if (wanted.current === id && started.current === id) { started.current = undefined; setOpening({ id, state: "failed", text: e instanceof Error ? e.message : String(e) }); }
      },
    ).finally(() => setBusy((b) => (b === opening ? undefined : b)));
  }, [selected, selKind, itemsLoaded]);

  const row = items.find((i) => i.id === selected);
  const breadboard = onBreadboard(row) && (asked === "breadboard" || !!row?.noBody);
  // `&view=breadboard` with it, so a link or a reload shows the same.
  useEffect(() => {
    if (!slot.url || viewInAddress() === asked) return;
    const u = new URL(location.href);
    if (asked) u.searchParams.set("view", asked);
    else u.searchParams.delete("view");
    history.replaceState(history.state, "", u);
  }, [selected, asked]);

  // Back and Forward go through the items opened here (`?item=` is the open item).
  useEffect(() => {
    if (!slot.url) return;
    const on = () => { setSelected(new URLSearchParams(location.search).get("item") ?? undefined); setAsked(viewInAddress()); };
    window.addEventListener("popstate", on);
    return () => window.removeEventListener("popstate", on);
  }, [slot.url]);

  // Outside changes (Niulang D0052): the session's kbChanged names the files. The list is read again; the open
  // item (or an assembly's parts) is read again when a file in its folder changed; sketches alone don't move the
  // 3D view, so they only bump `rev` (the badges and the sketcher read again).
  const modelRef = useRef(model);
  modelRef.current = model;
  useEffect(() => client.on("kbChanged", (c) => {
    const m = modelRef.current;
    // Nothing open, or the item asked for isn't there yet: the list (read again above) opens it once it is.
    if (!m) return;
    const dirs = [itemsRef.current.find((i) => i.id === m.id)?.dir, ...m.instances.map((i) => i.view.dir)].filter((d): d is string => d !== undefined);
    const inside = (p: string) => dirs.some((d) => d === "" || p === d || p.startsWith(`${d}/`));
    const mine = c.paths.filter(inside);
    // The open item went: the list no longer has it, and the windows say so (opening "missing").
    if (c.items.removed.some((d) => dirs.includes(d))) return;
    if (!mine.length) return;
    setRev((n) => n + 1);
    // Sketches, dimensions kept on the view (tools.tsx reads those itself, Niulang D0102) and drive limits (the Drive
    // row holds its own, D0119) and walkthroughs (answers.jsonl, Niulang 0260) don't move the 3D view.
    // Nor does where the breadboard stands or what is on it: its own layer draws that and hears of it itself.
    if (movesNoPart(mine)) return;
    // The views' own files (kbSchemaVersion 7) hold sketches and drive limits too: read again, keep the model if the same.
    const quiet = mine.every((p) => /(^|\/)(3d|assembly)\.jsonl$|(^|\/)(sketches|measurements|drives|strength|motion|vibration|heat)\.json$|(^|\/)knowledge\/answers\.jsonl$|\/derived\/(strength|motion|vibration|heat)-[^/]*\.json$/.test(p));
    reload(m.id, { quiet }).catch(() => undefined);
  }), [client, reload]);

  const { bodies, holes, plates } = useMemo(() => shownOf(model?.instances ?? []), [model]);
  // A kept mate moves parts: the old fit report (and its markers) no longer says where things are.
  const mate = useMateState(call as NiulangCall, model?.kind === "assembly" ? model.id : undefined, run, async (id) => { setFit(undefined); setFinding(undefined); await reload(id); }, fail);
  // An assembly opens solid, a part see-through (Qixi Q0099); See through changes it for that kind of cell in this window.
  // Until a person has chosen, an assembly is seen through while a mate is drawn or proposed: its arrow starts on a board
  // inside its box, and the proposal shows where the part would go in there.
  const kindShown = model?.kind ?? "item", seeThrough = clearFor[kindShown] ?? (kindShown === "item" || mate.drawing || !!mate.draft);
  const setSeeThrough = (f: (on: boolean) => boolean) => setClearFor((c) => ({ ...c, [kindShown]: f(seeThrough) }));
  // Draw to model on a part (Niulang D0043–D0046): the reading of this camera's ink.
  // The mates follow the assembly when it's read again (kbChanged: a mate added by the chat or another window), so
  // the Drive row's list and Details' mates are current (batch 16 item 2). Also on every outside change to its files
  // (`rev`), not only a new model: a mate that moves nothing (an angle mate at the angle the parts already make) leaves
  // the quiet reload with the same model, and the mates were then never read again (batch 37 fixD).
  useEffect(() => { if (model?.kind === "assembly") void mate.loadMates().catch(() => undefined); }, [model, rev]);
  // Driving a joint (Niulang D0088): frames solved here, kept through niulang.drive.
  const drive = useDriveState(model, mate.mates, viewer, call as NiulangCall, run, async (id) => { await reload(id); await mate.loadMates(); }, fail);
  const draw = useDrawState(call as NiulangCall, model?.kind === "item" ? model.id : undefined, run, async (id) => { await reload(id); }, fail);
  const refs = useMemo(() => bodies.flatMap((b) => b.view.refs.map((r) => ({ ref: r, body: b }))), [bodies]);

  /**
   * A feature command's answer (the tree after it): keep it, and reload the 3D view (the body's STEP changed).
   * `seq` is the command's number (`treeSeq()`, taken when it was sent): an answer from a command sent before one
   * whose answer is already shown is dropped, so a slow earlier keep can't undo a later one (batch 15 item 15).
   */
  const sent = useRef(0);
  const shown = useRef<Record<string, number>>({});
  const treeSeq = () => ++sent.current;
  const treeChanged = async (a: BodyTreeView, seq: number = treeSeq()) => {
    if (seq < (shown.current[a.body.id] ?? 0)) return;
    shown.current[a.body.id] = seq;
    // The answer of an edit sent before another cell came into the window: its features aren't this cell's.
    if (modelRef.current?.id !== a.item) return;
    setTrees((t) => ({ ...t, [a.body.id]: a }));
    if (modelRef.current) await reload(modelRef.current.id);
  };

  // Keep / drop decisions (Niulang D0083), in a queue per body: the rows say "keeping…" / "dropping…" at once
  // (dimmed, buttons off) and each decision is sent after the one before it has answered.
  const [deciding, setDeciding] = useState<Record<string, "keeping" | "dropping">>({});
  const [said, setSaid] = useState<Record<string, string>>({});
  const queues = useRef<Record<string, Promise<unknown>>>({});
  const decide = (body: string, d: { feature?: string; keep: boolean; withDependents?: boolean; marks: string[]; say?: string }) => {
    const mark = d.keep ? "keeping" as const : "dropping" as const;
    setDeciding((x) => ({ ...x, ...Object.fromEntries(d.marks.map((m) => [m, mark])) }));
    setSaid((x) => ({ ...x, [body]: d.say ?? "" }));
    const unmark = () => setDeciding((x) => Object.fromEntries(Object.entries(x).filter(([k]) => !d.marks.includes(k))));
    const next = (queues.current[body] ?? Promise.resolve()).then(() => run(d.say ? `${d.say.replace(/\.$/, "")}…` : d.keep ? "Keeping…" : "Dropping…", async () => {
      const seq = treeSeq();
      try {
        const a = await call("feature.decide", { ...(d.feature ? { feature: d.feature } : { body }), keep: d.keep, ...(d.withDependents ? { withDependents: true } : {}) });
        if (a.decided.text) setSaid((x) => ({ ...x, [body]: a.decided.text }));
        // The tree is drawn from this answer; the 3D view's read isn't waited for, so the next decision goes now.
        void treeChanged(a, seq).catch(() => undefined);
        return a;
      } catch (e) {
        // A refused or failed decision: read the item again, so the rows show what the server has.
        setSaid((x) => ({ ...x, [body]: "" }));
        if (modelRef.current) void reload(modelRef.current.id).catch(() => undefined);
        throw e;
      } finally {
        unmark();
      }
    }));
    queues.current[body] = next;
    return next;
  };
  const allFeatures = useMemo(() => Object.values(trees).flatMap((t) => t.features), [trees]);
  // A part with a sheet metal feature is a sheet-metal part (🥫 in the Workspace, d10).
  useEffect(() => {
    if (model?.kind === "item" && Object.keys(trees).length) app.markSheetMetal(model.id, allFeatures.some((f) => SHEET_FEATURES.has(f.feature.feature)));
  }, [allFeatures, model?.id]);
  const openFeature = allFeatures.find((f) => f.feature.id === feature);
  // A selected feature that leaves the tree (undone, deleted, dropped) is no longer selected: otherwise the key strip
  // stays on "Feature selected" for a feature that is gone (batch 21 item I: a rib undone left no Rib key). Only once
  // it was seen there: a feature just added is selected before its tree arrives.
  const seenFeature = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!feature) seenFeature.current = undefined;
    else if (openFeature) seenFeature.current = feature;
    else if (seenFeature.current === feature) setFeature(undefined);
  }, [feature, openFeature]);
  /** Refs to light in 3D: the open feature's faces, agents' proposals as ghosts, a failed feature's inputs (D0031, D0033). */
  const lit = useMemo(() => ({
    picked: openFeature?.refs ?? [],
    // One hop from the open feature (item 18): what it uses and what uses it, lit softly in 3D.
    near: openFeature ? allFeatures.filter((f) => openFeature.uses.some((u) => u.feature === f.feature.id) || openFeature.usedBy.some((u) => u.feature === f.feature.id)).flatMap((f) => f.refs) : [],
    ghost: allFeatures.filter((f) => f.feature.proposal && f.feature.id !== feature).flatMap((f) => f.refs),
    fail: allFeatures.filter((f) => f.status.status === "failed").flatMap((f) => f.uses.flatMap((u) => u.refs)),
  }), [allFeatures, openFeature, feature]);

  // Tell the session what is open and selected, for this person's chat agent (Niulang D0027): without it the
  // agent didn't know a board was on screen and asked for a Zhinü design (batch 11 item 7). Best effort: an
  // older session without niulang.view.set just doesn't get it.
  const selection = useMemo(() => {
    const out: string[] = [];
    const ref = focusRef ? refs.find((r) => r.ref.id === focusRef)?.ref : undefined;
    if (openFeature) out.push(`feature ${openFeature.feature.title} (${openFeature.feature.id})`);
    if (ref) out.push(ref.name);
    else if (across?.subject) out.push(across.subject.replace(/^ref:/, ""));
    if (picked?.faces.length) out.push(`body ${picked.body}, ${picked.faces.length} face${picked.faces.length === 1 ? "" : "s"} picked`);
    // Corners (batch 18 item 5): by name, with what the agent needs to name or mate one (body, faces, point).
    for (const c of corners) out.push(`corner ${c.name} (body ${c.body}, faces ${c.corner.faces.join(", ")}, at ${c.corner.at.map((x) => Number(x.toFixed(3))).join(", ")} mm on the body)`);
    return out;
  }, [focusRef, refs, across, picked, openFeature, corners]);
  const openId = model?.id;
  // The session is told the open item asynchronously (view.set is async on the server), and the window's chats are
  // kept with that item only once it knows (Niulang D0058). The chat waits for the latest view.set before it asks for
  // its history: asked in the same render, chat.history was answered first and a reload showed the knowledge base's
  // chat, an empty one (chat-history.spec.ts).
  const viewSettled = useRef<Promise<unknown>>(Promise.resolve());
  // Only the window in front speaks for the person (two 3D windows, batch 26 N3): it says again when it comes to the front.
  useEffect(() => {
    if (!slot.front) return;
    viewSettled.current = client.call("niulang.view.set", { ...(openId ? { item: openId } : {}), selection, ...(given ? { beside: true } : {}) }).catch(() => undefined);
  }, [client, openId, selection, slot.front]);
  // The page's last 3D window closed: the chat isn't told of it any more.
  useEffect(() => (given && slot.front ? () => void client.call("niulang.view.set", { beside: true }).catch(() => undefined) : undefined), [client, !!given, slot.front]);

  // An assembly's fit is checked when it opens (and again after a kept mate moved parts), so its card and the one
  // line on the 3D view say "doesn't fit" without a click (batch 16 item 16). Fit check in the card runs it again.
  useEffect(() => {
    if (model?.kind !== "assembly" || model.id !== selected || fit) return;
    const id = model.id;
    call("fit.check", { assembly: id }).then((r) => { if (wanted.current === id) setFit((f) => f ?? r); }, () => undefined);
  }, [model, fit, selected]);

  const ask = (subject: string) => {
    if (model?.kind !== "assembly") return;
    void run("Looking across…", async () => setAcross(await call("across", { assembly: model.id, subject })));
  };

  /** Open an item (from the list, the explorer or a chat command), or its breadboard. */
  const open = (id: string, view?: "breadboard") => {
    if (given) return given.open(id, view);
    setSelected(id); setAsked(view); setArrived((a) => (a.includes(id) ? a.filter((x) => x !== id) : a)); };

  // The open item's project, until projects exist (batch 15 item 1, Niulang D0077): the items joined to it through
  // assembly `children`, both ways and transitively. The cube alone is alone; an ECC83 item brings both assemblies,
  // the board and both enclosures. Nothing open: every item (there's no project to narrow to).
  const related = useMemo(() => relatedItems(items, selected), [items, selected]);

  /** Close this window's cell (its window closed): an empty window next time. */
  const clear = () => { setSelected(undefined); setAsked(undefined); };
  /** Show another row of the open cell's table (Qixi Q0007). */
  const showRow = (row: string) => {
    if (!modelRef.current) return;
    rowOf.current.set(modelRef.current.id, row);
    void reload(modelRef.current.id).catch(() => undefined);
  };

  return {
    app, slot, clear, showRow, breadboard, sheetMetal: app.sheetMetal,
    client, me, call: call as NiulangCall, dark, items, loadItems, selected, open, model, reload, opening, fresh, rev, error, setError, busy, run, fail,
    seeThrough, setSeeThrough, hidden, setHidden, hover, setHover, picked, setPicked, corners, setCorners, focusRef, setFocusRef,
    across, setAcross, proposals, setProposals, fit, setFit, clash, setClash, make, setMake, makeOnly, setMakeOnly, finding, setFinding, loaded, setLoaded, viewer, bodies, holes, plates, refs, ask, mate, draw, drive,
    trees, treeChanged, treeSeq, decide, deciding, said, feature, setFeature, openFeature, card, setCard, lit, related, arrived, dismissArrived, viewSettled,
  };
}

/** One window on its own (tests, and the old single-window shape): the app state and one cell. */
export function useNiulangState(client: NiulangClient, me: Actor, dark: boolean) {
  return useCellState(useAppState(client, me, dark), { index: 0, front: true, url: true });
}

export type NiulangState = ReturnType<typeof useCellState>;

export const NiulangCtx = createContext<NiulangState | undefined>(undefined);

/** Every 3D window's cell state, by slot (batch 26 N3): a 3D window takes its own from here (panels.tsx ViewWindow). */
export const SlotsCtx = createContext<NiulangState[]>([]);

export function useNiulang(): NiulangState {
  const s = useContext(NiulangCtx);
  if (!s) throw new Error("useNiulang outside the app");
  return s;
}

/** Which item a knowledge base file belongs to (its item's folder holds it), for "a STEP opens its item". */
export function itemOfPath(items: ItemRow[], path: string): ItemRow | undefined {
  const rel = (d: string) => {
    const s = d.replace(/\\/g, "/");
    const i = Math.max(s.indexOf("projects/"), s.indexOf("products/"));
    return i >= 0 ? d.replace(/\\/g, "/").slice(i) : d.replace(/\\/g, "/");
  };
  return items.filter((i) => path.startsWith(`${rel(i.dir).replace(/\/$/, "")}/`)).sort((a, b) => b.dir.length - a.dir.length)[0];
}

// relatedItems moved to item-sections.ts (batch 16 item 12) so the dropdown's sections test without a browser.
export { relatedItems };
