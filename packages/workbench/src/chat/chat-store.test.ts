/** The chat's own state: a mode set from the session map (Qixi Q0087) is noticed and adds nothing to the transcript. */
import { expect, it } from "vitest";
import { createChatStore, goOnWords } from "./chat-store.ts";

it("a mode set elsewhere is counted and told; the transcript and a running answer stay as they were", () => {
  const store = createChatStore();
  store.set([{ kind: "text", text: "hello" }], true);
  let told = 0;
  store.subscribe(() => told++);
  store.onEvent({ type: "mode", mode: "auto" });
  expect([store.modeSet, told, store.items.length, store.running]).toEqual([1, 1, 1, true]);
});

it("queued messages go once each and in order, also with two chats drawn, and only when nothing runs", () => {
  const store = createChatStore();
  store.set([], true);
  store.queue("one");
  store.queue("two");
  store.queue("one"); // the same words again are a message of their own
  store.queue("gone");
  store.unqueue(3);
  expect(store.takeQueued()).toBeUndefined(); // an answer runs
  const sent: string[] = [];
  // Two chats that both look at each change, as the one that goes and the one that comes do.
  const look = () => {
    const t = store.takeQueued();
    if (t !== undefined) sent.push(t);
  };
  const off = [store.subscribe(look), store.subscribe(look)];
  store.set(store.items, false);
  expect([sent, store.queued.map((q) => q.text)]).toEqual([["one"], ["two", "one"]]);
  store.set(store.items, true); // its answer runs, and ends before the call itself is back
  store.set(store.items, false);
  expect(sent).toEqual(["one"]);
  store.queuedDone();
  store.queuedDone();
  expect(sent).toEqual(["one", "two", "one"]);
  expect(store.queued).toEqual([]);
  off.forEach((f) => f());
});

it("a chat drawn anew on the same connection finds all of it; another connection finds nothing, and neither does another app's chat", () => {
  const store = createChatStore(), other = createChatStore(), client = {}, on = () => () => undefined;
  store.connect(client, on);
  store.set([{ kind: "text", text: "hello" }], true);
  store.queue("later");
  store.goTo({ room: { id: "t1" }, side: "shared" });
  store.connect(client, on);
  expect([store.items.length, store.running, store.queued.map((q) => q.text), store.place]).toEqual([1, true, ["later"], { room: { id: "t1" }, side: "shared" }]);
  expect([other.queued, other.place]).toEqual([[], { side: "me" }]);
  store.connect({}, on);
  expect([store.items, store.running, store.queued, store.place]).toEqual([[], false, [], { side: "me" }]);
});

it("one written with something else open is held for the person, and those after it go on", () => {
  const store = createChatStore(), left = () => store.queued.map((q) => `${q.text}${q.held ? " (held)" : ""}`);
  const take = (key?: string) => {
    const t = store.takeQueued(key);
    if (t !== undefined) store.queuedDone();
    return t;
  };
  store.queue("before anything was open", "");
  store.queue("for the box", "box");
  store.queue("for the lid", "lid");
  store.queue("for the lid too", "lid");
  expect(take("lid")).toBe("before anything was open");
  // Nothing is open for a moment, as while another item loads: it waits, and nothing is decided.
  expect([take(""), take(undefined), left()]).toEqual([undefined, undefined, ["for the box", "for the lid", "for the lid too"]]);
  expect(take("lid")).toBe("for the lid");
  expect(left()).toEqual(["for the box (held)", "for the lid too"]);
  // Held stays held, also with its own item open again: it is the person's to send.
  expect([take("box"), left()]).toEqual([undefined, ["for the box (held)", "for the lid too (held)"]]);
  store.release(1, "box");
  expect([take("box"), left()]).toEqual(["for the lid too", ["for the box (held)"]]);
  store.unqueue(0);
  expect([take("box"), store.queued]).toEqual([undefined, []]);
});

it("another model is told that the request may be begun, also when the one before it did nothing (Q0210)", () => {
  const user = (text: string) => ({ kind: "user" as const, text }), over = { kind: "error" as const, text: "limit" };
  expect(goOnWords([user("draw a light"), over])).toBe("draw a light");
  expect(goOnWords([user("draw a light"), { kind: "text", text: "R1 is there" }, over])).toBe("Go on where you stopped: draw a light");
  expect(goOnWords([user("Go on where you stopped: draw a light"), over])).toBe("Go on where you stopped: draw a light");
});
