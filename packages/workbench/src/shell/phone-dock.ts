/**
 * The dock on a phone (Zhinü D0050, Qixi Q0126): one window at a time, two where there is room (Q0281), edge to edge, without a title; the drop-down at the
 * bottom (PhoneFoot.tsx) lists the windows and shows one. The Chat and Workspace and files are windows there too, but not the
 * dock's (phone-places.ts, Q0280). When the page has the computer's layout again, its windows are back where they were.
 */
import type { DockviewApi, IDockviewPanel } from "dockview-react";
import { useSyncExternalStore } from "react";
import { asksBeforeClose } from "./before-close.ts";
import { onLayout, phoneLayout } from "./narrow.ts";
import { CHAT_PLACE, FILES_PLACE, notClosed, type Room, tooMany } from "./phone-places.ts";
import { type PhoneBack, phoneSide } from "./phone-side.ts";
import { backToWide, type LayoutJson, withGaps } from "./wide-layout.ts";

const SIDES: readonly string[] = [CHAT_PLACE, FILES_PLACE];

let api: DockviewApi | undefined, version = 0;
/** The dock's windows as they came to the front, the last one first. */
let recent: string[] = [];
/** While windows are put back or laid out, none of it is somebody asking for one. */
let quiet = false;
/** 0: seen last; one never seen comes after all others. */
const since = (id: string): number => { const i = recent.indexOf(id); return i < 0 ? recent.length : i; };
const fns = new Set<() => void>();
const changed = () => {
  version++;
  for (const f of [...fns]) f();
};
const subscribe = (f: () => void) => {
  fns.add(f);
  return () => void fns.delete(f);
};

let lost = false;
let between = () => false, puttingBack = false;
/**
 * The dock at the size it really has room for. dockview hears of a change a frame or more later, and only once: a size set in
 * between, or an old one that comes late, would stand. Measured on the shell around it (`.zh-dock` itself has the size dockview
 * gave it last). Nothing where there is no page to measure.
 */
export function trueSize(a: DockviewApi): void {
  const shell = a.groups.find((g) => g.api.location.type === "grid")?.element.closest<HTMLElement>(".dv-shell");
  if (!shell?.clientWidth || !shell.clientHeight) return;
  const s = getComputedStyle(shell), px = (v: string) => parseFloat(v) || 0;
  const width = shell.clientWidth - px(s.paddingLeft) - px(s.paddingRight), height = shell.clientHeight - px(s.paddingTop) - px(s.paddingBottom);
  if (width > 0 && height > 0 && (Math.abs(width - a.width) > 1 || Math.abs(height - a.height) > 1)) a.layout(width, height, true);
}
export const phoneDock = {
  /** The computer's windows couldn't be put back after a small page: this page doesn't save its arrangement any more. */
  arrangementLost: () => lost,
  /** A cell's saved arrangement was put back: what stands here is the computer's again. */
  arrangementBack: () => void (lost = false),
  api: () => api,
  /** The page has the other layout already, and the windows don't yet: what stands in the dock belongs to neither. */
  between: () => between(),
  /** The computer's windows are being put back, each with its width: they aren't windows somebody opened. */
  puttingBack: () => puttingBack,
  /** The dock takes the room it is given now, in the same step: its own watch comes a frame later, with the old size drawn meanwhile. */
  fit(): void {
    const el = api?.groups.find((g) => g.api.location.type === "grid")?.element.closest<HTMLElement>(".zh-dock");
    if (api && el?.clientWidth && el.clientHeight && (el.clientWidth !== api.width || el.clientHeight !== api.height)) api.layout(el.clientWidth, el.clientHeight);
  },
  windows: (): IDockviewPanel[] => (api?.panels ?? []).filter((p) => !SIDES.includes(p.id)),
  shown: (): IDockviewPanel | undefined => (api?.activePanel && api.activePanel.api.location.type === "grid" ? api.activePanel : api?.groups.find((g) => g.api.location.type === "grid" && g.activePanel)?.activePanel),
  /** Of several windows of a kind, the one seen last. */
  last: (is: (id: string) => boolean): IDockviewPanel | undefined => {
    const there = phoneDock.windows().filter((p) => is(p.id));
    return there.sort((a, b) => since(a.id) - since(b.id))[0];
  },
  /** Of several of a kind, the one not seen for longest that may be closed to make room: not the one shown, nor one that holds something unsaved. */
  oldest: (is: (id: string) => boolean): IDockviewPanel | undefined =>
    phoneDock.windows().filter((p) => is(p.id) && p !== phoneDock.shown() && !asksBeforeClose(p.id)).sort((a, b) => since(b.id) - since(a.id))[0],
  /** Shows a window, the Chat or the files. False: there is none of that name any more. */
  show(id: string): boolean {
    if (SIDES.includes(id)) return phoneSide.see(id), true;
    const p = api?.getPanel(id);
    p?.api.setActive();
    return !!p;
  },
  /** What was seen (one or two of them), as far as it is there still. */
  showAll(ids: readonly string[]): boolean {
    const there = ids.filter((id) => SIDES.includes(id) || !!api?.getPanel(id));
    if (there.length === 1) return phoneDock.show(there[0]!), phoneSide.only(there), true;
    phoneSide.only(there);
    return there.length > 0;
  },
};
/** Re-renders when a window opens, closes, comes to the front or gets another name. */
export const usePhoneDock = (): typeof phoneDock => {
  useSyncExternalStore(subscribe, () => version, () => 0);
  return phoneDock;
};

/** Its windows, to be opened again after a reload. Not one on a file of this device: only the page that opened it had that. */
const windowsNow = (): Pick<PhoneBack, "front" | "windows"> => {
  const front = phoneDock.shown()?.id;
  return {
    ...(front ? { front } : {}),
    windows: phoneDock.windows().flatMap((p) => {
      const params = (p.params ?? {}) as Record<string, unknown>;
      let said = "";
      try { said = JSON.stringify(params); } catch { return []; }
      return /"local:/.test(said) || said.length > 20_000 ? [] : [{ id: p.id, component: p.view.contentComponent, title: p.title ?? p.id, params }];
    }).slice(0, 20),
  };
};
/** Opens those that aren't there, and brings the one that was in front there again. */
export function bringWindows(b: PhoneBack): void {
  quiet = true;
  try { putBack(b); } finally { quiet = false; }
}
function putBack(b: PhoneBack): void {
  if (!api) return;
  for (const w of b.windows) {
    const there = api.getPanel(w.id);
    if (there) {
      if (Object.keys(w.params).length) there.api.updateParameters(w.params); // its own cell and page
      continue;
    }
    const into = api.groups.find((g) => g.api.location.type === "grid");
    try {
      api.addPanel({ id: w.id, component: w.component, title: w.title, params: w.params, inactive: true, ...(into ? { position: { referenceGroup: into } } : {}) });
    } catch { /* an update has no such window any more */ }
  }
  if (b.front) api.getPanel(b.front)?.api.setActive();
}

/** Follows the dock, and lays its windows out for the page: called once, when the dock is there (setUpWindows).
 * `ease`: gives every window its own width again where the dock has squeezed or folded it, before they are written down. */
export function installPhoneDock(a: DockviewApi, ease: () => void = () => undefined): { dispose(): void } {
  api = a;
  phoneSide.windows = windowsNow;
  phoneSide.front = () => phoneDock.shown()?.id;
  recent = [];
  let was: LayoutJson | undefined, busy = false, phone = phoneLayout(), timer: ReturnType<typeof setTimeout> | undefined, measure: ReturnType<typeof setTimeout> | undefined;
  const titles = new Map<string, { dispose(): void }>();
  /** What is to be seen was said (the list, Back, a page put back), not come from the dock. */
  let told = false;
  /** How the two groups of the dock stand, while there are two. */
  let made: Room | undefined;
  const grid = () => a.groups.filter((g) => g.api.location.type === "grid").map((g) => ({ g, r: g.element.getBoundingClientRect() })).sort((x, y) => x.r.left - y.r.left || x.r.top - y.r.top).map((x) => x.g);
  /** Two windows, each at the front of a group of its own; the others lie behind them. */
  const two = (x: IDockviewPanel, y: IDockviewPanel) => {
    const { room, used, cut } = phoneSide.get(), at = grid();
    if (at.length === 2 && made === room) for (const [i, p] of [x, y].entries()) if (p.group !== at[i]) p.api.moveTo({ group: at[i]!, position: "center" });
    let now = grid();
    if (now.length !== 2 || made !== room || x.group === y.group || now[0] !== x.group) {
      for (const g of now) if (g !== x.group) for (const p of [...g.panels]) p.api.moveTo({ group: x.group, position: "center", skipSetActive: true });
      y.api.moveTo({ group: x.group, position: room === "above" ? "bottom" : "right" });
      made = room;
      now = grid();
    }
    for (const p of used === x.id ? [y, x] : [x, y]) if (p.group.activePanel !== p || p.id === used) p.api.setActive();
    const all = room === "above" ? a.height : a.width, size = Math.round((all * cut) / 100);
    x.group.api.setSize(room === "above" ? { height: size } : { width: size });
  };
  /** All windows behind one another, the one in front shown; or two. */
  const settle = () => {
    timer = undefined;
    if (busy || !phoneLayout()) return;
    busy = true;
    try {
      if (a.hasMaximizedGroup()) a.exitMaximizedGroup();
      // One that opened as a window all the same (a saved layout, a link).
      for (const id of SIDES) a.getPanel(id)?.api.close();
      // A window the dock has just brought forward itself (one opened) is noted as seen a moment later: not put back behind the one before.
      const { seen } = phoneSide.get(), at = phoneDock.shown()?.id, dockLeads = !told && !!at && seen.length > 0 && !seen.includes(at);
      told = false;
      const want = dockLeads ? [] : seen.flatMap((id) => (SIDES.includes(id) ? [] : a.getPanel(id) ?? []));
      if (want.length > 1) two(want[0]!, want[1]!);
      else if (!dockLeads) made = undefined;
      const front = want.length === 1 ? want[0] : a.activePanel, [first, ...rest] = a.groups.filter((g) => g.api.location.type === "grid");
      if (dockLeads) { /* nothing yet */ }
      else if (want.length < 2 && first && rest.length) {
        for (const g of rest) for (const p of [...g.panels]) p.api.moveTo({ group: first, position: "center", skipSetActive: true });
        front?.api.setActive();
      } else if (want.length === 1 && front && front !== phoneDock.shown()) front.api.setActive();
      const inFront = phoneDock.shown()?.id;
      const all = phoneDock.windows().map((p) => ({ id: p.id, kind: p.view.contentComponent, p })).sort((x, y) => since(x.id) - since(y.id));
      const kept = notClosed({ inFront, computers: Object.keys(was?.panels ?? {}), asks: asksBeforeClose });
      for (const w of tooMany(all, (x) => phoneSide.get().seen.includes(x.id) || kept(x))) w.p.api.close();
    } finally {
      busy = false;
      changed();
    }
  };
  const later = () => {
    changed();
    if (timer === undefined && !busy) timer = setTimeout(settle, 0);
  };
  const width = () => {
    const now = phoneLayout();
    if (now === phone) return;
    phone = now;
    made = undefined; // the computer's layout has its own groups
    if (now) {
      // A browser window made narrower bit by bit has squeezed the windows to their least, or folded one into another, before it
      // is a phone's: those widths are not the person's, and would be all there is to go back to.
      const order = recent;
      // Windows come forward while it does that, none of them because somebody asked.
      busy = true;
      try { ease(); } finally { busy = false; }
      recent = order;
      was = a.toJSON() as unknown as LayoutJson;
      settle();
      trueSize(a);
      return;
    }
    const files = phoneSide.get().files, back = was && a.groups.every((g) => g.api.location.type === "grid") ? backToWide(was, a.toJSON() as unknown as LayoutJson, SIDES) : undefined;
    // Not to be brought back (a window is popped out, say): what stands here now is not to be kept as the computer's arrangement.
    if (was && !back) lost = true;
    was = undefined;
    phoneSide.set({ files: false, chat: false, menu: undefined });
    if (back) {
      // The dock still has the small page's size here: read into that, every window's width would be squeezed to its least and stay so.
      const { width: w, height: h } = (back as unknown as { grid: { width: number; height: number } }).grid;
      a.layout(w, h, true);
      puttingBack = true;
      try { a.fromJSON(withGaps(back) as never, { reuseExistingPanels: true }); } finally { puttingBack = false; }
      // Measured once the page has the computer's edges round the dock: now it still has the phone's, which has none.
      clearTimeout(measure);
      measure = setTimeout(() => !phone && trueSize(a), 100);
    }
    // Opened as a phone's page, so there is nothing to go back to: the chat comes up as a window, and the files if they were open.
    else for (const id of files ? [FILES_PLACE, CHAT_PLACE] : [CHAT_PLACE]) phoneSide.asWindow?.(id);
    changed();
  };
  const follow = (p: IDockviewPanel) => {
    if (titles.has(p.id)) return;
    titles.set(p.id, p.api.onDidTitleChange(later));
    // Whoever brings a window forward wants it seen, also when it is the dock's front one already and the Chat or the files are seen.
    const bring = p.api.setActive.bind(p.api);
    p.api.setActive = () => {
      bring();
      // (Seen already: an open menu stays, its Rotate or Layer + asks for this too.)
      if (!busy && !quiet && phoneLayout() && !SIDES.includes(p.id) && phoneSide.get().used !== p.id) phoneSide.see(p.id);
    };
  };
  a.panels.forEach(follow);
  const off = onLayout(width);
  between = () => phone !== phoneLayout();
  let had = phoneSide.get();
  const offSide = phoneSide.subscribe(() => {
    const now = phoneSide.get(), other = now.seen !== had.seen || now.room !== had.room || now.cut !== had.cut;
    had = now;
    if (other) told = true;
    if (other && !busy && phoneLayout()) later();
  });
  const subs = [
    a.onDidAddPanel((p) => (follow(p), later())),
    a.onDidRemovePanel((p) => (titles.get(p.id)?.dispose(), titles.delete(p.id), (recent = recent.filter((x) => x !== p.id)), phoneSide.gone(p.id), later())),
    a.onDidActivePanelChange(() => {
      const id = phoneDock.shown()?.id;
      if (id) recent = [id, ...recent.filter((x) => x !== id)];
      later();
    }),
    a.onDidLayoutChange(later),
  ];
  later();
  return {
    dispose: () => {
      off();
      offSide();
      subs.forEach((s) => s.dispose());
      titles.forEach((s) => s.dispose());
      clearTimeout(timer);
      clearTimeout(measure);
      if (api === a) api = undefined, between = () => false;
    },
  };
}
