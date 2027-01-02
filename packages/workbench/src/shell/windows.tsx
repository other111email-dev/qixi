/**
 * Window buttons and pop-outs, shared by Zhinü and Niulang (batch 11 item 8, Zhinü D0255, Niulang D0025).
 * Ben, 2026-11-26: "also realized niulang windows still a bit different, missing the pop out, maximize,
 * buttons etc". Moved here from Zhinü's App.tsx (D0079, D0168) so both tools have the same buttons and
 * can't drift:
 *
 * - In the dock: Pop out (into a separate window, e.g. another monitor), Maximise / Restore, Close.
 * - In a pop-out: Dock (back where it came from) and Close. Closing the pop-out with the OS's × docks it
 *   back too: dockview puts the group back into the spot it left (its `beforeunload` / closed-window
 *   watch), so Dock, the OS × and the app's Dock are one path (D0168).
 * - Every window (main and pop-outs) zooms on its own (window-zoom.ts), follows the app's light/dark theme
 *   (dockview copies the stylesheets into a pop-out but not `<html data-theme>`), and gets the app's keys.
 *
 * A window may hold several views as tabs (D0595, window-tabs.ts): then there is Own window too, Close closes the tab in
 * front, and Pop out and Maximise act on the window with all its tabs.
 *
 * Each app keeps its own extra buttons (Zhinü's Tile sheets) through `extra`.
 * Styles: the shared `.dock-actions` in @qixi/ui style.css.
 */
import { watchTyping } from "../reconnect.ts";
import { type DockviewApi, DockviewDefaultTab, type IDockviewHeaderActionsProps, type IDockviewPanelHeaderProps } from "dockview-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { installWindowZoom } from "./window-zoom.ts";
import { closePanel } from "./before-close.ts";
import { popoutWindows } from "./popout-windows.ts";
import { installWindowPalettes } from "./window-palette.ts";
import { CHAT_PANEL, chatBar } from "../chat/chat-bar.ts";
import { ChatTab } from "../chat/ChatTab.tsx";
import { titleSlots, useTitleClaimed } from "./title-slots.ts";
import { FILES_PANEL, FilesWindowTab, filesWindow } from "./files-window.tsx";
import { narrowWindow } from "./narrow.ts";
import { installPhoneDock, phoneDock, trueSize } from "./phone-dock.ts";
import { WindowMenu } from "./WindowMenu.tsx";
import { installWindowTabs, toOwnWindow } from "./window-tabs.ts";
import { backToWide, DOCK_GAP, type LayoutJson, withGaps } from "./wide-layout.ts";
import { type Axis, canUnfold, fitTree, type Folded, type GridJson, nextFold, placeOf, type SizedGrid, type SizedNode, sizedLeaves, sideOf, shapeOf, standingFolds } from "./window-fit.ts";

interface Size { width: number; height: number }
export type WindowGroup = IDockviewHeaderActionsProps["group"];

/** A popped-out window back into the main window's layout (D0168): close its window; dockview redocks it where it was. */
export function dockBack(group: WindowGroup): void {
  const loc = group.api.location;
  if (loc.type === "popout") loc.getWindow().close();
}

export interface WindowActionsOptions {
  /** The pop-out page (each app serves a blank one: `public/popout.html`). */
  popoutUrl: string;
  /** Says something short to the person (the app's toast). */
  toast(text: string): void;
  /** The app's own buttons, before the shared ones, in place of Own window. */
  extra?: (p: IDockviewHeaderActionsProps) => ReactNode;
}

export const POPUP_BLOCKED = "The browser blocked the pop-out window. Allow pop-ups for this page (usually an icon in the address bar), then try again.";

/** Own window (D0139, D0595): the tab in front out of a window that holds several. */
export function OwnWindow({ group }: { group: WindowGroup }) {
  if (group.panels.length < 2) return null;
  return (
    <button className="dock-wide" title="Move the tab in front to a window of its own, beside this one, to see two side by side (or drag its tab out)" onClick={() => group.activePanel && toOwnWindow(group.activePanel)} aria-label="Own window">Own window</button>
  );
}

/** The dock's `rightHeaderActionsComponent`: the window buttons. */
export function windowActions(o: WindowActionsOptions): (p: IDockviewHeaderActionsProps) => ReactNode {
  return function WindowActions(p: IDockviewHeaderActionsProps) {
    const { containerApi, group } = p;
    const loc = group.api.location.type;
    const [max, setMax] = useState(() => loc === "grid" && group.api.isMaximized());
    useEffect(() => {
      const sync = () => setMax(loc === "grid" && group.api.isMaximized());
      const subs = [containerApi.onDidMaximizedGroupChange(sync), containerApi.onDidLayoutChange(sync)];
      sync();
      return () => subs.forEach((x) => x.dispose());
    }, [containerApi, group, loc]);
    return (
      <div className="dock-actions">
        {o.extra ? o.extra(p) : <OwnWindow group={group} />}
        {loc === "popout" && (
          // Dock (D0168): back into the main window's layout, where it came from. Closing the pop-out does that
          // (dockview puts the group back into the spot it left), so Dock and the window's own × are one path.
          <button title="Put this window back into the main window's tiled layout" onClick={() => dockBack(group)} aria-label="Dock">Dock</button>
        )}
        {loc !== "popout" && (
          <button
            className="dock-mid"
            title="Pop out into a separate window (e.g. another monitor)"
            onClick={() => popOut(containerApi, group, o)}
            aria-label="Pop out"
          >
            Pop out
          </button>
        )}
        {loc === "grid" && (
          <button className="dock-max" title={max ? "Back to the tiled layout" : "Fill the whole area"} onClick={() => (group.api.isMaximized() ? group.api.exitMaximized() : group.api.maximize())} aria-label="Maximise" aria-pressed={max}>{max ? "Restore" : "Maximise"}</button>
        )}
        <button className="dock-close" title={group.panels.length > 1 ? "Close the tab in front" : "Close this window"} onClick={() => closePanel(group.activePanel ?? group.panels[0])} aria-label="Close">Close</button>
      </div>
    );
  };
}

/** Pops a window out of the page, to another monitor say; says so when the browser doesn't let it. */
export const popOut = (api: DockviewApi, group: WindowGroup, o: Pick<WindowActionsOptions, "popoutUrl" | "toast">): void =>
  void api.addPopoutGroup(group, { popoutUrl: o.popoutUrl }).then((ok) => {
    if (!ok) o.toast(POPUP_BLOCKED);
  });

/**
 * A window's title tab (`defaultTabComponent`): one view per window has no × of its own (the window's
 * Close does it); windows that hold several tabs give each its own ×, except on a phone (D0050, D0080).
 */
export function WindowTab(p: IDockviewPanelHeaderProps) {
  return (
    <>
      <WindowTitle {...p} />
      <WindowMenu {...p} />
    </>
  );
}

function WindowTitle(p: IDockviewPanelHeaderProps) {
  // The chat's window hands it its dock group, so ☰ can widen the window for the list (batch 24 item 1, D0446).
  useEffect(() => {
    if (p.api.id !== CHAT_PANEL) return;
    const get = () => p.api.group;
    chatBar.group = get;
    return () => {
      if (chatBar.group === get) chatBar.group = undefined;
    };
  }, [p.api]);
  const [many, setMany] = useState(false);
  const claimed = useTitleClaimed(p.api.id);
  useEffect(() => {
    const sync = () => setMany((p.api.group?.panels.length ?? 1) > 1);
    sync();
    const sub = p.containerApi.onDidLayoutChange(sync);
    return () => sub.dispose();
  }, [p.api, p.containerApi]);
  // The chat's window: ☰ and the chat's title in the bar (batch 24 item 3, D0446).
  if (p.api.id === CHAT_PANEL) return <ChatTab {...p} hideClose={!many || narrowWindow()} />;
  // The Files window: its two tabs, Workspace and Files, in its bar (batch 25 c16, Zhinü D0462).
  if (p.api.id === FILES_PANEL) return <FilesWindowTab {...p} hideClose={!many || narrowWindow()} />;
  // A window that draws its own bar (title-slots.ts: a schematic's path, search and find, D0456, D0458).
  if (claimed) return <OwnBar {...p} hideClose={!many || narrowWindow()} />;
  return <DockviewDefaultTab {...p} hideClose={!many || narrowWindow()} />;
}

/** The title tab of a window that draws its own bar: an element for the panel's portal, and the tab's × when it has tabs. */
function OwnBar(p: IDockviewPanelHeaderProps & { hideClose: boolean }) {
  const ref = useRef<HTMLElement | null>(null);
  const id = p.api.id;
  const set = useCallback((el: HTMLSpanElement | null) => {
    if (ref.current && ref.current !== el) titleSlots.dropSlot(id, ref.current);
    ref.current = el;
    if (!el) return;
    titleSlots.setSlot(id, el);
    // Clicks on the bar's own controls (path, search, find, pills) stay theirs: not a drag of the window by its tab and
    // not the tab's own click. Native, since the panel's portal is outside the tab's React tree.
    if (!el.dataset.own) {
      el.dataset.own = "1";
      const stop = (e: Event) => {
        if ((e.target as HTMLElement | null)?.closest?.("button, input, a, [role=option], [role=listbox], .own-bar-stop")) e.stopPropagation();
      };
      el.addEventListener("pointerdown", stop);
      el.addEventListener("mousedown", stop);
      el.addEventListener("dragstart", (e) => {
        if ((e.target as HTMLElement | null)?.closest?.("input")) e.preventDefault();
      });
    }
  }, [id]);
  return (
    <div className="dv-default-tab own-bar-tab" title="">
      <span className="dv-default-tab-content own-bar" ref={set} />
      {!p.hideClose && (
        <button type="button" className="dv-default-tab-action" aria-label="Close tab" onPointerDown={(e) => e.preventDefault()} onClick={(e) => { e.preventDefault(); closePanel({ id: p.api.id, api: p.api }); }}>
          ×
        </button>
      )}
    </div>
  );
}

/** A pop-out's `<html>` follows the main window's theme (`data-theme`) and carries the app's root classes. */
const followed = new WeakSet<Window>();
export function followMainWindow(win: Window, rootClass?: string): void {
  if (win === window || followed.has(win)) return;
  followed.add(win);
  const src = document.documentElement, dst = win.document.documentElement;
  if (rootClass) dst.classList.add(...rootClass.split(/\s+/).filter(Boolean));
  const copy = () => {
    if (src.dataset.theme) dst.dataset.theme = src.dataset.theme;
    else delete dst.dataset.theme;
    dst.lang = src.lang;
  };
  copy();
  const watch = new MutationObserver(copy);
  watch.observe(src, { attributes: true, attributeFilter: ["data-theme", "lang"] });
  win.addEventListener("pagehide", () => watch.disconnect());
}

export interface WindowSetup {
  /** The tool, for remembered zoom levels ("zhinu", "niulang"). */
  app: string;
  /** Classes the app's own CSS hangs on `<html>` in a pop-out (Niulang's "niulang"). */
  rootClass?: string;
  /** Anything else per window (the app's keys: `installAppKeys`). */
  each?(win: Window): void;
  /** A window's minimum width in px by its view's id (batch 36 M, Q0034); undefined keeps the shared default. */
  minWidth?(panelId: string): number | undefined;
  /** A window's minimum height in px by its view's id (batch 37 s6, Q0034); undefined keeps the shared default. */
  minHeight?(panelId: string): number | undefined;
  /** The side windows (Files, Chat, …), by their view's id: they keep their width when the person moves another (D0595). */
  sides?: readonly string[];
}

/** The narrowest a window gets beside others (Q0034): the Files window and the chat less, every other window this. */
export const MIN_WINDOW_WIDTH = 260;
const SHARED_MINS: Record<string, number> = { [FILES_PANEL]: 180, [CHAT_PANEL]: 240 };

/** A view's minimum width: the app's own, else the shared one. */
export function windowMinWidth(s: Pick<WindowSetup, "minWidth">, panelId: string): number {
  return s.minWidth?.(panelId) ?? SHARED_MINS[panelId] ?? MIN_WINDOW_WIDTH;
}
/** The lowest a window gets with others above or below it (batch 37 s6): its bar and a few lines of what it shows. */
export const MIN_WINDOW_HEIGHT = 160;
/** A view's minimum height: the app's own, else the shared one. */
export function windowMinHeight(s: Pick<WindowSetup, "minHeight">, panelId: string): number {
  return s.minHeight?.(panelId) ?? MIN_WINDOW_HEIGHT;
}

/**
 * Minimum widths and heights, folding and unfolding (batch 36 M, batch 37 s6, Q0034): every window in the main layout
 * keeps its minimum width and height (a divider drag stops there); when the windows side by side (or stacked) can't all
 * have theirs, the narrowest (lowest) folds into its neighbour as a tab, until the rest fit. A click on the tab brings it
 * to the front; dragging the tab out makes it a window again. When room comes back (a window closed, the app window
 * bigger), a window the app folded unfolds back to where it was, the last folded first; a tab a person made (or a
 * folded tab the person moved) stays where it is. Pop-outs, floating windows and a maximised window are left alone;
 * a phone stacks every view as tabs anyway (D0050). Each window's element carries its minimums as `data-min-width` and
 * `data-min-height` (the e2e reads them), and a folded view's tab carries `data-folded` on the window holding it.
 */
export function installWindowFit(api: DockviewApi, s: Pick<WindowSetup, "minWidth" | "minHeight">): { dispose(): void; ease(): void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let busy = false;
  /** The dock's size when the last fit ran. */
  let seen = { width: -1, height: -1 };
  /** The folds the app made, oldest first; only these unfold. */
  let folded: Folded[] = [];
  /** The dock's size when last no window was folded or held at its least. */
  let roomy: Size | undefined;
  /** The dock before the first of the folds that stand now, with the sizes it had at `at`. */
  let before: { at: Size; dock: LayoutJson & { grid: SizedGrid } } | undefined;
  const mins = (ids: string[]): Record<Axis, number> => ({
    width: Math.max(0, ...ids.map((id) => windowMinWidth(s, id))),
    height: Math.max(0, ...ids.map((id) => windowMinHeight(s, id))),
  });
  const groupMins = (g: WindowGroup) => mins(g.panels.map((p) => p.id));
  // dockview's spaced themes take the gap out of each window's own size, so the size it holds is the minimum plus the gap
  // (else a window at its limit shows a few px under its minimum).
  const held = (min: number) => (min ? min + DOCK_GAP : 0);
  const leastOf = (g: WindowGroup) => (narrowWindow() ? { width: 0, height: 0 } : groupMins(g));
  const constrained = (g: WindowGroup, m = leastOf(g)) => g.element.dataset["minWidth"] === String(m.width) && g.element.dataset["minHeight"] === String(m.height);
  const constrain = (g: WindowGroup) => {
    const m = leastOf(g);
    if (!constrained(g, m)) {
      g.element.dataset["minWidth"] = String(m.width);
      g.element.dataset["minHeight"] = String(m.height);
      g.api.setConstraints({ minimumWidth: held(m.width), minimumHeight: held(m.height) });
    }
  };
  const gridGroups = () => api.groups.filter((g) => g.api.location.type === "grid") as WindowGroup[];
  /**
   * Does something with the dock at the size where every window had room, and gives it its size back, all before the next
   * frame. dockview keeps each window's share of the room while the dock only gets smaller, but writes the squeezed widths
   * down as the shares as soon as a size or a minimum is set; and its JSON has the squeezed widths too. At this size they
   * are the person's own again.
   */
  const withRoom = (f: () => void): void => {
    const { width, height } = api, size = roomy;
    if (!size || (size.width <= width && size.height <= height)) return f();
    api.layout(Math.max(size.width, width), Math.max(size.height, height), true);
    try { f(); } finally { api.layout(width, height, true); }
  };
  const dockNow = () => api.toJSON() as unknown as LayoutJson & { grid: SizedGrid };
  const gridNow = () => dockNow().grid;
  const remember = () => withRoom(() => void (before = { at: { width: api.width, height: api.height }, dock: dockNow() }));
  const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x));
  /**
   * The last fold is undone: the windows get the sizes they had (an unfold itself halves its neighbour). The grid's JSON
   * has each size without its share of the gaps, setSize takes it with that: so one pass, first to last, is exact, and what a
   * window takes or gives comes from those after it.
   */
  const sizesBack = () => {
    const b = before;
    before = undefined;
    // With a window opened or closed meanwhile the room is another: the app's own rule for that stands.
    if (!b || !same(sizedLeaves(b.dock.grid.root).flatMap((l) => l.data.views), gridGroups().flatMap((g) => g.panels.map((p) => p.id)))) return;
    const { width, height } = api;
    api.layout(b.at.width, b.at.height, true);
    const walk = (n: SizedNode, row: boolean) => {
      if (n.type === "leaf") return;
      const gap = (DOCK_GAP * (n.data.length - 1)) / n.data.length;
      for (const kid of n.data.slice(0, -1)) {
        const leaf = kid.type === "leaf" ? kid : kid.data.find((k) => k.type === "leaf");
        const g = leaf?.type === "leaf" ? gridGroups().find((g) => same(leaf.data.views, g.panels.map((p) => p.id))) : undefined;
        if (g && kid.size) g.api.setSize(row ? { width: kid.size + gap } : { height: kid.size + gap });
      }
      for (const kid of n.data) walk(kid, !row);
    };
    const { grid } = b.dock;
    if (shapeOf(grid.root) === shapeOf(gridNow().root) && grid.orientation === gridNow().orientation) walk(grid.root, grid.orientation === "HORIZONTAL");
    else if (api.groups.every((g) => g.api.location.type === "grid")) {
      // A window that stood beside a whole column came out beside one window of it: the arrangement is put back as it was.
      const active = api.activePanel?.id, fronts = api.groups.flatMap((g) => g.activePanel?.id ?? []), back = backToWide(b.dock, dockNow());
      if (back) api.fromJSON(withGaps(back) as never, { reuseExistingPanels: true });
      for (const id of [...fronts, active]) if (id) api.getPanel(id)?.api.setActive();
      gridGroups().forEach(constrain);
    }
    api.layout(width, height, true);
  };
  /** A divider the person drags while a window is folded: the window beside it keeps that size once all are out again. */
  const dragged = (e: Event) => {
    if (!before || !(e.target as Element | null)?.closest?.(".dv-sash")) return;
    const sizes = () => new Map(sizedLeaves(gridNow().root).map((l) => [[...l.data.views].sort().join("\n"), l.size ?? 0]));
    const from = sizes();
    const done = () => {
      window.removeEventListener("pointerup", done, true);
      window.removeEventListener("pointercancel", done, true);
      setTimeout(() => {
        const to = sizes();
        const walk = (n: SizedNode) => {
          if (n.type === "leaf") return;
          const changed = n.data.flatMap((kid) => {
            const key = kid.type === "leaf" ? [...kid.data.views].sort().join("\n") : "", was = from.get(key), now = to.get(key);
            return was === undefined || now === undefined || Math.abs(now - was) < 2 || !kid.size ? [] : [{ kid, now, far: Math.abs(now - kid.size) / kid.size }];
          }).sort((a, b) => a.far - b.far);
          // Of the two beside the divider the one nearer to its own size: the other may only be as small as this narrow dock makes it.
          for (const { kid, now } of changed.slice(0, 1)) {
            // The widest of the others gives or takes the difference.
            const other = n.data.filter((k) => k !== kid).sort((a, b) => (b.size ?? 0) - (a.size ?? 0))[0];
            if (!other?.size || !kid.size) continue;
            const more = Math.min(Math.round(now) - kid.size, Math.max(0, other.size - MIN_WINDOW_WIDTH));
            kid.size += more;
            other.size -= more;
          }
          n.data.forEach(walk);
        };
        if (before) walk(before.dock.grid.root);
      }, 0);
    };
    window.addEventListener("pointerup", done, true);
    window.addEventListener("pointercancel", done, true);
  };
  const inGrid = (id: string) => {
    const g = api.getGroup(id) as WindowGroup | undefined;
    return g && g.api.location.type === "grid" ? g : undefined;
  };
  const trees = (): Record<Axis, ReturnType<typeof fitTree>> => {
    const grid = (api.toJSON().grid as unknown) as GridJson;
    const leaf = (axis: Axis) => (id: string) => {
      const g = api.getGroup(id) as WindowGroup | undefined;
      return { min: g ? held(groupMins(g)[axis]) : 0, width: g ? (axis === "width" ? g.api.width : g.api.height) : 0 };
    };
    return { width: fitTree(grid, leaf("width"), "width"), height: fitTree(grid, leaf("height"), "height") };
  };
  /** Marks the windows holding a folded view (the e2e and a person's eye: nothing drawn, just the attribute). */
  const mark = () => {
    for (const g of api.groups) {
      const ids = folded.filter((f) => f.host === g.id).flatMap((f) => f.panels);
      if (ids.length) g.element.dataset["folded"] = ids.join(" ");
      else delete g.element.dataset["folded"];
    }
  };
  /** Forgets folds a person undid or changed (standingFolds). */
  const prune = () => {
    folded = standingFolds(folded, (id) => inGrid(id)?.panels.map((p) => p.id), (id) => api.getPanel(id) !== undefined);
  };
  const fold = (axis: Axis): boolean => {
    const t = trees();
    const f = nextFold(t[axis], axis === "width" ? api.width : api.height, 0);
    if (!f) return false;
    const from = inGrid(f.group), into = inGrid(f.into);
    if (!from || !into) return false;
    // Where it was, before it moves: its own neighbour if that's a single window, then beside the one it folds into.
    const own = placeOf(t[axis], f.group, axis);
    const places = [...(own ? [own] : []), { beside: f.into, side: sideOf(axis, true, f.after) }];
    const front = into.activePanel;
    const ids = from.panels.map((p) => p.id);
    if (!folded.length) remember();
    // Into the neighbour as tabs, behind the one in front there.
    const was = from.activePanel?.id;
    for (const p of [...from.panels]) p.api.moveTo({ group: into, position: "center", skipSetActive: true });
    front?.api.setActive();
    // Folds that lived in the window that just folded now live in its neighbour.
    for (const x of folded) if (x.host === f.group) x.host = f.into;
    folded.push({ panels: ids, front: was, group: f.group, host: f.into, places });
    constrain(into);
    return true;
  };
  const unfold = (): boolean => {
    for (let i = folded.length - 1; i >= 0; i--) {
      const f = folded[i]!;
      const host = inGrid(f.host);
      if (!host) continue;
      // Keep at least one view in the host: the views that were there before the fold.
      if (host.panels.length <= f.panels.length) continue;
      const place = f.places.find((p) => inGrid(p.beside));
      if (!place) continue;
      const m = mins(f.panels);
      if (!canUnfold(trees(), { width: api.width, height: api.height }, place.beside, place.side, { width: held(m.width), height: held(m.height) }, 0)) continue;
      const beside = inGrid(place.beside)!;
      const panels = f.panels.map((id) => api.getPanel(id)).filter((p) => p !== undefined);
      const [first, ...rest] = panels;
      if (!first) continue;
      const front = host.activePanel && !f.panels.includes(host.activePanel.id) ? host.activePanel : undefined;
      first.api.moveTo({ group: beside, position: place.side, skipSetActive: true });
      const back = first.group as WindowGroup;
      for (const p of rest) p.api.moveTo({ group: back, position: "center", skipSetActive: true });
      (panels.find((p) => p.id === f.front) ?? first).api.setActive();
      front?.api.setActive();
      folded.splice(i, 1);
      // Folds that went along in it are in it again, and a place beside it is beside it as it is now.
      for (const x of folded) {
        if (x.host === f.host && x.panels.every((id) => f.panels.includes(id))) x.host = back.id;
        for (const p of x.places) if (p.beside === f.group) p.beside = back.id;
      }
      constrain(back);
      constrain(host);
      if (!folded.length) sizesBack();
      return true;
    }
    return false;
  };
  const fit = () => {
    timer = undefined;
    if (busy) return;
    // On the way from a phone's page or to one: the one window there would be taken for the whole arrangement.
    if (phoneDock.between()) return later();
    busy = true;
    // Never by a size the dock only has for a moment: windows would fold that have room.
    if (!api.hasMaximizedGroup()) trueSize(api);
    seen = { width: api.width, height: api.height };
    try {
      prune();
      if (!folded.length) before = undefined;
      if (gridGroups().some((g) => !constrained(g))) withRoom(() => gridGroups().forEach(constrain));
      if (narrowWindow() || api.hasMaximizedGroup() || api.width <= 0 || api.height <= 0) return;
      // At most one move per window and pass: each fold leaves one window fewer, each unfold one more.
      const n = api.groups.length + folded.length + 1;
      let folds = 0;
      for (let i = 0; i < n; i++) {
        if (fold("width") || fold("height")) folds++;
        else break;
      }
      // Unfold only when this pass folded nothing (no fold and unfold of the same window in one go).
      if (!folds) for (let i = 0; i < n && unfold(); i++);
      if (!folded.length && gridGroups().every((g) => { const m = groupMins(g); return g.api.width > held(m.width) && g.api.height > held(m.height); })) roomy = { width: api.width, height: api.height };
    } finally {
      mark();
      busy = false;
    }
  };
  // After the apps' own fix-ups of a new window's width (Zhinü's side windows keep theirs: a setTimeout 0).
  const later = () => {
    if (!busy && timer === undefined) timer = setTimeout(fit, 40);
  };
  // dockview takes the window's new size a frame or two after the resize event (a ResizeObserver, then a
  // requestAnimationFrame): on a busy machine the 40 ms timer can run first and see the old size, fold nothing, and
  // nothing would call it again (batch 38 fixE2E: b37-s6's 1280 px fold missed in the two-worker run). So a fit also
  // follows the dock's own size, whenever it differs from the size the last fit saw. dockview has no event for its own
  // size (onDidLayoutChange stays quiet on a resize), but every window it lays out to the new size reports it.
  const resized = () => {
    if (api.width !== seen.width || api.height !== seen.height) later();
  };
  const sized = new Map<string, { dispose(): void }>();
  const watch = (g: WindowGroup) => {
    if (!sized.has(g.id)) sized.set(g.id, g.api.onDidDimensionsChange(resized));
  };
  for (const g of api.groups) watch(g as WindowGroup);
  const subs = [
    api.onDidAddPanel(later),
    // Moved by the person (the app's own moves are made while busy): the arrangement from before the fold is not theirs any more.
    api.onDidMovePanel(() => {
      if (!busy) before = undefined;
      later();
    }),
    // What the person drags is theirs from then on, also where it only changes places with its neighbour.
    api.onWillDrop((e) => {
      const id = e.getData()?.panelId;
      if (id) folded = folded.map((f) => ({ ...f, panels: f.panels.filter((x) => x !== id) })).filter((f) => f.panels.length);
    }),
    api.onDidRemovePanel(later),
    api.onDidMaximizedGroupChange(later),
    api.onDidAddGroup((g) => watch(g as WindowGroup)),
    api.onDidRemoveGroup((g) => {
      sized.get(g.id)?.dispose();
      sized.delete(g.id);
    }),
  ];
  window.addEventListener("resize", later);
  window.addEventListener("pointerdown", dragged, true);
  later();
  return {
    /** The dock as it is with room for every window: nothing folded, no width squeezed. It stays at that size: for the caller to read, then lay out. */
    ease: () => {
      if (busy || api.hasMaximizedGroup()) return;
      busy = true;
      // The one the person had in front stays it: a window that comes out of a fold is made active on the way.
      const active = api.activePanel;
      try {
        prune();
        const size = roomy ?? (folded.length ? { width: 1280, height: 800 } : undefined);
        if (size) api.layout(Math.max(size.width, api.width), Math.max(size.height, api.height), true);
        for (let i = folded.length; i > 0 && unfold(); i--);
        folded = [];
        before = undefined;
        if (active && api.activePanel !== active) active.api.setActive();
      } finally {
        mark();
        busy = false;
      }
    },
    dispose: () => {
      subs.forEach((x) => x.dispose());
      sized.forEach((x) => x.dispose());
      window.removeEventListener("resize", later);
      window.removeEventListener("pointerdown", dragged, true);
      if (timer !== undefined) clearTimeout(timer);
    },
  };
}

/** Zoom, theme and keys in one window, main or pop-out. Safe to call again. */
export function setUpWindow(win: Window, s: WindowSetup): void {
  installWindowZoom(win, win === window ? "main" : "popout", s.app);
  followMainWindow(win, s.rootClass);
  watchTyping(win);
  s.each?.(win);
}

/**
 * Sets up every window of this dock from the moment it opens (call in `onReady`): a panel's own effect may
 * still see the main window when it is moved out. Returns the subscription.
 */
export function setUpWindows(api: DockviewApi, s: WindowSetup): { dispose(): void } {
  setUpWindow(window, s);
  // The Files window opens on the tab last used in this app (Zhinü D0462).
  filesWindow.app(s.app);
  // The window in front for the chat (D0447): the last one used other than the chat itself.
  const front = api.onDidActivePanelChange(({ panel: p }) => {
    if (p && p.id !== CHAT_PANEL) chatBar.set({ front: p.title ?? p.id });
  });
  // Each pop-out also gets its own Draw canvas (batch 37 s7, D0107 amended): the ink layer draws into the windows listed.
  const pop = api.onDidAddPopoutGroup(({ window: w }) => {
    if (!w) return;
    setUpWindow(w, s);
    popoutWindows.add(w);
  });
  const unpop = api.onDidRemovePopoutGroup(({ window: w }) => {
    if (w && !api.getPopouts().some((p) => p.window === w)) popoutWindows.remove(w);
  });
  for (const p of api.getPopouts()) if (p.window) popoutWindows.add(p.window);
  // Each window in its own colours (batch 50, Q0086).
  const palettes = installWindowPalettes(api);
  // Minimum widths and folding to a tab (batch 36 M, Q0034).
  const fit = installWindowFit(api, s);
  // Any window may be a tab of any other (D0595).
  const tabs = installWindowTabs(api, s.sides);
  // A phone's one window (Q0126).
  const phone = installPhoneDock(api, fit.ease);
  return { dispose: () => { phone.dispose(); tabs.dispose(); front.dispose(); pop.dispose(); unpop.dispose(); palettes.dispose(); fit.dispose(); } };
}
