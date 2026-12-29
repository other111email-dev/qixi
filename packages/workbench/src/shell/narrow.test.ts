import { afterEach, beforeEach, expect, it, vi } from "vitest";

const g = globalThis as { window?: unknown; localStorage?: unknown; navigator?: unknown };
const had = { window: g.window, ls: Object.getOwnPropertyDescriptor(globalThis, "localStorage"), nav: Object.getOwnPropertyDescriptor(globalThis, "navigator") };
const kept = new Map<string, string>();
/** A device: its window's width, and whether its main pointer is a finger. */
const device = (width: number, finger: boolean, agent = "Mozilla") => {
  g.window = { matchMedia: (q: string) => ({ matches: q.includes("pointer") ? q === "(pointer: coarse)" && finger : width <= Number(/max-width: (\d+)px/.exec(q)![1]) }) };
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { userAgent: agent } });
};
beforeEach(() => {
  kept.clear();
  vi.resetModules();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) } });
});
afterEach(() => {
  g.window = had.window;
  for (const [k, d] of [["localStorage", had.ls], ["navigator", had.nav]] as const) if (d) Object.defineProperty(globalThis, k, d);
});

it("a finger or a small window gets the phone's; a mouse on a wide one, and the desktop app, the computer's (Q0126)", async () => {
  const m = await import("./narrow.ts");
  for (const [width, finger, phone] of [[390, true, true], [820, true, true], [1180, true, true], [700, false, true], [701, false, false], [1280, false, false]] as const) {
    device(width, finger);
    expect([width, finger, m.phoneLayout()]).toEqual([width, finger, phone]);
  }
  device(600, true, "Mozilla Electron/40");
  expect(m.phoneLayout()).toBe(false);
});
it("the person's own choice wins and is kept on the device; choosing what the device gets anyway keeps nothing", async () => {
  device(390, true);
  let m = await import("./narrow.ts");
  m.chooseLayout("computer");
  expect([m.phoneLayout(), kept.get("qixi.layout")]).toEqual([false, "computer"]);
  vi.resetModules();
  m = await import("./narrow.ts");
  expect(m.phoneLayout()).toBe(false);
  // Still a phone: it doesn't write over the windows kept from a computer.
  expect(m.phoneDevice()).toBe(true);
  m.chooseLayout("phone");
  expect([m.phoneLayout(), kept.size]).toEqual([true, 0]);
});
