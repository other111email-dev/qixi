/**
 * Keyboard-wedge barcode scanners (D0070). USB and Bluetooth scanners type
 * like a keyboard, much faster than a person, and end with Enter. So a
 * burst of printable keys, each within `maxGap` ms of the last, at least
 * `minLength` long and ending in Enter, is a scan. No driver.
 *
 * Anywhere in the app except text fields (the unit panel's scan field is a
 * normal field: it reads the scan itself). While a burst might be a scan,
 * its keys are held back from the app's hotkeys; if it turns out not to be
 * one (a pause, another key), they are replayed in order, so a single
 * hotkey reaches the app up to 2 × `maxGap` ms late. A press of the pointer
 * lets them go at once: P and a stroke right after it is drawn with the pen
 * (batch 51 item 4), unless the keys are enough for a scan already. They
 * still count for a scan: one with a press after its first keys is read
 * whole, but those one to three keys have reached the hotkeys by then.
 */

export interface WedgeOptions {
  /** Longest pause between two keys of one scan (ms). Scanners: 1–20 ms; fast typists: rarely under 50 ms. */
  maxGap: number;
  minLength: number;
}

export const WEDGE_DEFAULTS: WedgeOptions = { maxGap: 35, minLength: 4 };

/** The pure part: feed it keys with their times. */
export class WedgeDetector {
  private chars: string[] = [];
  private last = -Infinity;
  private opts: WedgeOptions;

  constructor(opts: Partial<WedgeOptions> = {}) {
    this.opts = { ...WEDGE_DEFAULTS, ...opts };
  }

  get pending(): number {
    return this.chars.length;
  }

  /**
   * A printable key at time `t`. Returns false when it can't be part of a
   * scan (it came too late after the previous one: the caller flushes what
   * was held, then offers it again as the start of a new burst).
   */
  char(c: string, t: number): boolean {
    if (this.chars.length && t - this.last > this.opts.maxGap) return false;
    if (!this.chars.length && c === " ") return false; // a scan doesn't start with a space (and Space is the talk key)
    this.chars.push(c);
    this.last = t;
    return true;
  }

  /** Enter at time `t`: the scanned text, or undefined if this wasn't a scan. */
  enter(t: number): string | undefined {
    const ok = this.chars.length >= this.opts.minLength && t - this.last <= this.opts.maxGap * 2;
    const text = this.chars.join("");
    this.reset();
    return ok ? text : undefined;
  }

  reset() {
    this.chars = [];
    this.last = -Infinity;
  }
}

const MODIFIER_KEYS = new Set(["Shift", "CapsLock", "Control", "Alt", "Meta", "AltGraph", "NumLock"]);

function editable(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
}

/** Listen on `win` (capture phase, before hotkeys). Returns a function that stops listening. */
export function installWedge(win: Window, onScan: (text: string) => void, opts: Partial<WedgeOptions> = {}): () => void {
  const o = { ...WEDGE_DEFAULTS, ...opts };
  const det = new WedgeDetector(o);
  let held: KeyboardEvent[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const replayed = new WeakSet<Event>();

  /** The held keys go to the app; the detector keeps its characters. */
  const letGo = () => {
    const events = held;
    held = [];
    for (const e of events) {
      const copy = new KeyboardEvent("keydown", { key: e.key, code: e.code, shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, altKey: e.altKey, metaKey: e.metaKey, repeat: e.repeat, bubbles: true, cancelable: true, composed: true });
      replayed.add(copy);
      (e.target ?? win).dispatchEvent(copy);
    }
  };
  /** This was no scan: the held keys go to the app, and the next key starts anew. */
  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    det.reset();
    letGo();
  };

  const onKey = (e: KeyboardEvent) => {
    if (replayed.has(e) || MODIFIER_KEYS.has(e.key)) return;
    if (editable(e.target) || e.ctrlKey || e.altKey || e.metaKey || e.repeat || e.isComposing) {
      if (det.pending) flush();
      return;
    }
    // When the key happened, not when we got to it: on a busy page (a render, a big state update) a scanner's
    // keys queue up and reach this handler far apart, though they came 1–20 ms apart. Every key is timed the
    // same way, so only the gaps matter.
    const now = e.timeStamp || performance.now();
    if (e.key === "Enter" && det.pending) {
      const text = det.enter(now);
      if (text !== undefined) {
        clearTimeout(timer);
        held = [];
        e.preventDefault();
        e.stopImmediatePropagation();
        onScan(text);
        return;
      }
      flush();
      return;
    }
    if (e.key.length !== 1) {
      if (det.pending) flush();
      return;
    }
    if (!det.char(e.key, now)) {
      flush();
      if (!det.char(e.key, now)) return; // e.g. a lone Space: let it through
    }
    held.push(e);
    e.preventDefault();
    e.stopImmediatePropagation();
    clearTimeout(timer);
    timer = setTimeout(flush, o.maxGap * 2);
  };

  const onPress = () => {
    if (det.pending < o.minLength) letGo(); // the timer goes on: a pause still ends the burst
  };

  win.addEventListener("keydown", onKey, true);
  win.addEventListener("pointerdown", onPress, true);
  return () => {
    flush();
    win.removeEventListener("pointerdown", onPress, true);
    win.removeEventListener("keydown", onKey, true);
  };
}
