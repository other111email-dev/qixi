import { describe, expect, it } from "vitest";
import { type DriveState, motionPose } from "@niulang/core";
import { behind, between, steering, wayOf } from "./steer.ts";

const key = (code: string, more = {}) => ({ code, ctrlKey: false, metaKey: false, altKey: false, ...more });
describe("driving by hand", () => {
  it("steers with the arrows and WASD; two that oppose each other cancel; a shortcut isn't steering", () => {
    expect(["ArrowUp", "KeyA", "KeyQ"].map((c) => wayOf(key(c)))).toEqual(["forward", "left", undefined]);
    expect(wayOf(key("KeyS", { ctrlKey: true }))).toBeUndefined();
    expect(steering(["forward", "right"])).toEqual({ forward: 1, turn: 1 });
    expect(steering(["forward", "back", "left"])).toEqual({ forward: 0, turn: -1 });
  });
  it("draws between two answers", () => {
    const at = (x: number) => ({ groups: [{ parts: ["car"], move: [x, 0, 0, 0, 0, 0, 1] }] }) as unknown as DriveState;
    expect(motionPose(between(at(0), at(10), 50), { car: { translate: [5, 0, 0], rotate: [0, 0, 0, 1] } }, 0.025).car!.translate[0]).toBeCloseTo(10);
  });
  it("looks from behind and above, level on a ramp too", () => {
    const s = { up: [0, 0, 1] as [number, number, number], front: [1, 0, 0] as [number, number, number] }, a = Math.PI / 12;
    const v = behind({ translate: [100, 0, 0], rotate: [0, -Math.sin(a), 0, Math.cos(a)] }, [0, 0, 0], s, 100);
    expect(v.target).toEqual([100, 0, 0]);
    expect(v.position[0]).toBeCloseTo(-120); expect(v.position[2]).toBeCloseTo(110);
  });
});
