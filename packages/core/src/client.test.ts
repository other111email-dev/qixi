/** A line that is lost without a close (batch 50): the page's side finds out by asking, and doesn't end one that is only slow. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BEAT_ANSWER_MS, BEAT_QUIET_MS, connectSession, type SessionClient } from "./client.ts";

declare function setTimeout(fn: () => void, ms: number): unknown;

class Line {
  static last: Line;
  readyState = 1;
  /** Whether what is sent is answered. */
  alive = true;
  sent: string[] = [];
  id = 0;
  private on: Record<string, ((e: { data: unknown }) => void)[]> = {};
  constructor() {
    Line.last = this;
    setTimeout(() => this.on["open"]?.forEach((f) => f({ data: "" })), 0);
  }
  addEventListener(type: string, fn: never) {
    (this.on[type] ??= []).push(fn);
  }
  say(m: unknown) {
    this.on["message"]?.forEach((f) => f({ data: JSON.stringify(m) }));
  }
  send(text: string) {
    const { id, method } = JSON.parse(text) as { id: number; method: string };
    this.sent.push(method);
    this.id = id;
    if (this.alive && method !== "slow") this.say({ id, result: {} });
  }
  /** As a browser on a dead line: no "close" for a long time. */
  close() {
    this.readyState = 2;
  }
}
let c: SessionClient, closed: boolean;
beforeEach(async () => {
  vi.useFakeTimers({ now: 1_000_000 });
  const made = connectSession("x", { kind: "human", id: "Ben" }, Line as never);
  await vi.advanceTimersByTimeAsync(1);
  c = await made;
  closed = false;
  void c.closed.then(() => (closed = true));
});
afterEach(() => vi.useRealTimers());
const beats = () => Line.last.sent.filter((m) => m === "people.list").length;

it("asks only when it is quiet, and goes on while it is answered", async () => {
  c.beat!();
  for (let i = 0; i < 4; i++) {
    await vi.advanceTimersByTimeAsync(BEAT_QUIET_MS - 1000);
    Line.last.say({ event: "presence", data: [] });
  }
  expect(beats()).toBe(0);
  await vi.advanceTimersByTimeAsync(10 * BEAT_QUIET_MS);
  expect(beats()).toBeGreaterThan(5);
  expect(closed).toBe(false);
});

it("a socket that stays open and goes silent closes the connection, and what waits is told", async () => {
  c.beat!();
  Line.last.alive = false;
  const waiting = c.call("session.map" as never, {} as never).then(() => "answered", (e: Error) => e.message);
  await vi.advanceTimersByTimeAsync(BEAT_QUIET_MS + BEAT_ANSWER_MS - 100);
  expect(closed).toBe(false);
  await vi.advanceTimersByTimeAsync(200);
  expect(closed).toBe(true);
  expect(await waiting).toBe("Connection closed");
  await expect(c.call("cells.list", {})).rejects.toMatchObject({ notSent: true });
});

it("asked at once when told so: a network that is back, a page looked at again", async () => {
  const b = c.beat!();
  Line.last.alive = false;
  b.now();
  b.now();
  expect(beats()).toBe(1);
  await vi.advanceTimersByTimeAsync(BEAT_ANSWER_MS + 100);
  expect(closed).toBe(true);
});

it("anything heard counts, an answer or not; a call that takes long doesn't end it", async () => {
  c.beat!();
  void c.call("slow" as never, {} as never).catch(() => undefined);
  Line.last.alive = false;
  for (let i = 0; i < 20; i++) {
    await vi.advanceTimersByTimeAsync(BEAT_QUIET_MS + BEAT_ANSWER_MS - 1000);
    Line.last.say({ event: "presence", data: [] });
  }
  expect(closed).toBe(false);
});

it("a slow line that is alive is never ended while anything but the page's own small calls waits: it is said, and taken back", async () => {
  // state.get, chat.send with a PDF, folder.readBytes, one nobody has thought of: 45 s, 100 s, 10 minutes for one answer.
  for (const method of ["state.get", "chat.send", "folder.readBytes", "some.newCall"]) {
    for (const ms of [45_000, 100_000, 600_000]) {
      const said: boolean[] = [], b = c.beat!((is) => said.push(is));
      Line.last.alive = false;
      const answer = c.call(method as never, {} as never), id = Line.last.id;
      await vi.advanceTimersByTimeAsync(ms);
      expect([closed, said], `${method} ${ms}`).toEqual([false, [true]]);
      Line.last.alive = true;
      Line.last.say({ id, result: { whole: true } });
      expect(await answer).toEqual({ whole: true });
      expect(said).toEqual([true, false]);
      b.stop();
    }
  }
});

it("a computer that slept: the timer comes late, before the answer that waits its turn", async () => {
  const b = c.beat!();
  Line.last.alive = false;
  b.now();
  vi.setSystemTime(Date.now() + 3_600_000); // the clock went on, the timers didn't
  await vi.advanceTimersByTimeAsync(BEAT_ANSWER_MS);
  expect(closed).toBe(false);
  Line.last.say({ event: "presence", data: [] });
  Line.last.alive = true;
  await vi.advanceTimersByTimeAsync(5 * BEAT_QUIET_MS);
  expect(closed).toBe(false);
});

it("however often the timer comes late, a line that works isn't ended; one wait on time ends a dead one", async () => {
  const b = c.beat!();
  Line.last.alive = false;
  b.now();
  for (let i = 0; i < 5; i++) {
    vi.setSystemTime(Date.now() + 60_000);
    await vi.advanceTimersByTimeAsync(BEAT_ANSWER_MS);
    expect(closed).toBe(false);
  }
  await vi.advanceTimersByTimeAsync(BEAT_ANSWER_MS);
  expect(closed).toBe(true);
});

it("stopped: it asks no more", async () => {
  c.beat!().stop();
  Line.last.alive = false;
  await vi.advanceTimersByTimeAsync(10 * BEAT_QUIET_MS);
  expect([beats(), closed]).toEqual([0, false]);
});
