import { afterEach, beforeEach, expect, it, vi } from "vitest";

const g = globalThis as { window?: unknown; localStorage?: unknown };
const had = { window: g.window, ls: Object.getOwnPropertyDescriptor(globalThis, "localStorage") };
const kept = new Map<string, string>();
const screen = (innerWidth: number) => (g.window = { innerWidth, addEventListener: () => undefined, removeEventListener: () => undefined });
beforeEach(() => {
  kept.clear();
  vi.resetModules();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) } });
});
afterEach(() => {
  g.window = had.window;
  if (had.ls) Object.defineProperty(globalThis, "localStorage", had.ls);
  else delete g.localStorage;
});

it("off on a phone, on elsewhere; a phone's choice is the phone's, kept over a reload", async () => {
  let m = await import("./view-cube-shown.ts");
  screen(1024);
  expect(m.viewCubeShown()).toBe(true);
  screen(390);
  expect(m.viewCubeShown()).toBe(false);
  m.setViewCubeShown(true);
  expect(m.viewCubeShown()).toBe(true);
  m.setViewCubeShown(false, "computer");
  vi.resetModules();
  m = await import("./view-cube-shown.ts");
  expect(m.viewCubeShown()).toBe(true);
  screen(1024);
  expect(m.viewCubeShown()).toBe(false);
});

it("an agent names the kind of screen; the other keeps its own", async () => {
  const m = await import("./view-cube-shown.ts");
  screen(1024);
  expect(m.applyViewCube({ phone: true })).toBe("the view cube to shown on phones");
  expect([m.viewCubeShown("phone"), m.viewCubeShown("computer")]).toEqual([true, true]);
  expect(m.applyViewCube(undefined)).toBe("");
});
