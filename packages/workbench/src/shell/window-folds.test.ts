/**
 * Folding and unfolding on the real dockview, without a browser: the page is as little of one as dockview asks for. Each
 * window has its width back when the dock is wide again, however often that happens (Q0034).
 */
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { DockviewApi } from "dockview-react";

class Node_ extends EventTarget {
  parentElement: El | null = null;
  ownerDocument = globalThis.document;
}
class El extends Node_ {
  childNodes: El[] = [];
  dataset: Record<string, string> = {};
  attributes = new Map<string, string>();
  names = new Set<string>();
  style: Record<string, unknown> = { setProperty: () => undefined, removeProperty: () => undefined };
  tabIndex = 0; textContent = ""; innerHTML = ""; offsetParent = {}; clientWidth = 0; clientHeight = 0; offsetWidth = 0; offsetHeight = 0; scrollLeft = 0; scrollWidth = 0;
  classList = {
    add: (...n: string[]) => n.forEach((x) => this.names.add(x)), remove: (...n: string[]) => n.forEach((x) => this.names.delete(x)),
    contains: (n: string) => this.names.has(n), toggle: (n: string, on = !this.names.has(n)) => (on ? this.names.add(n) : this.names.delete(n), on),
  };
  get className() { return [...this.names].join(" "); }
  set className(v: string) { this.names.clear(); v.split(/\s+/).filter(Boolean).forEach((n) => this.names.add(n)); }
  get children() { return Object.assign([...this.childNodes], { item: (i: number) => this.childNodes[i] ?? null }); }
  get parentNode() { return this.parentElement; }
  get previousElementSibling(): El | null { const l = this.parentElement?.childNodes ?? []; return l[l.indexOf(this) - 1] ?? null; }
  get nextElementSibling(): El | null { const l = this.parentElement?.childNodes ?? []; return l[l.indexOf(this) + 1] ?? null; }
  get firstElementChild(): El | null { return this.childNodes[0] ?? null; }
  get lastElementChild(): El | null { return this.childNodes.at(-1) ?? null; }
  get firstChild(): El | null { return this.childNodes[0] ?? null; }
  get isConnected() { return true; }
  getRootNode() { return globalThis.document; }
  insertBefore(x: El, at: El | null) {
    x.remove();
    const i = at ? this.childNodes.indexOf(at) : -1;
    this.childNodes.splice(i < 0 ? this.childNodes.length : i, 0, x);
    x.parentElement = this;
    return x;
  }
  appendChild(x: El) { return this.insertBefore(x, null); }
  append(...l: El[]) { l.forEach((x) => this.appendChild(x)); }
  prepend(...l: El[]) { l.forEach((x) => this.insertBefore(x, this.childNodes[0] ?? null)); }
  removeChild(x: El) { x.remove(); return x; }
  replaceChildren(...l: El[]) { [...this.childNodes].forEach((x) => x.remove()); this.append(...l); }
  remove() { const p = this.parentElement; if (p) p.childNodes.splice(p.childNodes.indexOf(this), 1); this.parentElement = null; }
  contains(x: El | null): boolean { for (let e = x; e; e = e.parentElement) if (e === this) return true; return false; }
  closest(q: string): El | null { return this.names.has(q.slice(1)) ? this : this.parentElement?.closest(q) ?? null; }
  setAttribute(k: string, v: string) { this.attributes.set(k, v); }
  setAttributeNS(_: string | null, k: string, v: string) { this.attributes.set(k, v); }
  getAttribute(k: string) { return this.attributes.get(k) ?? null; }
  removeAttribute(k: string) { this.attributes.delete(k); }
  toggleAttribute(k: string, on: boolean) { if (on) this.attributes.set(k, ""); else this.attributes.delete(k); }
  hasAttribute(k: string) { return this.attributes.has(k); }
  querySelectorAll() { return []; }
  querySelector() { return null; }
  getBoundingClientRect() { return { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0, x: 0, y: 0 }; }
  focus() { /* nothing here takes the keyboard */ }
  blur() { /* nor gives it */ }
}

const win = new EventTarget();
let withGaps: typeof import("./wide-layout.ts").withGaps;
let createDockview: (el: HTMLElement, o: object) => DockviewApi, installWindowFit: typeof import("./windows.tsx").installWindowFit, backToWide: typeof import("./wide-layout.ts").backToWide;
beforeAll(async () => {
  const doc = Object.assign(new EventTarget(), { createElement: () => new El(), createElementNS: () => new El(), createDocumentFragment: () => new El(), body: new El(), documentElement: new El(), head: new El(), querySelectorAll: () => [], querySelector: () => null, activeElement: null });
  const none = class { observe() { /* sizes are said by the test */ } unobserve() { /* the same */ } disconnect() { /* the same */ } };
  const g = { window: win, document: doc, HTMLElement: El, Element: El, Node: Node_, DocumentFragment: class {}, ShadowRoot: class {}, ResizeObserver: none, MutationObserver: none, IntersectionObserver: none, requestAnimationFrame: (f: () => void) => setTimeout(f, 0), cancelAnimationFrame: clearTimeout };
  for (const [k, v] of Object.entries(g)) vi.stubGlobal(k, v);
  Object.assign(win, { document: doc, innerWidth: 1280, matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }), getComputedStyle: () => ({ getPropertyValue: () => "" }), setTimeout, clearTimeout, requestAnimationFrame: g.requestAnimationFrame, cancelAnimationFrame: clearTimeout });
  vi.stubGlobal("getComputedStyle", (win as unknown as Window).getComputedStyle);
  ({ createDockview } = (await import("dockview-react")) as unknown as { createDockview: typeof createDockview });
  ({ installWindowFit } = await import("./windows.tsx"));
  ({ backToWide, withGaps } = await import("./wide-layout.ts"));
}, 60_000); // the whole workbench is read in, slowly on a busy machine
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

type Win = [id: string, width: number];
const MINS: Record<string, number> = { schematic: 320, board: 320 };
const ROWS: Record<string, Win[]> = {
  two: [["schematic", 800], ["chat", 460]],
  "two, by hand": [["schematic", 420], ["chat", 840]],
  three: [["explorer", 220], ["schematic", 680], ["chat", 360]],
  "three, Files wide": [["explorer", 310], ["schematic", 590], ["chat", 360]],
  "three, Files wider": [["explorer", 350], ["schematic", 580], ["chat", 330]],
  four: [["explorer", 220], ["schematic", 420], ["board", 340], ["chat", 280]],
  "four, others": [["explorer", 200], ["schematic", 340], ["library", 400], ["chat", 320]],
};
const W = 1260, H = 732;
function dock(row: Win[]) {
  const made = createDockview(new El() as unknown as HTMLElement, { theme: { name: "t", className: "t", gap: 10 }, createComponent: () => ({ element: new El(), init: () => undefined, dispose: () => undefined }) });
  const api = made;
  api.layout(W, H, true);
  row.forEach(([id], i) => api.addPanel({ id, component: "x", ...(i ? { position: { referencePanel: row[i - 1]![0], direction: "right" } } : {}) }));
  for (const [id, width] of row.slice(0, -1)) api.getPanel(id)!.group.api.setSize({ width });
  const fit = installWindowFit(api, { minWidth: (id) => MINS[id] });
  const at = (w: number) => (api.layout(w, H, true), vi.advanceTimersByTime(200));
  // The JSON has each window without its share of the gaps.
  const now = () => (api.toJSON().grid as unknown as { root: { data: { size: number; data: { views: string[] } }[] } }).root.data.map((n, _, all) => [n.data.views.join(" + "), Math.round(n.size + (10 * (all.length - 1)) / all.length)]);
  vi.advanceTimersByTime(200);
  return { api, fit, at, now };
}
const near = (now: (string | number)[][], was: (string | number)[][], px = 1) => {
  expect(now.map((w) => w[0])).toEqual(was.map((w) => w[0]));
  now.forEach((w, i) => expect(Math.abs((w[1] as number) - (was[i]![1] as number)), JSON.stringify({ now, was })).toBeLessThanOrEqual(px));
};

for (const [name, row] of Object.entries(ROWS)) for (const way of [[880, 700], [700], [600], [880, 700, 500], [1000, 880, 760, 700, 760, 880]])
  it(`${name}: ${way.join(", ")} and wide again, three times`, () => {
    const d = dock(row), was = d.now();
    expect(was).toEqual(row);
    for (let i = 0; i < 3; i++) {
      way.forEach(d.at);
      d.at(W);
      near(d.now(), was);
    }
  });

for (const [name, row] of Object.entries(ROWS))
  it(`${name}: written down for the way back from a phone as the person had it, the one in front still in front`, () => {
    for (const [front] of row) {
      const d = dock(row), was = d.now();
      d.api.getPanel(front)!.api.setActive();
      [880, 700].forEach(d.at);
      d.api.getPanel(front)!.api.setActive();
      d.fit.ease();
      expect(d.api.activePanel?.id).toBe(front);
      // As phone-dock.ts does it: read there, put back at that size, then the page's own.
      const json = d.api.toJSON() as never, back = backToWide(json, json) as unknown as { grid: { width: number; height: number } };
      d.api.layout(back.grid.width, back.grid.height, true);
      d.api.fromJSON(withGaps(back as never) as never, { reuseExistingPanels: true });
      d.at(W);
      near(d.now(), was, 2);
      expect(d.api.activePanel?.id).toBe(front);
    }
  });

it("a window's width chosen with the divider while another is folded is kept", () => {
  const d = dock(ROWS["three"]!);
  [880, 700].forEach(d.at);
  expect(d.now()).toHaveLength(2);
  const sash = new El();
  sash.className = "dv-sash";
  const down = new Event("pointerdown");
  Object.defineProperty(down, "target", { value: sash });
  win.dispatchEvent(down);
  const before = d.api.getPanel("chat")!.group.api.width;
  d.api.getPanel("chat")!.group.api.setSize({ width: 300 });
  win.dispatchEvent(new Event("pointerup"));
  vi.advanceTimersByTime(10);
  const chosen = d.api.getPanel("chat")!.group.api.width;
  expect(Math.abs(chosen - before)).toBeGreaterThan(20);
  d.at(W);
  expect(Math.abs(d.api.getPanel("chat")!.group.api.width - chosen)).toBeLessThanOrEqual(1);
  expect(d.now().map((w) => w[0])).toEqual(["explorer", "schematic", "chat"]);
  expect(Math.abs((d.now()[0]![1] as number) - 220)).toBeLessThanOrEqual(1);
});

it("stacked windows get their heights back", () => {
  const d = dock([["explorer", 220], ["schematic", 680], ["chat", 360]]);
  d.api.addPanel({ id: "library", component: "x", position: { referencePanel: "schematic", direction: "below" } });
  d.api.getPanel("schematic")!.group.api.setSize({ height: 450 });
  for (const [id, width] of [["explorer", 220], ["schematic", 680]] as const) d.api.getPanel(id)!.group.api.setSize({ width });
  vi.advanceTimersByTime(200);
  const sizes = () => JSON.stringify(d.api.toJSON().grid, (k, v) => (k === "size" ? Math.round(v as number) : k === "activeView" || k === "id" ? undefined : v)), was = sizes();
  [880, 700].forEach(d.at);
  expect(sizes()).not.toBe(was);
  d.at(W);
  expect(sizes()).toBe(was);
});

for (const [how, side] of [["left of", "left"], ["below", "bottom"]] as const) for (const whole of [false, true])
  it(`a window the person moves ${how} another while one is folded stays there (${whole ? "the window" : "its tab"})`, () => {
    const d = dock(ROWS["three"]!);
    d.at(700);
    const chat = d.api.getPanel("chat")!, to = { group: d.api.getPanel("schematic")!.group, position: side };
    if (whole) chat.group.api.moveTo(to);
    else chat.api.moveTo(to);
    const stands = () => {
      const all: string[] = [];
      const walk = (n: { data: unknown }, row: boolean): void => {
        if (!Array.isArray(n.data)) return;
        const names = (k: { data: unknown }): string[] => (Array.isArray(k.data) ? k.data.flatMap(names) : (k.data as { views: string[] }).views);
        n.data.forEach((k, i) => n.data instanceof Array && names(k).includes("chat") && n.data.slice(i + 1).flatMap(names).includes("schematic") && all.push(row ? "left" : "top"));
        n.data.forEach((k, i) => n.data instanceof Array && names(k).includes("chat") && n.data.slice(0, i).flatMap(names).includes("schematic") && all.push(row ? "right" : "bottom"));
        n.data.forEach((k) => walk(k, !row));
      };
      const { root, orientation } = d.api.toJSON().grid as unknown as { root: { data: unknown }; orientation: string };
      walk(root, orientation === "HORIZONTAL");
      return all;
    };
    expect(stands()).toEqual([side]);
    vi.advanceTimersByTime(200);
    expect(stands()).toEqual([side]);
    d.at(W);
    expect(stands()).toEqual([side]);
    expect(d.api.groups).toHaveLength(3);
  });

it("the window on the divider's other side isn't kept as small as the narrow dock makes it", () => {
  const d = dock([["explorer", 200], ["schematic", 340], ["library", 420], ["chat", 300]]);
  d.at(940);
  expect(d.now()).toHaveLength(3);
  const sash = new El();
  sash.className = "dv-sash";
  const down = new Event("pointerdown");
  Object.defineProperty(down, "target", { value: sash });
  win.dispatchEvent(down);
  const chat = d.api.getPanel("chat")!.group.api;
  chat.setSize({ width: chat.width - 20 });
  win.dispatchEvent(new Event("pointerup"));
  vi.advanceTimersByTime(10);
  const chosen = chat.width;
  d.at(W);
  expect(d.now().map((w) => w[0])).toEqual(["explorer", "schematic", "library", "chat"]);
  expect(Math.abs(d.api.getPanel("chat")!.group.api.width - chosen)).toBeLessThanOrEqual(1);
  expect(d.now()[2]![1]).toBeGreaterThanOrEqual(418);
});
