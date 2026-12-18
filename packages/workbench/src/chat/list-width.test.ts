import { describe, expect, it } from "vitest";
import { besideOk, closesOnShrink, GROWN_CHAT_MIN, growNeeded } from "./list-width.ts";
import { giveBack, growPopout, growWindow, keptChatWidth, rememberedChatWidth } from "./chat-bar.ts";
import { CHAT_MIN, clampWidth, dragTo, keyStep, LIST_CLOSE_AT, LIST_DEFAULT, LIST_MIN, listMax, loadWidth, saveWidth, sideFits } from "./list-width.ts";
import { scannerTimed } from "./Chat.tsx";

describe("the ☰ list's width (batch 23 item 1, D0443)", () => {
  it("defaults narrow and fits beside a ~600 px chat", () => {
    expect(LIST_DEFAULT).toBe(200);
    expect(sideFits(600, LIST_DEFAULT)).toBe(true);
    expect(sideFits(599, LIST_DEFAULT)).toBe(false);
    expect(CHAT_MIN).toBe(400);
  });
  it("is kept between the minimum and half the chat", () => {
    expect(clampWidth(50, 800)).toBe(LIST_MIN);
    expect(clampWidth(700, 800)).toBe(400);
    expect(listMax(200)).toBe(LIST_MIN);
  });
  it("dragging below the threshold closes it, and shows the minimum while it would", () => {
    expect(dragTo(200, 60, 1000)).toEqual({ width: 260, closing: false });
    expect(dragTo(200, -70, 1000)).toEqual({ width: LIST_MIN, closing: false });
    expect(dragTo(200, -(200 - LIST_CLOSE_AT) - 1, 1000)).toEqual({ width: LIST_MIN, closing: true });
    expect(dragTo(200, 900, 1000).width).toBe(500);
  });
  it("arrow keys resize; left at the minimum closes", () => {
    expect(keyStep(200, "ArrowRight", false, 1000)).toEqual({ width: 210 });
    expect(keyStep(200, "ArrowLeft", true, 1000)).toEqual({ width: 160 });
    expect(keyStep(LIST_MIN, "ArrowLeft", false, 1000)).toEqual({ width: LIST_MIN, close: true });
    expect(keyStep(200, "a", false, 1000)).toBeUndefined();
  });
  it("is remembered per person", () => {
    const store = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    saveWidth("Ben", 260);
    expect(loadWidth("Ben")).toBe(260);
    expect(loadWidth("Ada")).toBe(LIST_DEFAULT);
    delete (globalThis as { localStorage?: unknown }).localStorage;
    expect(loadWidth("Ben")).toBe(LIST_DEFAULT);
  });
});

describe("a barcode scanner typing into the chat (D0444)", () => {
  it("a fast burst is a scanner, a person's typing is not", () => {
    expect(scannerTimed([0, 8, 16, 24, 32])).toBe(true);
    expect(scannerTimed([0, 8, 16])).toBe(false);
    expect(scannerTimed([0, 80, 160, 240, 320])).toBe(false);
    expect(scannerTimed([0, 8, 16, 100, 108])).toBe(false);
  });
});

describe("the ☰ list in a narrow chat (batch 24 item 1, D0446)", () => {
  it("☰ widens a narrow chat by the list's width; a wide one not at all", () => {
    expect(growNeeded(700, 200)).toBe(0);
    expect(growNeeded(335, 200)).toBe(200);
    // A very narrow chat grows enough to keep a readable transcript beside the list.
    expect(growNeeded(180, 200)).toBe(200 + GROWN_CHAT_MIN - 180);
  });
  it("a grown window keeps the list beside the transcript; without the grow it doesn't fit", () => {
    expect(besideOk(535, 200, false)).toBe(false);
    expect(besideOk(535, 200, true)).toBe(true);
    expect(besideOk(600, 200, false)).toBe(true);
  });
  it("a narrower chat closes the list once it no longer fits; widening, jitter and a still-fitting shrink don't", () => {
    expect(closesOnShrink(700, 335, 167, false)).toBe(true);
    expect(closesOnShrink(900, 700, 200, false)).toBe(false);
    expect(closesOnShrink(335, 535, 200, false)).toBe(false);
    expect(closesOnShrink(337, 335, 167, false)).toBe(false);
    expect(closesOnShrink(0, 335, 167, false)).toBe(false);
    // Grown for the list, then shrunk by hand until the transcript is too narrow.
    expect(closesOnShrink(535, 520, 200, true)).toBe(false);
    expect(closesOnShrink(535, 400, 200, true)).toBe(true);
  });
  it("a pop-out grows to the right while there's room, else moves left, capped to the screen", () => {
    const win = (screenX: number, outerWidth: number) => {
      const calls: string[] = [];
      return { calls, w: { screenX, outerWidth, screen: { availWidth: 1920, availLeft: 0 }, resizeBy: (dx: number) => void calls.push(`resize ${dx}`), moveBy: (dx: number) => void calls.push(`move ${dx}`) } };
    };
    const a = win(100, 400);
    expect(growPopout(a.w, 200)).toEqual({ gained: 200, moved: 0 });
    expect(a.calls).toEqual(["resize 200"]);
    const b = win(1600, 300); // 20 px to the right edge
    expect(growPopout(b.w, 200)).toEqual({ gained: 200, moved: 180 });
    expect(b.calls).toEqual(["move -180", "resize 200"]);
    const c = win(0, 1920); // full screen: can't grow
    expect(growPopout(c.w, 200)).toEqual({ gained: 0, moved: 0 });
    expect(c.calls).toEqual([]);
  });
});

describe("giving the width back (D0446 review fix 7)", () => {
  /** A docked window whose setSize lands `gap` px short, like dockview's spaced theme. */
  const group = (width: number, gap = 6) => {
    const api = { width, location: { type: "grid" as const }, isMaximized: () => false, setSize: ({ width: w }: { width: number }) => void (api.width = w - gap) };
    return { api } as unknown as Parameters<typeof growWindow>[0] & { api: { width: number } };
  };
  it("grows by what is asked and gives exactly that back, despite the gap rounding", () => {
    const g = group(350);
    const grown = growWindow(g, 200);
    expect(g!.api.width).toBe(550);
    expect(grown.gained).toBe(200);
    giveBack(g, grown);
    expect(g!.api.width).toBe(350);
  });
  it("keeps a width the person set by hand while the list was open, less the list", () => {
    const g = group(350);
    const grown = growWindow(g, 200);
    g!.api.width = 700; // dragged wider by hand
    giveBack(g, grown);
    expect(g!.api.width).toBe(500);
  });
});

describe("the side-window width keeper and a chat grown for ☰ (batch 25 c3)", () => {
  it("keeps the list's share while the list is open, and only then", () => {
    expect(keptChatWidth(350, { listOpen: true, grown: 200 })).toBe(550);
    expect(keptChatWidth(350, { listOpen: false, grown: 200 })).toBe(350);
    expect(keptChatWidth(350, { listOpen: true, grown: 0 })).toBe(350);
    expect(keptChatWidth(350, { listOpen: true })).toBe(350);
  });
  it("a divider dragged while grown remembers the person's width without the list's share", () => {
    expect(rememberedChatWidth(700, { listOpen: true, grown: 200 })).toBe(500);
    expect(rememberedChatWidth(700, { listOpen: false, grown: 200 })).toBe(700);
    expect(keptChatWidth(rememberedChatWidth(700, { listOpen: true, grown: 200 }), { listOpen: true, grown: 200 })).toBe(700);
  });
});
