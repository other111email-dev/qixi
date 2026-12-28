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

// Node has no KeyboardEvent: keydown events with a key are enough here (and a stand-in for the replay of a non-scan).
(globalThis as { KeyboardEvent?: unknown }).KeyboardEvent ??= class extends Event {
  key: string;
  constructor(type: string, init: { key: string }) {
    super(type);
    this.key = init.key;
  }
};
const press = (k: string) => Object.assign(new Event("keydown", { cancelable: true }), { key: k });

describe("installWedge and the pointer (batch 51 item 4)", () => {
  /** What the app hears, in order, after these keys (a scanner's pace) and a press. */
  const heard = (keys: string[]) => {
    const win = new EventTarget(), out: string[] = [], scans: string[] = [];
    const stop = installWedge(win as unknown as Window, (t) => scans.push(t));
    win.addEventListener("keydown", (e) => out.push((e as KeyboardEvent).key));
    win.addEventListener("pointerdown", () => out.push("press"));
    for (const k of keys) win.dispatchEvent(press(k));
    win.dispatchEvent(new Event("pointerdown"));
    const atPress = [...out];
    win.dispatchEvent(press("Enter"));
    stop();
    return { atPress, scans };
  };

  it("a held key reaches the app before a press that follows it", () => {
    expect(heard(["p", "3"])).toEqual({ atPress: ["p", "3", "press"], scans: [] });
  });

  it("a press after the first keys of a scan: they reach the app, and the scan is still whole", () => {
    const win = new EventTarget(), out: string[] = [], scans: string[] = [];
    const stop = installWedge(win as unknown as Window, (t) => scans.push(t));
    win.addEventListener("keydown", (e) => out.push((e as KeyboardEvent).key));
    for (const k of "TR") win.dispatchEvent(press(k));
    win.dispatchEvent(new Event("pointerdown"));
    for (const k of [..."V-1001", "Enter"]) win.dispatchEvent(press(k));
    stop();
    expect({ out, scans }).toEqual({ out: ["T", "R"], scans: ["TRV-1001"] });
  });

  it("a pause after the press starts anew: the keys before it are no part of the next scan", async () => {
    const win = new EventTarget(), scans: string[] = [];
    const stop = installWedge(win as unknown as Window, (t) => scans.push(t));
    for (const k of "TR") win.dispatchEvent(press(k));
    win.dispatchEvent(new Event("pointerdown"));
    await new Promise((ok) => setTimeout(ok, 120));
    for (const k of [..."PSU-7", "Enter"]) win.dispatchEvent(press(k));
    stop();
    expect(scans).toEqual(["PSU-7"]);
  });

  it("a press in the middle of a scan leaves the scan whole", () => {
    expect(heard([..."TRV-1001"])).toEqual({ atPress: ["press"], scans: ["TRV-1001"] });
  });
});

describe("installWedge on a busy page", () => {
  it("times keys by when they happened, so a scan held up behind other work is still a scan", () => {
    const win = new EventTarget();
    const scans: string[] = [];
    const stop = installWedge(win as unknown as Window, (t) => scans.push(t));
    // The scanner typed these within a millisecond; the page only gets to each one 60 ms after the last.
    const queued = [..."TRV-1001", "Enter"].map(press);
    for (const e of queued) {
      const until = performance.now() + 60;
      while (performance.now() < until);
      win.dispatchEvent(e);
    }
    expect(scans).toEqual(["TRV-1001"]);
    stop();
  });
});
