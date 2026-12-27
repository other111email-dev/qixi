/** Each window's colours (Qixi Q0086): the table, that it names every window of both apps, and what puts them on. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { WINDOW_PALETTE, windowPalette } from "./window-palette.ts";

const source = (p: string) => readFileSync(new URL(`../../../../${p}`, import.meta.url), "utf8");
/** The keys of `const <name> = {…}` or `useMemo(() => ({…}))` at one indent. */
const keys = (text: string, from: string, indent: number) => {
  const start = text.indexOf(from);
  expect(start, from).toBeGreaterThan(-1);
  const rest = text.slice(start), end = rest.search(new RegExp(`^ {${indent - 2}}\\}`, "m"));
  return [...rest.slice(0, end).matchAll(new RegExp(`^ {${indent}}(?:([\\w$]+)|"([^"]+)"):`, "gm"))].map((m) => m[1] ?? m[2]!);
};

describe("window palettes", () => {
  it("Ben's choice: purple, orange, and one shared look", () => {
    for (const w of ["schematic", "board", "lab"]) expect(windowPalette(w), w).toBe("zhinu");
    for (const w of ["view", "sketch", "drawing", "nl-library"]) expect(windowPalette(w), w).toBe("niulang");
    for (const w of ["plot", "library", "explorer", "table", "knowledge", "simulate", "chat", "settings"]) expect(windowPalette(w), w).toBe("shared");
    expect(windowPalette("something-new")).toBe("shared");
    expect(windowPalette(undefined)).toBe("shared");
  });

  it("the table names every window of both apps, and no other", () => {
    const zhinu = source("apps/zhinu/web/src/App.tsx"), niulang = source("apps/niulang/src/App.tsx");
    const windows = new Set([
      ...keys(zhinu, "const rawComponents = {", 2),
      ...keys(source("apps/zhinu/web/src/addon-panels.tsx"), "ADDON_PANELS", 2),
      ...keys(niulang, "const components = useMemo(() => ({", 4),
    ]);
    expect(windows.size).toBeGreaterThan(20);
    expect([...windows].sort()).toEqual(Object.keys(WINDOW_PALETTE).sort());
  });
});
