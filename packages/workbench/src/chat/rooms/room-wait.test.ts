/** A tapped notification's room (Q0260) waits for rooms to be there, and not for ever. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createChatStore } from "../chat-store.ts";
import { endWait } from "./use-rooms.ts";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("rooms never come: after a minute the room is no longer kept", () => {
  const store = createChatStore();
  expect(endWait(store, false)).toBeUndefined(); // none to wait for
  store.goTo({ room: { id: "r1" } });
  endWait(store, false);
  vi.advanceTimersByTime(59_000);
  expect(store.place.room).toEqual({ id: "r1" });
  vi.advanceTimersByTime(2000);
  expect(store.place.room).toBeUndefined();
});

it("rooms come in time, or another room is opened: it stays", () => {
  const store = createChatStore();
  store.goTo({ room: { id: "r1" } });
  endWait(store, false)!(); // they are there: the wait ends
  expect(endWait(store, true)).toBeUndefined();
  vi.advanceTimersByTime(120_000);
  expect(store.place.room).toEqual({ id: "r1" });
  endWait(store, false);
  store.goTo({ room: { id: "r2" } });
  vi.advanceTimersByTime(120_000);
  expect(store.place.room).toEqual({ id: "r2" });
});
