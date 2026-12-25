/** "Run to a breakpoint" and "step" give up when nothing comes (live-worker.ts SEEK_MS), here after a third of a second. */
import type { LiveState, QuickNetlist } from "@zhinu/core";
import { expect, it } from "vitest";
import { LiveWorker } from "./live-host.ts";

const net: QuickNetlist = { ref: "A1", symbol: "x", fixed: { GND: 0 }, parts: [], pins: [], nets: [], notes: [] };
const line = (address: number, n: number) => ({ address, file: "t.ino", line: n, fn: "loop", fnAt: 0 });
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

it("a breakpoint or a next line that is never reached: it waits again, says so, and Play still works", async () => {
  // A nop on line 1, then a jump to itself for ever; line 5 is never reached.
  const w = new LiveWorker({ id: "x", program: "t", hex: ":040000000000FFCF2E\n:00000001FF\n", net, lines: [line(0, 1), line(100, 5)], vars: [], notes: [], seekMs: 300 });
  const state = (): Promise<LiveState> => w.ask({ ask: "state" });
  try {
    await w.ask({ ask: "breaks", breaks: { "t.ino": [5] } });
    for (const [ask, said] of [["toBreak", "no breakpoint reached in 0.3 s"], ["step", "no next line reached in 0.3 s"]] as const) {
      const s = await w.ask({ ask });
      expect(s).toMatchObject({ status: "paused", stopped: said });
      expect(s.t).toBeGreaterThan(0);
      await pause(100);
      expect((await state()).t).toBe(s.t);
    }
    // Play has no such limit.
    const from = (await w.ask({ ask: "play" })).t;
    await pause(700);
    const s = await state();
    expect(s.status).toBe("playing");
    expect(s.t).toBeGreaterThan(from);
  } finally {
    await w.stop();
  }
}, 30_000);

it("a knob turned while it plays comes after the state that was shown last: going back to that state finds the knob as it was", async () => {
  const pot: QuickNetlist = { ...net, parts: [{ kind: "pot", ref: "RV1", a: "+5V", b: "GND", w: "W", ohms: 1e4, position: 0 }], fixed: { GND: 0, "+5V": 5 }, nets: ["GND", "+5V", "W"] };
  let shown: LiveState | undefined, asked: Promise<LiveState> | undefined, want = 0;
  // Asked as the state arrives: well before the next slice, so at the state's own clock cycle.
  const w: LiveWorker = new LiveWorker({ id: "x", program: "t", hex: ":040000000000FFCF2E\n:00000001FF\n", net: pot, lines: [], vars: [], notes: [] }, (s) => {
    if (asked || s.status !== "playing") return;
    shown = s;
    asked = w.ask({ ask: "input", ref: "RV1", input: { kind: "position", value: want } });
  });
  try {
    for (let k = 1; k <= 10; k++) {
      const was = want;
      want = k / 10;
      asked = undefined;
      await w.ask({ ask: "play" });
      for (let i = 0; !asked && i < 300; i++) await pause(10);
      const s = await asked!;
      expect(s.parts["RV1"]!.position).toBe(want);
      await w.ask({ ask: "pause" });
      expect((await w.ask({ ask: "seek", t: shown!.t })).parts["RV1"]!.position).toBe(was);
      await w.ask({ ask: "seek", t: s.t });
    }
  } finally {
    await w.stop();
  }
}, 30_000);
