/**
 * Windows as tabs of one another (Zhinü D0595; Ben, 2027-01-01: "Can we make ability to drag window into the bar of
 * another window to become a tab there. And vice versa, to drag a tab of a window out to become standalone window?").
 * One rule for every kind of window, in both apps: dropped on a bar (or in the middle) a window is a tab there, on an
 * edge it tiles. dockview does the moving; here is what it leaves open:
 *
 * - `dropCounts`: a drop that would change nothing shows nothing.
 * - the whole bar takes the drop, also where the window's buttons are.
 * - what was scrolled is where it was when a tab comes back to the front: dockview takes a hidden tab's elements out of
 *   the page, and the browser forgets how far they were scrolled.
 */
import type { DockviewApi, DockviewDidDropEvent, IDockviewPanel } from "dockview-react";
import { narrowWindow } from "./narrow.ts";

type Group = DockviewApi["groups"][number];
export type Overlay = NonNullable<ReturnType<NonNullable<import("dockview-react").DockviewOptions["dropOverlayModel"]>>>;

export interface WindowDrop {
  kind: "tab" | "header_space" | "content" | "edge";
  position: DockviewDidDropEvent["position"];
  /** What is dragged: a tab, or (no `panel`) a window with all its tabs. Undefined: not one of this page's windows. */
  from?: { group: string; panel: string | null } | undefined;
  /** The window under the pointer, its tabs in order, and the one of them under the pointer. */
  to?: { group: string; tabs: readonly string[]; over?: string | undefined } | undefined;
}

/** Whether letting go here would change anything. Any window may join any other; only one's own place is no place to go. */
export function dropCounts({ kind, position, from, to }: WindowDrop): boolean {
  if (!from || !to || kind === "edge") return true;
  const { tabs, over } = to, last = tabs.length - 1;
  // A window with all its tabs goes after the last one there, wherever on the bar it is let go.
  if (from.group !== to.group) return kind !== "tab" || from.panel !== null || (position !== "left" && over === tabs[last]);
  if (from.panel === null || tabs.length < 2) return false;
  if (kind === "content") return position !== "center";
  // Its tabs in another order.
  const was = tabs.indexOf(from.panel), at = over === undefined ? -1 : tabs.indexOf(over);
  if (kind === "header_space" || at < 0) return was !== last;
  return at !== was && at !== (position === "left" ? was + 1 : was - 1);
}

/** Over a tab, half of it is lit: before it or after it. dockview's own mark is a line of 4 px, at the far side of a wide title. */
const HALF: Overlay = { size: { type: "percentage", value: 50 }, activationSize: { type: "percentage", value: 50 }, smallWidthBoundary: 0, smallHeightBoundary: 0 };
/** The dock's `dropOverlayModel`, in both apps. */
export const dropOverlay = ({ location }: { location: string }): Overlay | undefined => (location === "tab" ? HALF : undefined);

/** The windows that hold several tabs, each as its tabs' titles, the one in front first. For agents (Qixi Q0127). */
export function tabsTogether(groups: readonly { panels: readonly { id: string; title?: string | undefined }[]; activePanel?: { id: string } | undefined }[]): string[][] {
  return groups.filter((g) => g.panels.length > 1).map((g) => [...g.panels].sort((a, b) => +(b.id === g.activePanel?.id) - +(a.id === g.activePanel?.id)).map((p) => p.title ?? p.id));
}

/** While a window is dragged, each bar's free space reaches under its buttons (style.css, `data-drop-room`), so the whole bar takes the drop. */
function wholeBar(api: DockviewApi): { dispose(): void } {
  let end: (() => void) | undefined;
  const begin = (native: Event, from: Element) => {
    end?.();
    const marked: HTMLElement[] = [], wins = new Set([window as Window, from.ownerDocument.defaultView ?? window, ...api.getPopouts().map((p) => p.window)]);
    // After the drag has begun: a browser ends one whose page changes while it begins.
    const soon = setTimeout(() => {
      for (const g of api.groups) {
        const w = g.element.querySelector<HTMLElement>(".dv-right-actions-container")?.offsetWidth;
        if (!w) continue;
        g.element.style.setProperty("--drop-room", `${w}px`);
        g.element.dataset["dropRoom"] = "";
        marked.push(g.element);
      }
    }, 0);
    // A dragged tab that was moved is gone from the page, and its dragend with it: hence `drop`, and the mouse moving again.
    const over = native.type.startsWith("pointer") ? ["pointerup", "pointercancel"] : ["dragend", "drop", "mousemove"];
    end = () => {
      clearTimeout(soon);
      for (const w of wins) for (const e of over) w?.removeEventListener(e, later, true);
      for (const el of marked) (el.style.removeProperty("--drop-room"), delete el.dataset["dropRoom"]);
      end = undefined;
    };
    const mine = end, later = () => void setTimeout(mine, 0); // the drop itself is dockview's first
    for (const w of wins) for (const e of over) w?.addEventListener(e, later, true);
  };
  const subs = [
    api.onWillDragPanel((e) => begin(e.nativeEvent, e.panel.group.element)),
    api.onWillDragGroup((e) => begin(e.nativeEvent, e.group.element)),
  ];
  return { dispose: () => (end?.(), subs.forEach((s) => s.dispose())) };
}

/** Puts back what a window had scrolled when its elements come back into a page. */
function keepScroll(api: DockviewApi): { dispose(): void } {
  const followed = new Map<string, () => void>();
  const follow = (p: IDockviewPanel) => {
    if (followed.has(p.id)) return;
    const root = p.view.content.element, at = new Map<Element, { top: number; left: number; end: boolean }>();
    const note = (e: Event) => {
      const t = e.target as Element;
      if (!t.isConnected || !t.clientHeight) return;
      at.set(t, { top: t.scrollTop, left: t.scrollLeft, end: t.scrollTop > 0 && t.scrollTop + t.clientHeight >= t.scrollHeight - 2 });
    };
    const back = () => {
      for (const [t, was] of at) {
        if (!root.contains(t)) at.delete(t);
        // Somebody has set it already (the chat goes to its end itself).
        else if (t.clientHeight && !t.scrollTop && !t.scrollLeft) {
          // At the end it stays at the end: a chat may have got an answer meanwhile.
          t.scrollTop = was.end ? t.scrollHeight : was.top;
          t.scrollLeft = was.left;
        }
      }
    };
    // dockview tells before the elements are in their new place, and moves them in the same step.
    const soon = () => queueMicrotask(back);
    root.addEventListener("scroll", note, { capture: true, passive: true });
    const subs = [p.api.onDidVisibilityChange((e) => e.isVisible && soon()), p.api.onDidGroupChange(soon), p.api.onDidLocationChange(soon)];
    followed.set(p.id, () => (root.removeEventListener("scroll", note, true), subs.forEach((s) => s.dispose())));
  };
  api.panels.forEach(follow);
  const subs = [
    api.onDidAddPanel(follow),
    api.onDidLayoutFromJSON(() => api.panels.forEach(follow)),
    api.onDidRemovePanel((p) => (followed.get(p.id)?.(), followed.delete(p.id))),
  ];
  return { dispose: () => (subs.forEach((s) => s.dispose()), followed.forEach((off) => off())) };
}

let hold: ((moved: readonly string[]) => void) | undefined;
/**
 * Called before a person's move: the side windows (Files, Chat, …) keep their width through it. dockview gives the room a
 * moved window leaves to any of them, and Files would fill half the screen once the Chat is a tab of the schematic.
 */
function keepSides(api: DockviewApi, sides: readonly string[], moved: readonly string[]): void {
  const inGrid = () => api.groups.filter((g) => g.api.location.type === "grid");
  const side = (g: Group) => g.panels.every((p) => sides.includes(p.id));
  const was = new Map(inGrid().filter(side).flatMap((g) => g.panels.map((p) => [p.id, g.api.width] as const)));
  // What was moved takes the place that was lit.
  for (const id of moved) was.delete(id);
  setTimeout(() => {
    const all = inGrid();
    // Nothing but side windows: one of them has to take the room.
    if (narrowWindow() || api.hasMaximizedGroup() || all.every(side)) return;
    for (const g of all.filter(side)) {
      const width = g.panels.map((p) => was.get(p.id)).find((w) => w !== undefined);
      if (width === undefined || g.element.dataset["folded"]) continue;
      // setSize counts a share of the gaps between windows: asked again for the difference.
      for (let n = 0; n < 2 && Math.abs(g.api.width - width) > 1; n++) g.api.setSize({ width: width + (n ? width - g.api.width : 0) });
    }
  }, 0);
}

/** For every dock, once (setUpWindows). `sides`: the windows that keep their width when others move. */
export function installWindowTabs(api: DockviewApi, sides: readonly string[] = []): { dispose(): void } {
  hold = (moved) => keepSides(api, sides, moved);
  const subs = [
    api.onWillDrop((e) => {
      const from = e.getData();
      if (from) hold?.(from.panelId ? [from.panelId] : (api.getGroup(from.groupId)?.panels ?? []).map((p) => p.id));
    }),
    api.onWillShowOverlay((o) => {
      if (narrowWindow()) return;
      const from = o.getData();
      if (!dropCounts({ kind: o.kind, position: o.position, from: from && { group: from.groupId, panel: from.panelId }, to: o.group && { group: o.group.id, tabs: o.group.panels.map((p) => p.id), over: o.panel?.id } })) o.preventDefault();
    }),
    wholeBar(api),
    keepScroll(api),
  ];
  return { dispose: () => (hold = undefined, subs.forEach((s) => s.dispose())) };
}

/** A person put it there (Zhinü D0530 leaves such a window alone). */
const byHand = (p: IDockviewPanel) => (hold?.([p.id]), p.api.updateParameters({ hand: true }));

/** A tab out into a window of its own, beside the one it was in, along that one's longer side. */
export function toOwnWindow(p: IDockviewPanel): void {
  const group = p.group;
  byHand(p);
  p.api.moveTo({ group, position: group.api.width >= group.api.height ? "right" : "bottom" });
}
/** Into another window as its last tab, and in front there. */
export function toTabOf(api: DockviewApi, p: IDockviewPanel, group: Group): void {
  if (api.hasMaximizedGroup()) api.exitMaximizedGroup();
  byHand(p);
  p.api.moveTo({ group, position: "center" });
}
