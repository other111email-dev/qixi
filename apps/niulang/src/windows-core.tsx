/**
 * What a page with Niulang's 3D windows does with its keys, its forms and its undo, once for both pages that have them:
 * Niulang's own (App.tsx) and Zhinü's (embed.tsx, Qixi Q0089). It was in App.tsx until batch 50.
 */
import { useEffect } from "react";
import { drawMode, type ShellKeys } from "@qixi/workbench";
import type { NiulangAction } from "@zhinu/core";
import type { NiulangClient } from "./session.ts";
import type { NiulangState } from "./state.tsx";
import { DIRECT_OF, PANEL_OF } from "./keys.tsx";
import { openDrawingOfOpenPart } from "./drawing-open.ts";
import { mateFromSelection } from "./corners.tsx";
import { cancelTool, deleteSelectedDimensions, runDeleteFaces, startEdges, leaveForms, startTool, toolPicksIn } from "./tools.tsx";
import { cancelExactForm } from "./exact-form.tsx";
import { cancelStrength, strengthAddon } from "./strength-open.tsx";
import { cancelWalk } from "./walkthrough-open.tsx";
import { cancelMotion, motionAddon, motionNow, playMotion } from "./motion-open.tsx";
import { cancelToleranceForm, startToleranceForm } from "./tolerance-form.tsx";
import { cancelFeatureForm, featureFormState, formPicksIn, FORM_OF, meshPicked, startFeatureForm } from "./feature-tools.tsx";
import { cancelSlicer, slicerAddon } from "./slicer-open.ts";
import { cancelOutputs, toggleParams, toggleSection } from "./outputs-ui.tsx";
import { cancelReview, toggleBefore, toggleReview } from "./review-lens.tsx";
import { cancelMoreForm, explodeKey, MORE_FORM_OF, startMoreForm, cancelSurfaceForm, startSurfaceForm, SURFACE_FORM_OF, cancelSheetForm, flatKey, setSheetAddon, SHEET_FORM_OF, startSheetForm } from "./forms.tsx";

/** Every form and tool that Esc leaves, in its order: the measurement in progress first, then what is under it. */
const AWAY: readonly (() => boolean)[] = [cancelToleranceForm, cancelExactForm, cancelFeatureForm, cancelMoreForm, cancelSurfaceForm, cancelSheetForm, cancelTool, cancelOutputs, cancelSlicer, cancelReview, cancelStrength, cancelMotion, cancelWalk];
/** Esc: leave the one on top. */
const putOneAway = (): boolean => AWAY.some((f) => f());
/**
 * Leave all of them: they are one page's, and what they hold (picks, a half-typed form) is about the cell they were
 * opened on. When another cell or another window takes its place they must not follow. True when there was one.
 */
export function putAllAway(): boolean {
  let was = false;
  // One that leaves in two steps (a measurement's first pick, then the tool) is asked again.
  for (const f of AWAY) for (let n = 0; n < 3 && f(); n++) was = true;
  return was;
}

/** The part whose edges or faces a tool, a form or a card waits for a click on, if one does. */
const waitsIn = (): string | undefined => toolPicksIn() ?? formPicksIn();
/**
 * Another 3D window came to the front (Qixi Q0105): what waits for a click in the picture goes on while a window shows its
 * part (`shown`: the cells of all of them), since the click may be meant for that very window; the rest is put away. It
 * takes nothing of another part: a click there says where to click. True when something was put away.
 */
export function putAside(shown: readonly string[]): boolean {
  const on = waitsIn();
  if (!on || !shown.includes(on)) return putAllAway();
  const stays = [toolPicksIn() && cancelTool, formPicksIn() && cancelFeatureForm];
  let was = false;
  for (const f of AWAY) if (!stays.includes(f)) for (let n = 0; n < 3 && f(); n++) was = true;
  return was;
}
/** No window shows the part any more: nothing can be clicked for it. */
export function putStrayAway(shown: readonly string[]): void {
  const on = waitsIn();
  if (on && !shown.includes(on)) putAllAway();
}

/** The keys and strip entries of Niulang's add-ons follow what is on. */
export function useWindowAddons(features: readonly string[]): void {
  useEffect(() => { strengthAddon.set(features.includes("niulang-checks")); motionAddon.set(features.includes("niulang-motion")); slicerAddon.set(features.includes("niulang-slicer")); }, [features]);
  // Sheet metal's keys and strip entries follow its add-on (batch 21 item G, Niulang D0188).
  const sheetOn = features.includes("niulang-sheet-metal");
  useEffect(() => setSheetAddon(sheetOn), [sheetOn]);
}

/** In a text box, Ctrl+Z is the box's own. */
const isTyping = (e: KeyboardEvent) => {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);
};

/**
 * Undo / redo your own change (Niulang D0107). Refused when someone's later change sits on it: the line says who
 * and what, and asks before taking theirs too (undo anyway). `cells`: only what was done in these (Qixi Q0089).
 */
export async function undoOwn(client: NiulangClient, kind: "undo" | "redo", show: (t: string) => void, cells?: readonly string[], anyway = false): Promise<void> {
  try {
    const r = await client.call(`niulang.${kind}`, { ...(anyway ? { anyway } : {}), ...(cells ? { cells: [...cells] } : {}) });
    const where = cells ? " in this window's cell" : "";
    if (!r) return show(kind === "undo" ? `Nothing of yours to undo${where}.` : `Nothing of yours to redo${where}.`);
    if (r.refused === undefined) return show(r.text);
    if (window.confirm(`${r.refused}\n\n${kind === "undo" ? "Undo" : "Redo"} anyway?`)) return undoOwn(client, kind, show, cells, true);
    show(r.refused);
  } catch (x) {
    show((x as Error).message);
  }
}
/** The cells a 3D window shows, for undo to stay in: a part, an assembly with its parts. A sketch in front: its part. */
export function cellsShown(s: Pick<NiulangState, "selected" | "model">, sketch?: { item: string }): string[] {
  if (sketch) return [sketch.item];
  return [...new Set([...(s.selected ? [s.selected] : []), ...(s.model && s.model.id === s.selected ? s.model.instances.map((i) => i.view.item.id) : [])])];
}

/** Undo or redo in what is looked at, on both pages (Qixi Q0089, Q0105): never the newest change of some part out of sight. */
export function undoShown(client: NiulangClient, kind: "undo" | "redo", show: (t: string) => void, cells: readonly string[]): void {
  if (!cells.length) return show("Open a cell in the 3D window first.");
  void undoOwn(client, kind, show, cells);
}

/** What each page does itself: its hotkey list, its session map, its windows, and undo in what its window shows. */
export interface KeysTo {
  help(): void;
  sessionMap(): void;
  panel(id: string): void;
  undo(kind: "undo" | "redo"): void;
}

/** What Niulang's keys do on the 3D window in front. */
export function windowKeys(state: NiulangState, to: KeysTo): Required<Pick<ShellKeys<NiulangAction>, "run" | "other">> {
  return {
    run: (a) => {
      if (a === "help") to.help();
      else if (a === "fit") state.viewer.current?.frameAll();
      else if (a === "seeThrough") state.setSeeThrough((x) => !x);
      // Tools in the 3D view (tools.tsx, Niulang D0101–D0104): Measure, Fillet, Chamfer; direct edits on the picked faces.
      else if (a === "measure") { if (state.model) startTool({ kind: "measure" }, state.model.id); else state.setError("Open a cell first, then M measures in 3D"); }
      else if (a === "measureAngle") { if (state.model) startTool({ kind: "measure", three: true }, state.model.id); else state.setError("Open a cell first, then A measures an angle from three points"); }
      else if (a === "fillet" || a === "chamfer") startEdges(state, a);
      // Batch 19's features by hand (batch 20 item A, Niulang D0154): a small form under the view.
      else if (a === "tolerance") startToleranceForm(state, leaveForms); // Niulang 0246
      else if (FORM_OF[a]) startFeatureForm(state, FORM_OF[a]!);
      // Parameters (=) and the section view (Shift+S), batch 20 item C (outputs-ui.tsx, Niulang D0164, D0168).
      else if (a === "params") toggleParams(state);
      else if (a === "section") { if (state.model) toggleSection(state); else state.setError("Open a cell first, then Shift+S cuts it with a plane"); }
      // Batch 20 item D (Niulang D0169–D0172): a small form under the view; the exploded view in an assembly.
      else if (MORE_FORM_OF[a]) startMoreForm(state, MORE_FORM_OF[a]!);
      // Batch 21 item F (Niulang D0182): surfaces, a small form under the view.
      else if (SURFACE_FORM_OF[a]) startSurfaceForm(state, SURFACE_FORM_OF[a]!, featureFormState().sketch);
      else if (a === "exploded" || a === "explodeBack" || a === "explodeOn") explodeKey(state, a);
      // Batch 21 item G (forms.tsx, Niulang D0188): sheet metal forms and the flat pattern.
      else if (SHEET_FORM_OF[a]) startSheetForm(state, SHEET_FORM_OF[a]!);
      else if (a === "flatPattern") flatKey(state);
      // The review lens (batch 22 item B, Niulang D0194): I what the agent just did, Shift+I before / after.
      else if (a === "review") toggleReview(state);
      else if (a === "reviewBefore") toggleBefore(state);
      // Delete selected (batch 18 item 6, Niulang D0138): the selected measurements, else the picked faces (delete and heal).
      else if (a === "deleteSelected") {
        if (deleteSelectedDimensions(state)) return;
        if (state.picked?.faces.length) runDeleteFaces(state);
        else state.setError("Select a measurement (click its words) or click a face in 3D first, then Delete");
      }
      else if (DIRECT_OF[a]) {
        const op = DIRECT_OF[a]!;
        // No faces but a feature selected: its whole body (Niulang 0240).
        if (op !== "push-pull" && state.model?.kind === "item" && (state.picked?.faces.length ? meshPicked(state) : state.feature)) startFeatureForm(state, "body"); // a mesh moves whole (Niulang 0249)
        else if (!state.picked?.faces.length) state.setError("Click a face in 3D first (Shift+click for more)");
        else startTool({ kind: "direct", op });
      }
      else if (a === "sessionMap") {
        to.sessionMap();
      }
      else if (PANEL_OF[a]) to.panel(PANEL_OF[a]!);
    },
    other: (e, a) => {
      // Mates (Niulang D0041): J draws a mate in an assembly; F, Tab, Ctrl+Enter, Ctrl+⌫ act on a proposal. A key
      // that finds nothing to do is left to the browser (Tab still moves the focus).
      const m = state.mate;
      // Draw to model (Niulang D0043): a reading shown on a part takes Tab, Ctrl+Enter, Ctrl+⌫ and Esc first.
      const dr = state.draw;
      // Esc leaves the tool that's on (the measurement in progress first).
      if (a === "cancel" && putOneAway()) { e.preventDefault(); return; }
      if (dr.draft && (a === "nextReading" || a === "keepProposal" || a === "dropProposal" || a === "cancel")) {
        const ok = a === "nextReading" ? dr.next() : a === "keepProposal" ? dr.keep() : dr.drop();
        if (ok) e.preventDefault();
        return;
      }
      // Driving a joint (Niulang D0088): Y plays / pauses; Esc stops driving (after a drawn mate or a proposal).
      if (a === "play") {
        // Motion open (Niulang 0258): its run is what plays.
        if (motionNow() ? playMotion() : state.model?.kind === "assembly" && state.drive.play()) e.preventDefault();
        return;
      }
      // Check clashes (Niulang D0118): X, in an assembly; the answer goes on the card and its Clashes section.
      if (a === "clash") {
        const asm = state.model?.kind === "assembly" ? state.model.id : undefined;
        if (!asm) return;
        e.preventDefault();
        void state.run("Checking clashes…", async () => state.setClash(await state.call("clash.check", { assembly: asm })));
        return;
      }
      // Shift+O: the open part's drawing (Niulang D0174).
      if (a === "drawing") { e.preventDefault(); void openDrawingOfOpenPart(state); return; }
      // J with corners selected mates them (batch 18 item 5, Niulang D0137); else it draws an arrow.
      const done = a === "mate" ? (state.model?.kind === "assembly" && (mateFromSelection(state) || (m.setDrawing((x) => !x), true)))
        : a === "flipMate" ? m.flip()
        : a === "nextReading" ? m.nextReading()
        : a === "keepProposal" ? m.keep()
        : a === "dropProposal" ? m.drop()
        : a === "cancel" ? (m.drawing ? (m.setDrawing(false), true) : m.draft ? (m.setDraft(undefined), true) : state.drive.driver ? (state.drive.close(), true) : false)
        : undefined;
      if (done !== undefined) {
        if (done) e.preventDefault();
        return;
      }
      // Ctrl+Z / Ctrl+Y outside draw mode: your own changes (features, direct edits, assemblies, mates, keeps, notes, …), with a note on what it undid (Niulang D0107, D0117).
      if ((a === "undo" || a === "redo") && !drawMode.on && !isTyping(e)) {
        e.preventDefault();
        to.undo(a);
        return;
      }
      // No "/" key any more (Zhinü D0373, Niulang D0120): a / command is typed in the chat's box.
    },
  };
}
