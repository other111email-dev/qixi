import { describe, expect, it } from "vitest";
import { installWedge, WedgeDetector } from "./scanner.ts";

const feed = (d: WedgeDetector, text: string, gap: number, t0 = 0) => {
  let t = t0;
  for (const c of text) {
    if (!d.char(c, t)) return { ok: false, t };
    t += gap;
  }
  return { ok: true, t };
};

describe("keyboard-wedge scans", () => {
  it("a fast burst ending in Enter is a scan", () => {
    const d = new WedgeDetector();
    const { t } = feed(d, "TRV-1001", 8);
    expect(d.enter(t)).toBe("TRV-1001");
    expect(d.pending).toBe(0);
  });

  it("people typing are not scanners", () => {
    const d = new WedgeDetector();
    expect(feed(d, "wire", 120).ok).toBe(false);
  });

  it("too short, or Enter after a pause, is not a scan", () => {
    const d = new WedgeDetector();
    expect(d.enter(feed(d, "ab", 5).t)).toBeUndefined();
    const { t } = feed(d, "ABCDEF", 5);
    expect(d.enter(t + 500)).toBeUndefined();
  });

  it("doesn't start on a space (the talk key) but keeps spaces inside", () => {
    const d = new WedgeDetector();
    expect(d.char(" ", 0)).toBe(false);
    const { t } = feed(d, "PSU 100", 5);
    expect(d.enter(t)).toBe("PSU 100");
  });
});

describe("installWedge on a busy page", () => {
  it("times keys by when they happened, so a scan held up behind other work is still a scan", () => {
    // Node has no KeyboardEvent: keydown events with a key are enough here (and a stand-in for the replay of a non-scan).
    const g = globalThis as { KeyboardEvent?: unknown };
    g.KeyboardEvent ??= class extends Event {
      key: string;
      constructor(type: string, init: { key: string }) {
        super(type);
        this.key = init.key;
      }
    };
    const win = new EventTarget();
    const scans: string[] = [];
    const stop = installWedge(win as unknown as Window, (t) => scans.push(t));
    const key = (k: string) => Object.assign(new Event("keydown", { cancelable: true }), { key: k });
    // The scanner typed these within a millisecond; the page only gets to each one 60 ms after the last.
    const queued = [..."TRV-1001", "Enter"].map(key);
    for (const e of queued) {
      const until = performance.now() + 60;
      while (performance.now() < until);
      win.dispatchEvent(e);
    }
    expect(scans).toEqual(["TRV-1001"]);
    stop();
  });
});
