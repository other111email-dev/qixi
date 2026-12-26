import { describe, expect, it } from "vitest";
import { camTick } from "./view-stores.ts";

describe("camTick (batch 41 r1: only what follows the camera re-renders)", () => {
  it("counts moves and tells its subscribers, and stops telling one that left", () => {
    const t = camTick();
    let a = 0, b = 0;
    const offA = t.subscribe(() => a++);
    t.subscribe(() => b++);
    t.bump();
    t.bump();
    offA();
    t.bump();
    expect(t.get()).toBe(3);
    expect([a, b]).toEqual([2, 3]);
  });
});
