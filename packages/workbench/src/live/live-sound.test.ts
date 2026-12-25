/** The buzzer's player (D0533) on a stand-in for Web Audio that keeps what was planned, with real pitches from the quick circuit's buzzer. */
import { type LiveState, QuickSound } from "@zhinu/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LiveSoundPlayer, pageSound } from "./live-sound.ts";

let now = 0;
class Param {
  value = 0;
  plan: [t: number, v: number][] = [];
  setValueAtTime(v: number, t: number) { this.plan.push([t, v]); this.plan.sort((a, b) => a[0] - b[0]); }
  setTargetAtTime(v: number, t: number) { this.setValueAtTime(v, t); }
  cancelScheduledValues(t: number) { this.settle(); this.plan = this.plan.filter((x) => x[0] < t); }
  settle() { while (this.plan.length && this.plan[0]![0] <= now) this.value = this.plan.shift()![1]; return this.value; }
}
class Node { connect(n: unknown) { return n; } disconnect() {} start() {} stop() {} }
const outs: Param[] = [];
class Ctx {
  state = "running"; sampleRate = 48000; destination = new Node();
  get currentTime() { return now; }
  createOscillator() { return Object.assign(new Node(), { type: "", frequency: new Param() }); }
  createGain() { const gain = new Param(); outs.push(gain); return Object.assign(new Node(), { gain }); }
  createAnalyser() { return Object.assign(new Node(), { fftSize: 0 }); }
  close() {} resume() {}
}
type Voices = Map<string, { osc: { frequency: Param }; gate: { gain: Param } }>;
/** What sounds at this moment (Hz), 0: nothing. */
const heard = (p: LiveSoundPlayer) => { const v = (p as unknown as { voices: Voices }).voices.get("BZ1"); return v && v.gate.gain.settle() > 0 ? v.osc.frequency.settle() : 0; };
beforeEach(() => {
  now = 0;
  outs.length = 0;
  vi.useFakeTimers();
  vi.stubGlobal("AudioContext", Ctx);
  vi.stubGlobal("document", { hidden: false, addEventListener() {}, removeEventListener() {} });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const state = (t: number, hz: number, tones: { t: number; hz: number }[], id = "r") => ({ id, status: "playing", t, parts: { BZ1: { sound: { hz, tones } } } }) as unknown as LiveState;

describe("the sound of a run", () => {
  for (const [high, low] of [[1000, 100], [2000, 60], [1000, 400]] as const) it(`${high} Hz and then ${low} Hz: the lower note is heard, whenever the states come`, () => {
    let silent = 0;
    for (let k = 0; k < 100; k++) {
      now = 0;
      const player = new LiveSoundPlayer(), q = new QuickSound();
      player.set({ on: true, muted: false });
      const rises: number[] = [];
      for (let t = 0.01; t < 0.3; t += 1 / high) rises.push(t);
      for (let t = rises.at(-1)! + 1 / low; t < 0.8; t += 1 / low) rises.push(t);
      let t = 0, next = 0.05 * (k / 100), i = 0, sounded = 0;
      for (; t < 0.75; t += 0.001) {
        for (; i < rises.length && rises[i]! <= t; i++) {
          while (q.next() < rises[i]!) q.happen();
          q.point(rises[i]!, 0, rises[i]!, 5);
          q.point(rises[i]!, 5, rises[i]!, 0);
        }
        while (q.next() < t) q.happen();
        now = t;
        if (t >= next) {
          player.feed(state(t, q.s.hz, structuredClone(q.s.tones)));
          next += 0.05;
        }
        if (Math.abs(heard(player) - low) < low * 0.05) sounded++;
      }
      if (sounded < 200) silent++;
      player.close();
    }
    expect(silent).toBe(0);
  });
});

describe("one player a page", () => {
  type F = (s: LiveState | null) => void;
  const row = () => {
    const fs = new Set<F>();
    return { ...pageSound.join((f) => (fs.add(f), () => void fs.delete(f))), hear: (s: LiveState | null) => fs.forEach((f) => f(s)) };
  };
  it("two rows for one run sound once, share Mute, and are silent when neither is on screen", () => {
    const a = row(), b = row(), told = vi.fn(), off = pageSound.subscribe(told);
    const player = pageSound.player!;
    pageSound.set({ on: true, muted: false });
    const both = (t: number) => { now = t; const s = state(t, 440, [{ t: 0, hz: 440 }]); a.hear(s); b.hear(s); };
    both(0.2);
    expect(pageSound.player).toBe(player);
    expect(heard(player)).toBe(440);
    // One gain for everything, and one for the buzzer.
    expect(outs).toHaveLength(2);
    pageSound.set({ muted: true });
    now += 0.1;
    expect(outs[0]!.settle()).toBe(0);
    expect(told).toHaveBeenCalledTimes(2);
    pageSound.set({ muted: false });
    a.seen(false);
    both(0.4);
    expect(heard(player)).toBe(440);
    b.seen(false);
    expect(heard(player)).toBe(0);
    both(0.5);
    expect(heard(player)).toBe(0);
    b.seen(true);
    both(0.6);
    expect(heard(player)).toBe(440);
    b.leave();
    a.seen(true);
    both(0.7);
    expect(heard(player)).toBe(440);
    a.leave();
    expect(pageSound.player).toBeUndefined();
    off();
  });
});
