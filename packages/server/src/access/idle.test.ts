/** A browser nobody used for long, and one that signs in again, with several knowledge bases (Qixi Q0290, Q0117). */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { AccessStore, DEVICE_DAYS, IDLE_DAYS } from "./store.ts";

const DAY = 86400_000;
const set = () => {
  const clock = { t: Date.parse("2026-12-01T12:00:00Z") }, store = new AccessStore(mkdtempSync(join(tmpdir(), "qixi-idle-")), () => clock.t);
  store.several = true;
  const come = (was?: string) => {
    const { token } = store.redeem(store.invite({ person: "Mei", level: "editor", by: "x" }).code, "x", undefined, was)!;
    return { token, id: store.byToken(token)!.device };
  };
  return { clock, store, come };
};

it("a browser in use stays, an idle one signs nobody in, and its key goes on", () => {
  const { clock, store, come } = set(), used = come(), idle = come();
  store.answerNewDevice(used.id, idle.id, true);
  const { key } = store.addProgram("Mei", "agent", idle.id);
  for (let i = 0; i < IDLE_DAYS + 1; i++) (clock.t += DAY, store.seen(used.id));
  expect([store.byToken(used.token)?.person, store.byToken(idle.token), store.byDevice(idle.id)]).toEqual(["Mei", undefined, undefined]);
  expect(store.list().devices.filter((d) => !d.program).map((d) => [d.id, !!d.idle])).toEqual([[used.id, false], [idle.id, true]]);
  expect(store.byToken(key)?.person).toBe("Mei");
});

it("one that comes back is as known as it was; a new one stays new", () => {
  const { clock, store, come } = set(), first = come(), other = come();
  expect([store.mayAnswer(first.id), store.mayAnswer(other.id)]).toEqual([true, false]);
  expect([come(first.id).id, store.mayAnswer(first.id)]).toEqual([first.id, true]);
  expect([come(other.id).id, store.mayAnswer(other.id)]).toEqual([other.id, false]);
  expect(store.newDevices(first.id).map((d) => d.id)).toEqual([other.id]);
  clock.t += (IDLE_DAYS + 1) * DAY;
  expect(store.mayAnswer(other.id)).toBe(false);
  // Nobody else can answer any more: one that signs in now may, and the one that comes back is told of it.
  const third = come();
  expect(store.mayAnswer(third.id)).toBe(true);
  expect(store.entryOf(first.token)).toBeUndefined(); // its cookie was renewed
  expect([come(first.id).id, store.newDevices(first.id).map((d) => d.id).sort()]).toEqual([first.id, [other.id, third.id].sort()]);
});

it("one that was signed out, or whose time is over, isn't brought back; a program's key renews nothing", () => {
  const { clock, store, come } = set(), first = come(), other = come();
  store.answerNewDevice(first.id, other.id, false);
  expect(store.entryOf(other.token)).toBeUndefined();
  const again = come(other.id);
  expect([again.id === other.id, store.mayAnswer(again.id)]).toEqual([false, false]);
  const { id, key } = store.addProgram("Mei", "agent", first.id);
  expect([store.entryOf(key), come(id).id === id]).toEqual([undefined, false]);
  clock.t += DEVICE_DAYS * DAY;
  expect(store.entryOf(first.token)).toBeUndefined();
});

it("a new one that is the last left may answer once it signs in again", () => {
  const { store, come } = set(), first = come(), other = come();
  store.removeDevice(first.id);
  expect(store.mayAnswer(other.id)).toBe(false);
  expect([come(other.id).id, store.mayAnswer(other.id)]).toEqual([other.id, true]);
});
