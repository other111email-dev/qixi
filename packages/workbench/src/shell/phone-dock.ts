/**
 * The dock on a phone (Zhinü D0050, Qixi Q0126): one window at a time, edge to edge, without a title; the drop-down at the
 * bottom (PhoneFoot.tsx) lists the windows and shows one. The Chat and Workspace and files are windows there too, but not the
 * dock's (phone-places.ts, Q0280). When the page has the computer's layout again, its windows are back where they were.
 */
import type { DockviewApi, IDockviewPanel } from "dockview-react";
import { useSyncExternalStore } from "react";
import { asksBeforeClose } from "./before-close.ts";
import { onLayout, phoneLayout } from "./narrow.ts";
import { CHAT_PLACE, FILES_PLACE, notClosed, tooMany } from "./phone-places.ts";
import { type PhoneBack, phoneSide } from "./phone-side.ts";
import { backToWide, type LayoutJson } from "./wide-layout.ts";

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
export const phoneDock = {
  /** The computer's windows couldn't be put back after a small page: this page doesn't save its arrangement any more. */
  arrangementLost: () => lost,
  /** A cell's saved arrangement was put back: what stands here is the computer's again. */
  arrangementBack: () => void (lost = false),
  api: () => api,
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

/** Follows the dock, and lays its windows out for the page: called once, when the dock is there (setUpWindows). */
export function installPhoneDock(a: DockviewApi): { dispose(): void } {
  api = a;
  phoneSide.windows = windowsNow;
  phoneSide.front = () => phoneDock.shown()?.id;
  recent = [];
  let was: LayoutJson | undefined, busy = false, phone = phoneLayout(), timer: ReturnType<typeof setTimeout> | undefined;
  const titles = new Map<string, { dispose(): void }>();
  /** All windows behind one another, the one in front shown. */
  const settle = () => {
    timer = undefined;
    if (busy || !phoneLayout()) return;
    busy = true;
    try {
      if (a.hasMaximizedGroup()) a.exitMaximizedGroup();
      // One that opened as a window all the same (a saved layout, a link).
      for (const id of SIDES) a.getPanel(id)?.api.close();
      const front = a.activePanel, [first, ...rest] = a.groups.filter((g) => g.api.location.type === "grid");
      if (first && rest.length) {
        for (const g of rest) for (const p of [...g.panels]) p.api.moveTo({ group: first, position: "center", skipSetActive: true });
        front?.api.setActive();
      }
      const inFront = phoneDock.shown()?.id;
      const all = phoneDock.windows().map((p) => ({ id: p.id, kind: p.view.contentComponent, p })).sort((x, y) => since(x.id) - since(y.id));
      for (const w of tooMany(all, notClosed({ inFront, computers: Object.keys(was?.panels ?? {}), asks: asksBeforeClose }))) w.p.api.close();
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
    if (now) {
      was = a.toJSON() as unknown as LayoutJson;
      settle();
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
      a.fromJSON(back as never, { reuseExistingPanels: true });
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
      if (!busy && !quiet && phoneLayout() && !SIDES.includes(p.id)) phoneSide.see(p.id);
    };
  };
  a.panels.forEach(follow);
  const off = onLayout(width);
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
      subs.forEach((s) => s.dispose());
      titles.forEach((s) => s.dispose());
      clearTimeout(timer);
      if (api === a) api = undefined;
    },
  };
}
